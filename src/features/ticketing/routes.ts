import type { FastifyInstance, FastifyReply } from 'fastify';
import type { SessionUser } from '../../types.js';
import { escapeHtml, formatCentsToBRL, renderLayout } from '../../ui/layout.js';
import { requireParticipant } from '../auth/guards.js';
import { formatDateTimeBR } from '../events/public-routes.js';
import {
  getPublishedEventWithSeats,
  type EventWithSeats,
} from '../events/service.js';
import { renderEventPurchaseBox } from './index.js';
import {
  isTicketingError,
  listParticipantTickets,
  purchaseTicket,
  type ParticipantTicketItem,
} from './service.js';

function parseBodyRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function renderSeatsInfo(availableSeats: number): string {
  if (availableSeats <= 0) {
    return `<span class="badge">Ingressos esgotados</span>`;
  }
  const suffix = availableSeats === 1 ? 'vaga disponível' : 'vagas disponíveis';
  return `${availableSeats} ${suffix}`;
}

function renderPublicEventNotFound(
  reply: FastifyReply,
  user: SessionUser | null,
): FastifyReply {
  const notFoundHtml = renderLayout({
    title: 'Evento não encontrado',
    user,
    body: `
      <section class="card">
        <h1>Evento não encontrado</h1>
        <p>Este evento não está disponível na vitrine pública.</p>
        <p><a href="/">Voltar para a vitrine</a></p>
      </section>
    `,
  });
  return reply.code(404).type('text/html; charset=utf-8').send(notFoundHtml);
}

async function renderEventDetailWithPurchaseState(params: {
  user: SessionUser | null;
  event: EventWithSeats;
  errorMessage?: string | null;
}): Promise<string> {
  const { user, event, errorMessage } = params;
  const purchaseBoxHtml = await renderEventPurchaseBox({
    user,
    event: {
      id: event.id,
      name: event.name,
      priceCents: event.priceCents,
      capacity: event.capacity,
      occupiedSeats: event.occupiedSeats,
      availableSeats: event.availableSeats,
      status: event.status,
    },
    errorMessage,
  });

  return renderLayout({
    title: event.name,
    user,
    body: `
      <section class="card">
        <h1>${escapeHtml(event.name)}</h1>
        <p><strong>Data e hora:</strong> ${escapeHtml(formatDateTimeBR(event.startsAt))}</p>
        <p><strong>Local:</strong> ${escapeHtml(event.location)}</p>
        <p><strong>Preço:</strong> ${escapeHtml(formatCentsToBRL(event.priceCents))}</p>
        <p><strong>Disponibilidade:</strong> ${renderSeatsInfo(event.availableSeats)}</p>
        <p><a href="/">Voltar para a vitrine</a></p>
      </section>
      ${purchaseBoxHtml}
    `,
  });
}

function renderTicketRow(ticket: ParticipantTicketItem): string {
  const eventCell =
    ticket.eventStatus === 'published'
      ? `<a href="/events/${encodeURIComponent(ticket.eventId)}">${escapeHtml(ticket.eventName)}</a>`
      : escapeHtml(ticket.eventName);

  return `
    <tr>
      <td>${eventCell}</td>
      <td>${escapeHtml(formatDateTimeBR(ticket.eventStartsAt))} — ${escapeHtml(ticket.eventLocation)}</td>
      <td>${escapeHtml(formatCentsToBRL(ticket.pricePaidCents))}</td>
      <td><span class="badge">${escapeHtml(ticket.statusLabel)}</span></td>
      <td><code>${escapeHtml(ticket.code)}</code></td>
    </tr>
  `;
}

function renderMyTicketsPage(
  user: SessionUser,
  tickets: ParticipantTicketItem[],
): string {
  const contentHtml =
    tickets.length === 0
      ? `
        <section class="card">
          <p>Você ainda não possui ingressos comprados.</p>
          <p><a href="/" class="btn">Explorar eventos na vitrine</a></p>
        </section>
      `
      : `
        <section class="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Evento</th>
                <th scope="col">Data e local</th>
                <th scope="col">Valor pago</th>
                <th scope="col">Status</th>
                <th scope="col">Código do ingresso</th>
              </tr>
            </thead>
            <tbody>
              ${tickets.map(renderTicketRow).join('\n')}
            </tbody>
          </table>
        </section>
      `;

  return renderLayout({
    title: 'Meus ingressos',
    user,
    body: `
      <section class="card">
        <h1>Meus ingressos</h1>
        <p>Acompanhe abaixo o status e o código único de cada ingresso adquirido.</p>
      </section>
      ${contentHtml}
    `,
  });
}

export async function registerTicketingRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/events/:id/purchase',
    { preHandler: requireParticipant },
    async (request, reply) => {
      const user = request.user!;
      const eventId = request.params.id;
      const body = parseBodyRecord(request.body);
      const cardNumber = typeof body.cardNumber === 'string' ? body.cardNumber : '';

      try {
        await purchaseTicket(
          app.db,
          {
            eventId,
            buyerUserId: user.id,
            buyerEmail: user.email,
            channel: 'web',
            cardNumber,
          },
          app.config.gatewayDelayScale,
        );

        return reply.redirect('/my-tickets', 302);
      } catch (err) {
        if (!isTicketingError(err)) {
          throw err;
        }

        if (err.code === 'EVENT_NOT_AVAILABLE') {
          return renderPublicEventNotFound(reply, user);
        }

        const event = await getPublishedEventWithSeats(app.db, eventId);
        if (!event) {
          return renderPublicEventNotFound(reply, user);
        }

        if (err.code === 'SOLD_OUT') {
          const soldOutHtml = await renderEventDetailWithPurchaseState({
            user,
            event: {
              ...event,
              occupiedSeats: Math.max(event.occupiedSeats, event.capacity),
              availableSeats: 0,
            },
            errorMessage: 'Ingressos esgotados',
          });
          return reply.code(409).type('text/html; charset=utf-8').send(soldOutHtml);
        }

        const invalidHtml = await renderEventDetailWithPurchaseState({
          user,
          event,
          errorMessage: err.message,
        });
        return reply.code(422).type('text/html; charset=utf-8').send(invalidHtml);
      }
    },
  );

  app.get(
    '/my-tickets',
    { preHandler: requireParticipant },
    async (request, reply) => {
      const user = request.user!;
      const tickets = await listParticipantTickets(app.db, user.id);
      const html = renderMyTicketsPage(user, tickets);
      return reply.code(200).type('text/html; charset=utf-8').send(html);
    },
  );
}
