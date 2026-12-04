import pg from 'pg';

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(databaseUrl: string): DbPool {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 40,
    idleTimeoutMillis: 10000,
  });
  pool.on('error', () => {
    // Prevent unhandled EventEmitter errors when idle/ending backends are closed
  });
  return pool;
}
