import type { FastifyInstance } from 'fastify';
import type { DbPool } from '../../db/pool.js';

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
  _ctx: EventOperationsViewContext,
): Promise<string> {
  // Populated in Wave 4 (F05-event-operations) with Painel, Check-in and Cancelamento.
  return '';
}

export async function registerOperationsFeature(_app: FastifyInstance): Promise<void> {
  // Implemented in Wave 4 (F05-event-operations)
}
