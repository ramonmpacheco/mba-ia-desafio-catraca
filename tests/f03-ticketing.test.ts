import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE_NAME } from '../src/features/auth/index.js';
import { getEventSeatMetrics, getOccupiedSeats } from '../src/features/events/index.js';
import {
  generateTicketCode,
  getTicketById,
  isTicketingError,
  listParticipantTickets,
  processDueGatewayTickets,
  purchaseTicket,
  resolveSimulatedGateway,
  TICKET_STATUS_LABELS,
  TicketingError,
} from '../src/features/ticketing/index.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';

function extractSessionToken(setCookieHeader: string | string[] | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];

  for (const header of headers) {
    const match = new RegExp(`^${SESSION_COOKIE_NAME}=([^;]+)`).exec(header);
    if (match && match[1] !== undefined) {
      return decodeURIComponent(match[1]);
    }
  }
  throw new Error('Session cookie not found in response');
}

function futureIso(daysAhead = 20): string {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
  pollMs = 80,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await sleep(pollMs);
  }
  if (!(await predicate())) {
    throw new Error(`Condition not met within ${timeoutMs}ms`);
  }
}

describe('F03 — Motor Transacional de Compras, Vitrine e Gateway Simulado (ticketing-engine)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;
  let orgAToken: string;
  let seedParticipantToken: string;

  async function createAndPublishEvent(params: {
    name: string;
    capacity: number;
    price: string;
    location?: string;
    startsAt?: string;
  }): Promise<string> {
    const createRes = await app.inject({
      method: 'POST',
      url: '/organizer/events',
      cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      payload: {
        name: params.name,
        startsAt: params.startsAt ?? futureIso(20),
        location: params.location ?? 'Casa Catraca Centro',
        capacity: String(params.capacity),
        price: params.price,
      },
    });
    expect(createRes.statusCode).toBe(302);
    const eventId = createRes.headers.location!.split('/').pop()!;

    const publishRes = await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/publish`,
      cookies: { [SESSION_COOKIE_NAME]: orgAToken },
    });
    expect(publishRes.statusCode).toBe(302);

    return eventId;
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb({ seed: true });
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey: 'catraca_partner_secret_key_2026',
      gatewayDelayScale: 0.05,
    });
    app = await buildApp(config, testDb.pool);
    await app.ready();

    const orgLogin = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
    });
    orgAToken = extractSessionToken(orgLogin.headers['set-cookie']);

    const partLogin = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { email: 'participante@catraca.local', password: 'Part@123' },
    });
    seedParticipantToken = extractSessionToken(partLogin.headers['set-cookie']);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  describe('Simulated gateway deterministic rules and ticket code/labels', () => {
    it('exports canonical PT-BR status labels and generates 8-char uppercase alphanumeric codes', () => {
      expect(TICKET_STATUS_LABELS).toEqual({
        pending: 'pendente',
        confirmed: 'confirmado',
        declined: 'recusado',
        cancelled: 'cancelado',
        refunded: 'estornado',
      });

      for (let i = 0; i < 50; i++) {
        const code = generateTicketCode();
        expect(code).toMatch(/^[A-Z0-9]{8}$/);
      }
    });

    it('resolves card suffixes 0001..0004 and fallback suffixes with exact latency windows (R08)', () => {
      const fixedNow = new Date('2026-12-04T12:00:00.000Z');

      const min0001 = resolveSimulatedGateway('4000000000000001', 1, {
        now: fixedNow,
        random: () => 0,
      });
      const max0001 = resolveSimulatedGateway('4000000000000001', 1, {
        now: fixedNow,
        random: () => 1,
      });
      expect(min0001.targetStatus).toBe('confirmed');
      expect(min0001.delayMs).toBe(2200);
      expect(max0001.delayMs).toBe(4200);

      const min0002 = resolveSimulatedGateway('4000000000000002', 1, {
        now: fixedNow,
        random: () => 0,
      });
      const max0002 = resolveSimulatedGateway('4000000000000002', 1, {
        now: fixedNow,
        random: () => 1,
      });
      expect(min0002.targetStatus).toBe('declined');
      expect(min0002.delayMs).toBe(2200);
      expect(max0002.delayMs).toBe(4200);

      const min0003 = resolveSimulatedGateway('4000000000000003', 1, {
        now: fixedNow,
        random: () => 0,
      });
      const max0003 = resolveSimulatedGateway('4000000000000003', 1, {
        now: fixedNow,
        random: () => 1,
      });
      expect(min0003.targetStatus).toBe('confirmed');
      expect(min0003.delayMs).toBe(31000);
      expect(max0003.delayMs).toBe(38000);

      const min0004 = resolveSimulatedGateway('4000000000000004', 1, {
        now: fixedNow,
        random: () => 0,
      });
      const max0004 = resolveSimulatedGateway('4000000000000004', 1, {
        now: fixedNow,
        random: () => 1,
      });
      expect(min0004.targetStatus).toBe('declined');
      expect(min0004.delayMs).toBe(31000);
      expect(max0004.delayMs).toBe(38000);

      const otherCard = resolveSimulatedGateway('4000000000009999', 1, {
        now: fixedNow,
        random: () => 0.5,
      });
      expect(otherCard.targetStatus).toBe('declined');
      expect(otherCard.delayMs).toBe(3200);
      expect(otherCard.dueAt.getTime() - fixedNow.getTime()).toBe(3200);
    });
  });

  describe('CT-F03-01: Storefront purchase, card validation, /my-tickets PT-BR labels, and real-scale 0001 approval (R06, R08, R09, CF-02)', () => {
    it('enforces visitor and organizer access guards on purchase box, POST /events/:id/purchase, and GET /my-tickets', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Show Guarda Acesso',
        capacity: 5,
        price: '60,00',
      });

      // Visitor sees invite to login/signup on event page, and is redirected to /login on protected routes
      const visitorEventPage = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
      });
      expect(visitorEventPage.statusCode).toBe(200);
      expect(visitorEventPage.body).toContain('/login');
      expect(visitorEventPage.body).toContain('/signup');
      expect(visitorEventPage.body).not.toContain(`action="/events/${eventId}/purchase"`);

      const visitorPurchase = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        payload: { cardNumber: '4000000000000001' },
      });
      expect(visitorPurchase.statusCode).toBe(302);
      expect(visitorPurchase.headers.location).toBe('/login');

      const visitorMyTickets = await app.inject({
        method: 'GET',
        url: '/my-tickets',
      });
      expect(visitorMyTickets.statusCode).toBe(302);
      expect(visitorMyTickets.headers.location).toBe('/login');

      // Organizer sees notice on event page and receives 403 on participant-only routes
      const orgEventPage = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(orgEventPage.statusCode).toBe(200);
      expect(orgEventPage.body).toContain('Contas de organizador');
      expect(orgEventPage.body).not.toContain(`action="/events/${eventId}/purchase"`);

      const orgPurchase = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(orgPurchase.statusCode).toBe(403);

      const orgMyTickets = await app.inject({
        method: 'GET',
        url: '/my-tickets',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(orgMyTickets.statusCode).toBe(403);
    });

    it('rejects invalid card numbers with 422 before creating any ticket and rejects draft/missing events with 404', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Workshop Cartão Inválido',
        capacity: 3,
        price: '75,00',
      });

      const draftCreateRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Evento Rascunho Não Vendável',
          startsAt: futureIso(25),
          location: 'Sala Secreta',
          capacity: '5',
          price: '50,00',
        },
      });
      const draftEventId = draftCreateRes.headers.location!.split('/').pop()!;

      const invalidCards = [
        '123',
        '',
        '400000000000000',
        '40000000000000012',
        '4000abcd00000001',
        ' 4000000000000001 ',
      ];

      for (const badCard of invalidCards) {
        const res = await app.inject({
          method: 'POST',
          url: `/events/${eventId}/purchase`,
          cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
          payload: { cardNumber: badCard },
        });
        expect(res.statusCode).toBe(422);
        expect(res.body).toContain('role="alert"');
        expect(res.body).toContain('Workshop Cartão Inválido');
      }

      const countAfterInvalid = await testDb.pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM tickets WHERE event_id = $1',
        [eventId],
      );
      expect(countAfterInvalid.rows[0]?.count).toBe(0);

      // Service-level INVALID_CARD check
      await expect(
        purchaseTicket(testDb.pool, {
          eventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '123',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_CARD' });

      // Draft event and non-existent event return 404 on purchase
      const draftPurchase = await app.inject({
        method: 'POST',
        url: `/events/${draftEventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(draftPurchase.statusCode).toBe(404);

      const missingPurchase = await app.inject({
        method: 'POST',
        url: '/events/evt_inexistente_999/purchase',
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(missingPurchase.statusCode).toBe(404);
    });

    it('allows newly registered participant (CF-02) to buy with 0001 at GATEWAY_DELAY_SCALE=1, seeing pendente immediately and confirmado within 5s', async () => {
      const realScaleDb = await createIsolatedTestDb({ seed: true });
      const realScaleApp = await buildApp(
        loadConfig({
          databaseUrl: realScaleDb.databaseUrl,
          partnerApiKey: 'catraca_partner_secret_key_2026',
          gatewayDelayScale: 1,
        }),
        realScaleDb.pool,
      );
      await realScaleApp.ready();

      try {
        // Organizer publishes event
        const orgLogin = await realScaleApp.inject({
          method: 'POST',
          url: '/login',
          payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
        });
        const orgCookie = extractSessionToken(orgLogin.headers['set-cookie']);

        const createEvt = await realScaleApp.inject({
          method: 'POST',
          url: '/organizer/events',
          cookies: { [SESSION_COOKIE_NAME]: orgCookie },
          payload: {
            name: 'Noite Jazz no Porão',
            startsAt: futureIso(14),
            location: 'Porão 42',
            capacity: '4',
            price: '95,00',
          },
        });
        const eventId = createEvt.headers.location!.split('/').pop()!;
        await realScaleApp.inject({
          method: 'POST',
          url: `/organizer/events/${eventId}/publish`,
          cookies: { [SESSION_COOKIE_NAME]: orgCookie },
        });

        // Newly registered participant via Web UI (CF-02: F01 -> F03)
        const signupRes = await realScaleApp.inject({
          method: 'POST',
          url: '/signup',
          payload: {
            name: 'Marina Compradora',
            email: 'marina.compradora@example.com',
            password: 'Marina@123',
          },
        });
        expect(signupRes.statusCode).toBe(302);
        const marinaToken = extractSessionToken(signupRes.headers['set-cookie']);

        // Event page displays purchase form to authenticated participant
        const detailPage = await realScaleApp.inject({
          method: 'GET',
          url: `/events/${eventId}`,
          cookies: { [SESSION_COOKIE_NAME]: marinaToken },
        });
        expect(detailPage.statusCode).toBe(200);
        expect(detailPage.body).toContain(`action="/events/${eventId}/purchase"`);
        expect(detailPage.body).toContain('name="cardNumber"');
        expect(detailPage.body).toContain('4 vagas disponíveis');

        // Purchase responds immediately without waiting for the 2–5s gateway
        const startedAt = Date.now();
        const purchaseRes = await realScaleApp.inject({
          method: 'POST',
          url: `/events/${eventId}/purchase`,
          cookies: { [SESSION_COOKIE_NAME]: marinaToken },
          payload: { cardNumber: '4000000000000001' },
        });
        const responseElapsedMs = Date.now() - startedAt;

        expect(purchaseRes.statusCode).toBe(302);
        expect(purchaseRes.headers.location).toBe('/my-tickets');
        expect(responseElapsedMs).toBeLessThan(1500);

        // Immediate GET /my-tickets shows event name, "pendente", and unique 8-char code
        const myTicketsImmediate = await realScaleApp.inject({
          method: 'GET',
          url: '/my-tickets',
          cookies: { [SESSION_COOKIE_NAME]: marinaToken },
        });
        expect(myTicketsImmediate.statusCode).toBe(200);
        expect(myTicketsImmediate.body).toContain('Noite Jazz no Porão');
        expect(myTicketsImmediate.body).toContain('R$ 95,00');
        expect(myTicketsImmediate.body).toContain('pendente');
        const codeMatch = /<code>([A-Z0-9]{8})<\/code>/.exec(myTicketsImmediate.body);
        expect(codeMatch).not.toBeNull();
        const ticketCode = codeMatch![1]!;

        // Seat is immediately occupied while pending (4 -> 3 vagas disponíveis)
        const storefrontDuringPending = await realScaleApp.inject({
          method: 'GET',
          url: `/events/${eventId}`,
        });
        expect(storefrontDuringPending.body).toContain('3 vagas disponíveis');

        // Seed participant only sees their own tickets (empty), never Marina's ticket (CF-02)
        const seedPartLogin = await realScaleApp.inject({
          method: 'POST',
          url: '/login',
          payload: { email: 'participante@catraca.local', password: 'Part@123' },
        });
        const seedPartCookie = extractSessionToken(seedPartLogin.headers['set-cookie']);
        const otherParticipantTickets = await realScaleApp.inject({
          method: 'GET',
          url: '/my-tickets',
          cookies: { [SESSION_COOKIE_NAME]: seedPartCookie },
        });
        expect(otherParticipantTickets.statusCode).toBe(200);
        expect(otherParticipantTickets.body).not.toContain(ticketCode);
        expect(otherParticipantTickets.body).not.toContain('Noite Jazz no Porão');

        // Within 5 seconds (GATEWAY_DELAY_SCALE=1), background worker transitions 0001 -> confirmado
        await waitForCondition(async () => {
          const res = await realScaleApp.inject({
            method: 'GET',
            url: '/my-tickets',
            cookies: { [SESSION_COOKIE_NAME]: marinaToken },
          });
          return res.body.includes('confirmado');
        }, 5000);

        const myTicketsConfirmed = await realScaleApp.inject({
          method: 'GET',
          url: '/my-tickets',
          cookies: { [SESSION_COOKIE_NAME]: marinaToken },
        });
        expect(myTicketsConfirmed.body).toContain('Noite Jazz no Porão');
        expect(myTicketsConfirmed.body).toContain('confirmado');
        expect(myTicketsConfirmed.body).toContain(`<code>${ticketCode}</code>`);
      } finally {
        await realScaleApp.close();
        await realScaleDb.cleanup();
      }
    }, 15000);

    it('renders all 5 Portuguese status labels accurately in GET /my-tickets (R09)', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Festival Rótulos PT-BR',
        capacity: 10,
        price: '50,00',
      });

      const signupRes = await app.inject({
        method: 'POST',
        url: '/signup',
        payload: {
          name: 'Carlos Status',
          email: 'carlos.status@example.com',
          password: 'Carlos@123',
        },
      });
      const carlosToken = extractSessionToken(signupRes.headers['set-cookie']);
      const userRes = await testDb.pool.query<{ id: string }>(
        'SELECT id FROM users WHERE email = $1',
        ['carlos.status@example.com'],
      );
      const carlosId = userRes.rows[0]!.id;

      await testDb.pool.query(
        `
          INSERT INTO tickets (
            id, event_id, code, buyer_user_id, buyer_email, channel,
            price_paid_cents, status, gateway_target_status, gateway_due_at
          ) VALUES
            ('tkt_lbl_1', $1, 'LBLPEND1', $2, 'carlos.status@example.com', 'web', 5000, 'pending', 'confirmed', NOW() + INTERVAL '1 hour'),
            ('tkt_lbl_2', $1, 'LBLCONF2', $2, 'carlos.status@example.com', 'web', 5000, 'confirmed', 'confirmed', NOW() + INTERVAL '1 hour'),
            ('tkt_lbl_3', $1, 'LBLDECL3', $2, 'carlos.status@example.com', 'web', 5000, 'declined', 'declined', NOW() + INTERVAL '1 hour'),
            ('tkt_lbl_4', $1, 'LBLCANC4', $2, 'carlos.status@example.com', 'web', 5000, 'cancelled', 'confirmed', NOW() + INTERVAL '1 hour'),
            ('tkt_lbl_5', $1, 'LBLREFU5', $2, 'carlos.status@example.com', 'web', 5000, 'refunded', 'confirmed', NOW() + INTERVAL '1 hour')
        `,
        [eventId, carlosId],
      );

      const items = await listParticipantTickets(testDb.pool, carlosId);
      expect(items.map((i) => i.statusLabel).sort()).toEqual([
        'cancelado',
        'confirmado',
        'estornado',
        'pendente',
        'recusado',
      ]);

      const myTicketsRes = await app.inject({
        method: 'GET',
        url: '/my-tickets',
        cookies: { [SESSION_COOKIE_NAME]: carlosToken },
      });
      expect(myTicketsRes.statusCode).toBe(200);
      for (const expected of [
        'pendente',
        'confirmado',
        'recusado',
        'cancelado',
        'estornado',
        'LBLPEND1',
        'LBLCONF2',
        'LBLDECL3',
        'LBLCANC4',
        'LBLREFU5',
      ]) {
        expect(myTicketsRes.body).toContain(expected);
      }
    });
  });

  describe('CT-F03-02: Gateway declines (0002, 0004, other) free occupied seats; 0003 approves; cancelled events stay immutable (R05, R08, R11 prep)', () => {
    it('occupies seat while pending with 0002 and restores available seat once declined (R05, R08)', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Meetup Vaga Devolvida',
        capacity: 2,
        price: '110,00',
      });

      // Initially 2 available seats
      const beforePage = await app.inject({ method: 'GET', url: `/events/${eventId}` });
      expect(beforePage.body).toContain('2 vagas disponíveis');

      // Buy with 0002 using explicit slow scale on service or app route (app scale is 0.05 -> ~110-210ms)
      // Use scale=0.4 via purchaseTicket so we can deterministically inspect pending state first
      const ticket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000002',
        },
        0.4, // ~880ms - 1680ms
      );

      expect(ticket.status).toBe('pending');
      expect(ticket.gatewayTargetStatus).toBe('declined');

      // During pending: 1 seat occupied, 1 available on storefront and GET /
      const duringHome = await app.inject({ method: 'GET', url: '/' });
      expect(duringHome.body).toContain('1 vaga disponível');

      const duringDetail = await app.inject({ method: 'GET', url: `/events/${eventId}` });
      expect(duringDetail.body).toContain('1 vaga disponível');

      // Wait for worker to transition pending -> declined
      await waitForCondition(async () => {
        const current = await getTicketById(testDb.pool, ticket.id);
        return current?.status === 'declined';
      }, 4000);

      // Seat is released back to 2 available seats!
      const metricsAfter = await getEventSeatMetrics(testDb.pool, eventId);
      expect(metricsAfter).toEqual({ occupiedSeats: 0, availableSeats: 2 });

      const afterDetail = await app.inject({ method: 'GET', url: `/events/${eventId}` });
      expect(afterDetail.body).toContain('2 vagas disponíveis');

      const myTickets = await app.inject({
        method: 'GET',
        url: '/my-tickets',
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(myTickets.body).toContain('recusado');
      expect(myTickets.body).toContain(ticket.code);
    });

    it('processes slow suffixes 0003 (confirmed) and 0004 (declined releasing seat), fallback suffix, partner channel, and ignores cancelled events (R08, R11)', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Show Lento e Parceiro',
        capacity: 4,
        price: '120,00',
      });

      // 0003 -> confirmed, 0004 -> declined, 5555 -> declined (also testing partner channel with buyerUserId: null)
      const t0003 = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000003',
        },
        0.005, // ~155-190ms
      );
      const t0004 = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'parceiro@externo.com',
          channel: 'partner',
          cardNumber: '4000000000000004',
        },
        0.005,
      );
      const tOther = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'outro@externo.com',
          channel: 'partner',
          cardNumber: '4000000000005555',
        },
        0.02,
      );

      expect(t0004.buyerUserId).toBeNull();
      expect(t0004.channel).toBe('partner');

      await waitForCondition(async () => {
        const a = await getTicketById(testDb.pool, t0003.id);
        const b = await getTicketById(testDb.pool, t0004.id);
        const c = await getTicketById(testDb.pool, tOther.id);
        return (
          a?.status === 'confirmed' &&
          b?.status === 'declined' &&
          c?.status === 'declined'
        );
      }, 3000);

      // Only t0003 remains occupying a seat (1 occupied, 3 available)
      expect(await getOccupiedSeats(testDb.pool, eventId)).toBe(1);

      // R11 guarantee: late gateway due ticket on a cancelled event is never mutated by processDueGatewayTickets
      const cancelledEventId = await createAndPublishEvent({
        name: 'Evento Cancelado Imutável',
        capacity: 3,
        price: '90,00',
      });
      const lateTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId: cancelledEventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000003',
        },
        1, // 31-38s in future initially
      );

      // Simulate event cancellation and make gateway_due_at overdue
      await testDb.pool.query(
        `UPDATE events SET status = 'cancelled', cancelled_at = NOW() WHERE id = $1`,
        [cancelledEventId],
      );
      await testDb.pool.query(
        `UPDATE tickets SET gateway_due_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`,
        [lateTicket.id],
      );

      const updatedRows = await processDueGatewayTickets(testDb.pool);
      expect(updatedRows).toBe(0);
      const afterWorker = await getTicketById(testDb.pool, lateTicket.id);
      expect(afterWorker?.status).toBe('pending');
    });
  });

  describe('CT-F03-03: Sold-out storefront display, 409 purchase rejection, and capacity reduction block (R03, R07, CF-03)', () => {
    it('shows Ingressos esgotados when availableSeats = 0, rejects extra purchase with 409, and blocks reducing capacity below occupied seats', async () => {
      const startsAt = futureIso(22);
      const eventId = await createAndPublishEvent({
        name: 'Pocket Show Lotação 2',
        capacity: 2,
        price: '70,00',
        startsAt,
      });

      // Buy 2 tickets with 0001 so both stay pending -> confirmed (occupying all 2 seats)
      for (let i = 0; i < 2; i++) {
        const buyRes = await app.inject({
          method: 'POST',
          url: `/events/${eventId}/purchase`,
          cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
          payload: { cardNumber: '4000000000000001' },
        });
        expect(buyRes.statusCode).toBe(302);
      }

      // Storefront GET / and GET /events/:id display "Ingressos esgotados" and hide purchase form
      const homeRes = await app.inject({ method: 'GET', url: '/' });
      expect(homeRes.statusCode).toBe(200);
      expect(homeRes.body).toContain('Pocket Show Lotação 2');
      expect(homeRes.body).toContain('Ingressos esgotados');

      const eventRes = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(eventRes.statusCode).toBe(200);
      expect(eventRes.body).toContain('Ingressos esgotados');
      expect(eventRes.body).not.toContain(`action="/events/${eventId}/purchase"`);

      // Extra purchase attempt via HTTP returns 409 with "Ingressos esgotados" and creates no 3rd ticket
      const extraPurchaseRes = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(extraPurchaseRes.statusCode).toBe(409);
      expect(extraPurchaseRes.body).toContain('Ingressos esgotados');

      const ticketCount = await testDb.pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM tickets WHERE event_id = $1',
        [eventId],
      );
      expect(ticketCount.rows[0]?.count).toBe(2);

      // Organizer cannot reduce capacity from 2 to 1 while 2 seats are occupied (CF-03, R03)
      const reduceEditRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Pocket Show Lotação 2',
          startsAt,
          location: 'Casa Catraca Centro',
          capacity: '1',
          price: '70,00',
        },
      });
      expect(reduceEditRes.statusCode).toBe(422);
      expect(reduceEditRes.body).toContain('role="alert"');

      // Increasing capacity to 3 reopens 1 available seat
      const increaseEditRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Pocket Show Lotação 2',
          startsAt,
          location: 'Casa Catraca Centro',
          capacity: '3',
          price: '70,00',
        },
      });
      expect(increaseEditRes.statusCode).toBe(302);

      const reopenedRes = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(reopenedRes.body).toContain('1 vaga disponível');
      expect(reopenedRes.body).toContain(`action="/events/${eventId}/purchase"`);
    });
  });

  describe('CT-F03-04: Historical price_paid_cents preservation across event price edits (R03)', () => {
    it('captures current event price_cents on each purchase without mutating prior tickets when event price changes', async () => {
      const startsAt = futureIso(28);
      const eventId = await createAndPublishEvent({
        name: 'Curso Preço Histórico',
        capacity: 5,
        price: '80,00',
        startsAt,
      });

      const firstTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.02,
      );
      expect(firstTicket.pricePaidCents).toBe(8000);

      // Organizer updates event price from R$ 80,00 to R$ 145,50
      const editPriceRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Curso Preço Histórico',
          startsAt,
          location: 'Casa Catraca Centro',
          capacity: '5',
          price: '145,50',
        },
      });
      expect(editPriceRes.statusCode).toBe(302);

      // Second purchase after price change
      const secondTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: 'usr_part_seed',
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.02,
      );
      expect(secondTicket.pricePaidCents).toBe(14550);

      // Reload first ticket from DB to confirm immutability of price_paid_cents
      const reloadedFirst = await getTicketById(testDb.pool, firstTicket.id);
      const reloadedSecond = await getTicketById(testDb.pool, secondTicket.id);
      expect(reloadedFirst?.pricePaidCents).toBe(8000);
      expect(reloadedSecond?.pricePaidCents).toBe(14550);
    });
  });

  describe('CT-F03-05: Strict concurrency control under simultaneous burst of 30 purchases for 5 seats (R07)', () => {
    it('allows exact 5 successes and 25 SOLD_OUT errors across 30 simultaneous purchaseTicket calls', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Evento Concorrência Serviço 5 Vagas',
        capacity: 5,
        price: '100,00',
      });

      const attempts = Array.from({ length: 30 }, (_, idx) =>
        purchaseTicket(
          testDb.pool,
          {
            eventId,
            buyerUserId: idx % 2 === 0 ? 'usr_part_seed' : null,
            buyerEmail: `buyer${idx}@example.com`,
            channel: idx % 2 === 0 ? 'web' : 'partner',
            cardNumber: '4000000000000001',
          },
          1, // keep pending during burst
        ),
      );

      const results = await Promise.allSettled(attempts);
      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof purchaseTicket>>> =>
          r.status === 'fulfilled',
      );
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );

      expect(fulfilled).toHaveLength(5);
      expect(rejected).toHaveLength(25);

      const uniqueCodes = new Set(fulfilled.map((r) => r.value.code));
      expect(uniqueCodes.size).toBe(5);

      for (const failure of rejected) {
        expect(isTicketingError(failure.reason)).toBe(true);
        expect((failure.reason as TicketingError).code).toBe('SOLD_OUT');
      }

      const dbCount = await testDb.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM tickets WHERE event_id = $1`,
        [eventId],
      );
      expect(dbCount.rows[0]?.count).toBe(5);
    });

    it('allows exact 5 HTTP 302 redirects and 25 HTTP 409 responses across 30 simultaneous POST /events/:id/purchase requests', async () => {
      const eventId = await createAndPublishEvent({
        name: 'Evento Concorrência Vitrine 5 Vagas',
        capacity: 5,
        price: '125,00',
      });

      const httpAttempts = Array.from({ length: 30 }, () =>
        app.inject({
          method: 'POST',
          url: `/events/${eventId}/purchase`,
          cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
          payload: { cardNumber: '4000000000000003' }, // 30-40s window so none expire mid-burst
        }),
      );

      const responses = await Promise.all(httpAttempts);
      const successes = responses.filter((r) => r.statusCode === 302);
      const soldOuts = responses.filter((r) => r.statusCode === 409);

      expect(successes).toHaveLength(5);
      expect(soldOuts).toHaveLength(25);

      for (const soldOut of soldOuts) {
        expect(soldOut.body).toContain('Ingressos esgotados');
      }

      const dbCount = await testDb.pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
        [eventId],
      );
      expect(dbCount.rows[0]?.count).toBe(5);
    });
  });
});
