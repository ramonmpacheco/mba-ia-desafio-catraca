import crypto from 'node:crypto';
import type { DbPool } from '../../db/pool.js';
import { parsePriceToCents } from '../../ui/layout.js';

export type DbQueryable = Pick<DbPool, 'query'>;

export type EventStatus = 'draft' | 'published' | 'cancelled';

export interface EventRecord {
  id: string;
  organizerId: string;
  name: string;
  startsAt: Date;
  location: string;
  capacity: number;
  priceCents: number;
  status: EventStatus;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EventWithSeats extends EventRecord {
  occupiedSeats: number;
  availableSeats: number;
}

export type EventDomainErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_NAME'
  | 'INVALID_LOCATION'
  | 'INVALID_STARTS_AT'
  | 'INVALID_CAPACITY'
  | 'INVALID_PRICE'
  | 'CAPACITY_BELOW_OCCUPIED'
  | 'EVENT_CANCELLED'
  | 'ALREADY_PUBLISHED';

export interface EventDomainFailure {
  ok: false;
  statusCode: 404 | 422;
  code: EventDomainErrorCode;
  message: string;
}

export interface CreateEventInput {
  organizerId: string;
  name: unknown;
  startsAt: unknown;
  location: unknown;
  capacity: unknown;
  price: unknown;
}

export type CreateEventResult =
  | { ok: true; event: EventRecord }
  | EventDomainFailure;

export interface UpdateEventInput {
  eventId: string;
  organizerId: string;
  name: unknown;
  startsAt: unknown;
  location: unknown;
  capacity: unknown;
  price: unknown;
}

export interface UpdateEventOptions {
  now?: Date;
  occupiedSeatsOverride?: number;
}

export type UpdateEventResult =
  | { ok: true; event: EventWithSeats }
  | EventDomainFailure;

export type PublishEventResult =
  | { ok: true; event: EventRecord }
  | EventDomainFailure;

interface EventRow {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date | string;
  location: string;
  capacity: number;
  price_cents: number;
  status: EventStatus;
  cancelled_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface EventRowWithOccupied extends EventRow {
  occupied_seats: number;
}

const EVENT_COLUMNS = `
  id,
  organizer_id,
  name,
  starts_at,
  location,
  capacity,
  price_cents,
  status,
  cancelled_at,
  created_at,
  updated_at
`;

function mapEventRow(row: EventRow): EventRecord {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    startsAt: row.starts_at instanceof Date ? row.starts_at : new Date(row.starts_at),
    location: row.location,
    capacity: Number(row.capacity),
    priceCents: Number(row.price_cents),
    status: row.status,
    cancelledAt:
      row.cancelled_at === null
        ? null
        : row.cancelled_at instanceof Date
          ? row.cancelled_at
          : new Date(row.cancelled_at),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

export function parseCapacity(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
  }
  return null;
}

export function parseStartsAt(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : new Date(raw.getTime());
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(
      trimmed,
    );
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const normalized =
    trimmed.includes(' ') && !trimmed.includes('T') && !trimmed.includes('t')
      ? trimmed.replace(' ', 'T')
      : trimmed;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

interface ValidatedEventFields {
  name: string;
  location: string;
  startsAt: Date;
  capacity: number;
  priceCents: number;
}

function validateEventFields(
  input: {
    name: unknown;
    location: unknown;
    startsAt: unknown;
    capacity: unknown;
    price: unknown;
  },
  now: Date,
): { ok: true; data: ValidatedEventFields } | EventDomainFailure {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) {
    return {
      ok: false,
      statusCode: 422,
      code: 'INVALID_NAME',
      message: 'Informe o nome do evento.',
    };
  }

  const location = typeof input.location === 'string' ? input.location.trim() : '';
  if (!location) {
    return {
      ok: false,
      statusCode: 422,
      code: 'INVALID_LOCATION',
      message: 'Informe o local do evento.',
    };
  }

  const startsAt = parseStartsAt(input.startsAt);
  if (!startsAt || startsAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      statusCode: 422,
      code: 'INVALID_STARTS_AT',
      message: 'A data e hora de início do evento devem estar no futuro.',
    };
  }

