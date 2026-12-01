import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
} from '../../../infrastructure/database/schema.js';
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
  expectConstraintError,
} from './rbac.seed.assertions.js';

integrationTests('seedRbac (integração - requer DATABASE_URL_TEST)', () => {
  const hooks = installSeedIntegrationHooks();

  it('persiste exatamente papéis, permissões e grants aprovados', async () => {
    const db = hooks.getDb();
    const rollbackSentinel = new Error('rollback forçado T1');

    await expect(
      withSeedTransaction(db, async (tx) => {
        const userRolesBefore = await readUserRoles(tx);
        const insertSpy = vi.spyOn(tx, 'insert');
        const updateSpy = vi.spyOn(tx, 'update');
        const deleteSpy = vi.spyOn(tx, 'delete');

        try {
          await seedRbac(tx);
          assertApprovedRbacState(await readRbac(tx));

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

  it('respeita FKs, unicidade e onConflictDoNothing da migration aplicada', async () => {
    const db = hooks.getDb();
    const created = hooks.getCreated();
    const roleCode = `it-rbac-fk-role-${randomUUID()}`;
    const permissionCode = `it-rbac-fk-perm-${randomUUID()}`;
    const [role] = await db
      .insert(roles)
      .values({ code: roleCode, name: 'Papel FK de teste' })
      .returning({ id: roles.id });
    created.rootRoleIds.push(role.id);
    const [permission] = await db
      .insert(permissions)
      .values({
        code: permissionCode,
        description: 'Permissão FK de teste',
      })
      .returning({ id: permissions.id });
    created.permissionIds.push(permission.id);
    const [grant] = await db
      .insert(rolePermissions)
      .values({ roleId: role.id, permissionId: permission.id })
      .returning({ id: rolePermissions.id });
    created.grantIds.push(grant.id);

    await expectConstraintError(
      () =>
        db.insert(rolePermissions).values({
          roleId: randomUUID(),
          permissionId: permission.id,
        }),
      'role_permissions_role_id_roles_id_fk',
    );
    await expectConstraintError(
      () =>
        db.insert(rolePermissions).values({
          roleId: role.id,
          permissionId: randomUUID(),
        }),
      'role_permissions_permission_id_permissions_id_fk',
    );
    await expectConstraintError(
      () =>
        db.insert(rolePermissions).values({
          roleId: role.id,
          permissionId: permission.id,
        }),
      'role_permissions_role_id_permission_id_unique',
    );

    await db
      .insert(rolePermissions)
      .values({ roleId: role.id, permissionId: permission.id })
      .onConflictDoNothing();

    const after = await readRbac(db, [roleCode, permissionCode]);
    expect(
      after.grants.filter(
        (row) => row.roleId === role.id && row.permissionId === permission.id,
      ),
    ).toHaveLength(1);
  });
});
