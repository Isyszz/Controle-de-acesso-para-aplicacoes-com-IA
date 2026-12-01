import type {
  DbExecutor,
  DbTransaction,
} from '../../../infrastructure/database/index.js';

export const ROLE_DEFINITIONS = [
  { code: 'employee', name: 'Funcionário', parentCode: null },
  { code: 'manager', name: 'Gerente', parentCode: 'employee' },
  { code: 'administrator', name: 'Administrador', parentCode: null },
] as const;

export const PERMISSION_DEFINITIONS = [
  { code: 'sales:read:own', description: 'Consultar vendas do próprio escopo' },
  {
    code: 'sales:read:team',
    description: 'Consultar vendas da equipe autorizada',
  },
  {
    code: 'sales:read:unit',
    description: 'Consultar vendas da unidade autorizada',
  },
  {
    code: 'customers:read:scoped',
    description: 'Consultar clientes dentro do escopo permitido',
  },
  {
    code: 'reports:read:administrative',
    description: 'Consultar relatórios administrativos',
  },
  { code: 'users:read', description: 'Consultar usuários' },
  {
    code: 'users:manage',
    description: 'Criar, desativar ou atualizar usuários',
  },
  {
    code: 'roles:assign',
    description: 'Atribuir/remover papéis conforme regras administrativas',
  },
  {
    code: 'audit:read',
    description: 'Consultar eventos de auditoria (GET /admin/audit-events)',
  },
] as const;

export const GRANT_DEFINITIONS = [
  ['employee', 'sales:read:own'],
  ['employee', 'customers:read:scoped'],
  ['manager', 'sales:read:team'],
  ['manager', 'sales:read:unit'],
  ['administrator', 'reports:read:administrative'],
  ['administrator', 'users:read'],
  ['administrator', 'users:manage'],
  ['administrator', 'roles:assign'],
  ['administrator', 'audit:read'],
] as const;

export const APPROVED_CODES: string[] = [
  ...ROLE_DEFINITIONS.map((role) => role.code),
  ...PERMISSION_DEFINITIONS.map((permission) => permission.code),
];

export const APPROVED_ROLE_CODES: string[] = ROLE_DEFINITIONS.map(
  (role) => role.code,
);

export const APPROVED_PERMISSION_CODES: string[] = PERMISSION_DEFINITIONS.map(
  (permission) => permission.code,
);

export const EXPECTED_PAIR_KEYS = new Set(
  GRANT_DEFINITIONS.map(
    ([roleCode, permissionCode]) => `${roleCode}:${permissionCode}`,
  ),
);

export const SEED_ADDITIONAL_ASSOCIATION_ERROR =
  'Seed RBAC: associações adicionais em role_permissions incompatíveis com a matriz aprovada.';

export const CLEAN_GRANT_POLL_ATTEMPTS = 20;
export const CLEAN_GRANT_POLL_DELAY_MS = 25;

export type RoleState = {
  id: string;
  code: string;
  name: string;
  inheritsFromRoleId: string | null;
};

export type PermissionState = {
  id: string;
  code: string;
  description: string;
};

export type GrantState = {
  id: string;
  roleId: string;
  permissionId: string;
};

export type RbacState = {
  roles: RoleState[];
  permissions: PermissionState[];
  grants: GrantState[];
};

export type CreatedIds = {
  grantIds: string[];
  childRoleIds: string[];
  rootRoleIds: string[];
  permissionIds: string[];
};

export type UserRoleState = {
  id: string;
  userId: string;
  roleId: string;
  assignedBy: string | null;
  assignedAt: string;
};

export type GrantRef = {
  roleId: string;
  permissionId: string;
};

export type GrantPairState = GrantRef & {
  key: string;
};

export type SeedExecutor = Pick<DbExecutor, 'insert' | 'select'>;

export type ApprovedBaseline = {
  roleIds: Map<string, string>;
  permissionIds: Map<string, string>;
};

export type ScenarioSetupResult = {
  extra: GrantRef;
  assertPreserved?: (tx: DbTransaction) => Promise<void>;
};

export function emptyCreated(): CreatedIds {
  return {
    grantIds: [],
    childRoleIds: [],
    rootRoleIds: [],
    permissionIds: [],
  };
}

export function mergeCreated(target: CreatedIds, addition: CreatedIds): void {
  target.grantIds.push(...addition.grantIds);
  target.childRoleIds.push(...addition.childRoleIds);
  target.rootRoleIds.push(...addition.rootRoleIds);
  target.permissionIds.push(...addition.permissionIds);
}

export function requireMappedId(
  map: Map<string, string>,
  code: string,
): string {
  const id = map.get(code);
  if (!id) {
    throw new Error(`ID ausente no baseline aprovado: ${code}`);
  }
  return id;
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as Error & { cause?: unknown }).cause;
  return cause instanceof Error
    ? `${error.message} ${cause.message}`
    : error.message;
}
