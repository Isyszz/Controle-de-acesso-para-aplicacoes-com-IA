import { inArray, sql } from 'drizzle-orm';
import { expect } from 'vitest';
import type {
  Db,
  DbTransaction,
} from '../../../infrastructure/database/index.js';
import { permissions, roles } from '../../../infrastructure/database/schema.js';
import { seedRbac } from './rbac.seed.js';
import {
  APPROVED_PERMISSION_CODES,
  APPROVED_ROLE_CODES,
  GRANT_DEFINITIONS,
  PERMISSION_DEFINITIONS,
  ROLE_DEFINITIONS,
  SEED_ADDITIONAL_ASSOCIATION_ERROR,
  errorMessage,
  type ApprovedBaseline,
  type CreatedIds,
  type RbacState,
  type ScenarioSetupResult,
} from './rbac.seed.test-data.js';
import {
  ensurePermission,
  ensureRole,
  readAllGrantPairs,
  unexpectedPairs,
  withSeedTransaction,
} from './rbac.seed.db-helpers.js';

export function sortState(state: RbacState): RbacState {
  return {
    roles: [...state.roles].sort((a, b) => a.id.localeCompare(b.id)),
    permissions: [...state.permissions].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
    grants: [...state.grants].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function createdBetween(
  before: RbacState,
  after: RbacState,
): CreatedIds {
  const previousRoleIds = new Set(before.roles.map((row) => row.id));
  const previousPermissionIds = new Set(
    before.permissions.map((row) => row.id),
  );
  const previousGrantIds = new Set(before.grants.map((row) => row.id));
  const newRoles = after.roles.filter((row) => !previousRoleIds.has(row.id));

  return {
    grantIds: after.grants
      .filter((row) => !previousGrantIds.has(row.id))
      .map((row) => row.id),
    childRoleIds: newRoles
      .filter((row) => row.inheritsFromRoleId !== null)
      .map((row) => row.id),
    rootRoleIds: newRoles
      .filter((row) => row.inheritsFromRoleId === null)
      .map((row) => row.id),
    permissionIds: after.permissions
      .filter((row) => !previousPermissionIds.has(row.id))
      .map((row) => row.id),
  };
}

export function assertApprovedRbacState(state: RbacState): void {
  expect(state.roles).toHaveLength(ROLE_DEFINITIONS.length);
  const roleByCode = new Map(state.roles.map((row) => [row.code, row]));
  for (const definition of ROLE_DEFINITIONS) {
    const row = roleByCode.get(definition.code);
    expect(row).toBeDefined();
    expect(row?.name).toBe(definition.name);
    expect(row?.inheritsFromRoleId).toBe(
      definition.parentCode === null
        ? null
        : roleByCode.get(definition.parentCode)?.id,
    );
  }

  expect(state.permissions).toHaveLength(PERMISSION_DEFINITIONS.length);
  const permissionByCode = new Map(
    state.permissions.map((row) => [row.code, row]),
  );
  for (const definition of PERMISSION_DEFINITIONS) {
    expect(permissionByCode.get(definition.code)?.description).toBe(
      definition.description,
    );
  }

  const roleCodeById = new Map(state.roles.map((row) => [row.id, row.code]));
  const permissionCodeById = new Map(
    state.permissions.map((row) => [row.id, row.code]),
  );
  const pairs = state.grants
    .map(
      (grant) =>
        `${roleCodeById.get(grant.roleId)}:${permissionCodeById.get(grant.permissionId)}`,
    )
    .sort();
  expect(pairs).toEqual(
    GRANT_DEFINITIONS.map(
      ([roleCode, permissionCode]) => `${roleCode}:${permissionCode}`,
    ).sort(),
  );
  expect(new Set(pairs).size).toBe(GRANT_DEFINITIONS.length);
}

export async function assertNoApprovedDefinitions(
  tx: DbTransaction,
): Promise<void> {
  const roleRows = await tx
    .select({ id: roles.id, code: roles.code })
    .from(roles)
    .where(inArray(roles.code, [...APPROVED_ROLE_CODES]));
  if (roleRows.length > 0) {
    throw new Error(
      `Pré-condição T2: papel aprovado "${roleRows[0].code}" já existe (id=${roleRows[0].id}). Nenhum dado preexistente foi removido.`,
    );
  }

  const permissionRows = await tx
    .select({ id: permissions.id, code: permissions.code })
    .from(permissions)
    .where(inArray(permissions.code, [...APPROVED_PERMISSION_CODES]));
  if (permissionRows.length > 0) {
    throw new Error(
      `Pré-condição T2: permissão aprovada "${permissionRows[0].code}" já existe (id=${permissionRows[0].id}). Nenhum dado preexistente foi removido.`,
    );
  }

  const pairs = await readAllGrantPairs(tx);
  if (pairs.length > 0) {
    throw new Error(
      `Pré-condição T2: role_permissions já possui ${pairs.length} associação(ões): ${pairs.map((pair) => pair.key).join(', ')}. Nenhum dado preexistente foi removido.`,
    );
  }
}

export async function assertApprovedDefinitions(
  tx: DbTransaction,
): Promise<void> {
  const roleRows = await tx
    .select({
      id: roles.id,
      code: roles.code,
      name: roles.name,
      inheritsFromRoleId: roles.inheritsFromRoleId,
    })
    .from(roles);
  const roleByCode = new Map(roleRows.map((row) => [row.code, row]));

  for (const definition of ROLE_DEFINITIONS) {
    const row = roleByCode.get(definition.code);
    if (!row || row.name !== definition.name) {
      throw new Error(
        `Pré-condição T3: papel aprovado "${definition.code}" está ausente ou com nome divergente.`,
      );
    }
    const expectedParentId =
      definition.parentCode === null
        ? null
        : roleByCode.get(definition.parentCode)?.id;
    if (expectedParentId === undefined) {
      throw new Error(
        `Pré-condição T3: papel pai de "${definition.code}" não pôde ser identificado.`,
      );
    }
    if (row.inheritsFromRoleId !== expectedParentId) {
      throw new Error(
        `Pré-condição T3: hierarquia divergente para "${definition.code}".`,
      );
    }
  }

  const permissionRows = await tx
    .select({ code: permissions.code, description: permissions.description })
    .from(permissions);
  const permissionByCode = new Map(
    permissionRows.map((row) => [row.code, row]),
  );

  for (const definition of PERMISSION_DEFINITIONS) {
    const row = permissionByCode.get(definition.code);
    if (!row || row.description !== definition.description) {
      throw new Error(
        `Pré-condição T3: permissão aprovada "${definition.code}" está ausente ou com descrição divergente.`,
      );
    }
  }
}

export async function ensureApprovedBaseline(
  tx: DbTransaction,
): Promise<ApprovedBaseline> {
  const roleIds = new Map<string, string>();
  for (const definition of ROLE_DEFINITIONS) {
    const parentId =
      definition.parentCode === null
        ? null
        : roleIds.get(definition.parentCode);
    if (parentId === undefined && definition.parentCode !== null) {
      throw new Error(
        `Pré-condição T3: papel pai de "${definition.code}" não pôde ser identificado.`,
      );
    }
    roleIds.set(
      definition.code,
      await ensureRole(tx, definition.code, definition.name, parentId ?? null),
    );
  }

  const permissionIds = new Map<string, string>();
  for (const definition of PERMISSION_DEFINITIONS) {
    permissionIds.set(
      definition.code,
      await ensurePermission(tx, definition.code, definition.description),
    );
  }

  await assertApprovedDefinitions(tx);
  return { roleIds, permissionIds };
}

export async function expectConstraintError(
  run: () => PromiseLike<unknown>,
  constraint: string,
): Promise<void> {
  try {
    await run();
    throw new Error('A inserção deveria ter falhado');
  } catch (error) {
    expect(errorMessage(error)).toContain(constraint);
  }
}

export async function expectAdditionalAssociationRejection(
  db: Db,
  label: string,
  setup: (
    tx: DbTransaction,
    baseline: ApprovedBaseline,
  ) => Promise<ScenarioSetupResult>,
): Promise<void> {
  const rollbackSentinel = new Error(`rollback forçado T3-${label}`);

  await expect(
    withSeedTransaction(db, async (tx, snapshot) => {
      expect(unexpectedPairs(snapshot)).toEqual([]);

      const baseline = await ensureApprovedBaseline(tx);
      const { extra, assertPreserved } = await setup(tx, baseline);

      const pairsBeforeSeed = await readAllGrantPairs(tx);
      const extras = unexpectedPairs(pairsBeforeSeed);
      expect(extras).toHaveLength(1);
      expect(extras[0]?.roleId).toBe(extra.roleId);
      expect(extras[0]?.permissionId).toBe(extra.permissionId);

      await tx.execute(sql`SAVEPOINT seed_call`);
      let thrown: unknown;
      try {
        await seedRbac(tx);
      } catch (error) {
        thrown = error;
      }

      expect(errorMessage(thrown)).toBe(SEED_ADDITIONAL_ASSOCIATION_ERROR);

      await tx.execute(sql`ROLLBACK TO SAVEPOINT seed_call`);

      const pairsAfterRollback = await readAllGrantPairs(tx);
      expect(pairsAfterRollback).toEqual(pairsBeforeSeed);
      expect(
        pairsAfterRollback.some(
          (pair) =>
            pair.roleId === extra.roleId &&
            pair.permissionId === extra.permissionId,
        ),
      ).toBe(true);
      if (assertPreserved) {
        await assertPreserved(tx);
      }

      throw rollbackSentinel;
    }),
  ).rejects.toBe(rollbackSentinel);
}
