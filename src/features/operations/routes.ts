import type { FastifyInstance, FastifyReply } from 'fastify';
import type { SessionUser } from '../../types.js';
import { escapeHtml, renderLayout } from '../../ui/layout.js';
import { requireOrganizer } from '../auth/guards.js';
import { cancelEvent, checkInTicket } from './service.js';

function parseRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function renderEventNotFoundOrDenied(
  reply: FastifyReply,
  user: SessionUser | null,
): FastifyReply {
  const html = renderLayout({
    title: 'Evento não encontrado ou acesso negado',
    user,
    body: `
      <section class="card">
        <h1>Evento não encontrado ou acesso negado</h1>
        <p>O evento solicitado não existe ou você não tem permissão para acessá-lo.</p>
        <p><a href="/organizer">Voltar para Meus Eventos</a></p>
      </section>
    `,
  });
  return reply.code(404).type('text/html; charset=utf-8').send(html);
}

export async function registerOperationsRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/organizer/events/:id/check-in',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const eventId = request.params.id;
      const raw = parseRecord(request.body);
      const rawCode = raw.code ?? raw.ticketCode ?? '';

      const result = await checkInTicket(app.db, {
        eventId,
        organizerId: user.id,
        code: rawCode,
      });

      if (!result.ok) {
        return renderEventNotFoundOrDenied(reply, user);
      }

      const redirectUrl = `/organizer/events/${encodeURIComponent(eventId)}?checkin_msg=${encodeURIComponent(result.message)}`;
      return reply.redirect(redirectUrl, 302);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/organizer/events/:id/cancel',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const eventId = request.params.id;

      const result = await cancelEvent(app.db, {
        eventId,
        organizerId: user.id,
      });

      if (!result.ok) {
        if (result.code === 'NOT_FOUND') {
          return renderEventNotFoundOrDenied(reply, user);
        }

        const manageUrl = `/organizer/events/${encodeURIComponent(eventId)}`;
        const html = renderLayout({
          title: 'Cancelamento indisponível',
          user,
          flashMessage: { type: 'error', text: result.message },
          body: `
            <section class="card">
              <h1>Não foi possível cancelar o evento</h1>
              <p>${escapeHtml(result.message)}</p>
              <p><a href="${manageUrl}">Voltar para a página de gestão do evento</a></p>
            </section>
          `,
        });

        return reply
          .code(result.statusCode)
          .type('text/html; charset=utf-8')
          .send(html);
      }

      return reply.redirect(
        `/organizer/events/${encodeURIComponent(eventId)}`,
        302,
      );
    },
  );
}
