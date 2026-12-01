import { inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../../infrastructure/database/index.js';
import { getDb } from '../../../infrastructure/database/index.js';
import {
  permissions,
  rolePermissions,
  roles,
} from '../../../infrastructure/database/schema.js';
import {
  RBAC_GRANTS,
  RBAC_HIERARCHY,
  RBAC_PERMISSIONS,
  RBAC_ROLES,
} from './rbac.data.js';

type RoleRow = {
  id: string;
  code: string;
  name: string;
  inheritsFromRoleId: string | null;
};

type PermissionRow = {
  id: string;
  code: string;
  description: string;
};

type RolePermissionPair = {
  roleId: string;
  permissionId: string;
};

const ROLE_CODES = RBAC_ROLES.map((role) => role.code);
const PERMISSION_CODES = RBAC_PERMISSIONS.map((permission) => permission.code);

function seedError(message: string): Error {
  return new Error(`Seed RBAC: ${message}`);
}

function requireId(code: string, row: { id?: string } | undefined): string {
  if (!row?.id) {
    throw seedError(`registro "${code}" não encontrado após a inserção.`);
  }
  return row.id;
}

function pairKey({ roleId, permissionId }: RolePermissionPair): string {
  return `${roleId}:${permissionId}`;
}

async function loadRoles(
  executor: DbExecutor,
  codes: readonly string[],
): Promise<Map<string, RoleRow>> {
  const rows = (await executor
    .select()
    .from(roles)
    .where(inArray(roles.code, [...codes]))) as RoleRow[];
  return new Map(rows.map((row) => [row.code, row]));
}

async function loadPermissions(
  executor: DbExecutor,
  codes: readonly string[],
): Promise<Map<string, PermissionRow>> {
  const rows = (await executor
    .select()
    .from(permissions)
    .where(inArray(permissions.code, [...codes]))) as PermissionRow[];
  return new Map(rows.map((row) => [row.code, row]));
}

async function persistRbac(executor: DbExecutor): Promise<void> {
  const rootRoles = RBAC_ROLES.filter(
    (role) => RBAC_HIERARCHY[role.code] === null,
  );

  await executor
    .insert(roles)
    .values(rootRoles.map(({ code, name }) => ({ code, name })))
    .onConflictDoNothing();

  const rootRows = await loadRoles(
    executor,
    rootRoles.map(({ code }) => code),
  );

  for (const role of RBAC_ROLES) {
    const parentCode = RBAC_HIERARCHY[role.code];
    if (parentCode === null) {
      continue;
    }

    const parentId = requireId(parentCode, rootRows.get(parentCode));
    await executor
      .insert(roles)
      .values({
        code: role.code,
        name: role.name,
        inheritsFromRoleId: parentId,
      })
      .onConflictDoNothing();
  }

  await executor
    .insert(permissions)
    .values(
      RBAC_PERMISSIONS.map(({ code, description }) => ({
        code,
        description,
      })),
    )
    .onConflictDoNothing();

  const roleRows = await loadRoles(executor, ROLE_CODES);
  const permissionRows = await loadPermissions(executor, PERMISSION_CODES);

  for (const role of RBAC_ROLES) {
    const row = roleRows.get(role.code);
    if (!row) {
      throw seedError(`papel "${role.code}" não encontrado após a inserção.`);
    }
    if (row.name !== role.name) {
      throw seedError(
        `nome do papel "${role.code}" incompatível com a definição aprovada.`,
      );
    }

    const parentCode = RBAC_HIERARCHY[role.code];
    const expectedParentId =
      parentCode === null
        ? null
        : requireId(parentCode, roleRows.get(parentCode));

    if (row.inheritsFromRoleId !== expectedParentId) {
      throw seedError(
        `hierarquia do papel "${role.code}" incompatível com a definição aprovada.`,
      );
    }
  }

  for (const permission of RBAC_PERMISSIONS) {
    const row = permissionRows.get(permission.code);
    if (!row) {
      throw seedError(
        `permissão "${permission.code}" não encontrada após a inserção.`,
      );
    }
    if (row.description !== permission.description) {
      throw seedError(
        `descrição da permissão "${permission.code}" incompatível com a definição aprovada.`,
      );
    }
    requireId(permission.code, row);
  }

  const grants = Object.entries(RBAC_GRANTS).flatMap(
    ([roleCode, permissionCodes]) => {
      const roleId = requireId(roleCode, roleRows.get(roleCode));
      return permissionCodes.map((permissionCode) => ({
        roleId,
        permissionId: requireId(
          permissionCode,
          permissionRows.get(permissionCode),
        ),
      }));
    },
  );

  await executor.insert(rolePermissions).values(grants).onConflictDoNothing();

  const persistedPairs = (await executor.select().from(rolePermissions)).map(
    ({ roleId, permissionId }) => ({ roleId, permissionId }),
  );
  const expectedPairs = new Set(grants.map(pairKey));
  const hasAdditionalPair = persistedPairs.some(
    (pair) => !expectedPairs.has(pairKey(pair)),
  );

  if (hasAdditionalPair) {
    throw seedError(
      'associações adicionais em role_permissions incompatíveis com a matriz aprovada.',
    );
  }
}

export async function seedRbac(executor?: DbExecutor): Promise<void> {
  if (executor) {
    await persistRbac(executor);
    return;
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    await persistRbac(tx);
  });
}
