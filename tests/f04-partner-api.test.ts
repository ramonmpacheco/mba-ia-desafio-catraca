import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE_NAME } from '../src/features/auth/index.js';
import { getTicketById } from '../src/features/ticketing/index.js';
import {
  isValidPartnerEmail,
  validatePartnerPurchaseBody,
  type PartnerEventResponseItem,
  type PartnerPurchaseCreatedResponse,
  type PartnerTicketResponse,
} from '../src/features/partner-api/index.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';

const PARTNER_KEY = 'catraca_partner_secret_key_2026';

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

describe('F04 — API de Parceiros (partner-api)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;
  let orgAToken: string;
  let seedParticipantToken: string;

  async function createDraftEvent(params: {
    name: string;
    capacity: number;
    price: string;
    location?: string;
    startsAt?: string;
    targetApp?: FastifyInstance;
    organizerToken?: string;
  }): Promise<string> {
    const instance = params.targetApp ?? app;
    const token = params.organizerToken ?? orgAToken;
    const createRes = await instance.inject({
      method: 'POST',
      url: '/organizer/events',
      cookies: { [SESSION_COOKIE_NAME]: token },
      payload: {
        name: params.name,
        startsAt: params.startsAt ?? futureIso(20),
        location: params.location ?? 'Galpão Cultural Catraca',
        capacity: String(params.capacity),
        price: params.price,
      },
    });
    expect(createRes.statusCode).toBe(302);
    return createRes.headers.location!.split('/').pop()!;
  }

  async function publishEventById(
    eventId: string,
    targetApp: FastifyInstance = app,
    organizerToken: string = orgAToken,
  ): Promise<void> {
    const publishRes = await targetApp.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/publish`,
      cookies: { [SESSION_COOKIE_NAME]: organizerToken },
    });
    expect(publishRes.statusCode).toBe(302);
  }

  async function createAndPublishEvent(params: {
    name: string;
    capacity: number;
    price: string;
    location?: string;
    startsAt?: string;
    targetApp?: FastifyInstance;
    organizerToken?: string;
  }): Promise<string> {
    const eventId = await createDraftEvent(params);
    await publishEventById(
      eventId,
      params.targetApp ?? app,
      params.organizerToken ?? orgAToken,
    );
    return eventId;
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb({ seed: true });
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey: PARTNER_KEY,
      gatewayDelayScale: 0.01,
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

  describe('Unit validators for partner purchase payload', () => {
    it('validates partner email and 16-digit card number strictly', () => {
      expect(isValidPartnerEmail('cliente@parceiro.com')).toBe(true);
      expect(isValidPartnerEmail('USER.NAME+1@sub.domain.org')).toBe(true);
      expect(isValidPartnerEmail('')).toBe(false);
      expect(isValidPartnerEmail('sem-arroba.com')).toBe(false);
      expect(isValidPartnerEmail('usuario@semponto')).toBe(false);
      expect(isValidPartnerEmail('espaco meio@dominio.com')).toBe(false);
      expect(isValidPartnerEmail(' cliente@parceiro.com ')).toBe(false);
      expect(isValidPartnerEmail(null)).toBe(false);

      expect(
        validatePartnerPurchaseBody({
          buyerEmail: 'Maria@Parceiro.COM',
          cardNumber: '4000000000000001',
        }),
      ).toEqual({
        ok: true,
        buyerEmail: 'maria@parceiro.com',
        cardNumber: '4000000000000001',
      });

      expect(validatePartnerPurchaseBody(null)).toEqual({ ok: false });
      expect(validatePartnerPurchaseBody([])).toEqual({ ok: false });
      expect(validatePartnerPurchaseBody('string')).toEqual({ ok: false });
      expect(
        validatePartnerPurchaseBody({
          buyerEmail: 'maria@parceiro.com',
          cardNumber: '123',
        }),
      ).toEqual({ ok: false });
    });
  });

  describe('CT-F04-01: X-Api-Key authentication across all 3 partner routes (CF-04)', () => {
    it('returns 401 {"error":"unauthorized"} when X-Api-Key is missing, empty, or invalid on all 3 routes', async () => {
      const routes: Array<{
        method: 'GET' | 'POST';
        url: string;
        payload?: Record<string, unknown>;
      }> = [
        { method: 'GET', url: '/api/partner/events' },
        {
          method: 'POST',
          url: '/api/partner/events/evt_any/purchases',
          payload: { buyerEmail: 'invalid', cardNumber: '123' },
        },
        { method: 'GET', url: '/api/partner/tickets/tkt_any' },
      ];

      for (const route of routes) {
        // Without X-Api-Key
        const noKeyRes = await app.inject({
          method: route.method,
          url: route.url,
          ...(route.payload ? { payload: route.payload } : {}),
        });
        expect(noKeyRes.statusCode).toBe(401);
        expect(noKeyRes.json()).toEqual({ error: 'unauthorized' });

        // With empty X-Api-Key
        const emptyKeyRes = await app.inject({
          method: route.method,
          url: route.url,
          headers: { 'x-api-key': '' },
          ...(route.payload ? { payload: route.payload } : {}),
        });
        expect(emptyKeyRes.statusCode).toBe(401);
        expect(emptyKeyRes.json()).toEqual({ error: 'unauthorized' });

        // With wrong X-Api-Key
        const wrongKeyRes = await app.inject({
          method: route.method,
          url: route.url,
          headers: { 'x-api-key': 'chave_incorreta_999' },
          ...(route.payload ? { payload: route.payload } : {}),
        });
        expect(wrongKeyRes.statusCode).toBe(401);
        expect(wrongKeyRes.json()).toEqual({ error: 'unauthorized' });
      }

      // Even malformed JSON without valid X-Api-Key must return 401 before 422
      const malformedNoKey = await app.inject({
        method: 'POST',
        url: '/api/partner/events/evt_any/purchases',
        headers: { 'content-type': 'application/json' },
        payload: '{malformed-json',
      });
      expect(malformedNoKey.statusCode).toBe(401);
      expect(malformedNoKey.json()).toEqual({ error: 'unauthorized' });
    });
  });

  describe('CT-F04-02: GET /api/partner/events visibility, schema, ordering, and draft/cancelled exclusion (AC-F04-01, CF-05, R02, R05)', () => {
    it('hides draft and cancelled events, rejects purchases on them with 404, and exposes published events with exact schema and seats', async () => {
      const startsLater = '2027-06-15T21:00:00.000Z';
      const startsSooner = '2027-05-10T19:30:00.000Z';

      const draftId = await createDraftEvent({
        name: 'Jazz no Porão',
        capacity: 6,
        price: '100,00',
        startsAt: startsLater,
      });

      // Before publishing: draft does NOT appear in GET /api/partner/events
      const beforePublishList = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(beforePublishList.statusCode).toBe(200);
      const beforeItems = beforePublishList.json<PartnerEventResponseItem[]>();
      expect(beforeItems.find((e) => e.id === draftId)).toBeUndefined();

      // Buying a draft event with valid payload returns 404 {"error":"event_not_available"}
      const draftPurchaseRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${draftId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'comprador@parceiro.com',
          cardNumber: '4000000000000001',
        },
      });
      expect(draftPurchaseRes.statusCode).toBe(404);
      expect(draftPurchaseRes.json()).toEqual({ error: 'event_not_available' });

      // Publish draftId and also create+publish an earlier event to verify ordering
      await publishEventById(draftId);
      const soonerPublishedId = await createAndPublishEvent({
        name: 'Workshop Antecipado',
        capacity: 3,
        price: '45,50',
        startsAt: startsSooner,
      });

      // Also create a published event that gets cancelled -> must disappear from listing and return 404 on purchase
      const cancelledId = await createAndPublishEvent({
        name: 'Show Cancelado API',
        capacity: 10,
        price: '80,00',
        startsAt: '2027-05-20T20:00:00.000Z',
      });
      await testDb.pool.query(
        `UPDATE events SET status = 'cancelled', cancelled_at = NOW() WHERE id = $1`,
        [cancelledId],
      );

      const afterPublishList = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(afterPublishList.statusCode).toBe(200);
      const items = afterPublishList.json<PartnerEventResponseItem[]>();

      const jazzEvent = items.find((e) => e.id === draftId);
      const soonerEvent = items.find((e) => e.id === soonerPublishedId);
      const cancelledEvent = items.find((e) => e.id === cancelledId);

      expect(cancelledEvent).toBeUndefined();
      expect(jazzEvent).toEqual({
        id: draftId,
        name: 'Jazz no Porão',
        startsAt: startsLater,
        priceCents: 10000,
        availableSeats: 6,
      });
      expect(Object.keys(jazzEvent!).sort()).toEqual([
        'availableSeats',
        'id',
        'name',
        'priceCents',
        'startsAt',
      ]);
      expect(soonerEvent).toEqual({
        id: soonerPublishedId,
        name: 'Workshop Antecipado',
        startsAt: startsSooner,
        priceCents: 4550,
        availableSeats: 3,
      });

      // Ordered by starts_at ASC
      const soonerIdx = items.findIndex((e) => e.id === soonerPublishedId);
      const laterIdx = items.findIndex((e) => e.id === draftId);
      expect(soonerIdx).toBeLessThan(laterIdx);

      // Cancelled event returns 404 event_not_available on purchase
      const cancelledPurchaseRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${cancelledId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'comprador@parceiro.com',
          cardNumber: '4000000000000001',
        },
      });
      expect(cancelledPurchaseRes.statusCode).toBe(404);
      expect(cancelledPurchaseRes.json()).toEqual({ error: 'event_not_available' });
    });
  });

  describe('CT-F04-03: Strict error precedence (422 -> 404 -> 409 -> 202), gateway transitions, and cross-channel ticket lookup (AC-F04-02, AC-F04-04, CF-06)', () => {
    it('enforces 422 invalid_request BEFORE checking eventId existence or status', async () => {
      const nonExistentEventId = 'evt_inexistente_precedencia_999';
      const draftId = await createDraftEvent({
        name: 'Rascunho Precedência 422',
        capacity: 2,
        price: '50,00',
      });

      const invalidPayloads: unknown[] = [
        { buyerEmail: 'valido@exemplo.com', cardNumber: '123' },
        { buyerEmail: 'valido@exemplo.com', cardNumber: '400000000000000' },
        { buyerEmail: 'valido@exemplo.com', cardNumber: '40000000000000019' },
        { buyerEmail: 'valido@exemplo.com', cardNumber: '4000abcd00000001' },
        { buyerEmail: 'valido@exemplo.com', cardNumber: 4000000000000001 },
        { buyerEmail: '', cardNumber: '4000000000000001' },
        { buyerEmail: 'invalido-sem-arroba', cardNumber: '4000000000000001' },
        { buyerEmail: 'invalido@semponto', cardNumber: '4000000000000001' },
        { cardNumber: '4000000000000001' },
        { buyerEmail: 'valido@exemplo.com' },
        {},
        [],
      ];

      for (const targetId of [nonExistentEventId, draftId]) {
        for (const badBody of invalidPayloads) {
          const res = await app.inject({
            method: 'POST',
            url: `/api/partner/events/${targetId}/purchases`,
            headers: {
              'x-api-key': PARTNER_KEY,
              'content-type': 'application/json',
            },
            payload: JSON.stringify(badBody),
          });
          expect(res.statusCode).toBe(422);
          expect(res.json()).toEqual({ error: 'invalid_request' });
        }
      }

      // Malformed JSON, empty JSON body, and non-JSON content-types also return 422 invalid_request
      const malformedJsonRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${nonExistentEventId}/purchases`,
        headers: {
          'x-api-key': PARTNER_KEY,
          'content-type': 'application/json',
        },
        payload: '{"buyerEmail": "a@b.com", "cardNumber": ',
      });
      expect(malformedJsonRes.statusCode).toBe(422);
      expect(malformedJsonRes.json()).toEqual({ error: 'invalid_request' });

      const emptyJsonRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${nonExistentEventId}/purchases`,
        headers: {
          'x-api-key': PARTNER_KEY,
          'content-type': 'application/json',
        },
        payload: '',
      });
      expect(emptyJsonRes.statusCode).toBe(422);
      expect(emptyJsonRes.json()).toEqual({ error: 'invalid_request' });

      const formEncodedRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${nonExistentEventId}/purchases`,
        headers: {
          'x-api-key': PARTNER_KEY,
          'content-type': 'application/x-www-form-urlencoded',
        },
        payload: 'buyerEmail=a@b.com&cardNumber=4000000000000001',
      });
      expect(formEncodedRes.statusCode).toBe(422);
      expect(formEncodedRes.json()).toEqual({ error: 'invalid_request' });

      // Valid payload on non-existent eventId -> 404 {"error":"event_not_available"}
      const missingValidRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${nonExistentEventId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'valido@exemplo.com',
          cardNumber: '4000000000000001',
        },
      });
      expect(missingValidRes.statusCode).toBe(404);
      expect(missingValidRes.json()).toEqual({ error: 'event_not_available' });
    });

    it('returns 404 ticket_not_found for unknown ticketId, processes 202 pending -> confirmed/declined via gateway, and shares capacity + ticket lookup with web storefront (CF-06)', async () => {
      // Unknown ticketId -> 404 {"error":"ticket_not_found"}
      const missingTicketRes = await app.inject({
        method: 'GET',
        url: '/api/partner/tickets/tkt_nao_existe_999',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(missingTicketRes.statusCode).toBe(404);
      expect(missingTicketRes.json()).toEqual({ error: 'ticket_not_found' });

      // Create published event with capacity = 2
      const eventId = await createAndPublishEvent({
        name: 'Encontro Integração Vitrine + API',
        capacity: 2,
        price: '120,00',
      });

      // Seat 1 bought via Partner API with slow-approve 0003 (at scale 0.01 -> ~310-380ms, allowing immediate pending assertion)
      const partnerBuyRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${eventId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'Cliente.API@Externo.COM',
          cardNumber: '4000000000000003',
        },
      });
      expect(partnerBuyRes.statusCode).toBe(202);
      const partnerCreated = partnerBuyRes.json<PartnerPurchaseCreatedResponse>();
      expect(partnerCreated.ticketId).toMatch(/^tkt_/);
      expect(partnerCreated.code).toMatch(/^[A-Z0-9]{8}$/);
      expect(partnerCreated.status).toBe('pending');
      expect(Object.keys(partnerCreated).sort()).toEqual(['code', 'status', 'ticketId']);

      // Verify DB record has no participant account linked (buyer_user_id = null, channel = 'partner')
      const dbRecord = await getTicketById(testDb.pool, partnerCreated.ticketId);
      expect(dbRecord).not.toBeNull();
      expect(dbRecord?.buyerUserId).toBeNull();
      expect(dbRecord?.channel).toBe('partner');
      expect(dbRecord?.buyerEmail).toBe('cliente.api@externo.com');
      expect(dbRecord?.pricePaidCents).toBe(12000);

      // Immediate GET /api/partner/tickets/:ticketId shows status: pending and boolean checkedIn: false
      const immediateTicketRes = await app.inject({
        method: 'GET',
        url: `/api/partner/tickets/${partnerCreated.ticketId}`,
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(immediateTicketRes.statusCode).toBe(200);
      expect(immediateTicketRes.json<PartnerTicketResponse>()).toEqual({
        ticketId: partnerCreated.ticketId,
        code: partnerCreated.code,
        eventId,
        status: 'pending',
        checkedIn: false,
      });

      // Available seats immediately dropped from 2 to 1 in GET /api/partner/events
      const listAfterOne = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(
        listAfterOne
          .json<PartnerEventResponseItem[]>()
          .find((e) => e.id === eventId)?.availableSeats,
      ).toBe(1);

      // Seat 2 bought via Web Storefront by authenticated participant (CF-06) with card 0001
      const webBuyRes = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/purchase`,
        cookies: { [SESSION_COOKIE_NAME]: seedParticipantToken },
        payload: { cardNumber: '4000000000000001' },
      });
      expect(webBuyRes.statusCode).toBe(302);

      const webTicketRow = await testDb.pool.query<{ id: string; code: string }>(
        `SELECT id, code FROM tickets WHERE event_id = $1 AND channel = 'web'`,
        [eventId],
      );
      const webTicketId = webTicketRow.rows[0]!.id;
      const webTicketCode = webTicketRow.rows[0]!.code;

      // Both seats are now occupied -> 3rd purchase via Partner API returns 409 {"error":"sold_out"}
      const soldOutRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${eventId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'extra@externo.com',
          cardNumber: '4000000000000001',
        },
      });
      expect(soldOutRes.statusCode).toBe(409);
      expect(soldOutRes.json()).toEqual({ error: 'sold_out' });

      // Invalid payload on a sold-out event STILL returns 422 (422 precedes 409!)
      const invalidOnSoldOut = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${eventId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'extra@externo.com',
          cardNumber: '123',
        },
      });
      expect(invalidOnSoldOut.statusCode).toBe(422);
      expect(invalidOnSoldOut.json()).toEqual({ error: 'invalid_request' });

      // Wait for gateway worker to confirm both partner (0003) and web (0001) tickets
      await waitForCondition(async () => {
        const pRes = await app.inject({
          method: 'GET',
          url: `/api/partner/tickets/${partnerCreated.ticketId}`,
          headers: { 'x-api-key': PARTNER_KEY },
        });
        const wRes = await app.inject({
          method: 'GET',
          url: `/api/partner/tickets/${webTicketId}`,
          headers: { 'x-api-key': PARTNER_KEY },
        });
        return (
          pRes.json<PartnerTicketResponse>().status === 'confirmed' &&
          wRes.json<PartnerTicketResponse>().status === 'confirmed'
        );
      }, 4000);

      // Verify GET /api/partner/tickets/:ticketId works for Web Storefront ticket too (AC-F04-04, CF-06)
      const webTicketLookup = await app.inject({
        method: 'GET',
        url: `/api/partner/tickets/${webTicketId}`,
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(webTicketLookup.statusCode).toBe(200);
      expect(webTicketLookup.json<PartnerTicketResponse>()).toEqual({
        ticketId: webTicketId,
        code: webTicketCode,
        eventId,
        status: 'confirmed',
        checkedIn: false,
      });

      // Verify declined card 0004 releases the seat in GET /api/partner/events (R05, R08)
      const declineEventId = await createAndPublishEvent({
        name: 'Evento Estorno Vaga 0004',
        capacity: 1,
        price: '60,00',
      });

      const declineBuyRes = await app.inject({
        method: 'POST',
        url: `/api/partner/events/${declineEventId}/purchases`,
        headers: { 'x-api-key': PARTNER_KEY },
        payload: {
          buyerEmail: 'recusa@externo.com',
          cardNumber: '4000000000000004',
        },
      });
      expect(declineBuyRes.statusCode).toBe(202);
      const declinedTicket = declineBuyRes.json<PartnerPurchaseCreatedResponse>();

      // Seat is occupied while pending (availableSeats === 0)
      const duringPendingList = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(
        duringPendingList
          .json<PartnerEventResponseItem[]>()
          .find((e) => e.id === declineEventId)?.availableSeats,
      ).toBe(0);

      // Once gateway worker processes 0004 -> declined, seat returns to availableSeats === 1
      await waitForCondition(async () => {
        const tRes = await app.inject({
          method: 'GET',
          url: `/api/partner/tickets/${declinedTicket.ticketId}`,
          headers: { 'x-api-key': PARTNER_KEY },
        });
        return tRes.json<PartnerTicketResponse>().status === 'declined';
      }, 4000);

      const afterDeclineList = await app.inject({
        method: 'GET',
        url: '/api/partner/events',
        headers: { 'x-api-key': PARTNER_KEY },
      });
      expect(
        afterDeclineList
          .json<PartnerEventResponseItem[]>()
          .find((e) => e.id === declineEventId)?.availableSeats,
      ).toBe(1);
    });
  });

  describe('CT-F04-04: Two independent rounds of 30 simultaneous real HTTP requests against capacity 5 events E4 and E5 (AC-F04-03, R07)', () => {
    it('produces exact 5 HTTP 202 responses and 25 HTTP 409 responses in Round 1 (E4) and Round 2 (E5) over real TCP fetch', async () => {
      const burstDb = await createIsolatedTestDb({ seed: true });
      const burstApp = await buildApp(
        loadConfig({
          databaseUrl: burstDb.databaseUrl,
          partnerApiKey: PARTNER_KEY,
          gatewayDelayScale: 1, // Real latency so pending tickets stay occupied throughout burst
        }),
        burstDb.pool,
      );

      const baseUrl = await burstApp.listen({ port: 0, host: '127.0.0.1' });

      try {
        const orgLogin = await burstApp.inject({
          method: 'POST',
          url: '/login',
          payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
        });
        const burstOrgToken = extractSessionToken(orgLogin.headers['set-cookie']);

        const eventE4 = await createAndPublishEvent({
          name: 'E4 — Rajada Concorrente Rodada 1',
          capacity: 5,
          price: '90,00',
          targetApp: burstApp,
          organizerToken: burstOrgToken,
        });

        const eventE5 = await createAndPublishEvent({
          name: 'E5 — Rajada Concorrente Rodada 2',
          capacity: 5,
          price: '110,00',
          targetApp: burstApp,
          organizerToken: burstOrgToken,
        });

        for (const [roundLabel, targetEventId] of [
          ['Rodada 1 (E4)', eventE4],
          ['Rodada 2 (E5)', eventE5],
        ] as const) {
          const requests = Array.from({ length: 30 }, (_, idx) =>
            fetch(`${baseUrl}/api/partner/events/${targetEventId}/purchases`, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-api-key': PARTNER_KEY,
              },
              body: JSON.stringify({
                buyerEmail: `burst.${idx}@parceiro.com`,
                cardNumber: '4000000000000001',
              }),
            }).then(async (res) => ({
              status: res.status,
              body: (await res.json()) as Record<string, unknown>,
            })),
          );

          const results = await Promise.all(requests);
          const created = results.filter((r) => r.status === 202);
          const soldOut = results.filter((r) => r.status === 409);

          expect(created, `${roundLabel}: expected exact 5 HTTP 202`).toHaveLength(5);
          expect(soldOut, `${roundLabel}: expected exact 25 HTTP 409`).toHaveLength(25);

          const ticketIds = new Set<string>();
          const ticketCodes = new Set<string>();
          for (const item of created) {
            expect(item.body['status']).toBe('pending');
            expect(typeof item.body['ticketId']).toBe('string');
            expect(typeof item.body['code']).toBe('string');
            ticketIds.add(item.body['ticketId'] as string);
            ticketCodes.add(item.body['code'] as string);
          }
          expect(ticketIds.size).toBe(5);
          expect(ticketCodes.size).toBe(5);

          for (const item of soldOut) {
            expect(item.body).toEqual({ error: 'sold_out' });
          }

          const dbCount = await burstDb.pool.query<{ count: number }>(
            `SELECT COUNT(*)::int AS count FROM tickets WHERE event_id = $1`,
            [targetEventId],
          );
          expect(dbCount.rows[0]?.count).toBe(5);

          const eventsRes = await fetch(`${baseUrl}/api/partner/events`, {
            headers: { 'x-api-key': PARTNER_KEY },
          });
          expect(eventsRes.status).toBe(200);
          const eventsPayload = (await eventsRes.json()) as PartnerEventResponseItem[];
          const matching = eventsPayload.find((e) => e.id === targetEventId);
          expect(matching?.availableSeats).toBe(0);
        }
      } finally {
        await burstApp.close();
        await burstDb.cleanup();
      }
    }, 20000);
  });
});
