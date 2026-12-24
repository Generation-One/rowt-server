/**
 * Sign-in, token refresh, credential validation, and sign-out keep passwords,
 * password hashes, and tokens out of the server log on both success and failure.
 * All test credentials and tokens are generated at runtime.
 */
import { randomBytes } from 'crypto';
import { INestApplication, Logger } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { format } from 'util';
import { Repository } from 'typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthRepositoryAdapter } from './auth.repository.adapter';
import { JwtAuthGuard } from './tokens/jwt-auth.guard';
import { RefreshTokenEntity } from './tokens/entities/refresh-token.entity';
import { BlacklistedTokenEntity } from './tokens/entities/blacklisted-token.entity';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/user.entity';

const randomValue = (prefix: string) =>
  `${prefix}-${randomBytes(16).toString('hex')}`;

interface LoginResponseBody {
  tokens: {
    access_token: string;
    refresh_token: string;
  };
  user: {
    id: number;
    email: string;
    role: string;
    emailVerified: boolean;
  };
}

interface RefreshResponseBody {
  access_token: string;
  refresh_token: string;
}

describe('Auth logging', () => {
  let savedAdminEmail: string | undefined;
  let savedAdminPassword: string | undefined;
  let savedAdminUuid: string | undefined;

  let adminEmail: string;
  let adminPassword: string;
  let jwtSecret: string;

  let logged: string[];
  let spies: Array<{ mockRestore: () => void }>;

  let storedUser: UserEntity;
  let storedRefreshTokens: Map<string, RefreshTokenEntity>;
  let usersService: {
    findByEmail: jest.Mock;
    updateUser: jest.Mock;
    createUser: jest.Mock;
  };
  let refreshTokenRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let blacklistedTokenRepo: {
    create: jest.Mock;
    save: jest.Mock;
  };
  let jwtService: JwtService;
  let adapter: AuthRepositoryAdapter;
  let service: AuthService;
  let app: INestApplication;

  beforeEach(async () => {
    savedAdminEmail = process.env.ROWT_ADMIN_EMAIL;
    savedAdminPassword = process.env.ROWT_ADMIN_PASSWORD;
    savedAdminUuid = process.env.ROWT_ADMIN_UUID;

    adminEmail = `${randomValue('admin')}@example.test`;
    adminPassword = randomValue('pw');
    jwtSecret = randomValue('jwt');

    process.env.ROWT_ADMIN_EMAIL = adminEmail;
    process.env.ROWT_ADMIN_PASSWORD = adminPassword;
    process.env.ROWT_ADMIN_UUID = '00000000-0000-4000-8000-000000000001';

    logged = [];
    spies = [
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
        jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          logged.push(format(...args));
        }),
      ),
      ...(['log', 'error', 'warn', 'debug', 'verbose'] as const).map((method) =>
        jest
          .spyOn(Logger.prototype, method)
          .mockImplementation((...args: unknown[]) => {
            logged.push(format(...args));
          }),
      ),
    ];

    storedUser = {
      id: 1,
      email: adminEmail,
      passwordHash: '',
      role: 'user',
      emailVerified: true,
    };

    storedRefreshTokens = new Map();

    let markSetupDone!: () => void;
    const setupDone = new Promise<void>((resolve) => {
      markSetupDone = resolve;
    });

    usersService = {
      findByEmail: jest.fn((email: string) =>
        Promise.resolve(email === adminEmail ? storedUser : undefined),
      ),
      updateUser: jest.fn((user: UserEntity) => {
        storedUser = user;
        markSetupDone();
        return Promise.resolve(user);
      }),
      createUser: jest.fn((dto: { email: string }) => {
        storedUser = {
          ...storedUser,
          email: dto.email,
        };
        markSetupDone();
        return Promise.resolve(storedUser);
      }),
    };

    refreshTokenRepo = {
      findOne: jest.fn((opts: { where?: { token?: string } }) =>
        Promise.resolve(
          (opts.where?.token
            ? storedRefreshTokens.get(opts.where.token)
            : undefined) ?? null,
        ),
      ),
      create: jest.fn((data: Partial<RefreshTokenEntity>) => ({
        id: storedRefreshTokens.size + 1,
        ...data,
      })),
      save: jest.fn((entity: RefreshTokenEntity) => {
        storedRefreshTokens.set(entity.token, entity);
        return Promise.resolve(entity);
      }),
      remove: jest.fn((entity: RefreshTokenEntity) => {
        storedRefreshTokens.delete(entity.token);
        return Promise.resolve(entity);
      }),
    };

    blacklistedTokenRepo = {
      create: jest.fn((data: Partial<BlacklistedTokenEntity>) => data),
      save: jest.fn((entity: BlacklistedTokenEntity) =>
        Promise.resolve(entity),
      ),
    };

    jwtService = new JwtService({ secret: jwtSecret });
    const userRepo = {} as unknown as Repository<UserEntity>;

    adapter = new AuthRepositoryAdapter(
      usersService as unknown as UsersService,
      jwtService,
      refreshTokenRepo as unknown as Repository<RefreshTokenEntity>,
      blacklistedTokenRepo as unknown as Repository<BlacklistedTokenEntity>,
      userRepo,
    );

    await setupDone;

    service = new AuthService(
      usersService as unknown as UsersService,
      jwtService,
      adapter,
    );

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
    logged = [];
  });

  afterEach(async () => {
    await app?.close();
    spies.forEach((spy) => spy.mockRestore());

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
    if (savedAdminUuid === undefined) {
      delete process.env.ROWT_ADMIN_UUID;
    } else {
      process.env.ROWT_ADMIN_UUID = savedAdminUuid;
    }
  });

  const httpServer = () => app.getHttpServer() as Parameters<typeof request>[0];

  it('signs in and writes neither the password, password hash, nor issued tokens to the log', async () => {
    const res = await request(httpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);

    const body = res.body as LoginResponseBody;
    expect(body.tokens.access_token).toEqual(expect.any(String));
    expect(body.tokens.refresh_token).toEqual(expect.any(String));
    expect(body.tokens.access_token.length).toBeGreaterThan(20);
    expect(body.tokens.refresh_token.length).toBeGreaterThan(20);
    expect(body.user.email).toBe(adminEmail);

    const log = logged.join('\n');
    expect(log).not.toContain(adminPassword);
    expect(log).not.toContain(body.tokens.access_token);
    expect(log).not.toContain(body.tokens.refresh_token);
    expect(log).not.toContain(storedUser.passwordHash);
    expect(log).not.toContain('$2b$');
    expect(log).not.toContain('$2a$');
  });

  it('does not log the attempted password when sign-in fails with a wrong password', async () => {
    const wrongPassword = randomValue('wrong-pw');

    await request(httpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: wrongPassword })
      .expect(400);

    const log = logged.join('\n');
    expect(log).not.toContain(wrongPassword);
    expect(log).not.toContain(adminPassword);
    expect(log).not.toContain('$2b$');
    expect(log).not.toContain('$2a$');
  });

  it('refreshes tokens and does not log the incoming or newly issued tokens', async () => {
    const loginRes = await request(httpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    const loginBody = loginRes.body as LoginResponseBody;
    const incomingRefresh = loginBody.tokens.refresh_token;

    logged = [];

    const refreshRes = await request(httpServer())
      .post('/auth/refresh')
      .send({ refresh_token: incomingRefresh })
      .expect(201);

    const refreshBody = refreshRes.body as RefreshResponseBody;
    expect(refreshBody.access_token).toEqual(expect.any(String));
    expect(refreshBody.refresh_token).toEqual(expect.any(String));

    const log = logged.join('\n');
    expect(log).not.toContain(incomingRefresh);
    expect(log).not.toContain(refreshBody.access_token);
    expect(log).not.toContain(refreshBody.refresh_token);
  });

  it('does not log the refresh token when refresh fails for an unknown token', async () => {
    const unknownRefresh = randomValue('unknown-refresh');

    await request(httpServer())
      .post('/auth/refresh')
      .send({ refresh_token: unknownRefresh })
      .expect(401);

    const log = logged.join('\n');
    expect(log).not.toContain(unknownRefresh);
  });

  it('validates credentials and does not log the password on success or failure', async () => {
    const wrongPassword = randomValue('wrong-validate');

    await request(httpServer())
      .post('/auth/validate')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200)
      .expect({ message: 'Valid User', isValid: true });

    await request(httpServer())
      .post('/auth/validate')
      .send({ email: adminEmail, password: wrongPassword })
      .expect(200)
      .expect({ message: 'Password did not match', isValid: false });

    const log = logged.join('\n');
    expect(log).not.toContain(adminPassword);
    expect(log).not.toContain(wrongPassword);
  });

  it('does not log raw error properties when credential validation fails unexpectedly', async () => {
    const sensitiveParam = randomValue('db-param');
    const queryError = Object.assign(new Error('database connection error'), {
      query: 'SELECT * FROM users WHERE email = $1',
      parameters: [sensitiveParam],
    });
    const validateSpy = jest
      .spyOn(service, 'validateCredentials')
      .mockRejectedValueOnce(queryError);

    try {
      await request(httpServer())
        .post('/auth/validate')
        .send({ email: adminEmail, password: randomValue('attempt') })
        .expect(500)
        .expect({ message: 'Error validating user', isValid: false });
    } finally {
      validateSpy.mockRestore();
    }

    const log = logged.join('\n');
    expect(log).toContain('database connection error');
    expect(log).not.toContain(sensitiveParam);
  });

  it('does not log raw error properties when startup admin setup fails', async () => {
    const sensitiveParam = randomValue('setup-param');
    const queryError = Object.assign(new Error('admin sync failed'), {
      query: 'UPDATE users SET password_hash = $1',
      parameters: [sensitiveParam],
    });

    let markFailed!: () => void;
    const failedDone = new Promise<void>((resolve) => {
      markFailed = resolve;
    });

    const failingUsersService = {
      findByEmail: jest.fn(() => Promise.resolve({ ...storedUser })),
      updateUser: jest.fn(() => Promise.reject(queryError)),
      createUser: jest.fn(() => {
        markFailed();
        return Promise.reject(queryError);
      }),
    };

    logged = [];

    new AuthRepositoryAdapter(
      failingUsersService as unknown as UsersService,
      jwtService,
      refreshTokenRepo as unknown as Repository<RefreshTokenEntity>,
      blacklistedTokenRepo as unknown as Repository<BlacklistedTokenEntity>,
      {} as unknown as Repository<UserEntity>,
    );

    await failedDone;
    await new Promise((resolve) => setTimeout(resolve, 25));

    const log = logged.join('\n');
    expect(log).toContain('Failed to setup admin user:');
    expect(log).not.toContain(sensitiveParam);
    expect(log).not.toContain(adminPassword);
  });

  it('signs out and does not log the refresh or access tokens on success or failure', async () => {
    const loginRes = await request(httpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    const loginBody = loginRes.body as LoginResponseBody;
    const { access_token: accessToken, refresh_token: refreshToken } =
      loginBody.tokens;
    const unknownRefresh = randomValue('unknown-logout-refresh');

    logged = [];

    await request(httpServer())
      .post('/auth/logout')
      .send({ refresh_token: refreshToken, access_token: accessToken })
      .expect(200)
      .expect({ message: 'Logout successful' });

    await request(httpServer())
      .post('/auth/logout')
      .send({ refresh_token: unknownRefresh, access_token: accessToken })
      .expect(404);

    const log = logged.join('\n');
    expect(log).not.toContain(refreshToken);
    expect(log).not.toContain(accessToken);
    expect(log).not.toContain(unknownRefresh);
  });

  it('does not log the Bearer token when token blacklist lookup fails', async () => {
    const bearerToken = randomValue('bearer');
    const queryError = Object.assign(new Error('database connection error'), {
      query: 'SELECT * FROM blacklisted_tokens WHERE token = $1',
      parameters: [bearerToken],
    });

    const guardBlacklistRepo = {
      findOne: jest.fn(() => Promise.reject(queryError)),
      delete: jest.fn(() => Promise.resolve({ affected: 0 })),
    };

    const guardModuleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: service },
        {
          provide: getRepositoryToken(BlacklistedTokenEntity),
          useValue: guardBlacklistRepo,
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();

    const guardApp = guardModuleRef.createNestApplication();
    await guardApp.init();
    logged = [];

    try {
      const guardServer = guardApp.getHttpServer() as Parameters<
        typeof request
      >[0];
      const res = await request(guardServer)
        .get('/auth/profile')
        .set('Authorization', `Bearer ${bearerToken}`);

      const log = logged.join('\n');
      expect(log).not.toContain(bearerToken);
      expect(res.status).toBe(503);
    } finally {
      await guardApp.close();
    }
  });
});
