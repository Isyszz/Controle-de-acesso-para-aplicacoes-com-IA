import { vi } from 'vitest';
import type { DbExecutor } from '../../../infrastructure/database/index.js';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../../infrastructure/database/schema.js';
import { RBAC_GRANTS, RBAC_PERMISSIONS, RBAC_ROLES } from './rbac.data.js';

export type InsertCall = {
  table: unknown;
  values: unknown[];
  conflict: 'none' | 'nothing' | 'update';
};

export type SelectCall = { table: unknown; conditions: unknown[] };

export type FakeQuery = Promise<unknown[]> & {
  from(table: unknown): FakeQuery;
  where(condition: unknown): FakeQuery;
};

export type FakeOptions = {
  rows?: Map<unknown, unknown[]>;
  failOnTable?: unknown;
};

export function defaultRows(): Map<unknown, unknown[]> {
  return new Map<unknown, unknown[]>([
    [
      roles,
      [
        {
          id: 'role-employee',
          code: 'employee',
          name: 'Funcionário',
          inheritsFromRoleId: null,
        },
        {
          id: 'role-manager',
          code: 'manager',
          name: 'Gerente',
          inheritsFromRoleId: 'role-employee',
        },
        {
          id: 'role-administrator',
          code: 'administrator',
          name: 'Administrador',
          inheritsFromRoleId: null,
        },
      ],
    ],
    [
      permissions,
      RBAC_PERMISSIONS.map((permission, index) => ({
        id: `permission-${index + 1}`,
        code: permission.code,
        description: permission.description,
      })),
    ],
    [rolePermissions, []],
  ]);
}

export function createFakeExecutor(options: FakeOptions = {}) {
  const inserts: InsertCall[] = [];
  const selects: SelectCall[] = [];
  const rows = options.rows ?? defaultRows();
  const forbidden = { update: vi.fn(), delete: vi.fn() };

  const executor = {
    ...forbidden,
    insert(table: unknown) {
      const call: InsertCall = { table, values: [], conflict: 'none' };
      inserts.push(call);
      return {
        values(input: unknown) {
          call.values = Array.isArray(input) ? [...input] : [input];
          return this;
        },
        async onConflictDoNothing() {
          call.conflict = 'nothing';
          if (options.failOnTable === table) {
            throw new Error('falha de escrita simulada');
          }
          return [];
        },
        async onConflictDoUpdate() {
          call.conflict = 'update';
          return [];
        },
      };
    },
    select() {
      const call: SelectCall = { table: null, conditions: [] };
      selects.push(call);
      const pendingRows = Promise.resolve().then(
        () => rows.get(call.table) ?? [],
      );
      const query: FakeQuery = Object.assign(pendingRows, {
        from(table: unknown) {
          call.table = table;
          return query;
        },
        where(condition: unknown) {
          call.conditions.push(condition);
          return query;
        },
      });
      return query;
    },
  };

  return {
    executor: executor as unknown as DbExecutor,
    inserts,
    selects,
    forbidden,
  };
}

export const APPROVED_ROLE_IDS = {
  employee: 'role-employee',
  manager: 'role-manager',
  administrator: 'role-administrator',
} as const;

export const APPROVED_PERMISSION_IDS = new Map(
  RBAC_PERMISSIONS.map((permission, index) => [
    permission.code,
    `permission-${index + 1}`,
  ]),
);

export function approvedPermissionId(
  code: (typeof RBAC_PERMISSIONS)[number]['code'],
): string {
  const id = APPROVED_PERMISSION_IDS.get(code);
  if (!id) {
    throw new Error(`ID de permissão ausente no double: ${code}`);
  }
  return id;
}

export function approvedGrants() {
  return RBAC_ROLES.flatMap((role) =>
    RBAC_GRANTS[role.code].map((permissionCode) => ({
      roleId: APPROVED_ROLE_IDS[role.code],
      permissionId: approvedPermissionId(permissionCode),
    })),
  );
}

export function rowsWithGrants(
  grants: Array<{ roleId: string; permissionId: string }>,
) {
  const rows = defaultRows();
  rows.set(rolePermissions, grants);
  return rows;
}

export function rowsWithExtraGrant(extra: {
  roleId: string;
  permissionId: string;
}) {
  return rowsWithGrants([...approvedGrants(), extra]);
}

export function rowsWithExtraRole() {
  const rows = rowsWithExtraGrant({
    roleId: 'role-extra',
    permissionId: approvedPermissionId('sales:read:own'),
  });
  rows.set(roles, [
    ...(rows.get(roles) as unknown[]),
    {
      id: 'role-extra',
      code: 'guest',
      name: 'Convidado',
      inheritsFromRoleId: null,
    },
  ]);
  return rows;
}

export function rowsWithExtraPermission() {
  const rows = rowsWithExtraGrant({
    roleId: APPROVED_ROLE_IDS.employee,
    permissionId: 'permission-extra',
  });
  rows.set(permissions, [
    ...(rows.get(permissions) as unknown[]),
    {
      id: 'permission-extra',
      code: 'extra:read',
      description: 'Permissão extra',
    },
  ]);
  return rows;
}
