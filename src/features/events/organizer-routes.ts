import type { FastifyInstance, FastifyReply } from 'fastify';
import type { SessionUser } from '../../types.js';
import { escapeHtml, formatCentsToBRL, renderLayout } from '../../ui/layout.js';
import { requireOrganizer } from '../auth/guards.js';
import { renderEventOperationsSection } from '../operations/index.js';
import { formatDateTimeBR } from './public-routes.js';
import {
  createEvent,
  getEventForOrganizerWithSeats,
  listOrganizerEventsWithSeats,
  publishEvent,
  updateEvent,
  type EventStatus,
  type EventWithSeats,
} from './service.js';

function parseRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function formatDatetimeLocalValue(date: Date): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function formatCentsToDecimalInput(cents: number): string {
  const abs = Math.max(0, Math.trunc(cents));
  const reais = Math.floor(abs / 100);
  const centavos = String(abs % 100).padStart(2, '0');
  return `${reais},${centavos}`;
}

function formatStatusLabel(status: EventStatus): string {
  switch (status) {
    case 'draft':
      return 'Rascunho';
    case 'published':
      return 'Publicado';
    case 'cancelled':
      return 'Cancelado';
  }
}

interface EventFormValues {
  name: string;
  startsAt: string;
  location: string;
  capacity: string;
  price: string;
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

function renderCreateEventPage(params: {
  user: SessionUser;
  values?: Partial<EventFormValues>;
  errorMessage?: string;
}): string {
  const nameVal = escapeHtml(params.values?.name ?? '');
  const startsAtVal = escapeHtml(params.values?.startsAt ?? '');
  const locationVal = escapeHtml(params.values?.location ?? '');
  const capacityVal = escapeHtml(params.values?.capacity ?? '');
  const priceVal = escapeHtml(params.values?.price ?? '');

  return renderLayout({
    title: 'Novo Evento',
    user: params.user,
    flashMessage: params.errorMessage
      ? { type: 'error', text: params.errorMessage }
      : null,
    body: `
      <section class="card">
        <h1>Criar novo evento</h1>
        <p>Todo evento nasce como rascunho e só aparece na vitrine após ser publicado.</p>
        <form method="POST" action="/organizer/events" novalidate>
          <label for="create-event-name">Nome do evento</label>
          <input id="create-event-name" name="name" type="text" value="${nameVal}" required />

          <label for="create-event-starts-at">Data e hora de início</label>
          <input id="create-event-starts-at" name="startsAt" type="datetime-local" value="${startsAtVal}" required />

          <label for="create-event-location">Local</label>
          <input id="create-event-location" name="location" type="text" value="${locationVal}" required />

          <label for="create-event-capacity">Lotação</label>
          <input id="create-event-capacity" name="capacity" type="number" min="1" step="1" value="${capacityVal}" required />

          <label for="create-event-price">Preço (R$)</label>
          <input id="create-event-price" name="price" type="text" inputmode="decimal" placeholder="100,00" value="${priceVal}" required />

          <div>
            <button type="submit">Criar evento em rascunho</button>
          </div>
        </form>
        <p><a href="/organizer">Voltar para Meus Eventos</a></p>
      </section>
    `,
  });
}

async function renderManageEventPage(params: {
  app: FastifyInstance;
  user: SessionUser;
  event: EventWithSeats;
  formValues?: Partial<EventFormValues>;
  flashMessage?: { type: 'error' | 'success' | 'info'; text: string } | null;
  checkInMessage?: string | null;
}): Promise<string> {
  const { app, user, event, formValues, flashMessage, checkInMessage } = params;
  const encodedId = encodeURIComponent(event.id);

  const nameVal = escapeHtml(formValues?.name ?? event.name);
  const startsAtVal = escapeHtml(
    formValues?.startsAt ?? formatDatetimeLocalValue(event.startsAt),
  );
  const locationVal = escapeHtml(formValues?.location ?? event.location);
  const capacityVal = escapeHtml(formValues?.capacity ?? String(event.capacity));
  const priceVal = escapeHtml(
    formValues?.price ?? formatCentsToDecimalInput(event.priceCents),
  );

  const publishSectionHtml =
    event.status === 'draft'
      ? `
        <section class="card">
          <h2>Publicação</h2>
          <p>Este evento está em <strong>rascunho</strong> e ainda não aparece na vitrine pública nem aceita compras.</p>
          <form method="POST" action="/organizer/events/${encodedId}/publish">
            <button type="submit">Publicar evento</button>
          </form>
        </section>
      `
      : '';

  const editOrCancelledHtml =
    event.status === 'cancelled'
      ? `
        <section class="card">
          <h2>Evento cancelado</h2>
          <p>Este evento está cancelado de forma irreversível e não pode mais ser editado nem republicado.</p>
        </section>
      `
      : `
        <section class="card">
          <h2>Editar dados do evento</h2>
          <form method="POST" action="/organizer/events/${encodedId}/edit" novalidate>
            <label for="edit-event-name">Nome do evento</label>
            <input id="edit-event-name" name="name" type="text" value="${nameVal}" required />

            <label for="edit-event-starts-at">Data e hora de início</label>
            <input id="edit-event-starts-at" name="startsAt" type="datetime-local" value="${startsAtVal}" required />

            <label for="edit-event-location">Local</label>
            <input id="edit-event-location" name="location" type="text" value="${locationVal}" required />

            <label for="edit-event-capacity">Lotação</label>
            <input id="edit-event-capacity" name="capacity" type="number" min="1" step="1" value="${capacityVal}" required />

            <label for="edit-event-price">Preço (R$)</label>
            <input id="edit-event-price" name="price" type="text" inputmode="decimal" value="${priceVal}" required />

            <div>
              <button type="submit">Salvar alterações</button>
            </div>
          </form>
        </section>
      `;

  const operationsHtml = await renderEventOperationsSection({
    pool: app.db,
    event: {
      id: event.id,
      organizerId: event.organizerId,
      name: event.name,
      status: event.status,
      capacity: event.capacity,
      priceCents: event.priceCents,
    },
    checkInMessage: checkInMessage ?? null,
  });

  return renderLayout({
    title: `Gestão — ${event.name}`,
    user,
    flashMessage: flashMessage ?? null,
    body: `
      <section class="card">
        <h1>${escapeHtml(event.name)}</h1>
        <p>
          <span class="badge">${escapeHtml(formatStatusLabel(event.status))}</span>
        </p>
        <p><strong>Data e hora:</strong> ${escapeHtml(formatDateTimeBR(event.startsAt))}</p>
        <p><strong>Local:</strong> ${escapeHtml(event.location)}</p>
        <p><strong>Preço atual:</strong> ${escapeHtml(formatCentsToBRL(event.priceCents))}</p>
        <p><strong>Lotação:</strong> ${event.capacity} | <strong>Vagas ocupadas:</strong> ${event.occupiedSeats} | <strong>Vagas disponíveis:</strong> ${event.availableSeats}</p>
        <p><a href="/organizer">Voltar para Meus Eventos</a></p>
      </section>
      ${publishSectionHtml}
      ${editOrCancelledHtml}
      ${operationsHtml}
    `,
  });
}

export async function registerOrganizerEventRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get(
    '/organizer',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const events = await listOrganizerEventsWithSeats(app.db, user.id);

      const rowsHtml =
        events.length === 0
          ? `<p>Você ainda não cadastrou nenhum evento.</p>`
          : `
            <table>
              <thead>
                <tr>
                  <th>Evento</th>
                  <th>Status</th>
                  <th>Data e hora</th>
                  <th>Preço</th>
                  <th>Vagas disponíveis</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                ${events
                  .map((ev) => {
                    const manageUrl = `/organizer/events/${encodeURIComponent(ev.id)}`;
                    return `
                      <tr>
                        <td><a href="${manageUrl}">${escapeHtml(ev.name)}</a></td>
                        <td><span class="badge">${escapeHtml(formatStatusLabel(ev.status))}</span></td>
                        <td>${escapeHtml(formatDateTimeBR(ev.startsAt))}</td>
                        <td>${escapeHtml(formatCentsToBRL(ev.priceCents))}</td>
                        <td>${ev.availableSeats} / ${ev.capacity}</td>
                        <td><a href="${manageUrl}">Gerenciar</a></td>
                      </tr>
                    `;
                  })
                  .join('\n')}
              </tbody>
            </table>
          `;

      const html = renderLayout({
        title: 'Meus Eventos',
        user,
        body: `
          <section class="card">
            <h1>Meus Eventos</h1>
            <p>Área de gestão de ${escapeHtml(user.name)}.</p>
            <p><a href="/organizer/events/new" class="btn">Criar novo evento</a></p>
            ${rowsHtml}
          </section>
        `,
      });

      return reply.code(200).type('text/html; charset=utf-8').send(html);
    },
  );

  app.get(
    '/organizer/events/new',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const html = renderCreateEventPage({ user: request.user! });
      return reply.code(200).type('text/html; charset=utf-8').send(html);
    },
  );

  app.post(
    '/organizer/events',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const raw = parseRecord(request.body);
      const nameRaw = typeof raw.name === 'string' ? raw.name : '';
      const startsAtSource = raw.startsAt ?? raw.starts_at;
      const startsAtRaw = typeof startsAtSource === 'string' ? startsAtSource : '';
      const locationRaw = typeof raw.location === 'string' ? raw.location : '';
      const capacityRaw =
        typeof raw.capacity === 'string' || typeof raw.capacity === 'number'
          ? String(raw.capacity)
          : '';
      const priceRaw =
        typeof raw.price === 'string' || typeof raw.price === 'number'
          ? String(raw.price)
          : '';

      const result = await createEvent(app.db, {
        organizerId: user.id,
        name: nameRaw,
        startsAt: startsAtRaw,
        location: locationRaw,
        capacity: raw.capacity,
        price: raw.price,
      });

      if (!result.ok) {
        const html = renderCreateEventPage({
          user,
          values: {
            name: nameRaw,
            startsAt: startsAtRaw,
            location: locationRaw,
            capacity: capacityRaw,
            price: priceRaw,
          },
          errorMessage: result.message,
        });
        return reply
          .code(result.statusCode)
          .type('text/html; charset=utf-8')
          .send(html);
      }

      return reply.redirect(
        `/organizer/events/${encodeURIComponent(result.event.id)}`,
        302,
      );
    },
  );

  app.get<{ Params: { id: string } }>(
    '/organizer/events/:id',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const event = await getEventForOrganizerWithSeats(
        app.db,
        request.params.id,
        user.id,
      );

      if (!event) {
        return renderEventNotFoundOrDenied(reply, user);
      }

      const query = parseRecord(request.query);
      const checkInMessage =
        typeof query.checkin_msg === 'string' ? query.checkin_msg : null;

      const html = await renderManageEventPage({
        app,
        user,
        event,
        checkInMessage,
      });

      return reply.code(200).type('text/html; charset=utf-8').send(html);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/organizer/events/:id/edit',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const eventId = request.params.id;
      const raw = parseRecord(request.body);
      const nameRaw = typeof raw.name === 'string' ? raw.name : '';
      const startsAtSource = raw.startsAt ?? raw.starts_at;
      const startsAtRaw = typeof startsAtSource === 'string' ? startsAtSource : '';
      const locationRaw = typeof raw.location === 'string' ? raw.location : '';
      const capacityRaw =
        typeof raw.capacity === 'string' || typeof raw.capacity === 'number'
          ? String(raw.capacity)
          : '';
      const priceRaw =
        typeof raw.price === 'string' || typeof raw.price === 'number'
          ? String(raw.price)
          : '';

      const result = await updateEvent(app.db, {
        eventId,
        organizerId: user.id,
        name: nameRaw,
        startsAt: startsAtRaw,
        location: locationRaw,
        capacity: raw.capacity,
        price: raw.price,
      });

      if (!result.ok) {
        if (result.code === 'NOT_FOUND') {
          return renderEventNotFoundOrDenied(reply, user);
        }

        const currentEvent = await getEventForOrganizerWithSeats(
          app.db,
          eventId,
          user.id,
        );
        if (!currentEvent) {
          return renderEventNotFoundOrDenied(reply, user);
        }

        const html = await renderManageEventPage({
          app,
          user,
          event: currentEvent,
          formValues: {
            name: nameRaw,
            startsAt: startsAtRaw,
            location: locationRaw,
            capacity: capacityRaw,
            price: priceRaw,
          },
          flashMessage: { type: 'error', text: result.message },
        });
        return reply
          .code(result.statusCode)
          .type('text/html; charset=utf-8')
          .send(html);
      }

      return reply.redirect(
        `/organizer/events/${encodeURIComponent(result.event.id)}`,
        302,
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    '/organizer/events/:id/publish',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const user = request.user!;
      const eventId = request.params.id;

      const result = await publishEvent(app.db, eventId, user.id);

      if (!result.ok) {
        if (result.code === 'NOT_FOUND') {
          return renderEventNotFoundOrDenied(reply, user);
        }

        const currentEvent = await getEventForOrganizerWithSeats(
          app.db,
          eventId,
          user.id,
        );
        if (!currentEvent) {
          return renderEventNotFoundOrDenied(reply, user);
        }

        const html = await renderManageEventPage({
          app,
          user,
          event: currentEvent,
          flashMessage: { type: 'error', text: result.message },
        });
        return reply
          .code(result.statusCode)
          .type('text/html; charset=utf-8')
          .send(html);
      }

      return reply.redirect(
        `/organizer/events/${encodeURIComponent(result.event.id)}`,
        302,
      );
    },
  );
}
