import type { DbPool } from '../../db/pool.js';
import { formatCentsToBRL } from '../../ui/layout.js';
import {
  computeAvailableSeats,
  hasTicketsTable,
  type DbQueryable,
  type EventStatus,
} from '../events/service.js';
import type { TicketStatus } from '../ticketing/service.js';

export const CHECK_IN_MESSAGES = {
  INVALID_TICKET: 'Ingresso inválido para este evento',
  EVENT_CANCELLED: 'Evento cancelado',
  NOT_CONFIRMED: 'Ingresso não confirmado',
  ALREADY_USED: 'Ingresso já utilizado',
  APPROVED: 'Entrada liberada',
} as const;

export type CheckInOutcome =
  | 'invalid_ticket'
  | 'event_cancelled'
  | 'not_confirmed'
  | 'already_used'
  | 'approved';

export type CheckInMessage =
  (typeof CHECK_IN_MESSAGES)[keyof typeof CHECK_IN_MESSAGES];

export interface EventDashboard {
  confirmed: number;
  pending: number;
  checkIns: number;
  availableSeats: number;
  revenueCents: number;
  revenueFormatted: string;
  refunded: number;
}

export interface CheckInTicketInput {
  eventId: string;
  organizerId: string;
  code: unknown;
}

export type CheckInTicketResult =
  | {
      ok: true;
      outcome: CheckInOutcome;
      message: CheckInMessage;
    }
  | {
      ok: false;
      statusCode: 404;
      code: 'NOT_FOUND';
      message: string;
    };

export interface CancelEventInput {
  eventId: string;
  organizerId: string;
}

export type CancelEventErrorCode =
  | 'NOT_FOUND'
  | 'EVENT_NOT_PUBLISHED'
  | 'ALREADY_CANCELLED';

export type CancelEventResult =
  | {
      ok: true;
      eventId: string;
      refundedCount: number;
      cancelledCount: number;
    }
  | {
      ok: false;
      statusCode: 404 | 409;
      code: CancelEventErrorCode;
      message: string;
    };

interface DashboardRow {
  status: EventStatus;
  capacity: number;
  confirmed: number;
  pending: number;
  check_ins: number;
  revenue_cents: number;
  refunded: number;
}

