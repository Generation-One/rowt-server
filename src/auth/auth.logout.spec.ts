import { randomBytes } from 'crypto';
import {
  BadRequestException,
  INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthRepositoryAdapter } from './auth.repository.adapter';
import { AuthRepositoryPort } from './auth.repository.port';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { RefreshTokenEntity } from './tokens/entities/refresh-token.entity';
import { BlacklistedTokenEntity } from './tokens/entities/blacklisted-token.entity';
import { UserEntity } from '../users/user.entity';

const makeToken = () => randomBytes(16).toString('hex');

describe('Auth logout', () => {
  let savedAdminEmail: string | undefined;
  let savedAdminPassword: string | undefined;
  let errorSpy: jest.SpyInstance;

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
  let usersService: UsersService;
  let jwtService: JwtService;
  let adapter: AuthRepositoryAdapter;
  let service: AuthService;
  let controller: AuthController;

  beforeEach(() => {
    savedAdminEmail = process.env.ROWT_ADMIN_EMAIL;
    savedAdminPassword = process.env.ROWT_ADMIN_PASSWORD;
    delete process.env.ROWT_ADMIN_EMAIL;
    delete process.env.ROWT_ADMIN_PASSWORD;
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    refreshTokenRepo = {
      findOne: jest.fn(),
      remove: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };
    blacklistedTokenRepo = {
      create: jest.fn((x: unknown) => x),
      save: jest.fn().mockResolvedValue(undefined),
    };

    usersService = {
      findByEmail: jest.fn(),
      updateUser: jest.fn(),
      createUser: jest.fn(),
    } as unknown as UsersService;
    jwtService = {
      sign: jest.fn(),
      verify: jest.fn(),
    } as unknown as JwtService;
    const userRepo = {} as unknown as Repository<UserEntity>;

    adapter = new AuthRepositoryAdapter(
      usersService,
      jwtService,
      refreshTokenRepo as unknown as Repository<RefreshTokenEntity>,
      blacklistedTokenRepo as unknown as Repository<BlacklistedTokenEntity>,
      userRepo,
    );
    service = new AuthService(usersService, jwtService, adapter);
    controller = new AuthController(service);
  });

  afterEach(() => {
    errorSpy.mockRestore();
    if (savedAdminEmail === undefined) {
      delete process.env.ROWT_ADMIN_EMAIL;
    } else {
      process.env.ROWT_ADMIN_EMAIL = savedAdminEmail;
    }
    if (savedAdminPassword === undefined) {
      delete process.env.ROWT_ADMIN_PASSWORD;
    } else {
      process.env.ROWT_ADMIN_PASSWORD = savedAdminPassword;
    }
  });

  it('waits for token removal before answering sign-out', async () => {
    const refreshToken = makeToken();
    const accessToken = makeToken();
    let removed = false;
    const entity = { id: 1, token: refreshToken, userEmail: 'a@b.test' };
    refreshTokenRepo.findOne.mockResolvedValue(entity);
    refreshTokenRepo.remove.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      removed = true;
      return entity;
    });

    const res = await controller.logout({
      refresh_token: refreshToken,
      access_token: accessToken,
    });

    expect(res).toEqual({ message: 'Logout successful' });
    expect(removed).toBe(true);
  });

  it('returns 404 when the refresh token is not found', async () => {
    const unknownRefresh = makeToken();
    const accessToken = makeToken();
    refreshTokenRepo.findOne.mockResolvedValue(null);

    await expect(
      controller.logout({
        refresh_token: unknownRefresh,
        access_token: accessToken,
      }),
    ).rejects.toThrow(NotFoundException);

    expect(refreshTokenRepo.findOne).toHaveBeenCalledWith({
      where: { token: unknownRefresh },
    });
    expect(refreshTokenRepo.remove).not.toHaveBeenCalled();
    expect(blacklistedTokenRepo.save).not.toHaveBeenCalled();
  });

  it('wraps non-HTTP repository errors in AuthService.logout', async () => {
    const stubRepo = {
      logout: jest.fn().mockRejectedValue(new Error('storage offline')),
    } as unknown as AuthRepositoryPort;
    const isolatedService = new AuthService(usersService, jwtService, stubRepo);

    await expect(
      isolatedService.logout(makeToken(), makeToken()),
    ).rejects.toThrow(BadRequestException);
  });

  it('returns 400 when refresh_token is missing or blank without querying tokens', async () => {
    const accessToken = makeToken();
    const serviceLogoutSpy = jest.spyOn(service, 'logout');

    await expect(
      controller.logout({ access_token: accessToken }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.logout({ refresh_token: '   ', access_token: accessToken }),
    ).rejects.toThrow(BadRequestException);

    await expect(controller.logout({})).rejects.toThrow(BadRequestException);

    await expect(
      controller.logout(
        undefined as unknown as {
          refresh_token?: string;
          access_token?: string;
        },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      controller.logout({
        refresh_token: 123 as unknown as string,
        access_token: accessToken,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(serviceLogoutSpy).not.toHaveBeenCalled();
    expect(refreshTokenRepo.findOne).not.toHaveBeenCalled();
    serviceLogoutSpy.mockRestore();
  });

  it('rejects an empty refresh token in the repository adapter', async () => {
    const accessToken = makeToken();

    await expect(adapter.logout('', accessToken)).rejects.toThrow(
      BadRequestException,
    );
    await expect(adapter.logout('   ', accessToken)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      adapter.logout(undefined as unknown as string, accessToken),
    ).rejects.toThrow(BadRequestException);

    expect(refreshTokenRepo.findOne).not.toHaveBeenCalled();
  });

  it('removes the refresh token and blacklists the access token when provided', async () => {
    const refreshToken = makeToken();
    const accessToken = makeToken();
    const entity = { id: 1, token: refreshToken, userEmail: 'a@b.test' };
    refreshTokenRepo.findOne.mockResolvedValue(entity);
    refreshTokenRepo.remove.mockResolvedValue(entity);

    const res = await controller.logout({
      refresh_token: refreshToken,
      access_token: accessToken,
    });

    expect(res).toEqual({ message: 'Logout successful' });
    expect(refreshTokenRepo.remove).toHaveBeenCalledWith(entity);
    expect(blacklistedTokenRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ token: accessToken }),
    );
    expect(blacklistedTokenRepo.save).toHaveBeenCalledTimes(1);
  });

  it('removes the refresh token and skips blacklisting when access_token is omitted', async () => {
    const refreshToken = makeToken();
    const entity = { id: 1, token: refreshToken, userEmail: 'a@b.test' };
    refreshTokenRepo.findOne.mockResolvedValue(entity);
    refreshTokenRepo.remove.mockResolvedValue(entity);

    const res = await controller.logout({
      refresh_token: refreshToken,
    });

    expect(res).toEqual({ message: 'Logout successful' });
    expect(refreshTokenRepo.remove).toHaveBeenCalledWith(entity);
    expect(blacklistedTokenRepo.save).not.toHaveBeenCalled();
  });

  it('returns BadRequestException when token storage fails during sign-out', async () => {
    const refreshToken = makeToken();
    const accessToken = makeToken();

    refreshTokenRepo.findOne.mockRejectedValueOnce(new Error('db unavailable'));
    await expect(
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
    ).rejects.toThrow(BadRequestException);

    const entity = { id: 2, token: refreshToken, userEmail: 'a@b.test' };
    refreshTokenRepo.findOne.mockResolvedValueOnce(entity);
    refreshTokenRepo.remove.mockRejectedValueOnce(new Error('db write failed'));
    await expect(
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
    ).rejects.toThrow(BadRequestException);

    refreshTokenRepo.findOne.mockResolvedValueOnce(entity);
    refreshTokenRepo.remove.mockResolvedValueOnce(entity);
    blacklistedTokenRepo.save.mockRejectedValueOnce(
      new Error('blacklist write failed'),
    );
    await expect(
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('handles concurrent sign-out calls for the same token cleanly', async () => {
    const refreshToken = makeToken();
    const accessToken = makeToken();
    let tokenPresent = true;
    refreshTokenRepo.findOne.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (!tokenPresent) {
        return null;
      }
      tokenPresent = false;
      return { id: 3, token: refreshToken, userEmail: 'a@b.test' };
    });
    refreshTokenRepo.remove.mockResolvedValue(undefined);

    const results = await Promise.allSettled([
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
      controller.logout({
        refresh_token: refreshToken,
        access_token: accessToken,
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const item of rejected) {
      expect(item.reason).toBeInstanceOf(NotFoundException);
    }
  });

  describe('POST /auth/logout over HTTP', () => {
    let app: INestApplication;

    beforeEach(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [
          {
            provide: AuthService,
            useValue: service,
          },
        ],
      }).compile();
      app = moduleRef.createNestApplication();
      await app.init();
    });

    afterEach(async () => {
      await app?.close();
    });

    it('returns HTTP 200, 404, and 400 for valid, unknown, missing, and failing sign-outs', async () => {
      const http = app.getHttpServer() as Parameters<typeof request>[0];
      const refreshToken = makeToken();
      const accessToken = makeToken();
      const entity = { id: 4, token: refreshToken, userEmail: 'a@b.test' };

      refreshTokenRepo.findOne.mockResolvedValueOnce(entity);
      refreshTokenRepo.remove.mockResolvedValueOnce(entity);
      await request(http)
        .post('/auth/logout')
        .send({ refresh_token: refreshToken, access_token: accessToken })
        .expect(200)
        .expect({ message: 'Logout successful' });

      refreshTokenRepo.findOne.mockResolvedValueOnce(null);
      await request(http)
        .post('/auth/logout')
        .send({ refresh_token: makeToken(), access_token: accessToken })
        .expect(404);

      await request(http)
        .post('/auth/logout')
        .send({ access_token: accessToken })
        .expect(400);

      refreshTokenRepo.findOne.mockRejectedValueOnce(new Error('db offline'));
      await request(http)
        .post('/auth/logout')
        .send({ refresh_token: makeToken(), access_token: accessToken })
        .expect(400);

      await request(http).get('/auth').expect(200);
    });
  });
});