  const capacity = parseCapacity(input.capacity);
  if (capacity === null) {
    return {
      ok: false,
      statusCode: 422,
      code: 'INVALID_CAPACITY',
      message: 'A lotação deve ser um número inteiro maior ou igual a 1.',
    };
  }

  const priceCents = parsePriceToCents(input.price);
  if (priceCents === null || priceCents <= 0) {
    return {
      ok: false,
      statusCode: 422,
      code: 'INVALID_PRICE',
      message: 'Informe um preço em reais maior que zero.',
    };
  }

  return {
    ok: true,
    data: { name, location, startsAt, capacity, priceCents },
  };
}

export function computeAvailableSeats(
  status: EventStatus,
  capacity: number,
  occupiedSeats: number,
): number {
  if (status === 'cancelled') {
    return 0;
  }
  return Math.max(0, capacity - occupiedSeats);
}

export async function hasTicketsTable(db: DbQueryable): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    `SELECT to_regclass('public.tickets') IS NOT NULL AS exists`,
  );
  return result.rows[0]?.exists === true;
}

export async function getOccupiedSeats(
  db: DbQueryable,
  eventId: string,
): Promise<number> {
  if (!(await hasTicketsTable(db))) {
    return 0;
  }

  const result = await db.query<{ count: number }>(
    `
      SELECT COUNT(*)::int AS count
      FROM tickets
      WHERE event_id = $1
        AND status IN ('pending', 'confirmed')
    `,
    [eventId],
  );
  return result.rows[0]?.count ?? 0;
}

export async function getEventSeatMetrics(
  db: DbQueryable,
  eventId: string,
): Promise<{ occupiedSeats: number; availableSeats: number } | null> {
  const eventRes = await db.query<{ status: EventStatus; capacity: number }>(
    `SELECT status, capacity FROM events WHERE id = $1`,
    [eventId],
  );
  const row = eventRes.rows[0];
  if (!row) {
    return null;
  }

  const occupiedSeats = await getOccupiedSeats(db, eventId);
  const availableSeats = computeAvailableSeats(
    row.status,
    Number(row.capacity),
    occupiedSeats,
  );
  return { occupiedSeats, availableSeats };
}

export async function createEvent(
  db: DbQueryable,
  input: CreateEventInput,
  options?: { now?: Date },
): Promise<CreateEventResult> {
  const now = options?.now ?? new Date();
  const validated = validateEventFields(input, now);
  if (!validated.ok) {
    return validated;
  }

  const { name, location, startsAt, capacity, priceCents } = validated.data;
  const id = `evt_${crypto.randomBytes(8).toString('hex')}`;

  const result = await db.query<EventRow>(
    `
      INSERT INTO events (id, organizer_id, name, starts_at, location, capacity, price_cents, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
      RETURNING ${EVENT_COLUMNS}
    `,
    [id, input.organizerId, name, startsAt, location, capacity, priceCents],
  );

  const created = result.rows[0];
  if (!created) {
    throw new Error('Failed to insert event record');
  }

  return {
    ok: true,
    event: mapEventRow(created),
  };
}

export async function getEventForOrganizer(
  db: DbQueryable,
  eventId: string,
  organizerId: string,
): Promise<EventRecord | null> {
  if (!eventId || !organizerId) {
    return null;
  }

  const result = await db.query<EventRow>(
    `
      SELECT ${EVENT_COLUMNS}
      FROM events
      WHERE id = $1 AND organizer_id = $2
    `,
    [eventId, organizerId],
  );

  const row = result.rows[0];
  return row ? mapEventRow(row) : null;
}

