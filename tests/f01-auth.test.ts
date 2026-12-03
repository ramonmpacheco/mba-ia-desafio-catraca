import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrations.js';
import { runSeed } from '../src/db/seed.js';
import { hashPassword, verifyPassword } from '../src/features/auth/password.js';
import { requireParticipant, SESSION_COOKIE_NAME } from '../src/features/auth/index.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';

function extractSessionCookie(setCookieHeader: string | string[] | undefined): {
  rawHeader: string;
  token: string;
} | null {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];

  for (const header of headers) {
    const match = new RegExp(`^${SESSION_COOKIE_NAME}=([^;]+)`).exec(header);
    if (match && match[1] !== undefined) {
      return { rawHeader: header, token: decodeURIComponent(match[1]) };
    }
  }
  return null;
}

describe('F01 — Identidade, Sessão e Controle de Acesso (auth-access)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;
  const partnerApiKey = 'catraca_partner_secret_key_2026';

  beforeAll(async () => {
    testDb = await createIsolatedTestDb({ seed: true });
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey,
      gatewayDelayScale: 0.02,
    });
    app = await buildApp(config, testDb.pool);

    // Auxiliary route to verify requireParticipant contract consumed by F03
    app.get(
      '/__test/participant-only',
      { preHandler: requireParticipant },
      async (request) => ({ userId: request.user?.id, role: request.user?.role }),
    );

    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  describe('Password hashing utility', () => {
    it('hashes and verifies passwords safely with scrypt and timingSafeEqual', async () => {
      const hash = await hashPassword('S3nhaForte!2026');
      expect(hash.startsWith('scrypt:')).toBe(true);
      expect(await verifyPassword('S3nhaForte!2026', hash)).toBe(true);
      expect(await verifyPassword('SenhaErrada', hash)).toBe(false);
      expect(await verifyPassword('S3nhaForte!2026', 'malformed-hash')).toBe(false);
      expect(await verifyPassword('S3nhaForte!2026', 'scrypt:abc:zz')).toBe(false);
    });
  });

  describe('CT-F01-01: Idempotent migrations and seed accounts', () => {
    it('re-runs migrations and seed multiple times without error and preserves seeded accounts', async () => {
      await runMigrations(testDb.pool);
      await runSeed(testDb.pool);
      await runSeed(testDb.pool);

      const { rows } = await testDb.pool.query<{
        id: string;
        name: string;
        email: string;
        role: string;
      }>('SELECT id, name, email, role FROM users ORDER BY id ASC');

      expect(rows).toEqual([
        {
          id: 'usr_org_a',
          name: 'Organizador A',
          email: 'org.a@catraca.local',
          role: 'organizer',
        },
        {
          id: 'usr_org_b',
          name: 'Organizador B',
          email: 'org.b@catraca.local',
          role: 'organizer',
        },
        {
          id: 'usr_part_seed',
          name: 'Participante Seed',
          email: 'participante@catraca.local',
          role: 'participant',
        },
      ]);
    });

    it('authenticates Organizador A, Organizador B, and Participante Seed after repeated seeds', async () => {
      const orgALogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
      });
      expect(orgALogin.statusCode).toBe(302);
      expect(orgALogin.headers.location).toBe('/organizer');

      const orgBLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'org.b@catraca.local', password: 'OrgB@123' },
      });
      expect(orgBLogin.statusCode).toBe(302);
      expect(orgBLogin.headers.location).toBe('/organizer');

      const partLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'participante@catraca.local', password: 'Part@123' },
      });
      expect(partLogin.statusCode).toBe(302);
      expect(partLogin.headers.location).toBe('/');
    });
  });

  describe('CT-F01-02: Participant signup, session lifecycle, login and logout', () => {
    it('renders accessible HTML forms on GET /signup and GET /login', async () => {
      const signupPage = await app.inject({ method: 'GET', url: '/signup' });
      expect(signupPage.statusCode).toBe(200);
      expect(signupPage.headers['content-type']).toContain('text/html');
      expect(signupPage.body).toContain('action="/signup"');
      expect(signupPage.body).not.toContain('name="role"');

      const loginPage = await app.inject({ method: 'GET', url: '/login' });
      expect(loginPage.statusCode).toBe(200);
      expect(loginPage.headers['content-type']).toContain('text/html');
      expect(loginPage.body).toContain('action="/login"');
    });

    it('creates a participant account even if role=organizer is submitted, sets HTTP-only cookie, and supports logout', async () => {
      const signupRes = await app.inject({
        method: 'POST',
        url: '/signup',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          name: 'Ana Silva',
          email: '  Ana.Silva@Example.COM  ',
          password: 'AnaPassword123',
          role: 'organizer',
        }).toString(),
      });

      expect(signupRes.statusCode).toBe(302);
      expect(signupRes.headers.location).toBe('/');

      const cookieInfo = extractSessionCookie(signupRes.headers['set-cookie']);
      expect(cookieInfo).not.toBeNull();
      expect(cookieInfo!.rawHeader).toContain('HttpOnly');
      expect(cookieInfo!.rawHeader).toContain('Path=/');
      expect(cookieInfo!.rawHeader).toContain('SameSite=Lax');

      const userCheck = await testDb.pool.query<{ email: string; role: string }>(
        'SELECT email, role FROM users WHERE email = $1',
        ['ana.silva@example.com'],
      );
      expect(userCheck.rows[0]).toEqual({
        email: 'ana.silva@example.com',
        role: 'participant',
      });

      // Authenticated navigation reflects participant role
      const homeRes = await app.inject({
        method: 'GET',
        url: '/',
        cookies: { [SESSION_COOKIE_NAME]: cookieInfo!.token },
      });
      expect(homeRes.statusCode).toBe(200);
      expect(homeRes.body).toContain('Ana Silva (Participante)');
      expect(homeRes.body).toContain('/my-tickets');

      // Logout invalidates DB session and clears cookie
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/logout',
        cookies: { [SESSION_COOKIE_NAME]: cookieInfo!.token },
      });
      expect(logoutRes.statusCode).toBe(302);
      expect(logoutRes.headers.location).toBe('/');
      const clearedCookie = extractSessionCookie(logoutRes.headers['set-cookie']);
      expect(clearedCookie?.token ?? '').toBe('');

      const sessionRows = await testDb.pool.query(
        'SELECT token FROM sessions WHERE token = $1',
        [cookieInfo!.token],
      );
      expect(sessionRows.rowCount).toBe(0);

      // Old cookie is no longer valid after logout
      const afterLogoutHome = await app.inject({
        method: 'GET',
        url: '/',
        cookies: { [SESSION_COOKIE_NAME]: cookieInfo!.token },
      });
      expect(afterLogoutHome.body).not.toContain('Ana Silva (Participante)');
      expect(afterLogoutHome.body).toContain('/login');
    });

    it('rejects duplicate email and invalid signup inputs cleanly', async () => {
      const duplicateRes = await app.inject({
        method: 'POST',
        url: '/signup',
        payload: {
          name: 'Outra Ana',
          email: 'ANA.SILVA@example.com',
          password: '123',
        },
      });
      expect(duplicateRes.statusCode).toBe(409);
      expect(duplicateRes.body).toContain('Este e-mail já está cadastrado.');

      const badEmailRes = await app.inject({
        method: 'POST',
        url: '/signup',
        payload: {
          name: 'João',
          email: 'email-invalido',
          password: '123',
        },
      });
      expect(badEmailRes.statusCode).toBe(400);

      const emptyNameRes = await app.inject({
        method: 'POST',
        url: '/signup',
        payload: {
          name: '   ',
          email: 'joao@example.com',
          password: '123',
        },
      });
      expect(emptyNameRes.statusCode).toBe(400);

      const emptyPasswordRes = await app.inject({
        method: 'POST',
        url: '/signup',
        payload: {
          name: 'João',
          email: 'joao@example.com',
          password: '   ',
        },
      });
      expect(emptyPasswordRes.statusCode).toBe(400);
    });

    it('rejects invalid login credentials with 401 and ignores expired sessions', async () => {
      const badLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'org.a@catraca.local', password: 'WrongPassword' },
      });
      expect(badLogin.statusCode).toBe(401);
      expect(badLogin.body).toContain('E-mail ou senha inválidos.');
      expect(badLogin.headers['set-cookie']).toBeUndefined();

      // Insert an already-expired session token directly
      await testDb.pool.query(
        `INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, NOW() - INTERVAL '1 hour')`,
        ['expired_token_test_123', 'usr_org_a'],
      );

      const expiredAccess = await app.inject({
        method: 'GET',
        url: '/organizer',
        cookies: { [SESSION_COOKIE_NAME]: 'expired_token_test_123' },
      });
      expect(expiredAccess.statusCode).toBe(403);
    });
  });

  describe('CT-F01-03: Organizer area access control (R13) and participant guard', () => {
    it('blocks unauthenticated visitors from /organizer and sub-routes with 403 and no internal data', async () => {
      const rootRes = await app.inject({ method: 'GET', url: '/organizer' });
      expect(rootRes.statusCode).toBe(403);
      expect(rootRes.body).toContain('Acesso restrito');
      expect(rootRes.body).not.toContain('Organizador A');
      expect(rootRes.body).not.toContain('Área de gestão de');

      const subRouteRes = await app.inject({
        method: 'GET',
        url: '/organizer/events/evt_secret',
      });
      expect(subRouteRes.statusCode).toBe(403);
      expect(subRouteRes.body).toContain('Acesso restrito');
    });

    it('blocks authenticated participants from /organizer and sub-routes with 403 and no internal data', async () => {
      const partLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'participante@catraca.local', password: 'Part@123' },
      });
      const partCookie = extractSessionCookie(partLogin.headers['set-cookie']);
      expect(partCookie).not.toBeNull();

      const orgRes = await app.inject({
        method: 'GET',
        url: '/organizer',
        cookies: { [SESSION_COOKIE_NAME]: partCookie!.token },
      });
      expect(orgRes.statusCode).toBe(403);
      expect(orgRes.body).toContain('Acesso restrito');
      expect(orgRes.body).not.toContain('Área de gestão de');

      const subRouteRes = await app.inject({
        method: 'GET',
        url: '/organizer/events/evt_secret',
        cookies: { [SESSION_COOKIE_NAME]: partCookie!.token },
      });
      expect(subRouteRes.statusCode).toBe(403);
    });

    it('allows authenticated Organizador A to access GET /organizer with 200', async () => {
      const orgLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
      });
      const orgCookie = extractSessionCookie(orgLogin.headers['set-cookie']);
      expect(orgCookie).not.toBeNull();

      const orgPage = await app.inject({
        method: 'GET',
        url: '/organizer',
        cookies: { [SESSION_COOKIE_NAME]: orgCookie!.token },
      });
      expect(orgPage.statusCode).toBe(200);
      expect(orgPage.body).toContain('Organizador A');
    });

    it('enforces requireParticipant: redirects visitor to /login, returns 403 for organizer, and allows participant', async () => {
      const visitorRes = await app.inject({
        method: 'GET',
        url: '/__test/participant-only',
      });
      expect(visitorRes.statusCode).toBe(302);
      expect(visitorRes.headers.location).toBe('/login');

      const orgLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
      });
      const orgCookie = extractSessionCookie(orgLogin.headers['set-cookie'])!;
      const orgRes = await app.inject({
        method: 'GET',
        url: '/__test/participant-only',
        cookies: { [SESSION_COOKIE_NAME]: orgCookie.token },
      });
      expect(orgRes.statusCode).toBe(403);

      const partLogin = await app.inject({
        method: 'POST',
        url: '/login',
        payload: { email: 'participante@catraca.local', password: 'Part@123' },
      });
      const partCookie = extractSessionCookie(partLogin.headers['set-cookie'])!;
      const partRes = await app.inject({
        method: 'GET',
        url: '/__test/participant-only',
        cookies: { [SESSION_COOKIE_NAME]: partCookie.token },
      });
      expect(partRes.statusCode).toBe(200);
      expect(partRes.json()).toEqual({
        userId: 'usr_part_seed',
        role: 'participant',
      });
    });
  });

  describe('CT-F01-04: Partner API key guard (requirePartnerApiKey)', () => {
    it('returns HTTP 401 with exact {"error":"unauthorized"} when X-Api-Key is missing or invalid on any /api/partner/* route', async () => {
      const noKeyCheck = await app.inject({
        method: 'GET',
        url: '/api/partner/auth-check',
      });
      expect(noKeyCheck.statusCode).toBe(401);
      expect(noKeyCheck.body).toBe('{"error":"unauthorized"}');

      const wrongKeyCheck = await app.inject({
        method: 'GET',
        url: '/api/partner/auth-check',
        headers: { 'X-Api-Key': 'errada' },
      });
      expect(wrongKeyCheck.statusCode).toBe(401);
      expect(wrongKeyCheck.body).toBe('{"error":"unauthorized"}');

      // Even an unregistered sub-route under /api/partner/* returns 401 before 404
      const subRouteNoKey = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
      });
      expect(subRouteNoKey.statusCode).toBe(401);
      expect(subRouteNoKey.body).toBe('{"error":"unauthorized"}');

      const subRouteWrongKey = await app.inject({
        method: 'POST',
        url: '/api/partner/events/evt_1/purchases',
        headers: { 'X-Api-Key': 'wrong_secret_key' },
        payload: {},
      });
      expect(subRouteWrongKey.statusCode).toBe(401);
      expect(subRouteWrongKey.body).toBe('{"error":"unauthorized"}');
    });

    it('accepts valid X-Api-Key header on GET /api/partner/auth-check', async () => {
      const validRes = await app.inject({
        method: 'GET',
        url: '/api/partner/auth-check',
        headers: { 'X-Api-Key': partnerApiKey },
      });
      expect(validRes.statusCode).toBe(200);
      expect(validRes.json()).toEqual({ authenticated: true });
    });
  });
});
