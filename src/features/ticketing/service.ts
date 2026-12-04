import crypto from 'node:crypto';
import type { DbPool } from '../../db/pool.js';
import type { DbQueryable, EventStatus } from '../events/service.js';
import {
  isValidCardNumber,
  resolveSimulatedGateway,
  type GatewayTargetStatus,
} from './gateway.js';

export type TicketChannel = 'web' | 'partner';

export type TicketStatus =
  | 'pending'
  | 'confirmed'
  | 'declined'
  | 'cancelled'
  | 'refunded';

export const TICKET_STATUS_LABELS: Readonly<Record<TicketStatus, string>> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};

export type TicketingErrorCode =
  | 'INVALID_CARD'
  | 'INVALID_BUYER'
  | 'EVENT_NOT_AVAILABLE'
  | 'SOLD_OUT';

export class TicketingError extends Error {
  public readonly code: TicketingErrorCode;

  constructor(code: TicketingErrorCode, message: string) {
    super(message);
    this.name = 'TicketingError';
    this.code = code;
  }
}

export function isTicketingError(err: unknown): err is TicketingError {
  return err instanceof TicketingError;
}

export interface TicketRecord {
  id: string;
  eventId: string;
  code: string;
  buyerUserId: string | null;
  buyerEmail: string;
  channel: TicketChannel;
  pricePaidCents: number;
  status: TicketStatus;
  checkedIn: boolean;
  checkedInAt: Date | null;
  gatewayTargetStatus: GatewayTargetStatus;
  gatewayDueAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ParticipantTicketItem extends TicketRecord {
  eventName: string;
  eventStartsAt: Date;
  eventLocation: string;
  eventStatus: EventStatus;
  statusLabel: string;
}

export interface PurchaseTicketInput {
  eventId: string;
  buyerUserId: string | null;
  buyerEmail: string;
  channel: TicketChannel;
  cardNumber: string;
}

interface TicketRow {
  id: string;
  event_id: string;
  code: string;
  buyer_user_id: string | null;
  buyer_email: string;
  channel: TicketChannel;
  price_paid_cents: number;
  status: TicketStatus;
  checked_in: boolean;
  checked_in_at: Date | string | null;
  gateway_target_status: GatewayTargetStatus;
  gateway_due_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ParticipantTicketRow extends TicketRow {
  event_name: string;
  event_starts_at: Date | string;
  event_location: string;
  event_status: EventStatus;
}

const TICKET_COLUMNS = `
  id,
  event_id,
  code,
  buyer_user_id,
  buyer_email,
  channel,
  price_paid_cents,
  status,
  checked_in,
  checked_in_at,
  gateway_target_status,
  gateway_due_at,
  created_at,
  updated_at
`;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateTicketCode(): string {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    const byte = bytes[i] ?? 0;
    code += CODE_ALPHABET[byte & 31];
  }
  return code;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function mapTicketRow(row: TicketRow): TicketRecord {
  return {
    id: row.id,
    eventId: row.event_id,
    code: row.code,
    buyerUserId: row.buyer_user_id,
    buyerEmail: row.buyer_email,
    channel: row.channel,
    pricePaidCents: Number(row.price_paid_cents),
    status: row.status,
    checkedIn: Boolean(row.checked_in),
    checkedInAt: row.checked_in_at === null ? null : toDate(row.checked_in_at),
    gatewayTargetStatus: row.gateway_target_status,
    gatewayDueAt: toDate(row.gateway_due_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

export async function purchaseTicket(
  pool: DbPool,
  input: PurchaseTicketInput,
  gatewayDelayScale = 1,
): Promise<TicketRecord> {
  if (!isValidCardNumber(input.cardNumber)) {
    throw new TicketingError(
      'INVALID_CARD',
      'Informe um número de cartão válido com exatamente 16 dígitos numéricos.',
    );
  }

  const buyerEmail =
    typeof input.buyerEmail === 'string' ? input.buyerEmail.trim().toLowerCase() : '';
  if (!buyerEmail || (input.channel === 'web' && !input.buyerUserId)) {
    throw new TicketingError('INVALID_BUYER', 'Dados do comprador inválidos.');
  }

  if (!input.eventId || typeof input.eventId !== 'string') {
    throw new TicketingError(
      'EVENT_NOT_AVAILABLE',
      'Este evento não está disponível para compra.',
    );
  }

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const eventRes = await client.query<{
      id: string;
      status: EventStatus;
      capacity: number;
      price_cents: number;
    }>(
      `
        SELECT id, status, capacity, price_cents
        FROM events
        WHERE id = $1
        FOR UPDATE
      `,
      [input.eventId],
    );

    const event = eventRes.rows[0];
    if (!event || event.status !== 'published') {
      await client.query('ROLLBACK');
      inTransaction = false;
      throw new TicketingError(
        'EVENT_NOT_AVAILABLE',
        'Este evento não está disponível para compra.',
      );
    }

    const occupiedRes = await client.query<{ occupied: number }>(
      `
        SELECT COUNT(*)::int AS occupied
        FROM tickets
        WHERE event_id = $1
          AND status IN ('pending', 'confirmed')
      `,
      [input.eventId],
    );

    const occupied = Number(occupiedRes.rows[0]?.occupied ?? 0);
    const capacity = Number(event.capacity);

    if (occupied >= capacity) {
      await client.query('ROLLBACK');
      inTransaction = false;
      throw new TicketingError('SOLD_OUT', 'Ingressos esgotados');
    }

    let code = generateTicketCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const existingCode = await client.query<{ exists: number }>(
        `SELECT 1 AS exists FROM tickets WHERE code = $1`,
        [code],
      );
      if (existingCode.rowCount === 0) {
        break;
      }
      code = generateTicketCode();
    }

    const id = `tkt_${crypto.randomBytes(8).toString('hex')}`;
    const gateway = resolveSimulatedGateway(input.cardNumber, gatewayDelayScale);
    const pricePaidCents = Number(event.price_cents);

    const insertRes = await client.query<TicketRow>(
      `
        INSERT INTO tickets (
          id,
          event_id,
          code,
          buyer_user_id,
          buyer_email,
          channel,
          price_paid_cents,
          status,
          checked_in,
          checked_in_at,
          gateway_target_status,
          gateway_due_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', FALSE, NULL, $8, $9)
        RETURNING ${TICKET_COLUMNS}
      `,
      [
        id,
        event.id,
        code,
        input.channel === 'web' ? input.buyerUserId : null,
        buyerEmail,
        input.channel,
        pricePaidCents,
        gateway.targetStatus,
        gateway.dueAt,
      ],
    );

    const insertedRow = insertRes.rows[0];
    if (!insertedRow) {
      throw new Error('Failed to insert ticket record');
    }

    await client.query('COMMIT');
    inTransaction = false;

    return mapTicketRow(insertedRow);
  } catch (err) {
    if (inTransaction) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function getTicketById(
  db: DbQueryable,
  ticketId: string,
): Promise<TicketRecord | null> {
  if (!ticketId || typeof ticketId !== 'string') {
    return null;
  }

  const result = await db.query<TicketRow>(
    `
      SELECT ${TICKET_COLUMNS}
      FROM tickets
      WHERE id = $1
    `,
    [ticketId],
  );

  const row = result.rows[0];
  return row ? mapTicketRow(row) : null;
}

export async function listParticipantTickets(
  db: DbQueryable,
  userId: string,
): Promise<ParticipantTicketItem[]> {
  if (!userId || typeof userId !== 'string') {
    return [];
  }

  const result = await db.query<ParticipantTicketRow>(
    `
      SELECT
        t.id,
        t.event_id,
        t.code,
        t.buyer_user_id,
        t.buyer_email,
        t.channel,
        t.price_paid_cents,
        t.status,
        t.checked_in,
        t.checked_in_at,
        t.gateway_target_status,
        t.gateway_due_at,
        t.created_at,
        t.updated_at,
        e.name AS event_name,
        e.starts_at AS event_starts_at,
        e.location AS event_location,
        e.status AS event_status
      FROM tickets t
      JOIN events e ON e.id = t.event_id
      WHERE t.buyer_user_id = $1
      ORDER BY t.created_at DESC, t.id DESC
    `,
    [userId],
  );

  return result.rows.map((row) => {
    const ticket = mapTicketRow(row);
    return {
      ...ticket,
      eventName: row.event_name,
      eventStartsAt: toDate(row.event_starts_at),
      eventLocation: row.event_location,
      eventStatus: row.event_status,
      statusLabel: TICKET_STATUS_LABELS[ticket.status],
    };
  });
}
