import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UserRepositoryAdapter } from './users.repository.adapter';

describe('Users deleteUser reliability', () => {
  let userRepo: {
    findOne: jest.Mock;
    remove: jest.Mock;
  };
  let adapter: UserRepositoryAdapter;
  let service: UsersService;
  let controller: UsersController;

  beforeEach(() => {
    userRepo = {
      findOne: jest.fn(),
      remove: jest.fn(),
    };
    adapter = new UserRepositoryAdapter(userRepo as any);
    service = new UsersService(adapter);
    controller = new UsersController(service);
  });

  it('rejects empty body or missing email with 400 before calling findOne', async () => {
    const req = { user: { userId: 1 } };

    await expect(controller.deleteUser(req, {} as any)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      controller.deleteUser(req, { email: '   ' }),
    ).rejects.toThrow(BadRequestException);
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated request with 401 and non-owner non-admin with 403', async () => {
    await expect(
      controller.deleteUser({}, { email: 'victim@example.test' }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      controller.deleteUser(
        { user: { userId: 2, email: 'other@example.test', role: 'user' } },
        { email: 'victim@example.test' },
      ),
    ).rejects.toThrow(ForbiddenException);

    // req.user without email or admin role must also be refused (no undefined === undefined bypass)
    await expect(
      controller.deleteUser(
        { user: { userId: 2 } },
        { email: 'victim@example.test' },
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(userRepo.findOne).not.toHaveBeenCalled();
  });

  it('awaits deletion and throws 404 when user does not exist', async () => {
    userRepo.findOne.mockResolvedValue(null);

    await expect(
      controller.deleteUser(
        { user: { email: 'missing@example.test', role: 'admin' } },
        { email: 'missing@example.test' },
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 409 ConflictException on PostgreSQL FK violation instead of crashing process', async () => {
    const existing = { id: 1, email: 'owner@example.test' };
    userRepo.findOne.mockResolvedValue(existing);
    userRepo.remove.mockRejectedValue(
      Object.assign(
        new Error(
          'update or delete on table "users" violates foreign key constraint "FK_projects_user"',
        ),
        { code: '23503' },
      ),
    );

    await expect(
      controller.deleteUser(
        { user: { email: 'owner@example.test', role: 'admin' } },
        { email: 'owner@example.test' },
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('deletes user cleanly when authorized and returns confirmation message', async () => {
    const existing = { id: 5, email: 'self@example.test' };
    userRepo.findOne.mockResolvedValue(existing);
    userRepo.remove.mockResolvedValue(existing);

    const res = await controller.deleteUser(
      { user: { email: 'self@example.test', role: 'user' } },
      { email: 'self@example.test' },
    );

    expect(res).toBe('User with email self@example.test deleted');
    expect(userRepo.findOne).toHaveBeenCalledWith({
      where: { email: 'self@example.test' },
    });
    expect(userRepo.remove).toHaveBeenCalledWith(existing);
  });

  it('guards empty email directly in UserRepositoryAdapter.deleteUser', async () => {
    await expect(adapter.deleteUser('')).rejects.toThrow(BadRequestException);
    await expect(adapter.deleteUser(undefined as any)).rejects.toThrow(
      BadRequestException,
    );
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });
});
