import { expect, it, vi } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../../infrastructure/database/schema.js';
import { seedRbac } from './rbac.seed.js';
import {
  installSeedIntegrationHooks,
  integrationTests,
  readRbac,
  withSeedTransaction,
} from './rbac.seed.db-helpers.js';
import { createdBetween } from './rbac.seed.assertions.js';
import { emptyCreated, mergeCreated } from './rbac.seed.test-data.js';

integrationTests('seedRbac (rollback - requer DATABASE_URL_TEST)', () => {
  const hooks = installSeedIntegrationHooks();

  it('não direciona escritas a tabelas protegidas e reverte a transação', async () => {
    const db = hooks.getDb();
    const rollbackSentinel = new Error('rollback forçado T5');
    const captured = emptyCreated();
    let insertedTables: unknown[] = [];
    let updateCalls = 0;
    let deleteCalls = 0;

    let thrown: unknown;
    try {
      await withSeedTransaction(db, async (tx) => {
        const before = await readRbac(tx);
        const insertSpy = vi.spyOn(tx, 'insert');
        const updateSpy = vi.spyOn(tx, 'update');
        const deleteSpy = vi.spyOn(tx, 'delete');

        try {
          await seedRbac(tx);
          const after = await readRbac(tx);
          mergeCreated(captured, createdBetween(before, after));

          insertedTables = insertSpy.mock.calls.map(([table]) => table);
          updateCalls = updateSpy.mock.calls.length;
          deleteCalls = deleteSpy.mock.calls.length;

          const observed = new Set(insertedTables);
          expect(observed.has(roles)).toBe(true);
          expect(observed.has(permissions)).toBe(true);
          expect(observed.has(rolePermissions)).toBe(true);
          expect(observed.size).toBe(3);
          expect(updateCalls).toBe(0);
          expect(deleteCalls).toBe(0);
          expect(
            captured.grantIds.length +
              captured.childRoleIds.length +
              captured.rootRoleIds.length +
              captured.permissionIds.length,
          ).toBeGreaterThan(0);
        } finally {
          insertSpy.mockRestore();
          updateSpy.mockRestore();
          deleteSpy.mockRestore();
        }

        throw rollbackSentinel;
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(rollbackSentinel);

    const afterRollback = await readRbac(db);
    const capturedIds = new Set<string>([
      ...captured.grantIds,
      ...captured.childRoleIds,
      ...captured.rootRoleIds,
      ...captured.permissionIds,
    ]);
    expect(
      afterRollback.roles.filter((row) => capturedIds.has(row.id)),
    ).toEqual([]);
    expect(
      afterRollback.permissions.filter((row) => capturedIds.has(row.id)),
    ).toEqual([]);
    expect(
      afterRollback.grants.filter((row) => capturedIds.has(row.id)),
    ).toEqual([]);
  });
});
