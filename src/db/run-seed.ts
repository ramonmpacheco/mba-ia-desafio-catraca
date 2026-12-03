import { loadConfig } from '../config.js';
import { createPool } from './pool.js';
import { runMigrations } from './migrations.js';
import { runSeed } from './seed.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  try {
    await runMigrations(pool);
    await runSeed(pool);
    console.log('Seed completed successfully.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
