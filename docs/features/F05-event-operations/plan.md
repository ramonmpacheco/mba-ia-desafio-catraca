# Plano de Implementação — F05: Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`)

1. **Serviço Operacional (`checkInTicket`, `cancelEvent`, `getEventDashboard`)**
   - Implementar `getEventDashboard` em `src/features/operations/service.ts` agregando métricas de vendas `web` + `partner` e receita histórica em `price_paid_cents` (**R03**, **R05**, **R12**).
   - Implementar `checkInTicket` respeitando a ordem exata das 5 mensagens da **R10**.
   - Implementar `cancelEvent` transacional convertendo `confirmed -> refunded` e `pending -> cancelled` imediatamente (**R11**).

2. **Integração na Página de Gestão e Rotas**
   - Implementar `POST /organizer/events/:id/check-in` e `POST /organizer/events/:id/cancel` em `src/features/operations/routes.ts` protegidas por `requireOrganizer` + checagem de propriedade (`organizer_id`).
   - Exibir Painel completo, formulário/resultado de Check-in e botão de Cancelar evento (apenas quando `published`) na página `/organizer/events/:id`, ocultando/desabilitando edição quando `cancelled`.

3. **Testes Automatizados**
   - Criar `tests/f05-operations.test.ts` validando:
     - Todas as 5 mensagens do check-in na ordem exata, incluindo ingresso de outro evento e ingresso de canal `partner` (**R10**, **CF-10**);
     - Receita com mudança de preço no meio das vendas (`R$ 100 + R$ 100 + R$ 150 = R$ 350,00` — **R03**, **R12**, **CF-09**);
     - Cancelamento com ingresso `confirmed` (-> `refunded`) e ingresso `pending` lento `0003` (-> `cancelled`), verificando que após o vencimento do gateway o ingresso permanece `cancelled`, a receita vai a `R$ 0,00`, `Estornados = 1`, `Vagas disponíveis = 0`, edição é bloqueada e o evento sai da vitrine (**R11**, **R12**, **CF-08**, **CF-09**);
     - Bloqueio de operações por outro organizador/participante (**R13**, **CF-07**).
   - Executar `./scripts/gates.sh` até aprovação total.
