import type { FastifyInstance } from 'fastify';
import {
  requireOrganizer,
  requireParticipant,
  requirePartnerApiKey,
} from './guards.js';
import { registerAuthRoutes } from './routes.js';
import { getSessionUser, SESSION_COOKIE_NAME } from './service.js';

export {
  requireOrganizer,
  requireParticipant,
  requirePartnerApiKey,
  SESSION_COOKIE_NAME,
};

function normalizePathname(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf('?');
  const rawPath = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    decoded = rawPath;
  }
  return decoded.replace(/\/+/g, '/');
}

export async function registerAuthFeature(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    const pathname = normalizePathname(request.url);

    if (pathname === '/api/partner' || pathname.startsWith('/api/partner/')) {
      await requirePartnerApiKey(request, reply);
      if (reply.sent) {
        return;
      }
    }

    const token = request.cookies[SESSION_COOKIE_NAME];
    if (token) {
      request.user = await getSessionUser(app.db, token);
    } else {
      request.user = null;
    }

    if (pathname === '/organizer' || pathname.startsWith('/organizer/')) {
      await requireOrganizer(request, reply);
      if (reply.sent) {
        return;
      }
    }
  });

  await registerAuthRoutes(app);
}
