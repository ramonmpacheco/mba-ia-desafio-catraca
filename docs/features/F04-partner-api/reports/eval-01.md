# Relatório de Avaliação Independente — F04: API de Parceiros (`partner-api`) — `eval-01`

## 1. Metadados da Avaliação

| Campo | Valor |
| :--- | :--- |
| **Feature Avaliada** | `F04` — API de Parceiros (`partner-api`) |
| **Data/Hora (ISO-8601)** | `2026-12-04T19:24:42Z` |
| **Branch / Worktree** | `feat/f04-partner-api` (`.worktrees/f04`) |
| **Commit Avaliado (Completo)** | `d71aa9798aeaeaa071338ba0e5643297495ae36b` |
| **Commit Avaliado (Curto)** | `d71aa97` |
| **Ferramenta / Modelo** | `Antigravity Subagent (feature-evaluator) / Gemini 4 Carbon` |
| **Veredito Final** | **APROVADO** |

---

## 2. Escopo de Isolamento Modular e Gates Automatizados

### 2.1. Isolamento Modular (Wave 4 Paralela)
Inspeção de `git diff --stat main...HEAD` comprova isolamento estrito de arquivos na Wave 4 paralela, tocando exclusivamente o módulo `partner-api` e sua suíte dedicada:

```text
 src/features/partner-api/index.ts  |  16 +-
 src/features/partner-api/routes.ts | 195 ++++++++++
 tests/f04-partner-api.test.ts      | 748 +++++++++++++++++++++++++++++++++++++
 3 files changed, 957 insertions(+), 2 deletions(-)
```

### 2.2. Execução dos Gates Automatizados (`npm run gates`)
Comando executado:
```bash
npm --prefix /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/.worktrees/f04 run gates
```

Evidência literal de saída (exit code `0`):
```text
> catraca@1.0.0 gates
> npm run typecheck && npm test

> catraca@1.0.0 typecheck
> tsc --noEmit

> catraca@1.0.0 test
> vitest run

 RUN  v3.2.7 /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/.worktrees/f04

 ✓ tests/harness.test.ts (2 tests) 430ms
 ✓ tests/f02-events.test.ts (9 tests) 608ms
 ✓ tests/f01-auth.test.ts (13 tests) 671ms
 ✓ tests/f04-partner-api.test.ts (6 tests) 1537ms
 ✓ tests/f03-ticketing.test.ts (12 tests) 5451ms

 Test Files  5 passed (5)
      Tests  42 passed (42)
   Start at  16:22:25
   Duration  5.76s
```

---

## 3. Verificação Independente Item a Item do Contrato (`contract.md`)

Para garantir isolamento zero-conflito com o ambiente paralelo da Wave 4, foi instanciado um servidor HTTP Fastify real efêmero a partir do worktree `.worktrees/f04` (`http://127.0.0.1:58720`, `gatewayDelayScale: 1`, `PARTNER_API_KEY=catraca_partner_secret_key_2026`) conectado ao banco PostgreSQL isolado `catraca_test_bc815ff686`, exercitando todos os itens via chamadas `curl` reais.

### Resumo dos Vereditos

| Item do Contrato | Regras / Critérios | Veredito |
| :--- | :--- | :--- |
| **CT-F04-01** | `CF-04`, `AC-F01-04` | **APROVADO** |
| **CT-F04-02** | `R02`, `R05`, `AC-F04-01`, `AC-F04-02`, `CF-05` | **APROVADO** |
| **CT-F04-03** | `R06`, `R08`, `R09`, `AC-F04-02`, `AC-F04-04`, `CF-06` | **APROVADO** |
| **CT-F04-04** | `R07`, `AC-F04-03`, `CF-06` | **APROVADO** |

---

### Evidências Detalhadas por Item

