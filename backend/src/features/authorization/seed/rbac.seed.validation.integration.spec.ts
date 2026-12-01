import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { permissions, roles } from '../../../infrastructure/database/schema.js';
import {
  installSeedIntegrationHooks,
  integrationTests,
  insertGrant,
} from './rbac.seed.db-helpers.js';
import { expectAdditionalAssociationRejection } from './rbac.seed.assertions.js';
import { requireMappedId } from './rbac.seed.test-data.js';

integrationTests(
  'seedRbac (associações adicionais - requer DATABASE_URL_TEST)',
  () => {
    const hooks = installSeedIntegrationHooks();

    it('rejeita associação adicional entre papel e permissão aprovados e não persiste a tentativa', async () => {
      const db = hooks.getDb();

      await expectAdditionalAssociationRejection(
        db,
        'employee-reports',
        async (tx, baseline) => {
          const extra = await insertGrant(
            tx,
            requireMappedId(baseline.roleIds, 'employee'),
            requireMappedId(
              baseline.permissionIds,
              'reports:read:administrative',
            ),
          );
          return { extra };
        },
      );
    });

    it('rejeita associação envolvendo papel fora da matriz sem removê-lo', async () => {
      const db = hooks.getDb();
      const extraRoleCode = `it-rbac-role-${randomUUID()}`;

      await expectAdditionalAssociationRejection(
        db,
        'extra-role',
        async (tx, baseline) => {
          const [extraRole] = await tx
            .insert(roles)
            .values({ code: extraRoleCode, name: 'Papel extra de teste' })
            .returning({ id: roles.id });
          const extra = await insertGrant(
            tx,
            extraRole.id,
            requireMappedId(baseline.permissionIds, 'sales:read:own'),
          );
          return {
            extra,
            assertPreserved: async (assertTx) => {
              const rows = await assertTx
                .select({ id: roles.id })
                .from(roles)
                .where(eq(roles.code, extraRoleCode));
              expect(rows).toHaveLength(1);
            },
          };
        },
      );
    });

    it('rejeita associação envolvendo permissão fora da matriz sem removê-la', async () => {
      const db = hooks.getDb();
      const extraPermissionCode = `it-rbac-perm-${randomUUID()}`;

      await expectAdditionalAssociationRejection(
        db,
        'extra-permission',
        async (tx, baseline) => {
          const [extraPermission] = await tx
            .insert(permissions)
            .values({
              code: extraPermissionCode,
              description: 'Permissão extra de teste',
            })
            .returning({ id: permissions.id });
          const extra = await insertGrant(
            tx,
            requireMappedId(baseline.roleIds, 'employee'),
            extraPermission.id,
          );
          return {
            extra,
            assertPreserved: async (assertTx) => {
              const rows = await assertTx
                .select({ id: permissions.id })
                .from(permissions)
                .where(eq(permissions.code, extraPermissionCode));
              expect(rows).toHaveLength(1);
            },
          };
        },
      );
    });
  },
);
