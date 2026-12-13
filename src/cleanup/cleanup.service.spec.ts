import { CleanupService } from './cleanup.service';

describe('CleanupService.cleanupExpiredDataOptimized', () => {
  it('deletes expired interactions, then child interactions of expired links, then expired links inside one transaction', async () => {
    const executedSql: string[] = [];
    const manager = {
      query: jest.fn(async (sql: string) => {
        executedSql.push(sql.replace(/\s+/g, ' ').trim());
        return [[], 3];
      }),
    };

    const linkRepository = {
      manager: {
        transaction: jest.fn(async (cb: (m: typeof manager) => Promise<void>) =>
          cb(manager),
        ),
      },
    };
    const interactionRepository = {};

    const service = new CleanupService(
      linkRepository as any,
      interactionRepository as any,
    );

    await service.cleanupExpiredDataOptimized();

    expect(linkRepository.manager.transaction).toHaveBeenCalledTimes(1);
    expect(executedSql).toHaveLength(3);
    // 1. Expired interactions
    expect(executedSql[0]).toMatch(/^DELETE FROM interactions WHERE timestamp < \$1/i);
    // 2. Child interactions for expired links MUST run before deleting links
    expect(executedSql[1]).toMatch(/^DELETE FROM interactions WHERE link_id IN \(/i);
    // 3. Expired links
    expect(executedSql[2]).toMatch(/^DELETE FROM links WHERE created_at < \$1/i);
  });

  it('propagates DB errors so the transaction rolls back cleanly', async () => {
    const manager = {
      query: jest
        .fn()
        .mockResolvedValueOnce([[], 2])
        .mockRejectedValueOnce(new Error('db connection lost')),
    };

    const linkRepository = {
      manager: {
        transaction: jest.fn(async (cb: (m: typeof manager) => Promise<void>) =>
          cb(manager),
        ),
      },
    };

    const service = new CleanupService(linkRepository as any, {} as any);

    await expect(service.cleanupExpiredDataOptimized()).rejects.toThrow(
      'db connection lost',
    );
    // The 3rd query (DELETE FROM links) must never run after step 2 fails
    expect(manager.query).toHaveBeenCalledTimes(2);
  });
});
