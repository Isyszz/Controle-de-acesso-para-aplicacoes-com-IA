import { expect, it, vi } from 'vitest';
import { userRoles } from '../../../infrastructure/database/schema.js';
import { seedRbac } from './rbac.seed.js';
import {
  installSeedIntegrationHooks,
  integrationTests,
  readRbac,
  readUserRoles,
  withSeedTransaction,
} from './rbac.seed.db-helpers.js';
import {
  assertApprovedRbacState,
  assertNoApprovedDefinitions,
  createdBetween,
  sortState,
} from './rbac.seed.assertions.js';
import {
  GRANT_DEFINITIONS,
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
} from './rbac.seed.test-data.js';

integrationTests('seedRbac (idempotência - requer DATABASE_URL_TEST)', () => {
  const hooks = installSeedIntegrationHooks();

  it('é idempotente ao executar o seed duas vezes', async () => {
    const db = hooks.getDb();
    const rollbackSentinel = new Error('rollback forçado T2');

    await expect(
      withSeedTransaction(db, async (tx) => {
        await assertNoApprovedDefinitions(tx);

        const before = await readRbac(tx);
        expect(before.roles).toEqual([]);
        expect(before.permissions).toEqual([]);
        expect(before.grants).toEqual([]);

        const userRolesBefore = await readUserRoles(tx);
        const insertSpy = vi.spyOn(tx, 'insert');
        const updateSpy = vi.spyOn(tx, 'update');
        const deleteSpy = vi.spyOn(tx, 'delete');

        try {
          await seedRbac(tx);
          const first = await readRbac(tx);
          assertApprovedRbacState(first);

          const createdOnFirstRun = createdBetween(before, first);
          expect(createdOnFirstRun.rootRoleIds).toHaveLength(
            ROLE_DEFINITIONS.filter(
              (definition) => definition.parentCode === null,
            ).length,
          );
          expect(createdOnFirstRun.childRoleIds).toHaveLength(1);
          expect(createdOnFirstRun.permissionIds).toHaveLength(
            PERMISSION_DEFINITIONS.length,
          );
          expect(createdOnFirstRun.grantIds).toHaveLength(
            GRANT_DEFINITIONS.length,
          );

          await seedRbac(tx);
          const second = await readRbac(tx);
          expect(sortState(second)).toEqual(sortState(first));
          const createdOnSecondRun = createdBetween(first, second);
          expect(createdOnSecondRun.grantIds).toEqual([]);
          expect(createdOnSecondRun.childRoleIds).toEqual([]);
          expect(createdOnSecondRun.rootRoleIds).toEqual([]);
          expect(createdOnSecondRun.permissionIds).toEqual([]);

          expect(await readUserRoles(tx)).toEqual(userRolesBefore);
          expect(
            insertSpy.mock.calls.some(([table]) => table === userRoles),
          ).toBe(false);
          expect(
            updateSpy.mock.calls.some(([table]) => table === userRoles),
          ).toBe(false);
          expect(
            deleteSpy.mock.calls.some(([table]) => table === userRoles),
          ).toBe(false);
        } finally {
          insertSpy.mockRestore();
          updateSpy.mockRestore();
          deleteSpy.mockRestore();
        }

        throw rollbackSentinel;
      }),
    ).rejects.toBe(rollbackSentinel);
  });
});
