import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthRepositoryAdapter } from './auth.repository.adapter';

describe('Auth logout reliability', () => {
  describe('AuthController + AuthService + AuthRepositoryAdapter', () => {
    let refreshTokenRepo: {
      findOne: jest.Mock;
      remove: jest.Mock;
      create: jest.Mock;
      save: jest.Mock;
    };
    let blacklistedTokenRepo: {
      create: jest.Mock;
      save: jest.Mock;
    };
    let adapter: AuthRepositoryAdapter;
    let service: AuthService;
    let controller: AuthController;

    beforeEach(() => {
      refreshTokenRepo = {
        findOne: jest.fn(),
        remove: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
      };
      blacklistedTokenRepo = {
        create: jest.fn((x) => x),
        save: jest.fn().mockResolvedValue(undefined),
      };

      const usersService = {
        findByEmail: jest.fn(),
        updateUser: jest.fn(),
        createUser: jest.fn(),
      } as any;
      const jwtService = { sign: jest.fn(), verify: jest.fn() } as any;
      const userRepo = {} as any;

      adapter = new AuthRepositoryAdapter(
        usersService,
        jwtService,
        refreshTokenRepo as any,
        blacklistedTokenRepo as any,
        userRepo,
      );
      service = new AuthService(usersService, jwtService, adapter);
      controller = new AuthController(service);
    });

    it('awaits logout and throws 404 NotFoundException when refresh token is unknown', async () => {
      refreshTokenRepo.findOne.mockResolvedValue(null);

      await expect(
        controller.logout({
          refresh_token: 'unknown-refresh-sample',
          access_token: 'access-sample',
        }),
      ).rejects.toThrow(NotFoundException);

      expect(refreshTokenRepo.findOne).toHaveBeenCalledWith({
        where: { token: 'unknown-refresh-sample' },
      });
    });

    it('rejects missing or empty refresh_token with 400 before touching TypeORM findOne', async () => {
      await expect(
        controller.logout({ access_token: 'access-sample' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        controller.logout({ refresh_token: '   ', access_token: 'access-sample' }),
      ).rejects.toThrow(BadRequestException);

      await expect(controller.logout({} as any)).rejects.toThrow(
        BadRequestException,
      );

      expect(refreshTokenRepo.findOne).not.toHaveBeenCalled();
    });

    it('guards empty refreshToken directly in AuthRepositoryAdapter.logout', async () => {
      await expect(adapter.logout('', 'access-sample')).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        adapter.logout(undefined as any, 'access-sample'),
      ).rejects.toThrow(BadRequestException);
      expect(refreshTokenRepo.findOne).not.toHaveBeenCalled();
    });

    it('succeeds and blacklists access token when provided, or skips blacklist when omitted', async () => {
      const entity = { id: 1, token: 'valid-refresh-sample', userEmail: 'a@b.test' };
      refreshTokenRepo.findOne.mockResolvedValue(entity);
      refreshTokenRepo.remove.mockResolvedValue(entity);

      const res1 = await controller.logout({
        refresh_token: 'valid-refresh-sample',
        access_token: 'valid-access-sample',
      });
      expect(res1).toEqual({ message: 'Logout successful' });
      expect(refreshTokenRepo.remove).toHaveBeenCalledWith(entity);
      expect(blacklistedTokenRepo.save).toHaveBeenCalledTimes(1);

      blacklistedTokenRepo.save.mockClear();
      const res2 = await controller.logout({
        refresh_token: 'valid-refresh-sample',
      });
      expect(res2).toEqual({ message: 'Logout successful' });
      expect(blacklistedTokenRepo.save).not.toHaveBeenCalled();
    });

    it('propagates store write failures as BadRequestException instead of unhandled rejection', async () => {
      const entity = { id: 2, token: 'fail-refresh-sample', userEmail: 'a@b.test' };
      refreshTokenRepo.findOne.mockResolvedValue(entity);
      refreshTokenRepo.remove.mockRejectedValue(new Error('db write failed'));

      await expect(
        controller.logout({
          refresh_token: 'fail-refresh-sample',
          access_token: 'access-sample',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('handles concurrent logout calls with the same token cleanly without crashing', async () => {
      let tokenPresent = true;
      refreshTokenRepo.findOne.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 5));
        if (!tokenPresent) return null;
        tokenPresent = false;
        return { id: 3, token: 'shared-refresh-sample', userEmail: 'a@b.test' };
      });
      refreshTokenRepo.remove.mockResolvedValue(undefined);

      const results = await Promise.allSettled([
        controller.logout({
          refresh_token: 'shared-refresh-sample',
          access_token: 'access-sample',
        }),
        controller.logout({
          refresh_token: 'shared-refresh-sample',
          access_token: 'access-sample',
        }),
        controller.logout({
          refresh_token: 'shared-refresh-sample',
          access_token: 'access-sample',
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(2);
      for (const r of rejected) {
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(
          NotFoundException,
        );
      }
    });
  });
});