#### **CT-F04-01** — Autenticação `X-Api-Key` nas 3 rotas (`CF-04`)
- **Veredito:** **APROVADO**
- **Critério:** Sem cabeçalho `X-Api-Key` e com `X-Api-Key` incorreta (`errada`), todas as 3 rotas (`GET /api/partner/events`, `POST /api/partner/events/:id/purchases`, `GET /api/partner/tickets/:id`) retornam HTTP `401` com `{"error":"unauthorized"}` (inclusive antes de validar corpo inválido `cardNumber: "123"`).
- **Evidência literal (`curl`):**
  ```text
  [CT-F04-01] GET /api/partner/events (no key) -> HTTP 401 {"error":"unauthorized"}
  [CT-F04-01] GET /api/partner/events (wrong key) -> HTTP 401 {"error":"unauthorized"}
  [CT-F04-01] POST /api/partner/events/evt_x/purchases (no key) -> HTTP 401 {"error":"unauthorized"}
  [CT-F04-01] POST /api/partner/events/evt_x/purchases (wrong key) -> HTTP 401 {"error":"unauthorized"}
  [CT-F04-01] GET /api/partner/tickets/tkt_x (no key) -> HTTP 401 {"error":"unauthorized"}
  [CT-F04-01] GET /api/partner/tickets/tkt_x (wrong key) -> HTTP 401 {"error":"unauthorized"}
  ```

---

#### **CT-F04-02** — Invisibilidade de rascunho/cancelado e contrato de `GET /api/partner/events` (`R02`, `R05`, `CF-05`)
- **Veredito:** **APROVADO**
- **Critério:** Evento criado em rascunho (`draft`) pelo Organizador A não aparece em `GET /api/partner/events` e responde `404 {"error":"event_not_available"}` em `POST /api/partner/events/:id/purchases`; após publicação, aparece com `id`, `name`, `startsAt`, `priceCents` e `availableSeats` exatos; eventos cancelados saem da listagem e respondem `404 {"error":"event_not_available"}` na compra.
- **Evidência literal (`curl`):**
  ```text
  [CT-F04-02] Created draft event: evt_d6041218371d054e
  [CT-F04-02] GET /api/partner/events (before publish) -> HTTP 200 []
  [CT-F04-02] POST /api/partner/events/evt_d6041218371d054e/purchases (while draft) -> HTTP 404 {"error":"event_not_available"}
  [CT-F04-02] Published event: evt_d6041218371d054e
  [CT-F04-02] GET /api/partner/events (after publish) -> HTTP 200 [{"id":"evt_d6041218371d054e","name":"Jazz no Porão F04","startsAt":"2027-08-15T21:00:00.000Z","priceCents":10000,"availableSeats":4}]
  [CT-F04-02] POST /api/partner/events/evt_ac8cf21649609422/purchases (cancelled) -> HTTP 404 {"error":"event_not_available"}
  ```

---

#### **CT-F04-03** — Precedência de erros (`422` -> `404` -> `409` -> `202`), transição pelo gateway em escala real e consulta entre canais (`R06`, `R08`, `R09`, `CF-06`)
- **Veredito:** **APROVADO**
- **Critério:**
  1. `cardNumber: "123"` retorna `422 {"error":"invalid_request"}` mesmo contra `eventId` inexistente (`evt_inexistente_999`), provando precedência estrita `422` antes de `404`.
  2. `ticketId` inexistente em `GET /api/partner/tickets/tkt_inexistente` retorna `404 {"error":"ticket_not_found"}`.
  3. Compra válida com cartão `4000000000000001` retorna `202` com `{"ticketId","code","status":"pending"}` sem vincular usuário participante (`buyer_user_id = null`, `channel = 'partner'`).
  4. Consulta imediata retorna `200` com `"status":"pending"` e `"checkedIn":false`; compra adicional pela vitrine Web (`POST /events/:id/purchase`) consome o mesmo pool de vagas (`availableSeats` cai de `4` para `2`); e em até 5s (`gatewayDelayScale: 1`), `GET /api/partner/tickets/:ticketId` retorna `200` com `"status":"confirmed"` e `"checkedIn":false` tanto para o ingresso comprado na API quanto para o ingresso comprado na vitrine.
