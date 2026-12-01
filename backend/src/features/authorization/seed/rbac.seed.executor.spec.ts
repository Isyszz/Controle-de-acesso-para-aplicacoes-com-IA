import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDb } from '../../../infrastructure/database/index.js';
import type { DbExecutor } from '../../../infrastructure/database/index.js';
import {
  rolePermissions,
  roles,
} from '../../../infrastructure/database/schema.js';
import { seedRbac } from './rbac.seed.js';
import {
  approvedGrants,
  createFakeExecutor,
  rowsWithExtraRole,
  rowsWithGrants,
} from './rbac.seed.test-utils.js';

vi.mock('../../../infrastructure/database/index.js', () => ({
  getDb: vi.fn(),
}));

const mockedGetDb = vi.mocked(getDb);

const additionalError = /associações adicionais.*matriz aprovada/;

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

describe('seedRbac — gerenciamento de transação e executor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sem executor, executa a persistência dentro de uma transação própria', async () => {
    const fake = createFakeExecutor();
    const transaction = vi.fn(
      async (callback: (tx: DbExecutor) => Promise<void>) => {
        await callback(fake.executor);
      },
    );
    mockedGetDb.mockReturnValue({
      transaction,
    } as unknown as ReturnType<typeof getDb>);

    await seedRbac();

    expect(mockedGetDb).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(fake.inserts.length).toBeGreaterThan(0);
  });

  it('com executor, reutiliza o executor recebido e não chama getDb', async () => {
    const fake = createFakeExecutor();

    await seedRbac(fake.executor);

    expect(mockedGetDb).not.toHaveBeenCalled();
    expect(fake.inserts.length).toBeGreaterThan(0);
  });

  it('com executor, não abre transação aninhada', async () => {
    const fake = createFakeExecutor();
    const nestedTransaction = vi.fn();
    const executor = Object.assign(fake.executor, {
      transaction: nestedTransaction,
    });

    await seedRbac(executor);

    expect(nestedTransaction).not.toHaveBeenCalled();
  });

  it('em transação própria, propaga a falha ao chamador para rollback', async () => {
    const fake = createFakeExecutor({ failOnTable: roles });
    const transaction = vi.fn(
      async (callback: (tx: DbExecutor) => Promise<void>) => {
        await callback(fake.executor);
      },
    );
    mockedGetDb.mockReturnValue({
      transaction,
    } as unknown as ReturnType<typeof getDb>);

    await expect(seedRbac()).rejects.toThrow('falha de escrita simulada');

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(fake.inserts.some((call) => call.table === rolePermissions)).toBe(
      false,
    );
  });

  it('reutiliza o executor recebido na consulta de validação', async () => {
    const fake = createFakeExecutor({ rows: rowsWithGrants(approvedGrants()) });

    await seedRbac(fake.executor);

    expect(mockedGetDb).not.toHaveBeenCalled();
    expectWholeTableValidation(fake);
  });

  it('não chama getDb nem abre transação aninhada com associação adicional', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraRole() });
    const nestedTransaction = vi.fn();
    const executor = Object.assign(fake.executor, {
      transaction: nestedTransaction,
    });

    await expect(seedRbac(executor)).rejects.toThrow(additionalError);

    expect(mockedGetDb).not.toHaveBeenCalled();
    expect(nestedTransaction).not.toHaveBeenCalled();
  });

  it('falha na transação própria quando a validação encontra associação adicional', async () => {
    const fake = createFakeExecutor({ rows: rowsWithExtraRole() });
    const transaction = vi.fn(
      async (callback: (tx: DbExecutor) => Promise<void>) => {
        await callback(fake.executor);
      },
    );
    mockedGetDb.mockReturnValue({
      transaction,
    } as unknown as ReturnType<typeof getDb>);

    await expect(seedRbac()).rejects.toThrow(additionalError);

    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
