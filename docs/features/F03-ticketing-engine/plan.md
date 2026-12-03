# Plano de Implementação — F03: Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`)

1. **Schema de Ingressos e Métricas Integradas**
   - Garantir tabela `tickets` e índices (`idx_tickets_event_status`, `idx_tickets_gateway_due`, `idx_tickets_buyer_user`) em `src/db/migrations.ts`.
   - Integrar `getEventSeatMetrics` de `F02` à contagem real de `tickets` (`status IN ('pending', 'confirmed')`).

2. **Serviço Transacional `purchaseTicket` e Gateway Simulado**
   - Implementar cálculo de regra do gateway (`resolveSimulatedGateway`) em `src/features/ticketing/gateway.ts` com suporte a `GATEWAY_DELAY_SCALE` (default `1`).
   - Implementar `purchaseTicket` com `SELECT ... FOR UPDATE` no evento em `src/features/ticketing/service.ts`.
   - Iniciar e encerrar graciosamente o worker periódico (`250ms`) no ciclo de vida do Fastify (`onReady` / `onClose`).

3. **Vitrine e Página "Meus ingressos"**
   - Adicionar formulário de compra em `GET /events/:id` e handler `POST /events/:id/purchase` (exibindo `Ingressos esgotados` quando `availableSeats === 0` ou em `SOLD_OUT`).
   - Implementar `GET /my-tickets` com evento, status traduzido (`pendente`, `confirmado`, `recusado`, `cancelado`, `estornado`) e código único.

4. **Testes Automatizados e Concorrência**
   - Escrever `tests/f03-ticketing.test.ts` testando compra na vitrine, cartões `0001`..`0004`, liberação de vaga em `declined`, bloqueio de redução de lotação abaixo de vagas ocupadas (`CF-03`), preservação de `price_paid_cents` (`R03`) e rajada concorrente em `purchaseTicket` (`R07`).
   - Executar `./scripts/gates.sh` até aprovação total.
