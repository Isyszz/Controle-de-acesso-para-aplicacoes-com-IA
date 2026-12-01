import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe } from 'vitest';
import { validateDatabaseUrlTest } from '../../auth/test-helpers/test-db-guard.js';
import {
  getDb as connectDb,
  resetDb,
  type Db,
  type DbExecutor,
  type DbTransaction,
} from '../../../infrastructure/database/index.js';
import {
  permissions,
  rolePermissions,
  roles,
  userRoles,
} from '../../../infrastructure/database/schema.js';
import {
  APPROVED_CODES,
  CLEAN_GRANT_POLL_ATTEMPTS,
  CLEAN_GRANT_POLL_DELAY_MS,
  EXPECTED_PAIR_KEYS,
  emptyCreated,
  type CreatedIds,
  type GrantPairState,
  type GrantRef,
  type RbacState,
  type SeedExecutor,
  type UserRoleState,
} from './rbac.seed.test-data.js';

const dbUrl = process.env.DATABASE_URL_TEST;

export function integrationTests(name: string, fn: () => void): void {
  if (dbUrl) {
    describe(name, fn);
  } else {
    describe.skip(name, fn);
  }
}

export function installSeedIntegrationHooks() {
  let db: Db;
  let created: CreatedIds;

  beforeAll(async () => {
    validateDatabaseUrlTest();
    resetDb();
    db = connectDb(dbUrl);
    try {
      await db.select({ id: roles.id }).from(roles).limit(1);
    } catch {
      throw new Error('Banco de teste indisponível ou sem schema aplicado.');
    }
  });

  beforeEach(() => {
    created = emptyCreated();
  });

  afterEach(async () => {
    await cleanupCreated(db, created);
  });

  afterAll(() => {
    resetDb();
  });

  return {
    getDb: () => db,
    getCreated: () => created,
  };
}

export async function readRbac(
  executor: DbExecutor,
  codes: readonly string[] = APPROVED_CODES,
): Promise<RbacState> {
  const roleRows = (
    await executor
      .select({
        id: roles.id,
        code: roles.code,
        name: roles.name,
        inheritsFromRoleId: roles.inheritsFromRoleId,
      })
      .from(roles)
  ).filter((row) => codes.includes(row.code));

  const permissionRows = (
    await executor
      .select({
        id: permissions.id,
        code: permissions.code,
        description: permissions.description,
      })
      .from(permissions)
  ).filter((row) => codes.includes(row.code));

  const roleIds = new Set(roleRows.map((row) => row.id));
  const permissionIds = new Set(permissionRows.map((row) => row.id));
  const grantRows = (
    await executor
      .select({
        id: rolePermissions.id,
        roleId: rolePermissions.roleId,
        permissionId: rolePermissions.permissionId,
      })
      .from(rolePermissions)
  ).filter(
    (row) => roleIds.has(row.roleId) && permissionIds.has(row.permissionId),
  );

  return {
    roles: roleRows,
    permissions: permissionRows,
    grants: grantRows,
  };
}

