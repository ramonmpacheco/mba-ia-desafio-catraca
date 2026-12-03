import type { FastifyInstance } from 'fastify';
import { escapeHtml, renderLayout } from '../../ui/layout.js';
import { requireOrganizer } from '../auth/guards.js';

export async function registerEventsFeature(app: FastifyInstance): Promise<void> {
  // Initial storefront and organizer dashboard stubs for Wave 1 (expanded in Wave 2 F02-events-catalog)
  app.get('/', async (request, reply) => {
    const html = renderLayout({
      title: 'Vitrine de Eventos',
      user: request.user,
      body: `
        <section class="card">
          <h1>Vitrine de Eventos</h1>
          <p>Confira os próximos eventos disponíveis na Catraca.</p>
        </section>
      `,
    });
    return reply.code(200).type('text/html; charset=utf-8').send(html);
  });

  app.get(
    '/organizer',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const organizerName = escapeHtml(request.user?.name ?? 'Organizador');
      const html = renderLayout({
        title: 'Meus Eventos',
        user: request.user,
        body: `
          <section class="card">
            <h1>Meus Eventos</h1>
            <p>Área de gestão de ${organizerName}.</p>
          </section>
        `,
      });
      return reply.code(200).type('text/html; charset=utf-8').send(html);
    },
  );
}
