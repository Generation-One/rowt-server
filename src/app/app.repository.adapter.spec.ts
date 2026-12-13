import { AppRepositoryAdapter } from './app.repository.adapter';
import { AppService } from './app.service';
import { LinkEntity } from 'src/links/link.entity';

describe('AppRepositoryAdapter & AppService reliability', () => {
  let linkRepo: {
    findOne: jest.Mock;
    increment: jest.Mock;
    save: jest.Mock;
  };
  let interactionRepo: {
    create: jest.Mock;
    save: jest.Mock;
    manager: { query: jest.Mock };
  };
  let adapter: AppRepositoryAdapter;
  let appService: AppService;

  beforeEach(() => {
    linkRepo = {
      findOne: jest.fn(),
      increment: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(),
    };
    interactionRepo = {
      create: jest.fn((x) => x),
      save: jest.fn().mockResolvedValue({ id: 1 }),
      manager: { query: jest.fn().mockResolvedValue([{ count: '0' }]) },
    };

    adapter = new AppRepositoryAdapter(
      linkRepo as any,
      interactionRepo as any,
      {} as any,
      {} as any,
    );
    appService = new AppService(adapter);
  });

  describe('logInteraction atomic click counter', () => {
    it('increments lifetimeClicks atomically across 20 concurrent calls without read-modify-write save', async () => {
      linkRepo.findOne.mockResolvedValue({
        id: 'm',
        lifetimeClicks: 10,
        project: { id: 'proj-1', userId: '1' },
      });

      const calls = Array.from({ length: 20 }, (_, i) =>
        adapter.logInteraction({
          shortCode: 'm',
          country: 'MT',
          referer: `https://ref-${i}.example`,
          userAgent: 'Mozilla/5.0 (Linux; Android 14)',
        }),
      );

      await Promise.all(calls);

      expect(linkRepo.increment).toHaveBeenCalledTimes(20);
      expect(linkRepo.increment).toHaveBeenCalledWith(
        { id: 'm' },
        'lifetimeClicks',
        1,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
      expect(interactionRepo.save).toHaveBeenCalledTimes(20);
    });

    it('uses atomic increment even when interaction allowance is reached', async () => {
      linkRepo.findOne.mockResolvedValue({
        id: 'capped',
        lifetimeClicks: 5,
        project: { id: 'proj-1', userId: '1' },
      });
      jest.spyOn(adapter, 'getUserTierInfo').mockResolvedValue({
        tier: 0,
        allowances: { links: 10, interactions: 10 },
      });
      jest.spyOn(adapter, 'getUserInteractionCount').mockResolvedValue(10);

      await adapter.logInteraction({ shortCode: 'capped' });

      expect(linkRepo.increment).toHaveBeenCalledWith(
        { id: 'capped' },
        'lifetimeClicks',
        1,
      );
      expect(linkRepo.save).not.toHaveBeenCalled();
      expect(interactionRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('openAppOnUserDevice missing scheme guard & optional placeholders', () => {
    const makeLink = (overrides: Partial<LinkEntity> = {}): LinkEntity =>
      ({
        id: 'custom1',
        url: '/shop/42',
        isParameterized: false,
        fallbackUrlOverride: null,
        project: {
          id: 'p1',
          fallbackUrl: 'https://the-local.one/fallback',
          iosScheme: null,
          androidScheme: null,
        },
        ...overrides,
      }) as unknown as LinkEntity;

    it('falls back cleanly on iOS and Android when iosScheme/androidScheme is null or empty (never emits "null...")', () => {
      const link = makeLink();
      const iosUrl = adapter.openAppOnUserDevice(
        link,
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      );
      const androidUrl = adapter.openAppOnUserDevice(
        link,
        'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
      );

      expect(iosUrl).toBe('https://the-local.one/fallback');
      expect(iosUrl.startsWith('null')).toBe(false);
      expect(androidUrl).toBe('https://the-local.one/fallback');
      expect(androidUrl.startsWith('null')).toBe(false);
    });

    it('uses iosScheme / androidScheme when configured without losing path characters', () => {
      const link = makeLink({
        url: 'shop/42',
        project: {
          id: 'p1',
          fallbackUrl: 'https://the-local.one/fallback',
          iosScheme: 'localapp://',
          androidScheme: 'localapp://',
        } as any,
      });

      expect(
        adapter.openAppOnUserDevice(
          link,
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
        ),
      ).toBe('localapp://shop/42');
      expect(
        adapter.openAppOnUserDevice(
          link,
          'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
        ),
      ).toBe('localapp://shop/42');
    });

    it('substitutes optional query placeholders on /m template for Hub QR, invitations, and empty query', () => {
      const link = makeLink({
        url: 'https://the-local.one?k={{k}}&e={{e}}&c={{c}}',
        isParameterized: true,
      });
      const desktopUa = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120';

      // Merchant Hub QR (k + e, missing c)
      expect(
        appService.openAppOnUserDevice(link, desktopUa, {
          k: 'MERCHANTKEY1',
          e: 'hub.local.test',
        }),
      ).toBe('https://the-local.one?k=MERCHANTKEY1&e=hub.local.test');

      // Customer app invite (c + k, missing e)
      expect(
        appService.openAppOnUserDevice(link, desktopUa, {
          c: 'invite',
          k: 'MERCHANTKEY1',
        }),
      ).toBe('https://the-local.one?k=MERCHANTKEY1&c=invite');

      // Opened with no query parameters at all
      expect(appService.openAppOnUserDevice(link, desktopUa, {})).toBe(
        'https://the-local.one',
      );
    });
  });
});
