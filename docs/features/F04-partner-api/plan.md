# Plano de Implementação — F04: API de Parceiros (`partner-api`)

1. **Validação e Rotas de Parceiros**
   - Implementar validadores estritos de `buyerEmail` e `cardNumber` (garantindo precedência `422` antes da busca de evento).
   - Implementar `GET /api/partner/events`, `POST /api/partner/events/:eventId/purchases` e `GET /api/partner/tickets/:ticketId` em `src/features/partner-api/routes.ts`.
   - Conectar o plugin de rotas em `src/app.ts`.

2. **Testes de Contrato e Rajada de Concorrência**
   - Criar `tests/f04-partner-api.test.ts` cobrindo:
     - `401 {"error":"unauthorized"}` nas 3 rotas sem chave e com chave errada (`CF-04`);
     - `422 {"error":"invalid_request"}` (incluindo evento inexistente para provar a ordem de precedência!), `404 {"error":"event_not_available"}` para rascunho/inexistente (`CF-05`), `404 {"error":"ticket_not_found"}` e `409 {"error":"sold_out"}`;
     - Ciclo assíncrono de cartões `0001` e `0004` refletindo em `availableSeats` e `GET /api/partner/tickets/:ticketId` (`CF-06`);
     - Duas rodadas independentes de **30 compras HTTP simultâneas** contra eventos de lotação `5`, exigindo exatamente `5` respostas `202` e `25` respostas `409` (`AC-F04-03`, **R07**).
   - Rodar `./scripts/gates.sh` até aprovação total.
