import type { FastifyInstance } from 'fastify';
import { registerOrganizerEventRoutes } from './organizer-routes.js';
import { registerPublicEventRoutes } from './public-routes.js';

export {
  computeAvailableSeats,
  createEvent,
  getEventForOrganizer,
  getEventForOrganizerWithSeats,
  getEventSeatMetrics,
  getOccupiedSeats,
  getPublishedEventWithSeats,
  hasTicketsTable,
  listOrganizerEventsWithSeats,
  listPublishedEventsWithSeats,
  parseCapacity,
  parseStartsAt,
  publishEvent,
  updateEvent,
  type CreateEventInput,
  type CreateEventResult,
  type DbQueryable,
  type EventDomainErrorCode,
  type EventDomainFailure,
  type EventRecord,
  type EventStatus,
  type EventWithSeats,
  type PublishEventResult,
  type UpdateEventInput,
  type UpdateEventOptions,
  type UpdateEventResult,
} from './service.js';

export async function registerEventsFeature(app: FastifyInstance): Promise<void> {
  await registerPublicEventRoutes(app);
  await registerOrganizerEventRoutes(app);
}
