import type { FastifyInstance } from 'fastify';
import { requirePartnerApiKey } from '../auth/index.js';
import { listPublishedEventsWithSeats } from '../events/index.js';
import {
  getTicketById,
  isTicketingError,
  isValidCardNumber,
  purchaseTicket,
  type TicketStatus,
} from '../ticketing/index.js';

export const PARTNER_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PartnerEventResponseItem {
  id: string;
  name: string;
  startsAt: string;
  priceCents: number;
  availableSeats: number;
}

export interface PartnerPurchaseCreatedResponse {
  ticketId: string;
  code: string;
  status: 'pending';
}

export interface PartnerTicketResponse {
  ticketId: string;
  code: string;
  eventId: string;
  status: TicketStatus;
  checkedIn: boolean;
}

export function isValidPartnerEmail(email: unknown): email is string {
  return (
    typeof email === 'string' &&
    email.length > 0 &&
    email.length <= 254 &&
    PARTNER_EMAIL_REGEX.test(email)
  );
}

function isJsonContentType(contentType: string | undefined): boolean {
  if (typeof contentType !== 'string') {
    return false;
  }
  return /^application\/(?:[\w.+-]+\+)?json\b/i.test(contentType.trim());
}

export type ValidatedPartnerPurchaseBody =
  | {
      ok: true;
      buyerEmail: string;
      cardNumber: string;
    }
  | {
      ok: false;
    };

export function validatePartnerPurchaseBody(
  body: unknown,
): ValidatedPartnerPurchaseBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false };
  }

  const record = body as Record<string, unknown>;
  const rawEmail = record['buyerEmail'];
  const rawCardNumber = record['cardNumber'];

  if (!isValidPartnerEmail(rawEmail) || !isValidCardNumber(rawCardNumber)) {
    return { ok: false };
  }

  return {
    ok: true,
    buyerEmail: rawEmail.trim().toLowerCase(),
    cardNumber: rawCardNumber,
  };
}

export async function registerPartnerApiRoutes(
  app: FastifyInstance,
): Promise<void> {
  await app.register(async (partnerScope) => {
    partnerScope.addHook('onRequest', requirePartnerApiKey);

    partnerScope.setErrorHandler(async (error, _request, reply) => {
      const statusCode = (error as { statusCode?: number }).statusCode;
      const code = (error as { code?: string }).code;

      if (
        statusCode === 400 ||
        statusCode === 415 ||
        statusCode === 422 ||
        (typeof code === 'string' && code.startsWith('FST_ERR_CTP_')) ||
        error instanceof SyntaxError
      ) {
        return reply.code(422).send({ error: 'invalid_request' });
      }

      throw error;
    });

    partnerScope.get(
      '/api/partner/events',
      { preHandler: requirePartnerApiKey },
      async (_request, reply) => {
        const events = await listPublishedEventsWithSeats(app.db);
        const payload: PartnerEventResponseItem[] = events.map((event) => ({
          id: event.id,
          name: event.name,
          startsAt: event.startsAt.toISOString(),
          priceCents: event.priceCents,
          availableSeats: event.availableSeats,
        }));

        return reply.code(200).send(payload);
      },
    );

    partnerScope.post<{ Params: { eventId: string } }>(
      '/api/partner/events/:eventId/purchases',
      { preHandler: requirePartnerApiKey },
      async (request, reply) => {
        if (!isJsonContentType(request.headers['content-type'])) {
          return reply.code(422).send({ error: 'invalid_request' });
        }

        const validated = validatePartnerPurchaseBody(request.body);
        if (!validated.ok) {
          return reply.code(422).send({ error: 'invalid_request' });
        }

        try {
          const ticket = await purchaseTicket(
            app.db,
            {
              eventId: request.params.eventId,
              buyerUserId: null,
              buyerEmail: validated.buyerEmail,
              channel: 'partner',
              cardNumber: validated.cardNumber,
            },
            app.config.gatewayDelayScale,
          );

          const payload: PartnerPurchaseCreatedResponse = {
            ticketId: ticket.id,
            code: ticket.code,
            status: 'pending',
          };

          return reply.code(202).send(payload);
        } catch (err: unknown) {
          if (isTicketingError(err)) {
            if (err.code === 'EVENT_NOT_AVAILABLE') {
              return reply.code(404).send({ error: 'event_not_available' });
            }
            if (err.code === 'SOLD_OUT') {
              return reply.code(409).send({ error: 'sold_out' });
            }
            if (err.code === 'INVALID_CARD' || err.code === 'INVALID_BUYER') {
              return reply.code(422).send({ error: 'invalid_request' });
            }
          }
          throw err;
        }
      },
    );

    partnerScope.get<{ Params: { ticketId: string } }>(
      '/api/partner/tickets/:ticketId',
      { preHandler: requirePartnerApiKey },
      async (request, reply) => {
        const ticket = await getTicketById(app.db, request.params.ticketId);
        if (!ticket) {
          return reply.code(404).send({ error: 'ticket_not_found' });
        }

        const payload: PartnerTicketResponse = {
          ticketId: ticket.id,
          code: ticket.code,
          eventId: ticket.eventId,
          status: ticket.status,
          checkedIn: ticket.checkedIn,
        };

        return reply.code(200).send(payload);
      },
    );
  });
}
