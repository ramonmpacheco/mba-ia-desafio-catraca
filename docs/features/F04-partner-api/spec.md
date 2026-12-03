# Spec Técnica — F04: API de Parceiros (`partner-api`)

## 1. Escopo e Decisões Técnicas

- **Isolamento de Módulo (Wave 4 Paralela):**
  - Todo o código de rotas e serialização fica em `src/features/partner-api/routes.ts` e testes em `tests/f04-partner-api.test.ts`.
  - Consome `requirePartnerApiKey` (`F01`), consultas de eventos publicados (`F02`) e `purchaseTicket` / consulta de `tickets` (`F03`).
- **Autenticação Fixa:**
  - Todas as 3 rotas exigem `X-Api-Key`. Sem cabeçalho ou com chave inválida -> `401` com `{"error":"unauthorized"}`.
- **Contrato Fixo das 3 Rotas:**
  1. `GET /api/partner/events`
     - Lista eventos com `status = 'published'` ordenados por `starts_at ASC, created_at ASC`.
     - Resposta `200`:
       ```json
       [
         {
           "id": "evt_...",
           "name": "Jazz no Porão",
           "startsAt": "2026-12-05T21:00:00.000Z",
           "priceCents": 10000,
           "availableSeats": 2
         }
       ]
       ```
  2. `POST /api/partner/events/:eventId/purchases`
     - Ordem obrigatória de verificação após `X-Api-Key`:
       1. **Validação de corpo (`422`):** `body` deve ser objeto JSON contendo `buyerEmail` (string de e-mail bem formado `^[^\s@]+@[^\s@]+\.[^\s@]+$`) e `cardNumber` (string de exatos 16 dígitos `/^\d{16}$/`). Qualquer falha retorna `422` com `{"error":"invalid_request"}` **antes** de verificar a existência do evento.
       2. **Disponibilidade do evento (`404`):** se `eventId` não existir ou tiver `status !== 'published'` (`draft` ou `cancelled`), retorna `404` com `{"error":"event_not_available"}`.
       3. **Lotação sob lock (`409`):** delega a `purchaseTicket({ eventId, buyerUserId: null, buyerEmail, channel: 'partner', cardNumber })`. Se `SOLD_OUT`, retorna `409` com `{"error":"sold_out"}`.
       4. **Sucesso (`202`):** retorna `202` com `{"ticketId": "...", "code": "...", "status": "pending"}`.
  3. `GET /api/partner/tickets/:ticketId`
     - Consulta qualquer ingresso (canal `web` ou `partner`).
     - Se não existir -> `404` com `{"error":"ticket_not_found"}`.
     - Se existir -> `200` com `{"ticketId": "...", "code": "...", "eventId": "...", "status": "...", "checkedIn": false}`.
