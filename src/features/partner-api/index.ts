import type { FastifyInstance } from 'fastify';
import { registerPartnerApiRoutes } from './routes.js';

export {
  isValidPartnerEmail,
  PARTNER_EMAIL_REGEX,
  registerPartnerApiRoutes,
  validatePartnerPurchaseBody,
  type PartnerEventResponseItem,
  type PartnerPurchaseCreatedResponse,
  type PartnerTicketResponse,
  type ValidatedPartnerPurchaseBody,
} from './routes.js';

export async function registerPartnerApiFeature(app: FastifyInstance): Promise<void> {
  await registerPartnerApiRoutes(app);
}
