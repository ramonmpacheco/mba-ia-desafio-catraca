import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE_NAME } from '../src/features/auth/index.js';
import {
  computeAvailableSeats,
  getEventForOrganizer,
  getEventSeatMetrics,
  getOccupiedSeats,
  listPublishedEventsWithSeats,
  updateEvent,
} from '../src/features/events/index.js';
import * as operationsModule from '../src/features/operations/index.js';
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

function futureIso(daysAhead = 15): string {
  return new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000).toISOString();
}

function pastIso(daysBehind = 5): string {
  return new Date(Date.now() - daysBehind * 24 * 60 * 60 * 1000).toISOString();
}

describe('F02 — Gestão de Eventos e Vitrine Pública (events-catalog)', () => {
  let testDb: IsolatedTestDb;
  let app: FastifyInstance;
  let orgAToken: string;
  let orgBToken: string;
  let participantToken: string;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb({ seed: true });
    const config = loadConfig({
      databaseUrl: testDb.databaseUrl,
      partnerApiKey: 'catraca_partner_secret_key_2026',
      gatewayDelayScale: 0.02,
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
    participantToken = extractSessionToken(partLogin.headers['set-cookie']);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  describe('CT-F02-01: Domain validation on event creation and edition (R01)', () => {
    it('renders accessible event creation form on GET /organizer/events/new', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/organizer/events/new',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain('action="/organizer/events"');
      expect(res.body).toContain('name="name"');
      expect(res.body).toContain('name="startsAt"');
      expect(res.body).toContain('name="location"');
      expect(res.body).toContain('name="capacity"');
      expect(res.body).toContain('name="price"');
    });

    it('rejects creating events with past date, invalid date, capacity < 1, price <= 0, or empty fields without persisting', async () => {
      const invalidPayloads = [
        {
          label: 'past startsAt',
          payload: {
            name: 'Show no Passado',
            startsAt: pastIso(2),
            location: 'Bar Central',
            capacity: '10',
            price: '50,00',
          },
        },
        {
          label: 'invalid calendar date',
          payload: {
            name: 'Data Inexistente',
            startsAt: '2028-02-31T20:00',
            location: 'Bar Central',
            capacity: '10',
            price: '50,00',
          },
        },
        {
          label: 'capacity zero',
          payload: {
            name: 'Lotação Zero',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '0',
            price: '50,00',
          },
        },
        {
          label: 'negative capacity',
          payload: {
            name: 'Lotação Negativa',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '-3',
            price: '50,00',
          },
        },
        {
          label: 'fractional capacity',
          payload: {
            name: 'Lotação Fracionada',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '2.5',
            price: '50,00',
          },
        },
        {
          label: 'zero price',
          payload: {
            name: 'Evento Grátis Inválido',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '10',
            price: '0,00',
          },
        },
        {
          label: 'negative price',
          payload: {
            name: 'Preço Negativo',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '10',
            price: '-25,00',
          },
        },
        {
          label: 'empty name',
          payload: {
            name: '   ',
            startsAt: futureIso(10),
            location: 'Bar Central',
            capacity: '10',
            price: '50,00',
          },
        },
        {
          label: 'empty location',
          payload: {
            name: 'Show Válido Sem Local',
            startsAt: futureIso(10),
            location: '   ',
            capacity: '10',
            price: '50,00',
          },
        },
      ];

      for (const testCase of invalidPayloads) {
        const res = await app.inject({
          method: 'POST',
          url: '/organizer/events',
          cookies: { [SESSION_COOKIE_NAME]: orgAToken },
          payload: testCase.payload,
        });

        expect(res.statusCode, `Expected 422 for ${testCase.label}`).toBe(422);
        expect(res.body).toContain('role="alert"');
      }

      const countRes = await testDb.pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM events',
      );
      expect(countRes.rows[0]?.count).toBe(0);
    });

    it('rejects editing an existing event with past date, capacity < 1, price <= 0, or empty fields without mutating DB', async () => {
      const validFuture = futureIso(20);
      const createRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Workshop TypeScript',
          startsAt: validFuture,
          location: 'Auditório Paulista',
          capacity: '15',
          price: '120,00',
        },
      });
      expect(createRes.statusCode).toBe(302);
      const eventUrl = createRes.headers.location!;
      const eventId = eventUrl.split('/').pop()!;

      const invalidEdits = [
        {
          name: 'Workshop TypeScript',
          startsAt: pastIso(1),
          location: 'Auditório Paulista',
          capacity: '15',
          price: '120,00',
        },
        {
          name: 'Workshop TypeScript',
          startsAt: validFuture,
          location: 'Auditório Paulista',
          capacity: '0',
          price: '120,00',
        },
        {
          name: 'Workshop TypeScript',
          startsAt: validFuture,
          location: 'Auditório Paulista',
          capacity: '15',
          price: '0',
        },
        {
          name: '   ',
          startsAt: validFuture,
          location: 'Auditório Paulista',
          capacity: '15',
          price: '120,00',
        },
      ];

      for (const badEdit of invalidEdits) {
        const editRes = await app.inject({
          method: 'POST',
          url: `/organizer/events/${eventId}/edit`,
          cookies: { [SESSION_COOKIE_NAME]: orgAToken },
          payload: badEdit,
        });
        expect(editRes.statusCode).toBe(422);
        expect(editRes.body).toContain('role="alert"');
      }

      const persisted = await getEventForOrganizer(testDb.pool, eventId, 'usr_org_a');
      expect(persisted).not.toBeNull();
      expect(persisted!.name).toBe('Workshop TypeScript');
      expect(persisted!.location).toBe('Auditório Paulista');
      expect(persisted!.capacity).toBe(15);
      expect(persisted!.priceCents).toBe(12000);
    });
  });

  describe('CT-F02-02: Draft creation, publication flow, and public storefront visibility (R02, R05)', () => {
    it('creates E1 in draft (invisible on GET / and 404 on GET /events/:id), then publishes it and exposes R$ 100,00 and 2 available seats', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Show Acústico E1',
          startsAt: futureIso(12),
          location: 'Porão Cultural',
          capacity: '2',
          price: '100,00',
          status: 'published', // Should be ignored — R02 enforces draft on creation
        },
      });

      expect(createRes.statusCode).toBe(302);
      const manageLocation = createRes.headers.location!;
      expect(manageLocation).toMatch(/^\/organizer\/events\/evt_[0-9a-f]+$/);
      const eventId = manageLocation.split('/').pop()!;

      // Manage page shows Rascunho and Publish button
      const manageDraftRes = await app.inject({
        method: 'GET',
        url: manageLocation,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(manageDraftRes.statusCode).toBe(200);
      expect(manageDraftRes.body).toContain('Rascunho');
      expect(manageDraftRes.body).toContain(`/organizer/events/${eventId}/publish`);

      // Storefront GET / does NOT show draft event E1
      const storefrontBefore = await app.inject({
        method: 'GET',
        url: '/',
      });
      expect(storefrontBefore.statusCode).toBe(200);
      expect(storefrontBefore.body).not.toContain('Show Acústico E1');

      // Direct public page GET /events/:id returns 404 for draft event without leaking data
      const detailBefore = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
      });
      expect(detailBefore.statusCode).toBe(404);
      expect(detailBefore.body).not.toContain('Show Acústico E1');
      expect(detailBefore.body).not.toContain('Porão Cultural');

      // Publish E1
      const publishRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(publishRes.statusCode).toBe(302);
      expect(publishRes.headers.location).toBe(`/organizer/events/${eventId}`);

      // Re-publishing an already published event returns 422
      const republishRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(republishRes.statusCode).toBe(422);

      // Storefront GET / now displays E1 with R$ 100,00 and 2 vagas disponíveis
      const storefrontAfter = await app.inject({
        method: 'GET',
        url: '/',
      });
      expect(storefrontAfter.statusCode).toBe(200);
      expect(storefrontAfter.body).toContain('Show Acústico E1');
      expect(storefrontAfter.body).toContain('Porão Cultural');
      expect(storefrontAfter.body).toContain('R$ 100,00');
      expect(storefrontAfter.body).toContain('2 vagas disponíveis');
      expect(storefrontAfter.body).toContain(`/events/${eventId}`);

      // Public detail page GET /events/:id returns 200 with details
      const detailAfter = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
      });
      expect(detailAfter.statusCode).toBe(200);
      expect(detailAfter.body).toContain('Show Acústico E1');
      expect(detailAfter.body).toContain('Porão Cultural');
      expect(detailAfter.body).toContain('R$ 100,00');
      expect(detailAfter.body).toContain('2 vagas disponíveis');
    });
  });

  describe('CT-F02-03: Capacity floor against occupied seats, price updates, cancelled immutability, and R05 seat math', () => {
    it('computes available seats accurately across draft, published, and cancelled states (R05)', () => {
      expect(computeAvailableSeats('draft', 10, 0)).toBe(10);
      expect(computeAvailableSeats('published', 10, 3)).toBe(7);
      expect(computeAvailableSeats('published', 5, 5)).toBe(0);
      expect(computeAvailableSeats('cancelled', 10, 0)).toBe(0);
      expect(computeAvailableSeats('cancelled', 10, 3)).toBe(0);
    });

    it('blocks capacity reduction below occupiedSeatsOverride and allows increasing capacity and updating price (R03)', async () => {
      const targetStartsAt = futureIso(30);
      const createRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Meetup Arquitetura',
          startsAt: targetStartsAt,
          location: 'Hub Inovação',
          capacity: '5',
          price: '80,00',
        },
      });
      const eventId = createRes.headers.location!.split('/').pop()!;

      // Attempt reducing capacity to 2 when 3 seats are occupied -> rejected
      const failedReduction = await updateEvent(
        testDb.pool,
        {
          eventId,
          organizerId: 'usr_org_a',
          name: 'Meetup Arquitetura',
          startsAt: targetStartsAt,
          location: 'Hub Inovação',
          capacity: 2,
          price: '80,00',
        },
        { occupiedSeatsOverride: 3 },
      );

      expect(failedReduction.ok).toBe(false);
      if (!failedReduction.ok) {
        expect(failedReduction.statusCode).toBe(422);
        expect(failedReduction.code).toBe('CAPACITY_BELOW_OCCUPIED');
      }

      // Setting capacity equal to occupiedSeats (3) succeeds
      const exactMatch = await updateEvent(
        testDb.pool,
        {
          eventId,
          organizerId: 'usr_org_a',
          name: 'Meetup Arquitetura',
          startsAt: targetStartsAt,
          location: 'Hub Inovação',
          capacity: 3,
          price: '80,00',
        },
        { occupiedSeatsOverride: 3 },
      );
      expect(exactMatch.ok).toBe(true);
      if (exactMatch.ok) {
        expect(exactMatch.event.capacity).toBe(3);
        expect(exactMatch.event.availableSeats).toBe(0);
      }

      // Increasing capacity to 8 and updating price to R$ 150,00 via HTTP route succeeds
      const editHttpRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Meetup Arquitetura SDD',
          startsAt: targetStartsAt,
          location: 'Hub Inovação Sala 2',
          capacity: '8',
          price: '150.00',
        },
      });
      expect(editHttpRes.statusCode).toBe(302);

      const updated = await getEventForOrganizer(testDb.pool, eventId, 'usr_org_a');
      expect(updated?.name).toBe('Meetup Arquitetura SDD');
      expect(updated?.location).toBe('Hub Inovação Sala 2');
      expect(updated?.capacity).toBe(8);
      expect(updated?.priceCents).toBe(15000);
    });

    it('prevents editing or republishing cancelled events and removes them from storefront (R02, R11 prep)', async () => {
      const startsAt = futureIso(25);
      const createRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Festival que Será Cancelado',
          startsAt,
          location: 'Parque Municipal',
          capacity: '10',
          price: '90,00',
        },
      });
      const eventId = createRes.headers.location!.split('/').pop()!;

      await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });

      // Simulate cancellation in DB (as F05 will perform)
      await testDb.pool.query(
        `UPDATE events SET status = 'cancelled', cancelled_at = NOW() WHERE id = $1`,
        [eventId],
      );

      // Cancelled event disappears from GET / and returns 404 on GET /events/:id
      const homeRes = await app.inject({ method: 'GET', url: '/' });
      expect(homeRes.body).not.toContain('Festival que Será Cancelado');

      const publicDetailRes = await app.inject({
        method: 'GET',
        url: `/events/${eventId}`,
      });
      expect(publicDetailRes.statusCode).toBe(404);

      // Seat metrics report 0 availableSeats for cancelled event
      const metrics = await getEventSeatMetrics(testDb.pool, eventId);
      expect(metrics).toEqual({ occupiedSeats: 0, availableSeats: 0 });

      // Organizer manage page hides edit form and shows irreversible cancellation message
      const manageRes = await app.inject({
        method: 'GET',
        url: `/organizer/events/${eventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(manageRes.statusCode).toBe(200);
      expect(manageRes.body).toContain('Cancelado');
      expect(manageRes.body).not.toContain(`/organizer/events/${eventId}/edit`);
      expect(manageRes.body).not.toContain(`/organizer/events/${eventId}/publish`);

      // Direct POST /edit and POST /publish on cancelled event are rejected with 422
      const editCancelledRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Tentativa Edição Pós-Cancelamento',
          startsAt,
          location: 'Outro Lugar',
          capacity: '20',
          price: '200,00',
        },
      });
      expect(editCancelledRes.statusCode).toBe(422);

      const republishCancelledRes = await app.inject({
        method: 'POST',
        url: `/organizer/events/${eventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(republishCancelledRes.statusCode).toBe(422);
    });

    it('integrates dynamically with public.tickets table for R03 capacity checks, R05 seat counts, and Ingressos esgotados UI', async () => {
      const ticketsDb = await createIsolatedTestDb({ seed: true });
      const ticketsApp = await buildApp(
        loadConfig({
          databaseUrl: ticketsDb.databaseUrl,
          partnerApiKey: 'catraca_partner_secret_key_2026',
          gatewayDelayScale: 0.02,
        }),
        ticketsDb.pool,
      );
      await ticketsApp.ready();

      try {
        const loginRes = await ticketsApp.inject({
          method: 'POST',
          url: '/login',
          payload: { email: 'org.a@catraca.local', password: 'OrgA@123' },
        });
        const token = extractSessionToken(loginRes.headers['set-cookie']);

        const startsAt = futureIso(18);
        const createRes = await ticketsApp.inject({
          method: 'POST',
          url: '/organizer/events',
          cookies: { [SESSION_COOKIE_NAME]: token },
          payload: {
            name: 'Show Lotado F02-F03',
            startsAt,
            location: 'Casa de Shows',
            capacity: '2',
            price: '100,00',
          },
        });
        const eventId = createRes.headers.location!.split('/').pop()!;

        await ticketsApp.inject({
          method: 'POST',
          url: `/organizer/events/${eventId}/publish`,
          cookies: { [SESSION_COOKIE_NAME]: token },
        });

        // Insert 1 pending + 1 confirmed (occupy 2 seats) and 3 non-occupying tickets (declined, cancelled, refunded)
        await ticketsDb.pool.query(
          `
            INSERT INTO tickets (
              id, event_id, code, buyer_user_id, buyer_email, channel,
              price_paid_cents, status, gateway_target_status, gateway_due_at
            ) VALUES
              ('tkt_1', $1, 'F02TKT01', 'usr_part_seed', 'participante@catraca.local', 'web', 10000, 'pending', 'confirmed', NOW() + INTERVAL '1 hour'),
              ('tkt_2', $1, 'F02TKT02', 'usr_part_seed', 'participante@catraca.local', 'web', 10000, 'confirmed', 'confirmed', NOW() + INTERVAL '1 hour'),
              ('tkt_3', $1, 'F02TKT03', 'usr_part_seed', 'participante@catraca.local', 'web', 10000, 'declined', 'declined', NOW() + INTERVAL '1 hour'),
              ('tkt_4', $1, 'F02TKT04', 'usr_part_seed', 'participante@catraca.local', 'web', 10000, 'cancelled', 'confirmed', NOW() + INTERVAL '1 hour'),
              ('tkt_5', $1, 'F02TKT05', 'usr_part_seed', 'participante@catraca.local', 'web', 10000, 'refunded', 'confirmed', NOW() + INTERVAL '1 hour')
          `,
          [eventId],
        );

        expect(await getOccupiedSeats(ticketsDb.pool, eventId)).toBe(2);
        const publishedList = await listPublishedEventsWithSeats(ticketsDb.pool);
        expect(publishedList).toHaveLength(1);
        expect(publishedList[0]?.occupiedSeats).toBe(2);
        expect(publishedList[0]?.availableSeats).toBe(0);

        // Storefront GET / and GET /events/:id show "Ingressos esgotados"
        const homeSoldOut = await ticketsApp.inject({ method: 'GET', url: '/' });
        expect(homeSoldOut.statusCode).toBe(200);
        expect(homeSoldOut.body).toContain('Show Lotado F02-F03');
        expect(homeSoldOut.body).toContain('Ingressos esgotados');

        const detailSoldOut = await ticketsApp.inject({
          method: 'GET',
          url: `/events/${eventId}`,
        });
        expect(detailSoldOut.statusCode).toBe(200);
        expect(detailSoldOut.body).toContain('Ingressos esgotados');

        // HTTP edit trying to reduce capacity from 2 to 1 is rejected with 422 (R03)
        const rejectReduceRes = await ticketsApp.inject({
          method: 'POST',
          url: `/organizer/events/${eventId}/edit`,
          cookies: { [SESSION_COOKIE_NAME]: token },
          payload: {
            name: 'Show Lotado F02-F03',
            startsAt,
            location: 'Casa de Shows',
            capacity: '1',
            price: '100,00',
          },
        });
        expect(rejectReduceRes.statusCode).toBe(422);
        expect(rejectReduceRes.body).toContain('role="alert"');

        // HTTP edit increasing capacity from 2 to 4 reopens 2 available seats
        const increaseRes = await ticketsApp.inject({
          method: 'POST',
          url: `/organizer/events/${eventId}/edit`,
          cookies: { [SESSION_COOKIE_NAME]: token },
          payload: {
            name: 'Show Lotado F02-F03',
            startsAt,
            location: 'Casa de Shows',
            capacity: '4',
            price: '135,50',
          },
        });
        expect(increaseRes.statusCode).toBe(302);

        const homeReopened = await ticketsApp.inject({ method: 'GET', url: '/' });
        expect(homeReopened.body).toContain('R$ 135,50');
        expect(homeReopened.body).toContain('2 vagas disponíveis');
      } finally {
        await ticketsApp.close();
        await ticketsDb.cleanup();
      }
    });
  });

  describe('CT-F02-04: Dedicated event management URL, F05 slot integration, and strict cross-organizer isolation (R04, R13, CF-01)', () => {
    it('isolates Organizer A event completely from Organizer B, Participant, and Visitor across list, direct URL, edit, and publish', async () => {
      const createRes = await app.inject({
        method: 'POST',
        url: '/organizer/events',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
        payload: {
          name: 'Encontro Secreto Alpha 991',
          startsAt: futureIso(40),
          location: 'Cobertura Confidencial Bloco Z',
          capacity: '77',
          price: '987,65',
        },
      });
      expect(createRes.statusCode).toBe(302);
      const secretEventId = createRes.headers.location!.split('/').pop()!;

      // Organizer A sees the event in GET /organizer and GET /organizer/events/:id
      const orgAList = await app.inject({
        method: 'GET',
        url: '/organizer',
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(orgAList.statusCode).toBe(200);
      expect(orgAList.body).toContain('Encontro Secreto Alpha 991');
      expect(orgAList.body).toContain(`/organizer/events/${secretEventId}`);

      // Verify F05 renderEventOperationsSection slot receives exact event context and checkin_msg
      const opsSpy = vi.spyOn(operationsModule, 'renderEventOperationsSection');
      const orgAManage = await app.inject({
        method: 'GET',
        url: `/organizer/events/${secretEventId}?checkin_msg=Entrada+liberada`,
        cookies: { [SESSION_COOKIE_NAME]: orgAToken },
      });
      expect(orgAManage.statusCode).toBe(200);
      expect(orgAManage.body).toContain('Encontro Secreto Alpha 991');
      expect(opsSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            id: secretEventId,
            organizerId: 'usr_org_a',
            name: 'Encontro Secreto Alpha 991',
            status: 'draft',
            capacity: 77,
            priceCents: 98765,
          }),
          checkInMessage: 'Entrada liberada',
        }),
      );
      opsSpy.mockRestore();

      const forbiddenSnippets = [
        'Encontro Secreto Alpha 991',
        'Cobertura Confidencial Bloco Z',
        '987,65',
        secretEventId,
      ];

      // 1. Organizer B: GET /organizer list does NOT include Organizer A's event
      const orgBList = await app.inject({
        method: 'GET',
        url: '/organizer',
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
      });
      expect(orgBList.statusCode).toBe(200);
      for (const snippet of forbiddenSnippets) {
        expect(orgBList.body).not.toContain(snippet);
      }

      // 2. Organizer B: GET /organizer/events/:id returns 404 with ZERO event data
      const orgBDirect = await app.inject({
        method: 'GET',
        url: `/organizer/events/${secretEventId}`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
      });
      expect(orgBDirect.statusCode).toBe(404);
      for (const snippet of forbiddenSnippets) {
        expect(orgBDirect.body).not.toContain(snippet);
      }

      // 3. Organizer B: POST /organizer/events/:id/edit and /publish return 404 without mutating event
      const orgBEdit = await app.inject({
        method: 'POST',
        url: `/organizer/events/${secretEventId}/edit`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
        payload: {
          name: 'Invasão B',
          startsAt: futureIso(45),
          location: 'Local Invadido',
          capacity: '10',
          price: '10,00',
        },
      });
      expect(orgBEdit.statusCode).toBe(404);
      for (const snippet of forbiddenSnippets) {
        expect(orgBEdit.body).not.toContain(snippet);
      }

      const orgBPublish = await app.inject({
        method: 'POST',
        url: `/organizer/events/${secretEventId}/publish`,
        cookies: { [SESSION_COOKIE_NAME]: orgBToken },
      });
      expect(orgBPublish.statusCode).toBe(404);
      for (const snippet of forbiddenSnippets) {
        expect(orgBPublish.body).not.toContain(snippet);
      }

      // 4. Seed Participant: blocked with 403 on all organizer routes with zero event data
      for (const req of [
        { method: 'GET' as const, url: '/organizer' },
        { method: 'GET' as const, url: '/organizer/events/new' },
        { method: 'POST' as const, url: '/organizer/events' },
        { method: 'GET' as const, url: `/organizer/events/${secretEventId}` },
        { method: 'POST' as const, url: `/organizer/events/${secretEventId}/edit` },
        { method: 'POST' as const, url: `/organizer/events/${secretEventId}/publish` },
      ]) {
        const res = await app.inject({
          method: req.method,
          url: req.url,
          cookies: { [SESSION_COOKIE_NAME]: participantToken },
        });
        expect(res.statusCode).toBe(403);
        for (const snippet of forbiddenSnippets) {
          expect(res.body).not.toContain(snippet);
        }
      }

      // 5. Unauthenticated Visitor: blocked with 403 on all organizer routes with zero event data
      for (const req of [
        { method: 'GET' as const, url: '/organizer' },
        { method: 'GET' as const, url: '/organizer/events/new' },
        { method: 'POST' as const, url: '/organizer/events' },
        { method: 'GET' as const, url: `/organizer/events/${secretEventId}` },
        { method: 'POST' as const, url: `/organizer/events/${secretEventId}/edit` },
        { method: 'POST' as const, url: `/organizer/events/${secretEventId}/publish` },
      ]) {
        const res = await app.inject({
          method: req.method,
          url: req.url,
        });
        expect(res.statusCode).toBe(403);
        for (const snippet of forbiddenSnippets) {
          expect(res.body).not.toContain(snippet);
        }
      }

      // Confirm Organizer A's event remained completely intact and still in draft
      const intact = await getEventForOrganizer(testDb.pool, secretEventId, 'usr_org_a');
      expect(intact?.name).toBe('Encontro Secreto Alpha 991');
      expect(intact?.status).toBe('draft');
      expect(intact?.priceCents).toBe(98765);
      expect(intact?.capacity).toBe(77);
    });
  });
});
