import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { renderLayout } from '../../ui/layout.js';

function safeCompareSecret(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const digestsEqual = crypto.timingSafeEqual(providedDigest, expectedDigest);
  return digestsEqual && provided === expected;
}

export async function requireOrganizer(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (reply.sent) {
    return;
  }

  if (request.user?.role === 'organizer') {
    return;
  }

  const html = renderLayout({
    title: 'Acesso restrito',
    user: request.user,
    body: `
      <section class="card">
        <h1>Acesso restrito</h1>
        <p>Esta área é exclusiva para contas de organizador.</p>
        ${
          !request.user
            ? '<p><a href="/login">Entrar com uma conta de organizador</a></p>'
            : '<p><a href="/">Voltar para a vitrine pública</a></p>'
        }
      </section>
    `,
  });

  await reply.code(403).type('text/html; charset=utf-8').send(html);
}

export async function requireParticipant(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (reply.sent) {
    return;
  }

  if (request.user?.role === 'participant') {
    return;
  }

  if (!request.user) {
    await reply.redirect('/login', 302);
    return;
  }

  const html = renderLayout({
    title: 'Acesso restrito',
    user: request.user,
    body: `
      <section class="card">
        <h1>Acesso restrito</h1>
        <p>Esta funcionalidade é exclusiva para contas de participante.</p>
        <p><a href="/">Voltar para a vitrine</a></p>
      </section>
    `,
  });

  await reply.code(403).type('text/html; charset=utf-8').send(html);
}

export async function requirePartnerApiKey(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (reply.sent) {
    return;
  }

  const apiKeyHeader = request.headers['x-api-key'];
  const expectedKey = request.server.config.partnerApiKey;

  if (
    typeof apiKeyHeader !== 'string' ||
    apiKeyHeader.length === 0 ||
    expectedKey.length === 0 ||
    !safeCompareSecret(apiKeyHeader, expectedKey)
  ) {
    await reply.code(401).send({ error: 'unauthorized' });
  }
}
