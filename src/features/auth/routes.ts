import type { FastifyInstance } from 'fastify';
import type { SessionUser } from '../../types.js';
import { escapeHtml, renderLayout } from '../../ui/layout.js';
import { requirePartnerApiKey } from './guards.js';
import {
  authenticateUser,
  createSession,
  deleteSession,
  registerParticipant,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from './service.js';

const SESSION_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  maxAge: SESSION_MAX_AGE_SECONDS,
};

function parseBodyRecord(body: unknown): Record<string, unknown> {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  return {};
}

function renderSignupPage(params: {
  user: SessionUser | null;
  values?: { name?: string; email?: string };
  errorMessage?: string;
}): string {
  const nameVal = escapeHtml(params.values?.name ?? '');
  const emailVal = escapeHtml(params.values?.email ?? '');

  return renderLayout({
    title: 'Criar conta de participante',
    user: params.user,
    flashMessage: params.errorMessage
      ? { type: 'error', text: params.errorMessage }
      : null,
    body: `
      <section class="card">
        <h1>Criar conta</h1>
        <p>Cadastre-se como participante para comprar e acompanhar seus ingressos.</p>
        <form method="POST" action="/signup" novalidate>
          <label for="signup-name">Nome</label>
          <input id="signup-name" name="name" type="text" value="${nameVal}" required autocomplete="name" />

          <label for="signup-email">E-mail</label>
          <input id="signup-email" name="email" type="email" value="${emailVal}" required autocomplete="email" />

          <label for="signup-password">Senha</label>
          <input id="signup-password" name="password" type="password" required autocomplete="new-password" />

          <div>
            <button type="submit">Criar conta</button>
          </div>
        </form>
        <p><a href="/login">Já possui conta? Entrar</a></p>
      </section>
    `,
  });
}

function renderLoginPage(params: {
  user: SessionUser | null;
  values?: { email?: string };
  errorMessage?: string;
}): string {
  const emailVal = escapeHtml(params.values?.email ?? '');

  return renderLayout({
    title: 'Entrar',
    user: params.user,
    flashMessage: params.errorMessage
      ? { type: 'error', text: params.errorMessage }
      : null,
    body: `
      <section class="card">
        <h1>Entrar</h1>
        <p>Acesse sua conta de participante ou organizador.</p>
        <form method="POST" action="/login" novalidate>
          <label for="login-email">E-mail</label>
          <input id="login-email" name="email" type="email" value="${emailVal}" required autocomplete="email" />

          <label for="login-password">Senha</label>
          <input id="login-password" name="password" type="password" required autocomplete="current-password" />

          <div>
            <button type="submit">Entrar</button>
          </div>
        </form>
        <p><a href="/signup">Ainda não tem conta? Cadastre-se como participante</a></p>
      </section>
    `,
  });
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/signup', async (request, reply) => {
    const html = renderSignupPage({ user: request.user });
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.post('/signup', async (request, reply) => {
    const raw = parseBodyRecord(request.body);
    const name = typeof raw.name === 'string' ? raw.name : '';
    const email = typeof raw.email === 'string' ? raw.email : '';
    const password = typeof raw.password === 'string' ? raw.password : '';

    const result = await registerParticipant(app.db, { name, email, password });

    if (!result.ok) {
      const statusCode = result.code === 'EMAIL_TAKEN' ? 409 : 400;
      const html = renderSignupPage({
        user: request.user,
        values: { name, email },
        errorMessage: result.message,
      });
      return reply.code(statusCode).type('text/html; charset=utf-8').send(html);
    }

    const previousToken = request.cookies[SESSION_COOKIE_NAME];
    if (previousToken) {
      await deleteSession(app.db, previousToken);
    }

    const session = await createSession(app.db, result.user.id);
    reply.setCookie(SESSION_COOKIE_NAME, session.token, SESSION_COOKIE_OPTIONS);
    return reply.redirect('/', 302);
  });

  app.get('/login', async (request, reply) => {
    const html = renderLoginPage({ user: request.user });
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.post('/login', async (request, reply) => {
    const raw = parseBodyRecord(request.body);
    const email = typeof raw.email === 'string' ? raw.email : '';
    const password = typeof raw.password === 'string' ? raw.password : '';

    const user = await authenticateUser(app.db, email, password);
    if (!user) {
      const html = renderLoginPage({
        user: request.user,
        values: { email },
        errorMessage: 'E-mail ou senha inválidos.',
      });
      return reply.code(401).type('text/html; charset=utf-8').send(html);
    }

    const previousToken = request.cookies[SESSION_COOKIE_NAME];
    if (previousToken) {
      await deleteSession(app.db, previousToken);
    }

    const session = await createSession(app.db, user.id);
    reply.setCookie(SESSION_COOKIE_NAME, session.token, SESSION_COOKIE_OPTIONS);

    const destination = user.role === 'organizer' ? '/organizer' : '/';
    return reply.redirect(destination, 302);
  });

  app.post('/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    if (token) {
      await deleteSession(app.db, token);
    }

    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
    });

    return reply.redirect('/', 302);
  });

  app.get(
    '/api/partner/auth-check',
    { preHandler: requirePartnerApiKey },
    async () => {
      return { authenticated: true };
    },
  );
}
