import type { FastifyInstance } from 'fastify';
import { escapeHtml, formatCentsToBRL, renderLayout } from '../../ui/layout.js';
import { renderEventPurchaseBox } from '../ticketing/index.js';
import {
  getPublishedEventWithSeats,
  listPublishedEventsWithSeats,
  type EventWithSeats,
} from './service.js';

function parseRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function formatDateTimeBR(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} às ${hours}:${minutes}`;
}

function renderSeatsInfo(availableSeats: number): string {
  if (availableSeats <= 0) {
    return `<span class="badge">Ingressos esgotados</span>`;
  }
  const suffix = availableSeats === 1 ? 'vaga disponível' : 'vagas disponíveis';
  return `${availableSeats} ${suffix}`;
}

function renderStorefrontEventCard(event: EventWithSeats): string {
  const detailUrl = `/events/${encodeURIComponent(event.id)}`;
  return `
    <article class="card">
      <h2><a href="${detailUrl}">${escapeHtml(event.name)}</a></h2>
      <p><strong>Data e hora:</strong> ${escapeHtml(formatDateTimeBR(event.startsAt))}</p>
      <p><strong>Local:</strong> ${escapeHtml(event.location)}</p>
      <p><strong>Preço:</strong> ${escapeHtml(formatCentsToBRL(event.priceCents))}</p>
      <p><strong>Disponibilidade:</strong> ${renderSeatsInfo(event.availableSeats)}</p>
      <p><a href="${detailUrl}" class="btn">Ver detalhes</a></p>
    </article>
  `;
}

export async function registerPublicEventRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (request, reply) => {
    const events = await listPublishedEventsWithSeats(app.db);

    const eventsHtml =
      events.length === 0
        ? `<section class="card"><p>Nenhum evento publicado disponível no momento.</p></section>`
        : events.map(renderStorefrontEventCard).join('\n');

    const html = renderLayout({
      title: 'Vitrine de Eventos',
      user: request.user,
      body: `
        <section class="card">
          <h1>Vitrine de Eventos</h1>
          <p>Confira os próximos eventos disponíveis na Catraca.</p>
        </section>
        ${eventsHtml}
      `,
    });

    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.get<{ Params: { id: string } }>('/events/:id', async (request, reply) => {
    const eventId = request.params.id;
    const event = await getPublishedEventWithSeats(app.db, eventId);

    if (!event) {
      const notFoundHtml = renderLayout({
        title: 'Evento não encontrado',
        user: request.user,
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

    const query = parseRecord(request.query);
    const purchaseError =
      typeof query.purchase_error === 'string' ? query.purchase_error : null;

    const purchaseBoxHtml = await renderEventPurchaseBox({
      user: request.user,
      event: {
        id: event.id,
        name: event.name,
        priceCents: event.priceCents,
        capacity: event.capacity,
        occupiedSeats: event.occupiedSeats,
        availableSeats: event.availableSeats,
        status: event.status,
      },
      errorMessage: purchaseError,
    });

    const html = renderLayout({
      title: event.name,
      user: request.user,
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

    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });
}
