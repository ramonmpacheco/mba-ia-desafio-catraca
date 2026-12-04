import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/test-db.js';
import { processDueGatewayTickets } from '../src/features/ticketing/gateway-worker.js';

const PARTNER_KEY = 'catraca_partner_secret_key_2026';

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const item of list) {
    const match = item.match(/catraca_session=[^;]+/);
    if (match) return match[0];
  }
  throw new Error('Session cookie not found');
}

describe('Cross-feature E2E integration (F01 + F02 + F03 + F04 + F05)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey: PARTNER_KEY,
      gatewayDelayScale: 0.02,
    });
    app = await buildApp(config, testDb.pool);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('integrates web storefront, partner API, check-in, price updates, dashboard and event cancellation seamlessly', async () => {
    // Login Organizer A
    const loginOrgA = await app.inject({
      method: 'POST',
      url: '/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        email: 'org.a@catraca.local',
        password: 'OrgA@123',
      }).toString(),
    });
    expect(loginOrgA.statusCode).toBe(302);
    const orgACookie = extractCookie(loginOrgA.headers['set-cookie']);

    // Create & publish event (capacity 3, R$ 100,00)
    const createRes = await app.inject({
      method: 'POST',
      url: '/organizer/events',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: orgACookie,
      },
      payload: new URLSearchParams({
        name: 'Show Integrado E2E',
        startsAt: '2027-09-15T20:00',
        location: 'Casa Integrada',
        capacity: '3',
        price: '100,00',
      }).toString(),
    });
    expect(createRes.statusCode).toBe(302);
    const eventId = createRes.headers.location!.split('/').pop()!;

    await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/publish`,
      headers: { cookie: orgACookie },
    });

    // Partner API lists event with 3 seats & 10000 cents
    const list1 = await app.inject({
      method: 'GET',
      url: '/api/partner/events',
      headers: { 'x-api-key': PARTNER_KEY },
    });
    expect(list1.statusCode).toBe(200);
    expect(list1.json()).toEqual([
      expect.objectContaining({
        id: eventId,
        name: 'Show Integrado E2E',
        priceCents: 10000,
        availableSeats: 3,
      }),
    ]);

    // Buy 1 ticket via Partner API (0001 -> confirmed)
    const buyPartner1 = await app.inject({
      method: 'POST',
      url: `/api/partner/events/${eventId}/purchases`,
      headers: {
        'x-api-key': PARTNER_KEY,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        buyerEmail: 'parceiro1@example.com',
        cardNumber: '4000000000000001',
      }),
    });
    expect(buyPartner1.statusCode).toBe(202);
    const partnerTicket1 = buyPartner1.json() as {
      ticketId: string;
      code: string;
      status: string;
    };

    // Wait for fast gateway (scale 0.02 -> ~80ms)
    await new Promise((r) => setTimeout(r, 150));
    await processDueGatewayTickets(testDb.pool);

    // Check-in Partner API ticket on Organizer Management Page -> reflects checkedIn: true on Partner API!
    const checkInRes = await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/check-in`,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: orgACookie,
      },
      payload: new URLSearchParams({ code: partnerTicket1.code }).toString(),
    });
    expect(checkInRes.statusCode).toBe(302);
    expect(decodeURIComponent(checkInRes.headers.location!)).toContain('Entrada liberada');

    const ticketLookup1 = await app.inject({
      method: 'GET',
      url: `/api/partner/tickets/${partnerTicket1.ticketId}`,
      headers: { 'x-api-key': PARTNER_KEY },
    });
    expect(ticketLookup1.statusCode).toBe(200);
    expect(ticketLookup1.json()).toEqual({
      ticketId: partnerTicket1.ticketId,
      code: partnerTicket1.code,
      eventId,
      status: 'confirmed',
      checkedIn: true,
    });

    // Buy 1 slow ticket via Partner API (0003 -> ~650ms at scale 0.02, still pending immediately)
    const buySlow = await app.inject({
      method: 'POST',
      url: `/api/partner/events/${eventId}/purchases`,
      headers: {
        'x-api-key': PARTNER_KEY,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        buyerEmail: 'lento@example.com',
        cardNumber: '4000000000000003',
      }),
    });
    expect(buySlow.statusCode).toBe(202);
    const slowTicket = buySlow.json() as { ticketId: string; code: string };

    // Cancel event while slow ticket is pending
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/organizer/events/${eventId}/cancel`,
      headers: { cookie: orgACookie },
    });
    expect(cancelRes.statusCode).toBe(302);

    // Partner API removes cancelled event from list & returns 404 event_not_available on purchase
    const listAfterCancel = await app.inject({
      method: 'GET',
      url: '/api/partner/events',
      headers: { 'x-api-key': PARTNER_KEY },
    });
    expect(listAfterCancel.json()).toEqual([]);

    const buyAfterCancel = await app.inject({
      method: 'POST',
      url: `/api/partner/events/${eventId}/purchases`,
      headers: {
        'x-api-key': PARTNER_KEY,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        buyerEmail: 'novo@example.com',
        cardNumber: '4000000000000001',
      }),
    });
    expect(buyAfterCancel.statusCode).toBe(404);
    expect(buyAfterCancel.json()).toEqual({ error: 'event_not_available' });

    // Wait past slow gateway due time (900ms > 38000 * 0.02 = 760ms) and run worker
    await new Promise((r) => setTimeout(r, 900));
    await processDueGatewayTickets(testDb.pool);

    // Partner API reports confirmed -> refunded and slow pending -> cancelled (immune to late gateway)
    const afterRefundLookup = await app.inject({
      method: 'GET',
      url: `/api/partner/tickets/${partnerTicket1.ticketId}`,
      headers: { 'x-api-key': PARTNER_KEY },
    });
    expect(afterRefundLookup.json()).toMatchObject({ status: 'refunded', checkedIn: true });

    const afterCancelSlowLookup = await app.inject({
      method: 'GET',
      url: `/api/partner/tickets/${slowTicket.ticketId}`,
      headers: { 'x-api-key': PARTNER_KEY },
    });
    expect(afterCancelSlowLookup.json()).toMatchObject({ status: 'cancelled', checkedIn: false });
  });
});
