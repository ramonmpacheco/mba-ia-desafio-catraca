import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';
import { formatCentsToBRL, parsePriceToCents } from '../src/ui/layout.js';

describe('Harness smoke tests', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    const config = loadConfig({ databaseUrl: testDb.databaseUrl, gatewayDelayScale: 0.02 });
    app = await buildApp(config, testDb.pool);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('responds 200 ok on /health with isolated PostgreSQL database', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('parses and formats BRL currency accurately', () => {
    expect(parsePriceToCents('100')).toBe(10000);
    expect(parsePriceToCents('100,00')).toBe(10000);
    expect(parsePriceToCents('150.50')).toBe(15050);
    expect(parsePriceToCents('0')).toBeNull();
    expect(parsePriceToCents('-10')).toBeNull();
    expect(formatCentsToBRL(35000)).toBe('R$ 350,00');
    expect(formatCentsToBRL(0)).toBe('R$ 0,00');
  });
});
