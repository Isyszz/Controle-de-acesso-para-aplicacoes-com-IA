export const RBAC_ROLES = [
  { code: 'employee', name: 'Funcionário' },
  { code: 'manager', name: 'Gerente' },
  { code: 'administrator', name: 'Administrador' },
] as const;

export const RBAC_PERMISSIONS = [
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

export const RBAC_HIERARCHY = {
  employee: null,
  manager: 'employee',
  administrator: null,
} as const;

export const RBAC_GRANTS = {
  employee: ['sales:read:own', 'customers:read:scoped'],
  manager: ['sales:read:team', 'sales:read:unit'],
  administrator: [
    'reports:read:administrative',
    'users:read',
    'users:manage',
    'roles:assign',
    'audit:read',
  ],
} as const;

export type RoleCode = (typeof RBAC_ROLES)[number]['code'];
export type PermissionCode = (typeof RBAC_PERMISSIONS)[number]['code'];
