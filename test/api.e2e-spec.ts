import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * The server as a whole, against a real PostgreSQL: sign in, make a project, make and follow a
 * link, manage `.well-known` files. It checks what the server does today for the calls the
 * dashboard and the Local apps make; it is not a list of everything the server could do.
 *
 * Names are unique per run (a suffix), so the suite can be run twice against one database.
 */
describe('rowt-server (end to end)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  const run = Date.now().toString(36);
  const code = `e2e-${run}`.slice(0, 12);

  let token: string;
  let refreshToken: string;
  let userId: string;
  let projectId: string;
  let apiKey: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    http = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('answers the health check', async () => {
    const res = await request(http).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('rowt-server');
  });

  it('signs the admin in, and refuses a wrong password', async () => {
    await request(http)
      .post('/auth/login')
      .send({
        email: process.env.ROWT_ADMIN_EMAIL,
        password: 'not-the-password',
      })
      .expect(400);

    const res = await request(http)
      .post('/auth/login')
      .send({
        email: process.env.ROWT_ADMIN_EMAIL,
        password: process.env.ROWT_ADMIN_PASSWORD,
      })
      .expect(200);
    token = res.body.tokens.access_token;
    refreshToken = res.body.tokens.refresh_token;
    userId = res.body.user.id;
    expect(token).toEqual(expect.any(String));
    expect(refreshToken).toEqual(expect.any(String));
    expect(userId).toEqual(expect.any(String));
  });

  it('turns away a call that needs a token', async () => {
    await request(http).post('/projects/getUserProjects').expect(401);
    await request(http).post('/well-known/getAll').expect(401);
  });

  it('creates a project and lists it for the signed-in user', async () => {
    const created = await request(http)
      .post('/projects/create')
      .set(auth())
      .send({
        userId,
        name: `E2E ${run}`,
        baseUrl: 'https://example.com',
        fallbackUrl: 'https://example.com/fallback',
        appstoreId: '123456',
        playstoreId: 'com.example.app',
      })
      .expect(200);
    projectId = created.body.id;
    apiKey = created.body.apiKey;
    expect(projectId).toEqual(expect.any(String));
    expect(apiKey).toEqual(expect.any(String));

    const listed = await request(http)
      .post('/projects/getUserProjects')
      .set(auth())
      .expect(200);
    expect(listed.body.map((p: { id: string }) => p.id)).toContain(projectId);
  });

  it('creates a parameterised link with a custom code, and refuses a repeat', async () => {
    const res = await request(http)
      .post('/link')
      .send({
        projectId,
        apiKey,
        url: 'https://example.com/m?k={{k}}&e={{e}}',
        isParameterized: true,
        title: 'E2E link',
        customShortcode: code,
      })
      .expect(201);
    expect(res.text).toMatch(new RegExp(`/${code}$`));

    const again = await request(http)
      .post('/link')
      .send({
        projectId,
        apiKey,
        url: 'https://example.com/other',
        customShortcode: code,
      })
      .expect(400);
    expect(again.text).toMatch(/already exists/i);
  });

  it('refuses to create a link with a wrong project key', async () => {
    const res = await request(http)
      .post('/link')
      .send({
        projectId,
        apiKey: '11111111-1111-4111-8111-111111111111',
        url: 'https://example.com/nope',
      })
      .expect(403);
    expect(res.text).toMatch(/unauthorized/i);
  });

  it('follows a link: fills the template on a computer, and records the visit', async () => {
    const res = await request(http)
      .get(`/${code}?k=KEY123&e=hub.example`)
      .set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120')
      .expect(200);
    expect(res.text).toContain('og:title');
    expect(res.text).toContain('https://example.com/m?k=KEY123&e=hub.example');
  });

  it('sends a phone with a store id to the store', async () => {
    const res = await request(http)
      .get(`/${code}?k=KEY123&e=hub.example`)
      .set(
        'User-Agent',
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile',
      )
      .expect(200);
    expect(res.text).toContain('play.google.com');
  });

  it('redirects an unknown code to the error page', async () => {
    const res = await request(http).get('/zzzzzzzz').expect(302);
    expect(res.headers.location).toMatch(/error$/);
  });

  it('lists the project’s links with their visits', async () => {
    // The visit is logged in the background; give it a moment.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const res = await request(http)
      .post('/link/byProjectId')
      .set(auth())
      .send({ projectId, includeInteractions: true });
    const link = res.body.find((l: { id: string }) => l.id === code);
    expect(link).toBeDefined();
    expect(link.title).toBe('E2E link');
    expect(link.interactions.length).toBeGreaterThanOrEqual(2);
  });

  it('edits and deletes a link with the project key', async () => {
    const edited = await request(http)
      .put(`/link/${code}`)
      .send({ projectId, apiKey, title: 'E2E link, edited' })
      .expect(200);
    expect(edited.body.link.title).toBe('E2E link, edited');

    await request(http)
      .delete(`/link/${code}`)
      .send({ projectId, apiKey })
      .expect(200);
    await request(http).get(`/${code}`).expect(302);
  });

  it('manages a .well-known file and serves it publicly', async () => {
    const filename = `e2e-${run}.json`;
    const created = await request(http)
      .post('/well-known/create')
      .set(auth())
      .send({
        filename,
        content: '{"e2e":true}',
        contentType: 'application/json',
      })
      .expect(201);
    const id = created.body.id;

    await request(http)
      .post('/well-known/create')
      .set(auth())
      .send({ filename, content: '{}' })
      .expect(400);

    const served = await request(http)
      .get(`/.well-known/${filename}`)
      .expect(200);
    expect(served.body).toEqual({ e2e: true });

    const all = await request(http)
      .post('/well-known/getAll')
      .set(auth())
      .expect(200);
    expect(all.body.map((f: { filename: string }) => f.filename)).toContain(
      filename,
    );

    await request(http)
      .post('/well-known/delete')
      .set(auth())
      .send({ id })
      .expect(204);
    await request(http).get(`/.well-known/${filename}`).expect(404);
  });

  it('refreshes the tokens, and refuses a made-up refresh token', async () => {
    const ok = await request(http)
      .post('/auth/refresh')
      .send({ refresh_token: refreshToken })
      .expect(201);
    expect(ok.body.access_token).toEqual(expect.any(String));

    await request(http)
      .post('/auth/refresh')
      .send({ refresh_token: 'not-a-token' })
      .expect(401);
  });

  it('signs out', async () => {
    await request(http)
      .post('/auth/logout')
      .send({ refresh_token: refreshToken, access_token: token })
      .expect(200);
    await request(http).get('/health').expect(200);
    // Logout now awaits its DB work before responding; replaying the same token returns 404 cleanly.
    await request(http)
      .post('/auth/logout')
      .send({ refresh_token: refreshToken, access_token: token })
      .expect(404);
  });
});
