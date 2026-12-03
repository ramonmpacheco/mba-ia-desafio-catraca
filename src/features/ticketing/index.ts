import type { FastifyInstance } from 'fastify';
import type { SessionUser } from '../../types.js';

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
  if (ctx.event.availableSeats <= 0) {
    return `
      <section class="card" aria-label="Compra de ingresso">
        <p><strong>Ingressos esgotados</strong></p>
      </section>
    `;
  }

  // Populated in Wave 3 (F03-ticketing-engine) with the ticket purchase form
  return '';
}

export async function registerTicketingFeature(_app: FastifyInstance): Promise<void> {
  // Implemented in Wave 3 (F03-ticketing-engine)
}
