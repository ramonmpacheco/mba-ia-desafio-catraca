import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import './types.js';
import type { AppConfig } from './config.js';
import type { DbPool } from './db/pool.js';
import { registerAuthFeature } from './features/auth/index.js';
import { registerEventsFeature } from './features/events/index.js';
import { registerTicketingFeature } from './features/ticketing/index.js';
import { registerPartnerApiFeature } from './features/partner-api/index.js';
import { registerOperationsFeature } from './features/operations/index.js';

export async function buildApp(config: AppConfig, db: DbPool): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });

  app.decorate('db', db);
  app.decorate('config', config);
  app.decorateRequest('user', null);

  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(formbody);

  app.get('/health', async () => {
    await app.db.query('SELECT 1');
    return { status: 'ok' };
  });

  await registerAuthFeature(app);
  await registerEventsFeature(app);
  await registerTicketingFeature(app);
  await registerPartnerApiFeature(app);
  await registerOperationsFeature(app);

  return app;
}
