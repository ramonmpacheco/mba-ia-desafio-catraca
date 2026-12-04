import type { FastifyInstance } from 'fastify';
import type { DbPool } from '../../db/pool.js';
import { escapeHtml, formatCentsToBRL } from '../../ui/layout.js';
import { computeAvailableSeats } from '../events/service.js';
import { registerOperationsRoutes } from './routes.js';
import {
  CHECK_IN_MESSAGES,
  getEventDashboard,
  type EventDashboard,
} from './service.js';

export {
  cancelEvent,
  CHECK_IN_MESSAGES,
  checkInTicket,
  getEventDashboard,
  type CancelEventErrorCode,
  type CancelEventInput,
  type CancelEventResult,
  type CheckInMessage,
  type CheckInOutcome,
  type CheckInTicketInput,
  type CheckInTicketResult,
  type EventDashboard,
} from './service.js';

export interface EventOperationsViewContext {
  pool: DbPool;
  event: {
    id: string;
    organizerId: string;
    name: string;
    status: 'draft' | 'published' | 'cancelled';
    capacity: number;
    priceCents: number;
  };
  checkInMessage?: string | null;
}

export async function renderEventOperationsSection(
  ctx: EventOperationsViewContext,
): Promise<string> {
  const encodedId = encodeURIComponent(ctx.event.id);

  const dashboard: EventDashboard =
    (await getEventDashboard(ctx.pool, ctx.event.id)) ?? {
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: computeAvailableSeats(
        ctx.event.status,
        ctx.event.capacity,
        0,
      ),
      revenueCents: 0,
      revenueFormatted: formatCentsToBRL(0),
      refunded: 0,
    };

  const trimmedCheckInMsg =
    typeof ctx.checkInMessage === 'string' && ctx.checkInMessage.trim().length > 0
      ? ctx.checkInMessage.trim()
      : null;

  const checkInResultFlashClass =
    trimmedCheckInMsg === CHECK_IN_MESSAGES.APPROVED
      ? 'flash-success'
      : 'flash-error';

  const cancelledCheckInBannerHtml =
    ctx.event.status === 'cancelled' &&
    trimmedCheckInMsg !== CHECK_IN_MESSAGES.EVENT_CANCELLED
      ? `<div role="status" class="flash flash-error" data-checkin-cancelled="true">${escapeHtml(CHECK_IN_MESSAGES.EVENT_CANCELLED)}</div>`
      : '';

  const checkInResultHtml = trimmedCheckInMsg
    ? `<div role="alert" class="flash ${checkInResultFlashClass}" data-checkin-result="true">${escapeHtml(trimmedCheckInMsg)}</div>`
    : '';

  const dashboardSectionHtml = `
    <section class="card" aria-label="Painel do evento">
      <h2>Painel do evento</h2>
      <div class="grid">
        <div class="metric" data-metric="confirmed">
          <span class="metric-label">Confirmados</span>
          <span class="metric-value">${dashboard.confirmed}</span>
        </div>
        <div class="metric" data-metric="pending">
          <span class="metric-label">Pendentes</span>
          <span class="metric-value">${dashboard.pending}</span>
        </div>
        <div class="metric" data-metric="check-ins">
          <span class="metric-label">Check-ins</span>
          <span class="metric-value">${dashboard.checkIns}</span>
        </div>
        <div class="metric" data-metric="available-seats">
          <span class="metric-label">Vagas disponíveis</span>
          <span class="metric-value">${dashboard.availableSeats}</span>
        </div>
        <div class="metric" data-metric="revenue">
          <span class="metric-label">Receita</span>
          <span class="metric-value">${escapeHtml(formatCentsToBRL(dashboard.revenueCents))}</span>
        </div>
        <div class="metric" data-metric="refunded">
          <span class="metric-label">Estornados</span>
          <span class="metric-value">${dashboard.refunded}</span>
        </div>
      </div>
    </section>
  `;

  const checkInSectionHtml = `
    <section class="card" aria-label="Check-in">
      <h2>Check-in</h2>
      ${cancelledCheckInBannerHtml}
      ${checkInResultHtml}
      <form method="POST" action="/organizer/events/${encodedId}/check-in" novalidate>
        <label for="checkin-code">Código do ingresso</label>
        <input
          id="checkin-code"
          name="code"
          type="text"
          placeholder="Ex.: ABCD2345"
          autocomplete="off"
          required
        />
        <div>
          <button type="submit">Realizar check-in</button>
        </div>
      </form>
    </section>
  `;

  const cancelSectionHtml =
    ctx.event.status === 'published'
      ? `
        <section class="card" aria-label="Cancelamento do evento">
          <h2>Cancelar evento</h2>
          <p>O cancelamento é irreversível: o evento sai imediatamente de venda, não pode mais ser editado nem republicado, ingressos confirmados são estornados e ingressos pendentes são cancelados.</p>
          <form method="POST" action="/organizer/events/${encodedId}/cancel">
            <button type="submit" class="danger">Cancelar evento</button>
          </form>
        </section>
      `
      : '';

  return `${dashboardSectionHtml}\n${checkInSectionHtml}\n${cancelSectionHtml}`;
}

export async function registerOperationsFeature(
  app: FastifyInstance,
): Promise<void> {
  await registerOperationsRoutes(app);
}