export async function getEventDashboard(
  db: DbQueryable,
  eventId: string,
): Promise<EventDashboard | null> {
  if (!eventId || typeof eventId !== 'string') {
    return null;
  }

  const ticketsExist = await hasTicketsTable(db);

  if (!ticketsExist) {
    const eventRes = await db.query<{ status: EventStatus; capacity: number }>(
      `SELECT status, capacity FROM events WHERE id = $1`,
      [eventId],
    );
    const eventRow = eventRes.rows[0];
    if (!eventRow) {
      return null;
    }

    const availableSeats = computeAvailableSeats(
      eventRow.status,
      Number(eventRow.capacity),
      0,
    );

    return {
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats,
      revenueCents: 0,
      revenueFormatted: formatCentsToBRL(0),
      refunded: 0,
    };
  }

  const result = await db.query<DashboardRow>(
    `
      SELECT
        e.status,
        e.capacity,
        COUNT(t.id) FILTER (WHERE t.status = 'confirmed')::int AS confirmed,
        COUNT(t.id) FILTER (WHERE t.status = 'pending')::int AS pending,
        COUNT(t.id) FILTER (WHERE t.status = 'confirmed' AND t.checked_in = true)::int AS check_ins,
        COALESCE(SUM(t.price_paid_cents) FILTER (WHERE t.status = 'confirmed'), 0)::int AS revenue_cents,
        COUNT(t.id) FILTER (WHERE t.status = 'refunded')::int AS refunded
      FROM events e
      LEFT JOIN tickets t ON t.event_id = e.id
      WHERE e.id = $1
      GROUP BY e.id, e.status, e.capacity
    `,
    [eventId],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const confirmed = Number(row.confirmed ?? 0);
  const pending = Number(row.pending ?? 0);
  const checkIns = Number(row.check_ins ?? 0);
  const revenueCents = Number(row.revenue_cents ?? 0);
  const refunded = Number(row.refunded ?? 0);
  const availableSeats = computeAvailableSeats(
    row.status,
    Number(row.capacity),
    confirmed + pending,
  );

  return {
    confirmed,
    pending,
    checkIns,
    availableSeats,
    revenueCents,
    revenueFormatted: formatCentsToBRL(revenueCents),
    refunded,
  };
}

export async function checkInTicket(
  pool: DbPool,
  input: CheckInTicketInput,
): Promise<CheckInTicketResult> {
  if (!input.eventId || !input.organizerId) {
    return {
      ok: false,
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Evento não encontrado ou acesso negado.',
    };
  }

  const normalizedCode =
    typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const eventRes = await client.query<{
      id: string;
      organizer_id: string;
      status: EventStatus;
    }>(
      `
        SELECT id, organizer_id, status
        FROM events
        WHERE id = $1 AND organizer_id = $2
        FOR UPDATE
      `,
      [input.eventId, input.organizerId],
    );

    const event = eventRes.rows[0];
    if (!event) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return {
        ok: false,
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Evento não encontrado ou acesso negado.',
      };
    }

    // 1. Empty, non-existent ticket code OR ticket belongs to another event
    if (!normalizedCode) {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'invalid_ticket',
        message: CHECK_IN_MESSAGES.INVALID_TICKET,
      };
    }

    const ticketRes = await client.query<{
      id: string;
      event_id: string;
      status: TicketStatus;
      checked_in: boolean;
    }>(
      `
        SELECT id, event_id, status, checked_in
        FROM tickets
        WHERE code = $1
        FOR UPDATE
      `,
      [normalizedCode],
    );

    const ticket = ticketRes.rows[0];
    if (!ticket || ticket.event_id !== event.id) {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'invalid_ticket',
        message: CHECK_IN_MESSAGES.INVALID_TICKET,
      };
    }

    // 2. Event is cancelled
    if (event.status === 'cancelled') {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'event_cancelled',
        message: CHECK_IN_MESSAGES.EVENT_CANCELLED,
      };
    }

    // 3. Ticket is not confirmed
    if (ticket.status !== 'confirmed') {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'not_confirmed',
        message: CHECK_IN_MESSAGES.NOT_CONFIRMED,
      };
    }

    // 4. Ticket was already checked in
    if (Boolean(ticket.checked_in)) {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'already_used',
        message: CHECK_IN_MESSAGES.ALREADY_USED,
      };
    }

    // 5. Approve check-in atomically
    const updateRes = await client.query(
      `
        UPDATE tickets
        SET checked_in = true,
            checked_in_at = NOW(),
            updated_at = NOW()
        WHERE id = $1 AND checked_in = false
      `,
      [ticket.id],
    );

    if ((updateRes.rowCount ?? 0) === 0) {
      await client.query('COMMIT');
      inTransaction = false;
      return {
        ok: true,
        outcome: 'already_used',
        message: CHECK_IN_MESSAGES.ALREADY_USED,
      };
    }

    await client.query('COMMIT');
    inTransaction = false;

    return {
      ok: true,
      outcome: 'approved',
      message: CHECK_IN_MESSAGES.APPROVED,
    };
  } catch (err) {
    if (inTransaction) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function cancelEvent(
  pool: DbPool,
  input: CancelEventInput,
): Promise<CancelEventResult> {
  if (!input.eventId || !input.organizerId) {
    return {
      ok: false,
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Evento não encontrado ou acesso negado.',
    };
  }

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const eventRes = await client.query<{
      id: string;
      organizer_id: string;
      status: EventStatus;
    }>(
      `
        SELECT id, organizer_id, status
        FROM events
        WHERE id = $1 AND organizer_id = $2
        FOR UPDATE
      `,
      [input.eventId, input.organizerId],
    );

    const event = eventRes.rows[0];
    if (!event) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return {
        ok: false,
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Evento não encontrado ou acesso negado.',
      };
    }

    if (event.status !== 'published') {
      await client.query('ROLLBACK');
      inTransaction = false;
      if (event.status === 'cancelled') {
        return {
          ok: false,
          statusCode: 409,
          code: 'ALREADY_CANCELLED',
          message: 'Este evento já está cancelado.',
        };
      }
      return {
        ok: false,
        statusCode: 409,
        code: 'EVENT_NOT_PUBLISHED',
        message: 'Apenas eventos publicados podem ser cancelados.',
      };
    }

    // Lock all tickets for this event in deterministic order to prevent concurrent gateway transitions
    await client.query(
      `SELECT id FROM tickets WHERE event_id = $1 ORDER BY id FOR UPDATE`,
      [event.id],
    );

    const eventUpdateRes = await client.query(
      `
        UPDATE events
        SET status = 'cancelled',
            cancelled_at = NOW(),
            updated_at = NOW()
        WHERE id = $1 AND organizer_id = $2 AND status = 'published'
      `,
      [event.id, input.organizerId],
    );

    if ((eventUpdateRes.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return {
        ok: false,
        statusCode: 409,
        code: 'EVENT_NOT_PUBLISHED',
        message: 'Não foi possível cancelar este evento.',
      };
    }

    const refundedRes = await client.query(
      `
        UPDATE tickets
        SET status = 'refunded',
            updated_at = NOW()
        WHERE event_id = $1 AND status = 'confirmed'
      `,
      [event.id],
    );

    const cancelledRes = await client.query(
      `
        UPDATE tickets
        SET status = 'cancelled',
            updated_at = NOW()
        WHERE event_id = $1 AND status = 'pending'
      `,
      [event.id],
    );

    await client.query('COMMIT');
    inTransaction = false;

    return {
      ok: true,
      eventId: event.id,
      refundedCount: refundedRes.rowCount ?? 0,
      cancelledCount: cancelledRes.rowCount ?? 0,
    };
  } catch (err) {
    if (inTransaction) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw err;
  } finally {
    client.release();
  }
}
