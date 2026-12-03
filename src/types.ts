import '@fastify/cookie';
import type { DbPool } from './db/pool.js';
import type { AppConfig } from './config.js';

export type UserRole = 'organizer' | 'participant';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: DbPool;
    config: AppConfig;
  }
  interface FastifyRequest {
    user: SessionUser | null;
  }
}
