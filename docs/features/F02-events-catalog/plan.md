# Plano de Implementação — F02: Gestão de Eventos e Vitrine Pública (`events-catalog`)

1. **Schema e Serviço de Domínio de Eventos**
   - Garantir tabela `events` (e estrutura base compatível para consulta de ocupação) em `src/db/migrations.ts`.
   - Implementar parser monetário BRL -> centavos (`parsePriceToCents`) e formatador (`formatCentsToBRL`).
   - Implementar `src/features/events/service.ts` cobrindo criação em `draft`, validação de data futura (**R01**), edição com trava `capacity >= occupiedSeats` (**R03**, **R05**), publicação (**R02**) e filtro por `organizer_id` (**R13**).

2. **Páginas e Rotas do Organizador**
   - Implementar `GET /organizer`, `GET /organizer/events/new`, `POST /organizer/events`, `GET /organizer/events/:id`, `POST /organizer/events/:id/edit` e `POST /organizer/events/:id/publish` em `src/features/events/organizer-routes.ts`.
   - Garantir que acesso a evento de outro organizador retorne página `403`/`404` sem expor qualquer dado do evento (**R13**).

3. **Vitrine Pública**
   - Implementar `GET /` e `GET /events/:id` em `src/features/events/public-routes.ts`, listando apenas eventos `status = 'published'` (**R02**).

4. **Testes Automatizados e Gates**
   - Criar `tests/f02-events.test.ts` cobrindo **R01**, **R02**, **R03**, **R04**, **R05**, **R13** e integração `CF-01` (`F01 -> F02`).
   - Rodar `./scripts/gates.sh` até aprovação total.
