import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE_NAME } from '../src/features/auth/index.js';
import {
  cancelEvent,
  CHECK_IN_MESSAGES,
  checkInTicket,
  getEventDashboard,
} from '../src/features/operations/index.js';
import {
  getTicketById,
  processDueGatewayTickets,
  purchaseTicket,
} from '../src/features/ticketing/index.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';

function extractSessionToken(
  setCookieHeader: string | string[] | undefined,
): string {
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
  pollMs = 60,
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

function extractMetricValue(html: string, metricKey: string): string {
  const regex = new RegExp(
    `data-metric="${metricKey}"[\\s\\S]*?<span class="metric-value">([^<]+)<\\/span>`,
  );
  const match = regex.exec(html);
  if (!match || match[1] === undefined) {
    throw new Error(`Metric "${metricKey}" not found in HTML`);
  }
  return match[1].trim();
}

describe('F05 — Operação do Evento: Check-in, Cancelamento e Painel (event-operations)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;
  let orgAToken: string;
  let orgAUserId: string;
  let orgBToken: string;
  let seedParticipantToken: string;
  let seedParticipantId: string;

  async function createDraftEvent(
    organizerToken: string,
    params: {
      name: string;
      capacity: number;
      price: string;
      location?: string;
      startsAt?: string;
    },
  ): Promise<string> {
    const createRes = await app.inject({
      method: 'POST',
      url: '/organizer/events',
      cookies: { [SESSION_COOKIE_NAME]: organizerToken },
      payload: {
        name: params.name,
        startsAt: params.startsAt ?? futureIso(20),
        location: params.location ?? 'Auditório Catraca',
        capacity: String(params.capacity),
        price: params.price,
      },
    });
    expect(createRes.statusCode).toBe(302);
    return createRes.headers.location!.split('/').pop()!;
  }

  async function createAndPublishEvent(
    organizerToken: string,
    params: {
      name: string;
      capacity: number;
      price: string;
      location?: string;
      startsAt?: string;
    },
  ): Promise<string> {
    const eventId = await createDraftEvent(organizerToken, params);
    const publishRes = await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/publish`,
      cookies: { [SESSION_COOKIE_NAME]: organizerToken },
    });
    expect(publishRes.statusCode).toBe(302);
    return eventId;
  }

  async function submitCheckInAndFollow(
    organizerToken: string,
    eventId: string,
    code: string,
  ): Promise<{ redirectLocation: string; html: string }> {
    const postRes = await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/check-in`,
      cookies: { [SESSION_COOKIE_NAME]: organizerToken },
      payload: { code },
    });
    expect(postRes.statusCode).toBe(302);
    const redirectLocation = postRes.headers.location!;
    expect(redirectLocation).toContain(`/organizer/events/${eventId}?checkin_msg=`);

    const getRes = await app.inject({
      method: 'GET',
      url: redirectLocation,
      cookies: { [SESSION_COOKIE_NAME]: organizerToken },
    });
    expect(getRes.statusCode).toBe(200);

    return {
      redirectLocation,
      html: getRes.body,
    };
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb({ seed: true });
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey: 'catraca_partner_secret_key_2026',
      gatewayDelayScale: 0.04,
    });
    app = await buildApp(config, testDb.pool);
    await app.ready();

    const orgALogin = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
    });
    orgAToken = extractSessionToken(orgALogin.headers['set-cookie']);

    const orgBLogin = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { email: 'org.b@catraca.local', password: 'OrgB@123' },
    });
    orgBToken = extractSessionToken(orgBLogin.headers['set-cookie']);

    const partLogin = await app.inject({
      method: 'POST',
      url: '/login',
      payload: { email: 'participante@catraca.local', password: 'Part@123' },
    });
    seedParticipantToken = extractSessionToken(partLogin.headers['set-cookie']);

    const usersRes = await testDb.pool.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE email IN ('org.a@catraca.local', 'participante@catraca.local')`,
    );
    orgAUserId = usersRes.rows.find((u) => u.email === 'org.a@catraca.local')!.id;
    seedParticipantId = usersRes.rows.find(
      (u) => u.email === 'participante@catraca.local',
    )!.id;
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  describe('CT-F05-01: Check-in exact message precedence, idempotency/concurrency, and web + partner channel support (R10, CF-07, CF-10)', () => {
    it('evaluates R10 check-in rules in exact order across web and partner tickets and updates Check-ins count', async () => {
      const eventAId = await createAndPublishEvent(orgAToken, {
        name: 'Show Check-in Principal',
        capacity: 10,
        price: '80,00',
      });
      const eventAOtherId = await createAndPublishEvent(orgAToken, {
        name: 'Outro Evento do Org A',
        capacity: 5,
        price: '60,00',
      });
      const eventBId = await createAndPublishEvent(orgBToken, {
        name: 'Evento Exclusivo Org B',
        capacity: 5,
        price: '90,00',
      });

      // 1. Confirmed web ticket via storefront route
      const webBuyRes = await app.inject({
        method: 'POST',
        url: `/events/${eventAId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(webBuyRes.statusCode).toBe(302);

      const webTicketRow = await testDb.pool.query<{ id: string; code: string }>(
        `SELECT id, code FROM tickets WHERE event_id = $1 AND channel = 'web' ORDER BY created_at DESC LIMIT 1`,
        [eventAId],
      );
      const webConfirmed = webTicketRow.rows[0]!;

      // 2. Confirmed partner ticket (CF-10)
      const partnerConfirmed = await purchaseTicket(
        testDb.pool,
        {
          eventId: eventAId,
          buyerUserId: null,
          buyerEmail: 'cliente.parceiro@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      // 3. Declined ticket (0002)
      const declinedTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId: eventAId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000002',
        },
        0.04,
      );

      // 4. Confirmed tickets on other events (Org A's second event + Org B's event)
      const otherOrgATicket = await purchaseTicket(
        testDb.pool,
        {
          eventId: eventAOtherId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.04,
      );
      const orgBTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId: eventBId,
          buyerUserId: null,
          buyerEmail: 'parceiro.orgb@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      // Wait for fast tickets to settle in gateway worker
      await waitForCondition(async () => {
        const tWeb = await getTicketById(testDb.pool, webConfirmed.id);
        const tPartner = await getTicketById(testDb.pool, partnerConfirmed.id);
        const tDeclined = await getTicketById(testDb.pool, declinedTicket.id);
        const tOtherA = await getTicketById(testDb.pool, otherOrgATicket.id);
        const tOrgB = await getTicketById(testDb.pool, orgBTicket.id);
        return (
          tWeb?.status === 'confirmed' &&
          tPartner?.status === 'confirmed' &&
          tDeclined?.status === 'declined' &&
          tOtherA?.status === 'confirmed' &&
          tOrgB?.status === 'confirmed'
        );
      }, 3000);

      // 5. Pending slow ticket (0003 with scale=1 -> stays pending for ~31-38s)
      const pendingTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId: eventAId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000003',
        },
        1,
      );
      expect(pendingTicket.status).toBe('pending');

      // Rule (1a): Non-existent code -> Ingresso inválido para este evento
      const nonExistentCheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        'ZZZZZZZZ',
      );
      expect(nonExistentCheck.html).toContain(CHECK_IN_MESSAGES.INVALID_TICKET);
      expect(extractMetricValue(nonExistentCheck.html, 'check-ins')).toBe('0');

      // Rule (1b): Empty/whitespace code -> Ingresso inválido para este evento
      const emptyCheck = await submitCheckInAndFollow(orgAToken, eventAId, '   ');
      expect(emptyCheck.html).toContain(CHECK_IN_MESSAGES.INVALID_TICKET);

      // Rule (1c): Ticket from another event of same organizer -> Ingresso inválido para este evento
      const otherEventACheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        otherOrgATicket.code,
      );
      expect(otherEventACheck.html).toContain(CHECK_IN_MESSAGES.INVALID_TICKET);
      expect((await getTicketById(testDb.pool, otherOrgATicket.id))?.checkedIn).toBe(
        false,
      );

      // Rule (1d): Ticket from another organizer's event -> Ingresso inválido para este evento
      const orgBTicketCheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        orgBTicket.code,
      );
      expect(orgBTicketCheck.html).toContain(CHECK_IN_MESSAGES.INVALID_TICKET);
      expect((await getTicketById(testDb.pool, orgBTicket.id))?.checkedIn).toBe(false);

      // Rule (3a): Pending ticket -> Ingresso não confirmado
      const pendingCheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        pendingTicket.code,
      );
      expect(pendingCheck.html).toContain(CHECK_IN_MESSAGES.NOT_CONFIRMED);
      expect((await getTicketById(testDb.pool, pendingTicket.id))?.checkedIn).toBe(
        false,
      );

      // Rule (3b): Declined ticket -> Ingresso não confirmado
      const declinedCheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        declinedTicket.code,
      );
      expect(declinedCheck.html).toContain(CHECK_IN_MESSAGES.NOT_CONFIRMED);
      expect((await getTicketById(testDb.pool, declinedTicket.id))?.checkedIn).toBe(
        false,
      );

      // Rule (5): Confirmed ticket first check-in (with lowercase + whitespace normalization) -> Entrada liberada
      const firstApproved = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        `  ${webConfirmed.code.toLowerCase()}  `,
      );
      expect(firstApproved.html).toContain(CHECK_IN_MESSAGES.APPROVED);
      expect(extractMetricValue(firstApproved.html, 'check-ins')).toBe('1');
      expect(extractMetricValue(firstApproved.html, 'confirmed')).toBe('2');

      const webAfterCheckIn = await getTicketById(testDb.pool, webConfirmed.id);
      expect(webAfterCheckIn?.checkedIn).toBe(true);
      expect(webAfterCheckIn?.checkedInAt).toBeInstanceOf(Date);

      // Rule (4): Repeat same confirmed ticket -> Ingresso já utilizado
      const duplicateCheck = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        webConfirmed.code,
      );
      expect(duplicateCheck.html).toContain(CHECK_IN_MESSAGES.ALREADY_USED);
      expect(extractMetricValue(duplicateCheck.html, 'check-ins')).toBe('1');

      // CF-10: Partner channel ticket check-in -> Entrada liberada and checkedIn: true
      const partnerApproved = await submitCheckInAndFollow(
        orgAToken,
        eventAId,
        partnerConfirmed.code,
      );
      expect(partnerApproved.html).toContain(CHECK_IN_MESSAGES.APPROVED);
      expect(extractMetricValue(partnerApproved.html, 'check-ins')).toBe('2');
      expect(extractMetricValue(partnerApproved.html, 'confirmed')).toBe('2');

      const partnerAfterCheckIn = await getTicketById(
        testDb.pool,
        partnerConfirmed.id,
      );
      expect(partnerAfterCheckIn?.checkedIn).toBe(true);
      expect(partnerAfterCheckIn?.checkedInAt).toBeInstanceOf(Date);
    });

    it('guarantees atomic single check-in under concurrent requests for the same ticket code', async () => {
      const eventId = await createAndPublishEvent(orgAToken, {
        name: 'Meetup Check-in Concorrente',
        capacity: 5,
        price: '50,00',
      });

      const ticket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      await waitForCondition(async () => {
        const t = await getTicketById(testDb.pool, ticket.id);
        return t?.status === 'confirmed';
      }, 3000);

      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          checkInTicket(testDb.pool, {
            eventId,
            organizerId: orgAUserId,
            code: ticket.code,
          }),
        ),
      );

      const messages = results.map((r) => (r.ok ? r.message : r.code));
      expect(messages.filter((m) => m === CHECK_IN_MESSAGES.APPROVED)).toHaveLength(1);
      expect(
        messages.filter((m) => m === CHECK_IN_MESSAGES.ALREADY_USED),
      ).toHaveLength(9);

      const dashboard = await getEventDashboard(testDb.pool, eventId);
      expect(dashboard?.checkIns).toBe(1);
    });
  });

  describe('CT-F05-02: Consolidated dashboard metrics across web + partner channels and historical price revenue (R03, R05, R12, CF-09, CF-10)', () => {
    it('aggregates Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita (100 + 100 + 150 = R$ 350,00) and Estornados accurately', async () => {
      const startsAt = futureIso(25);
      const eventId = await createAndPublishEvent(orgAToken, {
        name: 'Workshop Receita Histórica',
        capacity: 6,
        price: '100,00',
        location: 'Sala 301',
        startsAt,
      });

      // Empty published event dashboard
      const initialPage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(initialPage.statusCode).toBe(200);
      expect(initialPage.body).toContain('Confirmados');
      expect(initialPage.body).toContain('Pendentes');
      expect(initialPage.body).toContain('Check-ins');
      expect(initialPage.body).toContain('Vagas disponíveis');
      expect(initialPage.body).toContain('Receita');
      expect(initialPage.body).toContain('Estornados');
      expect(extractMetricValue(initialPage.body, 'confirmed')).toBe('0');
      expect(extractMetricValue(initialPage.body, 'pending')).toBe('0');
      expect(extractMetricValue(initialPage.body, 'check-ins')).toBe('0');
      expect(extractMetricValue(initialPage.body, 'available-seats')).toBe('6');
      expect(extractMetricValue(initialPage.body, 'revenue')).toBe('R$ 0,00');
      expect(extractMetricValue(initialPage.body, 'refunded')).toBe('0');

      // 2 purchases at R$ 100,00 (1 web via HTTP + 1 partner via purchaseTicket)
      const webBuy1 = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(webBuy1.statusCode).toBe(302);

      const partnerBuy1 = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'parceiro1@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      await waitForCondition(async () => {
        const dash = await getEventDashboard(testDb.pool, eventId);
        return dash?.confirmed === 2;
      }, 3000);

      // Organizer updates event price from R$ 100,00 to R$ 150,00 (R03, CF-09)
      const editPriceRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Workshop Receita Histórica',
          startsAt,
          location: 'Sala 301',
          capacity: '6',
          price: '150,00',
        },
      });
      expect(editPriceRes.statusCode).toBe(302);

      // Purchase #3 at new price R$ 150,00 (partner channel -> confirmed)
      const partnerBuy2 = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'parceiro2@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      // Declined purchase at R$ 150,00 (0002 -> frees seat, adds R$ 0,00 to revenue)
      const declinedBuy = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000002',
        },
        0.04,
      );

      await waitForCondition(async () => {
        const t3 = await getTicketById(testDb.pool, partnerBuy2.id);
        const tDecl = await getTicketById(testDb.pool, declinedBuy.id);
        return t3?.status === 'confirmed' && tDecl?.status === 'declined';
      }, 3000);

      // Slow pending purchase at R$ 150,00 (0003 with scale=1 -> stays pending, occupies 1 seat, adds R$ 0,00 while pending)
      const pendingSlowBuy = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000003',
        },
        1,
      );
      expect(pendingSlowBuy.status).toBe('pending');

      // Check-in 1 confirmed ticket (partnerBuy1) — Confirmados must stay 3 and Check-ins become 1
      const checkInRes = await submitCheckInAndFollow(
        orgAToken,
        eventId,
        partnerBuy1.code,
      );
      expect(checkInRes.html).toContain(CHECK_IN_MESSAGES.APPROVED);

      const dashboard = await getEventDashboard(testDb.pool, eventId);
      expect(dashboard).toEqual({
        confirmed: 3,
        pending: 1,
        checkIns: 1,
        availableSeats: 2,
        revenueCents: 35000,
        revenueFormatted: 'R$ 350,00',
        refunded: 0,
      });

      const managePage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(managePage.statusCode).toBe(200);
      expect(extractMetricValue(managePage.body, 'confirmed')).toBe('3');
      expect(extractMetricValue(managePage.body, 'pending')).toBe('1');
      expect(extractMetricValue(managePage.body, 'check-ins')).toBe('1');
      expect(extractMetricValue(managePage.body, 'available-seats')).toBe('2');
      expect(extractMetricValue(managePage.body, 'revenue')).toBe('R$ 350,00');
      expect(extractMetricValue(managePage.body, 'refunded')).toBe('0');
    });
  });

  describe('CT-F05-03: Irreversible event cancellation, immediate ticket settlement, and immunity to late gateway responses (R11, R12, CF-08, CF-09, CF-10)', () => {
    it('rejects cancelling a draft event with 409 and hides cancel button when not published', async () => {
      const draftId = await createDraftEvent(orgAToken, {
        name: 'Rascunho Não Cancelável',
        capacity: 10,
        price: '70,00',
      });

      const draftManagePage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${draftId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(draftManagePage.statusCode).toBe(200);
      expect(draftManagePage.body).not.toContain(
        `action="/organizer/events/${draftId}/cancel"`,
      );

      const cancelDraftRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${draftId}/cancel`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(cancelDraftRes.statusCode).toBe(409);

      const statusRes = await testDb.pool.query<{ status: string }>(
        `SELECT status FROM events WHERE id = $1`,
        [draftId],
      );
      expect(statusRes.rows[0]?.status).toBe('draft');
    });

    it('cancels published event with 1 confirmed + 1 slow pending (0003), liquidates tickets <10s, zeros seats/revenue, blocks edits/sales, and keeps cancelled status after 45s gateway expiry', async () => {
      const startsAt = futureIso(18);
      const eventId = await createAndPublishEvent(orgAToken, {
        name: 'Festival Cancelamento Irreversível',
        capacity: 5,
        price: '120,00',
        location: 'Arena Central',
        startsAt,
      });

      // 1 confirmed ticket (0001) + check-in performed before cancellation
      const confirmedTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.04,
      );

      await waitForCondition(async () => {
        const t = await getTicketById(testDb.pool, confirmedTicket.id);
        return t?.status === 'confirmed';
      }, 3000);

      await submitCheckInAndFollow(orgAToken, eventId, confirmedTicket.code);

      // 1 slow pending ticket (0003 at real gatewayDelayScale = 1 -> 31-38s latency)
      const slowPendingTicket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000003',
        },
        1,
      );
      expect(slowPendingTicket.status).toBe('pending');
      expect(slowPendingTicket.gatewayTargetStatus).toBe('confirmed');

      // Verify cancel button is visible while published
      const beforeCancelPage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(beforeCancelPage.body).toContain(
        `action="/organizer/events/${eventId}/cancel"`,
      );
      expect(extractMetricValue(beforeCancelPage.body, 'confirmed')).toBe('1');
      expect(extractMetricValue(beforeCancelPage.body, 'pending')).toBe('1');
      expect(extractMetricValue(beforeCancelPage.body, 'check-ins')).toBe('1');
      expect(extractMetricValue(beforeCancelPage.body, 'available-seats')).toBe('3');
      expect(extractMetricValue(beforeCancelPage.body, 'revenue')).toBe('R$ 120,00');
      expect(extractMetricValue(beforeCancelPage.body, 'refunded')).toBe('0');

      // Execute irreversible cancellation via POST /organizer/events/:id/cancel
      const cancelStartedAt = Date.now();
      const cancelRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/cancel`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      const cancelElapsedMs = Date.now() - cancelStartedAt;

      expect(cancelRes.statusCode).toBe(302);
      expect(cancelRes.headers.location).toBe(`/organizer/events/${eventId}`);
      expect(cancelElapsedMs).toBeLessThan(10_000);

      // 1. Disappears immediately from public storefront GET / and GET /events/:id (CF-08, R02, R11)
      const storefrontList = await app.inject({ method: 'GET', url: '/' });
      expect(storefrontList.body).not.toContain('Festival Cancelamento Irreversível');

      const storefrontDetail = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
      });
      expect(storefrontDetail.statusCode).toBe(404);

      // 2. Rejects new purchases on both web and partner channels (CF-08, CF-10, R11)
      const webBuyAfterCancel = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(webBuyAfterCancel.statusCode).toBe(404);

      await expect(
        purchaseTicket(testDb.pool, {
          eventId,
          buyerUserId: null,
          buyerEmail: 'parceiro.pos.cancel@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        }),
      ).rejects.toMatchObject({ code: 'EVENT_NOT_AVAILABLE' });

      // 3. Blocks editing, republishing, and duplicate cancellation (CF-08, R11)
      const editAfterCancel = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Tentativa Edição Pós Cancelamento',
          startsAt,
          location: 'Outro Local',
          capacity: '10',
          price: '200,00',
        },
      });
      expect(editAfterCancel.statusCode).toBe(422);

      const publishAfterCancel = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(publishAfterCancel.statusCode).toBe(422);

      const secondCancelRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/cancel`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(secondCancelRes.statusCode).toBe(409);

      // 4. Manage page reflects cancelled status, hides edit/cancel forms, shows Evento cancelado and exact dashboard metrics
      const afterCancelPage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(afterCancelPage.statusCode).toBe(200);
      expect(afterCancelPage.body).not.toContain(
        `action="/organizer/events/${eventId}/edit"`,
      );
      expect(afterCancelPage.body).not.toContain(
        `action="/organizer/events/${eventId}/cancel"`,
      );
      expect(afterCancelPage.body).toContain(CHECK_IN_MESSAGES.EVENT_CANCELLED);
      expect(extractMetricValue(afterCancelPage.body, 'confirmed')).toBe('0');
      expect(extractMetricValue(afterCancelPage.body, 'pending')).toBe('0');
      expect(extractMetricValue(afterCancelPage.body, 'check-ins')).toBe('0');
      expect(extractMetricValue(afterCancelPage.body, 'available-seats')).toBe('0');
      expect(extractMetricValue(afterCancelPage.body, 'revenue')).toBe('R$ 0,00');
      expect(extractMetricValue(afterCancelPage.body, 'refunded')).toBe('1');

      // 5. Tickets immediately converted: confirmed -> refunded, pending -> cancelled
      const refundedTicketAfter = await getTicketById(
        testDb.pool,
        confirmedTicket.id,
      );
      const cancelledSlowAfter = await getTicketById(
        testDb.pool,
        slowPendingTicket.id,
      );
      expect(refundedTicketAfter?.status).toBe('refunded');
      expect(cancelledSlowAfter?.status).toBe('cancelled');

      const myTicketsRes = await app.inject({
        method: 'GET',
        url: '/my-tickets',
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(myTicketsRes.body).toContain('estornado');
      expect(myTicketsRes.body).toContain('cancelado');

      // 6. Check-in on cancelled event obeys exact R10 precedence:
      //    - Ticket belonging to this cancelled event -> "Evento cancelado" (Rule 2 > Rule 3!)
      //    - Non-existent code ZZZZZZZZ -> "Ingresso inválido para este evento" (Rule 1 > Rule 2!) while banner still shows "Evento cancelado"
      const checkInEventTicket = await submitCheckInAndFollow(
        orgAToken,
        eventId,
        confirmedTicket.code,
      );
      expect(checkInEventTicket.html).toContain(CHECK_IN_MESSAGES.EVENT_CANCELLED);
      expect(checkInEventTicket.html).not.toContain(CHECK_IN_MESSAGES.NOT_CONFIRMED);

      const checkInSlowTicket = await submitCheckInAndFollow(
        orgAToken,
        eventId,
        slowPendingTicket.code,
      );
      expect(checkInSlowTicket.html).toContain(CHECK_IN_MESSAGES.EVENT_CANCELLED);

      const checkInMissingCode = await submitCheckInAndFollow(
        orgAToken,
        eventId,
        'ZZZZZZZZ',
      );
      expect(checkInMissingCode.html).toContain(CHECK_IN_MESSAGES.INVALID_TICKET);
      expect(checkInMissingCode.html).toContain(CHECK_IN_MESSAGES.EVENT_CANCELLED);

      // 7. Advance slow 0003 ticket past 45s after purchase and trigger gateway worker (AC-F05-03, R11, CF-09)
      await testDb.pool.query(
        `
          UPDATE tickets
          SET created_at = NOW() - INTERVAL '45 seconds',
              gateway_due_at = NOW() - INTERVAL '10 seconds'
          WHERE id = $1
        `,
        [slowPendingTicket.id],
      );

      const mutatedByGateway = await processDueGatewayTickets(testDb.pool);
      expect(mutatedByGateway).toBe(0);

      const refundedAfter45s = await getTicketById(testDb.pool, confirmedTicket.id);
      const slowAfter45s = await getTicketById(testDb.pool, slowPendingTicket.id);
      expect(refundedAfter45s?.status).toBe('refunded');
      expect(slowAfter45s?.status).toBe('cancelled');

      const dashboardAfter45s = await getEventDashboard(testDb.pool, eventId);
      expect(dashboardAfter45s).toEqual({
        confirmed: 0,
        pending: 0,
        checkIns: 0,
        availableSeats: 0,
        revenueCents: 0,
        revenueFormatted: 'R$ 0,00',
        refunded: 1,
      });
    });

    it('settles partner-channel confirmed and pending tickets to refunded and cancelled upon event cancellation (CF-10)', async () => {
      const eventId = await createAndPublishEvent(orgAToken, {
        name: 'Meetup Liquidação Canal Parceiro',
        capacity: 4,
        price: '90,00',
      });

      const partnerConfirmed = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'p.conf@example.com',
          channel: 'partner',
          cardNumber: '4000000000000001',
        },
        0.04,
      );
      await waitForCondition(async () => {
        const t = await getTicketById(testDb.pool, partnerConfirmed.id);
        return t?.status === 'confirmed';
      }, 3000);

      const partnerPending = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: null,
          buyerEmail: 'p.pend@example.com',
          channel: 'partner',
          cardNumber: '4000000000000004',
        },
        1,
      );
      expect(partnerPending.status).toBe('pending');

      const cancelResult = await cancelEvent(testDb.pool, {
        eventId,
        organizerId: orgAUserId,
      });
      expect(cancelResult).toEqual({
        ok: true,
        eventId,
        refundedCount: 1,
        cancelledCount: 1,
      });

      expect((await getTicketById(testDb.pool, partnerConfirmed.id))?.status).toBe(
        'refunded',
      );
      expect((await getTicketById(testDb.pool, partnerPending.id))?.status).toBe(
        'cancelled',
      );
    });
  });

  describe('CT-F05-04: Strict organizer ownership and role isolation on dashboard, check-in, and cancellation (R13, CF-07)', () => {
    it('blocks Organizer B (404 without data leak), Participant (403), and Visitor (403) from viewing dashboard or invoking check-in/cancel on Organizer A event', async () => {
      const secretEventName = 'Encontro Confidencial Org A 98765';
      const eventId = await createAndPublishEvent(orgAToken, {
        name: secretEventName,
        capacity: 5,
        price: '140,00',
      });

      const ticket = await purchaseTicket(
        testDb.pool,
        {
          eventId,
          buyerUserId: seedParticipantId,
          buyerEmail: 'participante@catraca.local',
          channel: 'web',
          cardNumber: '4000000000000001',
        },
        0.04,
      );
      await waitForCondition(async () => {
        const t = await getTicketById(testDb.pool, ticket.id);
        return t?.status === 'confirmed';
      }, 3000);

      // Organizer B: 404 on GET manage page, POST check-in, POST cancel, and POST check-in/cancel on non-existent ID
      const orgBGet = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
      });
      expect(orgBGet.statusCode).toBe(404);
      expect(orgBGet.body).not.toContain(secretEventName);
      expect(orgBGet.body).not.toContain('R$ 140,00');

      const orgBCheckIn = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/check-in`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
        payload: { code: ticket.code },
      });
      expect(orgBCheckIn.statusCode).toBe(404);
      expect(orgBCheckIn.body).not.toContain(secretEventName);
      expect(orgBCheckIn.body).not.toContain(CHECK_IN_MESSAGES.APPROVED);

      const orgBCancel = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/cancel`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
      });
      expect(orgBCancel.statusCode).toBe(404);
      expect(orgBCancel.body).not.toContain(secretEventName);

      // Missing event ID for Organizer A also returns 404
      const missingCheckIn = await app.inject({
        method: 'POST',
        url: '/organizer/events/evt_missing_000/check-in',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: { code: ticket.code },
      });
      expect(missingCheckIn.statusCode).toBe(404);

      const missingCancel = await app.inject({
        method: 'POST',
        url: '/organizer/events/evt_missing_000/cancel',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(missingCancel.statusCode).toBe(404);

      // Participant: 403 on GET manage page, POST check-in, POST cancel
      const partGet = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(partGet.statusCode).toBe(403);
      expect(partGet.body).not.toContain(secretEventName);

      const partCheckIn = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/check-in`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { code: ticket.code },
      });
      expect(partCheckIn.statusCode).toBe(403);

      const partCancel = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/cancel`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
      });
      expect(partCancel.statusCode).toBe(403);

      // Visitor (unauthenticated): 403 on GET manage page, POST check-in, POST cancel
      const visitorGet = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
      });
      expect(visitorGet.statusCode).toBe(403);
      expect(visitorGet.body).not.toContain(secretEventName);

      const visitorCheckIn = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/check-in`,
        payload: { code: ticket.code },
      });
      expect(visitorCheckIn.statusCode).toBe(403);

      const visitorCancel = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/cancel`,
      });
      expect(visitorCancel.statusCode).toBe(403);

      // Verify state of Organizer A's event and ticket remained untouched
      const eventAfter = await testDb.pool.query<{ status: string }>(
        `SELECT status FROM events WHERE id = $1`,
        [eventId],
      );
      expect(eventAfter.rows[0]?.status).toBe('published');

      const ticketAfter = await getTicketById(testDb.pool, ticket.id);
      expect(ticketAfter?.status).toBe('confirmed');
      expect(ticketAfter?.checkedIn).toBe(false);
    });
  });
});