export async function getEventForOrganizerWithSeats(
  db: DbQueryable,
  eventId: string,
  organizerId: string,
): Promise<EventWithSeats | null> {
  const event = await getEventForOrganizer(db, eventId, organizerId);
  if (!event) {
    return null;
  }

  const occupiedSeats = await getOccupiedSeats(db, event.id);
  const availableSeats = computeAvailableSeats(
    event.status,
    event.capacity,
    occupiedSeats,
  );

  return {
    ...event,
    occupiedSeats,
    availableSeats,
  };
}

export async function listOrganizerEventsWithSeats(
  db: DbQueryable,
  organizerId: string,
): Promise<EventWithSeats[]> {
  const ticketsExist = await hasTicketsTable(db);

  const result = ticketsExist
    ? await db.query<EventRowWithOccupied>(
        `
          SELECT
            e.id,
            e.organizer_id,
            e.name,
            e.starts_at,
            e.location,
            e.capacity,
            e.price_cents,
            e.status,
            e.cancelled_at,
            e.created_at,
            e.updated_at,
            COALESCE((
              SELECT COUNT(*)::int
              FROM tickets t
              WHERE t.event_id = e.id
                AND t.status IN ('pending', 'confirmed')
            ), 0) AS occupied_seats
          FROM events e
          WHERE e.organizer_id = $1
          ORDER BY e.created_at DESC, e.starts_at ASC
        `,
        [organizerId],
      )
    : await db.query<EventRowWithOccupied>(
        `
          SELECT
            ${EVENT_COLUMNS},
            0::int AS occupied_seats
          FROM events
          WHERE organizer_id = $1
          ORDER BY created_at DESC, starts_at ASC
        `,
        [organizerId],
      );

  return result.rows.map((row) => {
    const event = mapEventRow(row);
    const occupiedSeats = Number(row.occupied_seats ?? 0);
    return {
      ...event,
      occupiedSeats,
      availableSeats: computeAvailableSeats(event.status, event.capacity, occupiedSeats),
    };
  });
}

export async function listPublishedEventsWithSeats(
  db: DbQueryable,
): Promise<EventWithSeats[]> {
  const ticketsExist = await hasTicketsTable(db);

  const result = ticketsExist
    ? await db.query<EventRowWithOccupied>(
        `
          SELECT
            e.id,
            e.organizer_id,
            e.name,
            e.starts_at,
            e.location,
            e.capacity,
            e.price_cents,
            e.status,
            e.cancelled_at,
            e.created_at,
            e.updated_at,
            COALESCE((
              SELECT COUNT(*)::int
              FROM tickets t
              WHERE t.event_id = e.id
                AND t.status IN ('pending', 'confirmed')
            ), 0) AS occupied_seats
          FROM events e
          WHERE e.status = 'published'
          ORDER BY e.starts_at ASC, e.created_at ASC
        `,
      )
    : await db.query<EventRowWithOccupied>(
        `
          SELECT
            ${EVENT_COLUMNS},
            0::int AS occupied_seats
          FROM events
          WHERE status = 'published'
          ORDER BY starts_at ASC, created_at ASC
        `,
      );

  return result.rows.map((row) => {
    const event = mapEventRow(row);
    const occupiedSeats = Number(row.occupied_seats ?? 0);
    return {
      ...event,
      occupiedSeats,
      availableSeats: computeAvailableSeats(event.status, event.capacity, occupiedSeats),
    };
  });
}

