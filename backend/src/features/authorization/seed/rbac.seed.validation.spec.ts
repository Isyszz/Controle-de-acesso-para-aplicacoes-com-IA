import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../../infrastructure/database/schema.js';
import { RBAC_GRANTS, RBAC_PERMISSIONS } from './rbac.data.js';
import { seedRbac } from './rbac.seed.js';
import {
  APPROVED_ROLE_IDS,
  approvedGrants,
  approvedPermissionId,
  createFakeExecutor,
  defaultRows,
  rowsWithExtraGrant,
  rowsWithExtraPermission,
  rowsWithExtraRole,
  rowsWithGrants,
} from './rbac.seed.test-utils.js';

describe('seedRbac — validação dos registros e da matriz RBAC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const additionalError = /associações adicionais.*matriz aprovada/;

  function rowsWithout(code: string, table: unknown) {
    const rows = defaultRows();
    rows.set(
      table,
      (rows.get(table) as unknown[]).filter(
        (row) => (row as { code: string }).code !== code,
      ),
    );
    return rows;
  }

  function rowsWithRoleChange(code: string, change: Record<string, unknown>) {
    const rows = defaultRows();
    rows.set(
      roles,
      (rows.get(roles) as Record<string, unknown>[]).map((row) =>
        (row as { code: string }).code === code ? { ...row, ...change } : row,
      ),
    );
    return rows;
  }

  function rowsWithPermissionChange(
    code: string,
    change: Record<string, unknown>,
  ) {
    const rows = defaultRows();
    rows.set(
      permissions,
      (rows.get(permissions) as Record<string, unknown>[]).map((row) =>
        (row as { code: string }).code === code ? { ...row, ...change } : row,
      ),
    );
    return rows;
  }

  function expectWholeTableValidation(
    fake: ReturnType<typeof createFakeExecutor>,
  ) {
    const validationCalls = fake.selects.filter(
      (call) => call.table === rolePermissions,
    );
    expect(validationCalls.length).toBeGreaterThan(0);
    expect(validationCalls.every((call) => call.conditions.length === 0)).toBe(
      true,
    );
  }

  it('interrompe se um papel referenciado não for encontrado e não cria concessões', async () => {
    const fake = createFakeExecutor({ rows: rowsWithout('employee', roles) });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/employee/);

    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('interrompe se uma permissão referenciada não for encontrada e não cria concessões', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithout('audit:read', permissions),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/audit:read/);

    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('não sobrescreve nome de papel preexistente incompatível', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithRoleChange('employee', { name: 'Nome divergente' }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/employee/);

    expect(fake.forbidden.update).not.toHaveBeenCalled();
    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('não sobrescreve descrição de permissão preexistente incompatível', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithPermissionChange('audit:read', {
        description: 'Descrição divergente',
      }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/audit:read/);

    expect(fake.forbidden.update).not.toHaveBeenCalled();
    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('interrompe se a hierarquia preexistente de manager for incompatível', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithRoleChange('manager', { inheritsFromRoleId: null }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/manager/);

    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('não produz concessões com IDs indefinidos quando uma referência está ausente', async () => {
    const rows = defaultRows();
    rows.set(
      permissions,
      (rows.get(permissions) as Record<string, unknown>[]).map((row, index) =>
        index === RBAC_PERMISSIONS.length - 1 ? { ...row, id: undefined } : row,
      ),
    );
    const fake = createFakeExecutor({ rows });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/audit:read/);

    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('usa os IDs recuperados independentemente da ordem das consultas', async () => {
    const rows = defaultRows();
    rows.set(roles, [...(rows.get(roles) as unknown[])].reverse());
    rows.set(permissions, [...(rows.get(permissions) as unknown[])].reverse());
    const fake = createFakeExecutor({ rows });

    await seedRbac(fake.executor);

    const roleIds = new Map([
      ['employee', 'role-employee'],
      ['manager', 'role-manager'],
      ['administrator', 'role-administrator'],
    ]);
    const permissionIds = new Map(
      RBAC_PERMISSIONS.map((permission, index) => [
        permission.code,
        `permission-${index + 1}`,
      ]),
    );
    const expected = Object.entries(RBAC_GRANTS).flatMap(
      ([roleCode, permissionCodes]) =>
        permissionCodes.map((permissionCode) => ({
          roleId: roleIds.get(roleCode),
          permissionId: permissionIds.get(permissionCode),
        })),
    );
    const persisted = fake.inserts
      .filter((call) => call.table === rolePermissions)
      .flatMap((call) => call.values);
    expect(persisted).toEqual(expected);
  });

  it('aceita exatamente as nove associações aprovadas', async () => {
    const fake = createFakeExecutor({ rows: rowsWithGrants(approvedGrants()) });

    await expect(seedRbac(fake.executor)).resolves.toBeUndefined();

    const grantsInsert = fake.inserts.find(
      (call) => call.table === rolePermissions,
    );
    expect(grantsInsert?.values).toEqual(approvedGrants());
    expectWholeTableValidation(fake);
  });

  it('permanece idempotente quando as nove associações já existem', async () => {
    const fake = createFakeExecutor({ rows: rowsWithGrants(approvedGrants()) });

    await seedRbac(fake.executor);
    await seedRbac(fake.executor);

    const grantCalls = fake.inserts.filter(
      (call) => call.table === rolePermissions,
    );
    expect(grantCalls).toHaveLength(2);
    expect(grantCalls.every((call) => call.conflict === 'nothing')).toBe(true);
    for (const call of grantCalls) {
      expect(call.values).toHaveLength(9);
      expect(
        new Set(call.values.map((value) => JSON.stringify(value))).size,
      ).toBe(9);
    }
    expectWholeTableValidation(fake);
  });

  it('detecta associação adicional envolvendo employee', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithExtraGrant({
        roleId: APPROVED_ROLE_IDS.employee,
        permissionId: approvedPermissionId('reports:read:administrative'),
      }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('detecta associação adicional envolvendo manager', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithExtraGrant({
        roleId: APPROVED_ROLE_IDS.manager,
        permissionId: approvedPermissionId('users:manage'),
      }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('detecta associação adicional envolvendo administrator', async () => {
    const fake = createFakeExecutor({
      rows: rowsWithExtraGrant({
        roleId: APPROVED_ROLE_IDS.administrator,
        permissionId: approvedPermissionId('sales:read:own'),
      }),
    });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('detecta associação envolvendo outro papel existente', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraRole() });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('detecta associação envolvendo permissão fora do conjunto aprovado', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraPermission() });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('propaga erro explícito quando há associação adicional', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraRole() });

    await expect(seedRbac(fake.executor)).rejects.toThrow(/Seed RBAC/);
    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);
  });

  it('não exclui, atualiza ou revoga diante da associação adicional', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraRole() });

    await expect(seedRbac(fake.executor)).rejects.toThrow(additionalError);

    expect(fake.forbidden.update).not.toHaveBeenCalled();
    expect(fake.forbidden.delete).not.toHaveBeenCalled();
    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      true,
    );
    expect(fake.inserts.some((call) => call.conflict === 'update')).toBe(false);
  });
});
