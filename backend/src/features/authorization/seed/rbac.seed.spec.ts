import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
} from '../../../infrastructure/database/schema.js';
import {
  RBAC_GRANTS,
  RBAC_HIERARCHY,
  RBAC_PERMISSIONS,
  RBAC_ROLES,
} from './rbac.data.js';
import { seedRbac } from './rbac.seed.js';
import { createFakeExecutor } from './rbac.seed.test-utils.js';

describe('seedRbac — persistência estrutural', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persiste os três papéis com os nomes aprovados', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    const roleInserts = fake.inserts.filter((call) => call.table === roles);
    const persisted = roleInserts.flatMap((call) => call.values);
    expect(persisted).toHaveLength(3);
    for (const role of RBAC_ROLES) {
      expect(persisted).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: role.code, name: role.name }),
        ]),
      );
    }
  });

  it('persiste as nove permissões reutilizando as descrições da Task 1', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    const persisted = fake.inserts
      .filter((call) => call.table === permissions)
      .flatMap((call) => call.values);
    expect(persisted).toEqual(
      RBAC_PERMISSIONS.map((permission) => ({
        code: permission.code,
        description: permission.description,
      })),
    );
  });

  it('persiste hierarquia de manager usando o ID recuperado de employee', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    const childCode = RBAC_ROLES.find(
      (role) => RBAC_HIERARCHY[role.code] !== null,
    )?.code;
    const child = fake.inserts
      .filter((call) => call.table === roles)
      .flatMap((call) => call.values)
      .find((value) => (value as { code?: string }).code === childCode) as
      { inheritsFromRoleId?: string } | undefined;
    expect(child?.inheritsFromRoleId).toBe('role-employee');
  });

  it('persiste as nove concessões usando os IDs recuperados do banco', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    const roleIds = new Map<string, string>(
      RBAC_ROLES.map((role, index) => [
        role.code,
        ['role-employee', 'role-manager', 'role-administrator'][index],
      ]),
    );
    const permissionIds = new Map(
      RBAC_PERMISSIONS.map((permission, index) => [
        permission.code,
        `permission-${index + 1}`,
      ]),
    );
    const expected = Object.entries(RBAC_GRANTS).flatMap(([roleCode, codes]) =>
      codes.map((permissionCode) => ({
        roleId: roleIds.get(roleCode),
        permissionId: permissionIds.get(permissionCode),
      })),
    );
    const persisted = fake.inserts
      .filter((call) => call.table === rolePermissions)
      .flatMap((call) => call.values);
    expect(persisted).toHaveLength(9);
    expect(persisted).toEqual(expected);
  });

  it('usa onConflictDoNothing em toda inserção e nunca onConflictDoUpdate', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    expect(fake.inserts.length).toBeGreaterThan(0);
    expect(fake.inserts.every((call) => call.conflict === 'nothing')).toBe(
      true,
    );
    expect(fake.inserts.some((call) => call.conflict === 'update')).toBe(false);
  });

  it('não modifica user_roles nem executa update/delete', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    expect(fake.inserts.some((call) => call.table === userRoles)).toBe(false);
    expect(fake.forbidden.update).not.toHaveBeenCalled();
    expect(fake.forbidden.delete).not.toHaveBeenCalled();
  });

  it('propaga erro de escrita e não avança para as concessões', async () => {
    const fake = createFakeExecutor({ failOnTable: permissions });

    await expect(seedRbac(fake.executor)).rejects.toThrow(
      'falha de escrita simulada',
    );

    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });
});