export async function getPublishedEventWithSeats(
  db: DbQueryable,
  eventId: string,
): Promise<EventWithSeats | null> {
  if (!eventId) {
    return null;
  }

  const result = await db.query<EventRow>(
    `
      SELECT ${EVENT_COLUMNS}
      FROM events
      WHERE id = $1 AND status = 'published'
    `,
    [eventId],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const event = mapEventRow(row);
  const occupiedSeats = await getOccupiedSeats(db, event.id);
  const availableSeats = computeAvailableSeats(
    event.status,
    event.capacity,
    occupiedSeats,
  );

  return {
    ...event,
    occupiedSeats,
    availableSeats,
  };
}

export async function updateEvent(
  pool: DbPool,
  input: UpdateEventInput,
  options?: UpdateEventOptions,
): Promise<UpdateEventResult> {
  const now = options?.now ?? new Date();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existingRes = await client.query<EventRow>(
      `
        SELECT ${EVENT_COLUMNS}
        FROM events
        WHERE id = $1 AND organizer_id = $2
        FOR UPDATE
      `,
      [input.eventId, input.organizerId],
    );

    const existingRow = existingRes.rows[0];
    if (!existingRow) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Evento não encontrado ou acesso negado.',
      };
    }

    if (existingRow.status === 'cancelled') {
      await client.query('ROLLBACK');
      return {
        ok: false,
        statusCode: 422,
        code: 'EVENT_CANCELLED',
        message: 'Eventos cancelados não podem ser editados.',
      };
    }

    const validated = validateEventFields(input, now);
    if (!validated.ok) {
      await client.query('ROLLBACK');
      return validated;
    }

    const { name, location, startsAt, capacity, priceCents } = validated.data;

    const occupiedSeats =
      options?.occupiedSeatsOverride !== undefined
        ? options.occupiedSeatsOverride
        : await getOccupiedSeats(client, existingRow.id);

    if (capacity < occupiedSeats) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        statusCode: 422,
        code: 'CAPACITY_BELOW_OCCUPIED',
        message: `A lotação não pode ser menor que o número de vagas já ocupadas (${occupiedSeats}).`,
      };
    }

    const updatedRes = await client.query<EventRow>(
      `
        UPDATE events
        SET name = $1,
            starts_at = $2,
            location = $3,
            capacity = $4,
            price_cents = $5,
            updated_at = NOW()
        WHERE id = $6 AND organizer_id = $7
        RETURNING ${EVENT_COLUMNS}
      `,
      [name, startsAt, location, capacity, priceCents, existingRow.id, input.organizerId],
    );

    const updatedRow = updatedRes.rows[0];
    if (!updatedRow) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Evento não encontrado ou acesso negado.',
      };
    }

    await client.query('COMMIT');

    const updated = mapEventRow(updatedRow);
    return {
      ok: true,
      event: {
        ...updated,
        occupiedSeats,
        availableSeats: computeAvailableSeats(
          updated.status,
          updated.capacity,
          occupiedSeats,
        ),
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function publishEvent(
  db: DbQueryable,
  eventId: string,
  organizerId: string,
): Promise<PublishEventResult> {
  const existing = await getEventForOrganizer(db, eventId, organizerId);
  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Evento não encontrado ou acesso negado.',
    };
  }

  if (existing.status === 'cancelled') {
    return {
      ok: false,
      statusCode: 422,
      code: 'EVENT_CANCELLED',
      message: 'Eventos cancelados não podem ser republicados.',
    };
  }

  if (existing.status !== 'draft') {
    return {
      ok: false,
      statusCode: 422,
      code: 'ALREADY_PUBLISHED',
      message: 'Apenas eventos em rascunho podem ser publicados.',
    };
  }

  const updatedRes = await db.query<EventRow>(
    `
      UPDATE events
      SET status = 'published',
          updated_at = NOW()
      WHERE id = $1 AND organizer_id = $2 AND status = 'draft'
      RETURNING ${EVENT_COLUMNS}
    `,
    [eventId, organizerId],
  );

  const updatedRow = updatedRes.rows[0];
  if (!updatedRow) {
    return {
      ok: false,
      statusCode: 422,
      code: 'ALREADY_PUBLISHED',
      message: 'Não foi possível publicar este evento.',
    };
  }

  return {
    ok: true,
    event: mapEventRow(updatedRow),
  };
}