export async function readUserRoles(
  executor: DbExecutor,
): Promise<UserRoleState[]> {
  const rows = await executor
    .select({
      id: userRoles.id,
      userId: userRoles.userId,
      roleId: userRoles.roleId,
      assignedBy: userRoles.assignedBy,
      assignedAt: userRoles.assignedAt,
    })
    .from(userRoles);

  return rows
    .map((row) => ({
      ...row,
      assignedAt: row.assignedAt.toISOString(),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export async function readAllGrantPairs(
  executor: DbExecutor,
): Promise<GrantPairState[]> {
  const roleRows = await executor
    .select({ id: roles.id, code: roles.code })
    .from(roles);
  const permissionRows = await executor
    .select({ id: permissions.id, code: permissions.code })
    .from(permissions);
  const grantRows = await executor
    .select({
      roleId: rolePermissions.roleId,
      permissionId: rolePermissions.permissionId,
    })
    .from(rolePermissions);

  const roleCodeById = new Map(roleRows.map((row) => [row.id, row.code]));
  const permissionCodeById = new Map(
    permissionRows.map((row) => [row.id, row.code]),
  );

  return grantRows.map((grant) => ({
    roleId: grant.roleId,
    permissionId: grant.permissionId,
    key: `${roleCodeById.get(grant.roleId) ?? grant.roleId}:${permissionCodeById.get(grant.permissionId) ?? grant.permissionId}`,
  }));
}

export function unexpectedPairs(pairs: GrantPairState[]): GrantPairState[] {
  return pairs.filter((pair) => !EXPECTED_PAIR_KEYS.has(pair.key));
}

export async function waitForCleanGrantTable(db: Db): Promise<void> {
  for (let attempt = 1; attempt <= CLEAN_GRANT_POLL_ATTEMPTS; attempt++) {
    const extras = unexpectedPairs(await readAllGrantPairs(db));
    if (extras.length === 0) {
      return;
    }
    if (attempt === CLEAN_GRANT_POLL_ATTEMPTS) {
      throw new Error(
        `Pré-condição: role_permissions ainda possui ${extras.length} associação(ões) adicional(is) antes da transação: ${extras.map((pair) => pair.key).join(', ')}.`,
      );
    }
    await new Promise((resolve) =>
      setTimeout(resolve, CLEAN_GRANT_POLL_DELAY_MS),
    );
  }
}

export async function withSeedTransaction<T>(
  db: Db,
  callback: (tx: DbTransaction, snapshot: GrantPairState[]) => Promise<T>,
): Promise<T> {
  await waitForCleanGrantTable(db);

  return db.transaction(
    async (tx) => {
      // SET LOCAL não congela o snapshot: ele é establecido no primeiro SELECT.
      await tx.execute(sql`SET LOCAL lock_timeout = '2000ms'`);

      // Lock antes de qualquer SELECT ou modificação de dados.
      await tx.execute(
        sql`LOCK TABLE role_permissions IN SHARE ROW EXCLUSIVE MODE`,
      );

      const snapshot = await readAllGrantPairs(tx);
      const extras = unexpectedPairs(snapshot);
      if (extras.length > 0) {
        throw new Error(
          `Pré-condição: role_permissions possui ${extras.length} associação(ões) adicional(is) no snapshot: ${extras.map((pair) => pair.key).join(', ')}.`,
        );
      }

      return callback(tx, snapshot);
    },
    { isolationLevel: 'repeatable read' },
  );
}

export async function cleanupCreated(db: Db, ids: CreatedIds): Promise<void> {
  if (ids.grantIds.length > 0) {
    await db
      .delete(rolePermissions)
      .where(inArray(rolePermissions.id, ids.grantIds));
  }
  if (ids.childRoleIds.length > 0) {
    await db.delete(roles).where(inArray(roles.id, ids.childRoleIds));
  }
  if (ids.rootRoleIds.length > 0) {
    await db.delete(roles).where(inArray(roles.id, ids.rootRoleIds));
  }
  if (ids.permissionIds.length > 0) {
    await db
      .delete(permissions)
      .where(inArray(permissions.id, ids.permissionIds));
  }
}

export async function ensureRole(
  executor: SeedExecutor,
  code: string,
  name: string,
  inheritsFromRoleId: string | null = null,
): Promise<string> {
  const [inserted] = await executor
    .insert(roles)
    .values({ code, name, inheritsFromRoleId })
    .onConflictDoNothing()
    .returning({ id: roles.id });

  if (inserted) {
    return inserted.id;
  }

  const [existing] = await executor
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.code, code))
    .limit(1);
  if (!existing) {
    throw new Error('Pré-condição: papel aprovado não pôde ser garantido.');
  }
  return existing.id;
}

export async function ensurePermission(
  executor: SeedExecutor,
  code: string,
  description: string,
): Promise<string> {
  const [inserted] = await executor
    .insert(permissions)
    .values({ code, description })
    .onConflictDoNothing()
    .returning({ id: permissions.id });

  if (inserted) {
    return inserted.id;
  }

  const [existing] = await executor
    .select({ id: permissions.id })
    .from(permissions)
    .where(eq(permissions.code, code))
    .limit(1);
  if (!existing) {
    throw new Error('Pré-condição: permissão aprovada não pôde ser garantida.');
  }
  return existing.id;
}

export async function insertGrant(
  executor: SeedExecutor,
  roleId: string,
  permissionId: string,
): Promise<GrantRef> {
  const [grant] = await executor
    .insert(rolePermissions)
    .values({ roleId, permissionId })
    .returning({
      roleId: rolePermissions.roleId,
      permissionId: rolePermissions.permissionId,
    });
  return grant;
}
