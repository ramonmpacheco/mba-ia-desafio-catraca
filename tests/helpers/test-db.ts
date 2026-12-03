import crypto from 'node:crypto';
import { createPool, type DbPool } from '../../src/db/pool.js';
import { runMigrations } from '../../src/db/migrations.js';
import { runSeed } from '../../src/db/seed.js';

export interface IsolatedTestDb {
  dbName: string;
  databaseUrl: string;
  pool: DbPool;
  cleanup: () => Promise<void>;
}

export async function createIsolatedTestDb(options: { seed?: boolean } = {}): Promise<IsolatedTestDb> {
  const adminUrl =
    process.env.TEST_ADMIN_DATABASE_URL ??
    `postgresql://catraca:catraca@127.0.0.1:${process.env.POSTGRES_HOST_PORT ?? '54329'}/postgres`;

  const suffix = crypto.randomBytes(5).toString('hex');
  const dbName = `catraca_test_${suffix}`;

  const adminPool = createPool(adminUrl);
  await adminPool.query(`CREATE DATABASE "${dbName}"`);

  const baseUrl = new URL(adminUrl);
  baseUrl.pathname = `/${dbName}`;
  const databaseUrl = baseUrl.toString();

  const pool = createPool(databaseUrl);
  await runMigrations(pool);
  if (options.seed !== false) {
    await runSeed(pool);
  }

  return {
    dbName,
    databaseUrl,
    pool,
    cleanup: async () => {
      await pool.end();
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [dbName],
      );
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      await adminPool.end();
    },
  };
}
