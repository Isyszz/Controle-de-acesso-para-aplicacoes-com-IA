import { describe, it, expect } from 'vitest';
import {
  RBAC_ROLES,
  RBAC_PERMISSIONS,
  RBAC_HIERARCHY,
  RBAC_GRANTS,
  type RoleCode,
} from './rbac.data.js';

function isRoleCode(value: string): value is RoleCode {
  return RBAC_ROLES.some((role) => role.code === value);
}

describe('Dados do seed RBAC (A4/A6)', () => {
  it('define exatamente os 3 papéis aprovados', () => {
    expect(RBAC_ROLES.map((r) => r.code)).toEqual([
      'employee',
      'manager',
      'administrator',
    ]);
    expect(new Set(RBAC_ROLES.map((r) => r.code)).size).toBe(RBAC_ROLES.length);
  });

  it('define exatamente as 9 permissões do catálogo', () => {
    expect(RBAC_PERMISSIONS.map((p) => p.code)).toEqual([
      'sales:read:own',
      'sales:read:team',
      'sales:read:unit',
      'customers:read:scoped',
      'reports:read:administrative',
      'users:read',
      'users:manage',
      'roles:assign',
      'audit:read',
    ]);
    expect(new Set(RBAC_PERMISSIONS.map((p) => p.code)).size).toBe(
      RBAC_PERMISSIONS.length,
    );
  });

  it('define manager como filho de employee e nenhum pai para os outros', () => {
    expect(RBAC_HIERARCHY).toEqual({
      employee: null,
      manager: 'employee',
      administrator: null,
    });
  });

  it('define exatamente 9 grants diretos, sem herdados e sem operacionais no admin', () => {
    expect(RBAC_GRANTS).toEqual({
      employee: ['sales:read:own', 'customers:read:scoped'],
      manager: ['sales:read:team', 'sales:read:unit'],
      administrator: [
        'reports:read:administrative',
        'users:read',
        'users:manage',
        'roles:assign',
        'audit:read',
      ],
    });
    expect(
      Object.values(RBAC_GRANTS).reduce((n, list) => n + list.length, 0),
    ).toBe(9);
    expect(RBAC_GRANTS.administrator).not.toContain('sales:read:own');
    expect(RBAC_GRANTS.administrator).not.toContain('sales:read:team');
    expect(RBAC_GRANTS.administrator).not.toContain('sales:read:unit');
    expect(RBAC_GRANTS.administrator).not.toContain('customers:read:scoped');
    expect(RBAC_GRANTS.manager).not.toContain('sales:read:own');
    expect(RBAC_GRANTS.manager).not.toContain('customers:read:scoped');
  });

  it('toda descrição é não vazia e todo grant referencia códigos conhecidos', () => {
    const permissoes = new Set(RBAC_PERMISSIONS.map((p) => p.code));
    const papeis = new Set<RoleCode>(RBAC_ROLES.map((r) => r.code));
    expect(RBAC_PERMISSIONS.every((p) => p.description.length > 0)).toBe(true);
    for (const [papel, grants] of Object.entries(RBAC_GRANTS)) {
      expect(isRoleCode(papel) && papeis.has(papel)).toBe(true);
      for (const grant of grants) expect(permissoes.has(grant)).toBe(true);
    }
  });

  it('usa os nomes exatos aprovados para os 3 papéis', () => {
    expect(Object.fromEntries(RBAC_ROLES.map((r) => [r.code, r.name]))).toEqual(
      {
        employee: 'Funcionário',
        manager: 'Gerente',
        administrator: 'Administrador',
      },
    );
  });

  it('usa as descrições exatas aprovadas para as 9 permissões', () => {
    expect(
      Object.fromEntries(RBAC_PERMISSIONS.map((p) => [p.code, p.description])),
    ).toEqual({
      'sales:read:own': 'Consultar vendas do próprio escopo',
      'sales:read:team': 'Consultar vendas da equipe autorizada',
      'sales:read:unit': 'Consultar vendas da unidade autorizada',
      'customers:read:scoped': 'Consultar clientes dentro do escopo permitido',
      'reports:read:administrative': 'Consultar relatórios administrativos',
      'users:read': 'Consultar usuários',
      'users:manage': 'Criar, desativar ou atualizar usuários',
      'roles:assign': 'Atribuir/remover papéis conforme regras administrativas',
      'audit:read': 'Consultar eventos de auditoria (GET /admin/audit-events)',
    });
  });
});
