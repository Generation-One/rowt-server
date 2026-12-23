/**
 * The page a followed link returns, through the real route, controller, service
 * and repository adapter. Only the database is stood in for.
 */
import { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { format } from 'util';
import { AppController } from './app.controller';
import { AppRepositoryAdapter } from './app.repository.adapter';
import { AppService } from './app.service';
import RowtConfig from 'src/rowtconfig';
import { WellKnownService } from 'src/well-known/well-known.service';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';
const COMPUTER = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120';

// Made-up values in the forms Local's links use.
const RESTAURANT_ID = '2Ami773qpJj6jcPSDAELLZqjvwq489WkrBk1FcqqZbhR';
const ADDRESS = 'hub.example.com/merchant';
const CODE = 'Q7K2M';
const STORE = 'https://play.google.com/store/apps/details?id=com.example.app';
const APP_STORE = 'https://apps.apple.com/app/id123456';

const project = {
  appstoreId: '123456',
  playstoreId: 'com.example.app',
  fallbackUrl: 'https://example.com/fallback',
  userId: '1',
  name: 'Example project',
};

const link = {
  id: 'm',
  url: 'https://example.com/m?k={{k}}&e={{e}}',
  isParameterized: true,
  lifetimeClicks: 0,
  project,
};

describe('the page a followed link returns', () => {
  let app: INestApplication;
  let logged: string[];
  let consoleSpies: Array<{ mockRestore: () => void }>;
  const visits = {
    create: jest.fn((visit) => visit),
    save: jest.fn(async (visit) => visit),
    manager: { query: jest.fn(async () => [{ count: '0' }]) },
  };

  beforeAll(async () => {
    const links = {
      findOne: jest.fn(async () => ({ ...link })),
      save: jest.fn(async (saved) => saved),
    };
    const moduleRef = await Test.createTestingModule({
      // The rate limit as AppModule sets it up
      imports: [ThrottlerModule.forRoot({ throttlers: RowtConfig.rate_limit_defaults })],
      controllers: [AppController],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        AppService,
        { provide: WellKnownService, useValue: {} },
        {
          provide: 'AppRepository',
          useValue: new AppRepositoryAdapter(
            links as any,
            visits as any,
            {} as any,
            {} as any,
          ),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    logged = [];
    visits.create.mockClear();
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(format(...args));
      }),
    );
  });

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  const follow = async (query: string, userAgent: string) => {
    const res = await request(app.getHttpServer())
      .get(`/m${query}`)
      .set('User-Agent', userAgent)
      .expect(200);
    return res.text;
  };

  /** The address the page's script sends a phone to, as the phone would read it. */
  const opened = (page: string): string => {
    const found = /const directRedirectUrl = ("(?:[^"\\]|\\.)*");/.exec(page);
    expect(found).not.toBeNull();
    return JSON.parse(found![1]);
  };

  /** What the app would be handed by the Play Store, or null. */
  const referrer = (page: string) => new URL(opened(page)).searchParams.get('referrer');

  const received = (page: string) =>
    Object.fromEntries(new URLSearchParams(referrer(page) ?? ''));

  it('carries a restaurant link through the Play Store', async () => {
    const page = await follow(`?k=${RESTAURANT_ID}&e=${ADDRESS}`, ANDROID);

    expect(opened(page)).toBe(
      `${STORE}&referrer=k%3D${RESTAURANT_ID}%26e%3Dhub.example.com%252Fmerchant`,
    );
    expect(received(page)).toEqual({ k: RESTAURANT_ID, e: ADDRESS });
    expect(new URL(opened(page)).searchParams.get('id')).toBe('com.example.app');
  });

  it("carries a friend's invite code", async () => {
    const page = await follow(`?i=${CODE}`, ANDROID);

    expect(opened(page)).toBe(`${STORE}&referrer=i%3D${CODE}`);
  });

  it('carries the code and the share mark with the restaurant', async () => {
    const page = await follow(`?k=${RESTAURANT_ID}&e=${ADDRESS}&i=${CODE}&s=1`, ANDROID);

    expect(received(page)).toEqual({ k: RESTAURANT_ID, e: ADDRESS, i: CODE, s: '1' });
  });

  it('writes the address into the script with a plain ampersand', async () => {
    const page = await follow(`?i=${CODE}`, ANDROID);

    expect(page).toContain(`?id=com.example.app&referrer=`);
    expect(page).not.toContain('&amp;referrer');
  });

  it.each([
    ['a key in another form', `?k=KEY123&e=${ADDRESS}&i=${CODE}`, { e: ADDRESS, i: CODE }],
    ['an address in another form', `?i=${CODE}&e=a%20b`, { i: CODE }],
    ['an address with a sign-in part', `?i=${CODE}&e=user@evil.example`, { i: CODE }],
    ['a code in another form', `?k=${RESTAURANT_ID}&i=toolong1`, { k: RESTAURANT_ID }],
    ['another share mark', `?i=${CODE}&s=2`, { i: CODE }],
    ['an address over the length limit', `?i=${CODE}&e=${'a'.repeat(151)}`, { i: CODE }],
    ['a repeated parameter', `?i=${CODE}&k=${RESTAURANT_ID}&k=${RESTAURANT_ID}`, { i: CODE }],
  ])('leaves out %s and still reaches the store', async (_name, query, carried) => {
    const page = await follow(query, ANDROID);

    expect(opened(page).startsWith(`${STORE}&referrer=`)).toBe(true);
    expect(received(page)).toEqual(carried);
  });

  it.each([
    ['script in a code', `?i=%3C%2Fscript%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E`],
    ['a quote in a key', `?k=%22%3Balert(1)%2F%2F`],
    ['another store in an address', `?e=x%26referrer%3Dy%26id%3Devil.app`],
    ['nothing to carry', ''],
  ])('sends the plain store address for %s', async (_name, query) => {
    const page = await follow(query, ANDROID);

    expect(opened(page)).toBe(STORE);
    expect(page).not.toContain('<script>alert');
  });

  it('leaves a courier link as it was', async () => {
    const page = await follow(`?e=${ADDRESS}`, ANDROID);

    expect(opened(page)).toBe(STORE);
  });

  it('leaves an invite-ID link as it was, so no customer key goes to the store', async () => {
    const page = await follow(`?c=invite&k=${RESTAURANT_ID}`, ANDROID);

    expect(opened(page)).toBe(STORE);
  });

  it('leaves an iPhone as it was', async () => {
    const page = await follow(`?k=${RESTAURANT_ID}&e=${ADDRESS}&i=${CODE}`, IPHONE);

    expect(opened(page)).toBe(APP_STORE);
    expect(page).not.toContain('referrer=');
  });

  it('leaves a computer as it was', async () => {
    const page = await follow(`?k=${RESTAURANT_ID}&e=${ADDRESS}`, COMPUTER);

    expect(page).toContain('const directRedirectUrl = null;');
    expect(page).toContain(`https://example.com/m?k=${RESTAURANT_ID}&e=${ADDRESS}`);
    expect(page).not.toContain('play.google.com');
  });

  it('gives everybody their page in a busy minute', async () => {
    // One address, as behind the reverse proxy. More than the 10 a minute this
    // route once had, and more than the 30 of a route with no limit of its own.
    const answers: number[] = [];
    for (let visit = 0; visit < 40; visit++) {
      const res = await request(app.getHttpServer())
        .get(`/m?i=${CODE}`)
        .set('User-Agent', ANDROID);
      answers.push(res.status);
    }

    expect(answers).toEqual(Array(40).fill(200));
  });

  it('records the visit as before', async () => {
    await request(app.getHttpServer())
      .get(`/m?i=${CODE}`)
      .set('User-Agent', ANDROID)
      .set('Referer', 'https://example.org/page')
      .expect(200);
    await new Promise((resolve) => setImmediate(resolve));

    expect(visits.create).toHaveBeenCalledWith(
      expect.objectContaining({ link: { id: 'm' }, referer: 'https://example.org/page' }),
    );
  });

  it("logs no full headers and no visitor's address", async () => {
    await request(app.getHttpServer())
      .get(`/m?k=${RESTAURANT_ID}&e=${ADDRESS}&i=${CODE}`)
      .set('User-Agent', ANDROID)
      .set('X-Forwarded-For', '203.0.113.77')
      .set('X-Real-IP', '198.51.100.23')
      .expect(200);
    await new Promise((resolve) => setImmediate(resolve));

    const log = logged.join('\n');
    expect(log).toContain('Redirecting to:');
    expect(log).not.toContain('203.0.113.77');
    expect(log).not.toContain('198.51.100.23');
    expect(log).not.toContain('user-agent');
    expect(log).not.toContain(RESTAURANT_ID);
    expect(log).not.toContain(CODE);
  });

  it('logs none of the header values it reads', async () => {
    const headers = [
      { 'Accept-Language': 'en-GB', Referer: 'https://example.org/came-from' },
      { 'X-Timezone': 'Europe/Malta' },
    ];
    for (const set of headers) {
      await request(app.getHttpServer())
        .get(`/m?i=${CODE}`)
        .set('User-Agent', ANDROID)
        .set(set)
        .expect(200);
      await new Promise((resolve) => setImmediate(resolve));
    }

    const log = logged.join('\n');
    expect(log).not.toContain('en-GB');
    expect(log).not.toContain('came-from');
    expect(log).not.toContain('Europe/Malta');
  });

  it("does not log the link's project record", async () => {
    await follow(`?i=${CODE}`, ANDROID);

    expect(logged.join('\n')).not.toContain('com.example.app');
  });
});
