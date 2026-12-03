import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { runMigrations } from './db/migrations.js';
import { runSeed } from './db/seed.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  await runMigrations(pool);
  await runSeed(pool);

  const app = await buildApp(config, pool);

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    await app.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.port, host: config.host });
  console.log(`Catraca listening on http://${config.host}:${config.port}`);
}

start().catch((err) => {
  console.error('Failed to start Catraca:', err);
  process.exit(1);
});