- **Evidência literal (`curl`):**
  ```text
  [CT-F04-03] POST invalid cardNumber "123" on non-existent event -> HTTP 422 {"error":"invalid_request"}
  [CT-F04-03] POST valid payload on non-existent event -> HTTP 404 {"error":"event_not_available"}
  [CT-F04-03] GET /api/partner/tickets/tkt_inexistente -> HTTP 404 {"error":"ticket_not_found"}
  [CT-F04-03] POST valid purchase (card 0001) -> HTTP 202 {"ticketId":"tkt_07e2e5241bd4169e","code":"2JWWKNUZ","status":"pending"}
  [CT-F04-03] Immediate GET /api/partner/tickets/tkt_07e2e5241bd4169e -> HTTP 200 {"ticketId":"tkt_07e2e5241bd4169e","code":"2JWWKNUZ","eventId":"evt_d6041218371d054e","status":"pending","checkedIn":false}
  [CT-F04-03] Web Storefront POST /events/evt_d6041218371d054e/purchase -> HTTP 302
  [CT-F04-03] Event seats after 1 partner + 1 web purchase -> {"id":"evt_d6041218371d054e","name":"Jazz no Porão F04","startsAt":"2027-08-15T21:00:00.000Z","priceCents":10000,"availableSeats":2}
  [CT-F04-03] After gateway (<=5s) partner ticket -> HTTP 200 {"ticketId":"tkt_07e2e5241bd4169e","code":"2JWWKNUZ","eventId":"evt_d6041218371d054e","status":"confirmed","checkedIn":false}
  [CT-F04-03] After gateway (<=5s) web storefront ticket via partner API -> HTTP 200 {"ticketId":"tkt_8bd893e944cbb80a","code":"QRSSGNFL","eventId":"evt_d6041218371d054e","status":"confirmed","checkedIn":false}
  ```

---

#### **CT-F04-04** — Controle estrito de lotação sob concorrência em duas rodadas (`xargs -P 30` em `E4` e `E5`) (`R07`)
- **Veredito:** **APROVADO**
- **Critério:** Em duas rodadas independentes contra dois eventos novos distintos publicados (`E4` e `E5`, ambos com lotação `5`), `30` requisições simultâneas (`seq 30 | xargs -P 30 ...`) a `POST /api/partner/events/:id/purchases` produzem exatamente `5` respostas `202` e `25` respostas `409` em cada rodada, persistindo exatamente `5` ingressos por evento no PostgreSQL.
- **Evidência literal (`seq 30 | xargs -P 30 ... | sort | uniq -c`):**
  ```text
  [CT-F04-04] Rodada 1 (E4) (evt_0868d03f5f974d1c) command:
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "http://127.0.0.1:58720/api/partner/events/evt_0868d03f5f974d1c/purchases" -H "X-Api-Key: catraca_partner_secret_key_2026" -H "Content-Type: application/json" -d '{"buyerEmail":"burst{}@parceiro.com","cardNumber":"4000000000000001"}' | sort | uniq -c
  Output:
     5 202
    25 409
  [CT-F04-04] Rodada 1 (E4) persisted tickets in DB: 5

  [CT-F04-04] Rodada 2 (E5) (evt_9f666deb69510b77) command:
    seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "http://127.0.0.1:58720/api/partner/events/evt_9f666deb69510b77/purchases" -H "X-Api-Key: catraca_partner_secret_key_2026" -H "Content-Type: application/json" -d '{"buyerEmail":"burst{}@parceiro.com","cardNumber":"4000000000000001"}' | sort | uniq -c
  Output:
     5 202
    25 409
  [CT-F04-04] Rodada 2 (E5) persisted tickets in DB: 5
  ```

---

## 4. Mapeamento PRD -> Contrato e Veredito Final

| Critério PRD | Regras Associadas | Itens do Contrato Verificados | Status |
| :--- | :--- | :--- | :--- |
| **AC-F04-01** | `R02`, `R05` | `CT-F04-02` | **APROVADO** |
| **AC-F04-02** | `R06`, `R07` | `CT-F04-02`, `CT-F04-03` | **APROVADO** |
| **AC-F04-03** | `R07` | `CT-F04-04` | **APROVADO** |
| **AC-F04-04** | `R08`, `R09` | `CT-F04-03` | **APROVADO** |
| **CF-04** (`F01 -> F04`) | `R06` | `CT-F04-01` | **APROVADO** |
| **CF-05** (`F02 -> F04`) | `R02`, `R05` | `CT-F04-02` | **APROVADO** |
| **CF-06** (`F03 -> F04`) | `R05`, `R06`, `R07`, `R08` | `CT-F04-03`, `CT-F04-04` | **APROVADO** |

### Veredito Final: **APROVADO**
Todos os critérios do contrato (`CT-F04-01` a `CT-F04-04`), critérios de aceite do PRD (`AC-F04-01` a `AC-F04-04`), critérios cross-feature (`CF-04`, `CF-05`, `CF-06`), isolamento modular da Wave 4 e gates automatizados (`tsc --noEmit` + `vitest run` 42/42 testes) foram integralmente comprovados sem desvios.
