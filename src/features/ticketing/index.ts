import type { FastifyInstance } from 'fastify';
import type { SessionUser } from '../../types.js';
import { escapeHtml, formatCentsToBRL } from '../../ui/layout.js';
import {
  GATEWAY_WORKER_INTERVAL_MS,
  processDueGatewayTickets,
  startGatewayWorker,
  type GatewayWorkerHandle,
} from './gateway-worker.js';
import { registerTicketingRoutes } from './routes.js';

export {
  CARD_NUMBER_REGEX,
  isValidCardNumber,
  resolveSimulatedGateway,
  type GatewayTargetStatus,
  type SimulatedGatewayOptions,
  type SimulatedGatewayResolution,
} from './gateway.js';

export {
  GATEWAY_WORKER_INTERVAL_MS,
  processDueGatewayTickets,
  startGatewayWorker,
  type GatewayWorkerHandle,
} from './gateway-worker.js';

export {
  generateTicketCode,
  getTicketById,
  isTicketingError,
  listParticipantTickets,
  purchaseTicket,
  TICKET_STATUS_LABELS,
  TicketingError,
  type ParticipantTicketItem,
  type PurchaseTicketInput,
  type TicketChannel,
  type TicketingErrorCode,
  type TicketRecord,
  type TicketStatus,
} from './service.js';

export interface EventPurchaseBoxContext {
  user: SessionUser | null;
  event: {
    id: string;
    name: string;
    priceCents: number;
    capacity: number;
    occupiedSeats: number;
    availableSeats: number;
    status: 'draft' | 'published' | 'cancelled';
  };
  errorMessage?: string | null;
}

export async function renderEventPurchaseBox(
  ctx: EventPurchaseBoxContext,
): Promise<string> {
  const alertHtml = ctx.errorMessage
    ? `<div role="alert" class="flash flash-error">${escapeHtml(ctx.errorMessage)}</div>`
    : '';

  if (ctx.event.availableSeats <= 0 || ctx.event.status !== 'published') {
    return `
      <section class="card" aria-label="Compra de ingresso">
        <h2>Compra de ingresso</h2>
        ${alertHtml}
        <p><strong>Ingressos esgotados</strong></p>
      </section>
    `;
  }

  if (!ctx.user) {
    return `
      <section class="card" aria-label="Compra de ingresso">
        <h2>Comprar ingresso</h2>
        ${alertHtml}
        <p>Entre com sua conta de participante ou crie seu cadastro para comprar seu ingresso.</p>
        <p><a href="/login" class="btn">Entrar</a> <a href="/signup">Criar conta</a></p>
      </section>
    `;
  }

  if (ctx.user.role === 'organizer') {
    return `
      <section class="card" aria-label="Compra de ingresso">
        <h2>Compra de ingresso</h2>
        ${alertHtml}
        <p>Contas de organizador não realizam compras pela vitrine (exclusivo para participantes).</p>
      </section>
    `;
  }

  return `
    <section class="card" aria-label="Compra de ingresso">
      <h2>Comprar ingresso</h2>
      <p>Compra individual (1 ingresso por vez) por <strong>${escapeHtml(formatCentsToBRL(ctx.event.priceCents))}</strong>.</p>
      ${alertHtml}
      <form method="POST" action="/events/${encodeURIComponent(ctx.event.id)}/purchase" novalidate>
        <label for="purchase-card-number">Número do cartão (16 dígitos)</label>
        <input
          id="purchase-card-number"
          name="cardNumber"
          type="text"
          inputmode="numeric"
          maxlength="16"
          pattern="\\d{16}"
          placeholder="4000000000000001"
          autocomplete="off"
          required
        />
        <div>
          <button type="submit">Comprar ingresso</button>
        </div>
      </form>
    </section>
  `;
}

export async function registerTicketingFeature(app: FastifyInstance): Promise<void> {
  await registerTicketingRoutes(app);

  const worker: GatewayWorkerHandle = startGatewayWorker(
    app.db,
    GATEWAY_WORKER_INTERVAL_MS,
  );

  app.addHook('onClose', async () => {
    await worker.stop();
  });
}
