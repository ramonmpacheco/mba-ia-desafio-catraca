# Relatório de Avaliação Independente — F03: Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`)

## 1. Metadados da Avaliação

| Campo | Valor |
| :--- | :--- |
| **Feature** | `F03` — Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`) |
| **Data/Hora (ISO-8601)** | `2026-12-04T12:57:00-03:00` |
| **Branch Avaliada** | `feat/f03-ticketing-engine` |
| **Commit (Hash Completo)** | `3f45627e708c65169fe6da0a68813913e87a43ac` |
| **Commit (Hash Curto)** | `3f45627` |
| **Ferramenta / Modelo** | `Antigravity Subagent (feature-evaluator) / Gemini 4 Carbon` |
| **Veredito Final** | **APROVADO** |

---

## 2. Resumo dos Itens do Contrato (`contract.md`)

| Item | Descrição Resumida | Veredito |
| :--- | :--- | :--- |
| **CT-F03-01** | Participante recém-cadastrado (`POST /signup`) tem cartão inválido `"123"` rejeitado (`422` sem criar ingresso), compra na vitrine (`POST /events/:id/purchase`) com `4000000000000001` em resposta imediata (`3ms`), vê imediatamente em `GET /my-tickets` nome do evento, código único de 8 caracteres (`MTTM7SC3`) e status `pendente`, e em `<= 5s` (`4604ms`) passa a `confirmado` com isolamento entre participantes (**R06**, **R08**, **R09**, **CF-02**) | **APROVADO** |
| **CT-F03-02** | Compra com cartão `4000000000000002` ocupa vaga imediatamente enquanto `pendente` (reduzindo de `1 vaga disponível` para `Ingressos esgotados`) e, após recusa do gateway em `3377ms` (`recusado`), devolve a vaga disponível (`1 vaga disponível`) (**R05**, **R08**) | **APROVADO** |
| **CT-F03-03** | Evento esgotado (`availableSeats = 0`) exibe exatamente `Ingressos esgotados` em `GET /` e `GET /events/:id` (ocultando o formulário de compra), rejeita tentativa adicional de `POST /events/:id/purchase` com HTTP `409` (`Ingressos esgotados`) e bloqueia redução de lotação abaixo das vagas ocupadas via `POST /organizer/events/:id/edit` com HTTP `422` (**R03**, **R07**, **CF-03**) | **APROVADO** |
| **CT-F03-04** | Após aumentar a lotação e alterar o preço do evento (`100,00 -> 150,00`), nova compra grava `price_paid_cents = 15000` enquanto todas as compras anteriores preservam `price_paid_cents = 10000` no PostgreSQL (**R03**) | **APROVADO** |
| **CT-F03-05** | Sob disparo simultâneo (`Promise.all`) de 30 compras contra evento publicado com lotação `5`, exatamente `5` retornam HTTP `302` e `25` retornam HTTP `409` (`total_tickets = 5`, `occupied_seats = 5`, `distinct_codes = 5`), além de aprovação integral de `./scripts/gates.sh` (`36/36` testes) (**R07**) | **APROVADO** |

---

## 3. Evidências Literais por Item do Contrato

### CT-F03-01 — Cadastro de Participante, Rejeição de Cartão Inválido, Compra Imediata e Transição `pendente` -> `confirmado` (`R06`, `R08`, `R09`, `CF-02`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Contra a aplicação rodando em `http://localhost:3000` (`GATEWAY_DELAY_SCALE=1`), o Organizador A criou e publicou `Evento E1 Show Jazz QA` (`evt_1e2e2bd371971347`, lotação `2`, preço `R$ 100,00`). Em seguida:
  1. Um novo participante foi registrado via `POST /signup` (`part.f03.qa@catraca.local`).
  2. Verificou-se que visitante deslogado recebe `302 Location=/login` e organizador recebe `403` ao tentar `POST /events/:id/purchase`.
  3. Tentativa de compra com cartão inválido `"123"` retornou HTTP `422` com alerta de validação e `0` registros na tabela `tickets`.
  4. Compra válida com `4000000000000001` respondeu imediatamente em `3ms` (`302 Location=/my-tickets`); `GET /my-tickets` imediato exibiu `Evento E1 Show Jazz QA`, `R$ 100,00`, `<span class="badge">pendente</span>` e código único de 8 caracteres `MTTM7SC3`; `participante@catraca.local` (`usr_part_seed`) não viu nenhum dado do ingresso de `P1` (**CF-02**); após `4604ms` (`<= 5s`), `GET /my-tickets` exibiu `<span class="badge">confirmado</span>` para o mesmo código `MTTM7SC3`.
- **Evidências:**

```text
=== 0. HEALTHCHECK & INITIAL CLEAN CHECK ===
GET /health -> 200 {"status":"ok"}
Org A login -> HTTP 302 Location=/organizer
Created & published E1 -> ID=evt_1e2e2bd371971347 (capacity=2, price=R$ 100,00)

=== 1. CT-F03-01: SIGNUP, INVALID CARD REJECTION, IMMEDIATE PENDING & <=5s CONFIRMED ===
POST /signup (part.f03.qa@catraca.local) -> HTTP 302 Location=/
Visitor POST /events/evt_1e2e2bd371971347/purchase -> HTTP 302 Location=/login
Org A   POST /events/evt_1e2e2bd371971347/purchase -> HTTP 403
POST /events/evt_1e2e2bd371971347/purchase (card="123") -> HTTP 422 | <div role="alert" class="flash flash-error">Informe um número de cartão válido com exatamente 16 dígitos numéricos.</div>
DB tickets count after invalid card "123": 0
POST /events/evt_1e2e2bd371971347/purchase (card="4000000000000001") -> HTTP 302 Location=/my-tickets (3ms)
Immediate GET /my-tickets -> HTTP 200 | rows: [
  '<td><a href="/events/evt_1e2e2bd371971347">Evento E1 Show Jazz QA</a></td> <td>20/07/2027 às 20:00 — Bar do Centro QA</td> <td>R$ 100,00</td> <td><span class="badge">pendente</span></td> <td><code>MTTM7SC3</code></td>'
]
Extracted unique 8-char ticket code: MTTM7SC3
CF-02 check: Seed participant GET /my-tickets -> HTTP 200 (0 tickets from P1 leaked)
After 4604ms GET /my-tickets -> row: <td><a href="/events/evt_1e2e2bd371971347">Evento E1 Show Jazz QA</a></td> <td>20/07/2027 às 20:00 — Bar do Centro QA</td> <td>R$ 100,00</td> <td><span class="badge">confirmado</span></td> <td><code>MTTM7SC3</code></td>
```

---

### CT-F03-02 — Reserva Imediata em `pendente` e Devolução de Vaga após Recusa (`recusado`) (`R05`, `R08`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Com `1 vaga disponível` restante em `evt_1e2e2bd371971347`, realizou-se compra com cartão `4000000000000002` (recusa simulada em 2–5s). Verificou-se imediatamente após a compra que o ingresso nasceu `pendente` (`LUX9YPGZ`) e ocupou a vaga restante (`Ingressos esgotados` em `GET /events/:id`). Após `3377ms`, o worker do gateway atualizou o ingresso para `recusado` e a vitrine voltou a exibir `1 vaga disponível`. (A suíte automatizada `tests/f03-ticketing.test.ts` também validou os sufixos lentos `0003`/`0004` em 31–38s, sufixos fallback e imutabilidade em eventos `cancelled`.)
- **Evidências:**

```text
=== 2. CT-F03-02: CARD 0002 OCCUPIES SEAT WHILE PENDING & RELEASES SEAT ON DECLINED ===
Before 0002 GET /events/:id -> <p><strong>Disponibilidade:</strong> 1 vaga disponível</p>
POST /events/evt_1e2e2bd371971347/purchase (card="4000000000000002") -> HTTP 302 Location=/my-tickets (5ms)
During 0002 (pending) GET /events/:id -> <p><strong>Disponibilidade:</strong> <span class="badge">Ingressos esgotados</span></p>
During 0002 GET /my-tickets newest row -> <td><a href="/events/evt_1e2e2bd371971347">Evento E1 Show Jazz QA</a></td> <td>20/07/2027 às 20:00 — Bar do Centro QA</td> <td>R$ 100,00</td> <td><span class="badge">pendente</span></td> <td><code>LUX9YPGZ</code></td>
After 3377ms GET /my-tickets newest row -> <td><a href="/events/evt_1e2e2bd371971347">Evento E1 Show Jazz QA</a></td> <td>20/07/2027 às 20:00 — Bar do Centro QA</td> <td>R$ 100,00</td> <td><span class="badge">recusado</span></td> <td><code>LUX9YPGZ</code></td>
After 0002 declined GET /events/:id -> <p><strong>Disponibilidade:</strong> 1 vaga disponível</p>
```

---

### CT-F03-03 — Evento Esgotado na Vitrine, Rejeição `409` de Compra Extra e Piso de Lotação na Gestão (`R03`, `R07`, `CF-03`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Preencheu-se a 2ª vaga de `evt_1e2e2bd371971347` (`availableSeats = 0`), inspecionou-se `GET /` e `GET /events/:id` confirmando exibição literal de `Ingressos esgotados` e remoção do `<form>` de compra, disparou-se uma tentativa extra `POST /events/:id/purchase` (rejeitada com HTTP `409` e alerta `Ingressos esgotados`) e tentou-se reduzir a lotação para `1` (`< 2` vagas ocupadas) como Organizador A via `POST /organizer/events/:id/edit` (rejeitada com HTTP `422`).
- **Evidências:**

```text
=== 3. CT-F03-03: SOLD OUT UI, 409 REJECTION & CAPACITY FLOOR PROTECTION ===
Exhausted E1 2nd seat -> HTTP 302
GET / (sold out card) -> <article class="card"> <h2><a href="/events/evt_1e2e2bd371971347">Evento E1 Show Jazz QA</a></h2> <p><strong>Data e hora:</strong> 20/07/2027 às 20:00</p> <p><strong>Local:</strong> Bar do Centro QA</p> <p><strong>Preço:</strong> R$ 100,00</p> <p><strong>Disponibilidade:</strong> <span class="badge">Ingressos esgotados</span></p> <p><a href="/events/evt_1e2e2bd371971347" class="btn">Ver detalhes</a></p> </article>
GET /events/:id (purchase box) -> <section class="card" aria-label="Compra de ingresso"> <h2>Compra de ingresso</h2> <p><strong>Ingressos esgotados</strong></p> </section>
Extra POST /events/evt_1e2e2bd371971347/purchase when sold out -> HTTP 409 | <div role="alert" class="flash flash-error">Ingressos esgotados</div>
Org A POST /organizer/events/evt_1e2e2bd371971347/edit (capacity=1 < 2 occupied) -> HTTP 422 | <div role="alert" class="flash flash-error">A lotação não pode ser menor que o número de vagas já ocupadas (2).</div>
```

---

### CT-F03-04 — Preservação Histórica de `price_paid_cents` após Alteração de Preço (`R03`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** O Organizador A editou `evt_1e2e2bd371971347` via `POST /organizer/events/:id/edit` aumentando a lotação para `4` e o preço de `100,00` para `150,00`. Em seguida, o participante realizou uma nova compra via `POST /events/:id/purchase` e consultou-se diretamente a tabela `tickets` no PostgreSQL (`127.0.0.1:54329/catraca`), comprovando que os 3 ingressos anteriores mantiveram `price_paid_cents = 10000` e apenas o novo ingresso registrou `price_paid_cents = 15000`.
- **Evidências:**

```text
=== 4. CT-F03-04: HISTORICAL PRICE SNAPSHOT (price_paid_cents) ===
Org A POST /organizer/events/evt_1e2e2bd371971347/edit (capacity=4, price=150,00) -> HTTP 302 Location=/organizer/events/evt_1e2e2bd371971347
POST /events/evt_1e2e2bd371971347/purchase after price change -> HTTP 302 Location=/my-tickets
PostgreSQL tickets for E1 (ordered by created_at ASC):
  {"id":"tkt_5bb644e8e2732ced","code":"MTTM7SC3","status":"confirmed","price_paid_cents":10000}
  {"id":"tkt_cc4b5add832d7634","code":"LUX9YPGZ","status":"declined","price_paid_cents":10000}
  {"id":"tkt_fb9a6045f1d99d40","code":"UJDXN74P","status":"pending","price_paid_cents":10000}
  {"id":"tkt_5451e711a546ae37","code":"8BEF2TUV","status":"pending","price_paid_cents":15000}
```

---

### CT-F03-05 — Controle Estrito de Lotação sob Concorrência Simultânea e Gates Automatizados (`R07`)
- **Veredito:** `APROVADO`
- **Procedimento executado:**
  1. Criou-se e publicou-se um evento novo `evt_0cef028fd711ade3` com lotação `5` e dispararam-se `30` requisições simultâneas (`Promise.all`) contra `POST http://localhost:3000/events/evt_0cef028fd711ade3/purchase`, obtendo exatamente `5` respostas `302` e `25` respostas `409`, com `5` ingressos persistidos e `5` códigos distintos no PostgreSQL; ao final, o banco vivo foi restaurado ao estado limpo da seed.
  2. Executou-se `/Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/scripts/gates.sh` (`tsc --noEmit` + `vitest run`), passando `4/4` arquivos de teste e `36/36` testes (incluindo rajadas concorrentes no serviço `purchaseTicket` e na rota HTTP em `tests/f03-ticketing.test.ts`).
- **Evidências:**

```text
=== 5. CT-F03-05: 30 CONCURRENT PURCHASES AGAINST CAPACITY=5 ===
Created & published E2 -> ID=evt_0cef028fd711ade3 (capacity=5, price=R$ 80,00)
30 concurrent POST /events/:id/purchase status distribution: {"302":5,"409":25}
PostgreSQL E2 concurrency check: {"total_tickets":5,"occupied_seats":5,"distinct_codes":5}

ALL LIVE CONTRACT CHECKS (CT-F03-01 .. CT-F03-05) PASSED!

=== 6. CLEANING UP LIVE DATABASE ===
Remaining tickets: 0 | Remaining events: 0
Remaining users: [{"id":"usr_org_a","email":"org.a@catraca.local","role":"organizer"},{"id":"usr_org_b","email":"org.b@catraca.local","role":"organizer"},{"id":"usr_part_seed","email":"participante@catraca.local","role":"participant"}]
```

```text
> catraca@1.0.0 gates
> npm run typecheck && npm test

> catraca@1.0.0 typecheck
> tsc --noEmit

> catraca@1.0.0 test
> vitest run

 RUN  v3.2.7 /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca

 ✓ tests/harness.test.ts (2 tests) 383ms
 ✓ tests/f02-events.test.ts (9 tests) 635ms
 ✓ tests/f01-auth.test.ts (13 tests) 719ms
 ✓ tests/f03-ticketing.test.ts (12 tests) 6044ms

 Test Files  4 passed (4)
      Tests  36 passed (36)
   Start at  12:53:12
   Duration  6.39s (transform 149ms, setup 0ms, collect 615ms, tests 7.78s, environment 0ms, prepare 136ms)
```

---

## 4. Mapeamento de Cobertura dos Critérios do PRD (`docs/prd.md`)

| Critério PRD / Cross-Feature | Regra(s) | Itens do Contrato Verificados | Status |
| :--- | :--- | :--- | :--- |
| **AC-F03-01** — Participante autenticado compra 1 ingresso por vez na vitrine com cartão de 16 dígitos; cartões fora de 16 dígitos são rejeitados antes de criar ingresso; compra válida nasce `pending` com código único, ocupa vaga imediatamente e aparece em *"Meus ingressos"* com nome do evento, rótulo em português (`pendente`, `confirmado`, `recusado`, `cancelado`, `estornado`) e código | **R06**, **R09** | `CT-F03-01` | **ATENDIDO** |
| **AC-F03-02** — No modo padrão do gateway simulado, cartão final `0001` aprova em 2–5s (`confirmed`), `0002` recusa em 2–5s (`declined` liberando a vaga), `0003` aprova em 30–40s (`confirmed`), `0004` recusa em 30–40s (`declined` liberando a vaga) e demais finais recusam em 2–5s | **R05**, **R08** | `CT-F03-01`, `CT-F03-02` | **ATENDIDO** |
| **AC-F03-03** — Quando vagas disponíveis chegam a `0`, a vitrine exibe `Ingressos esgotados` e recusa novas compras; compras simultâneas jamais ultrapassam a lotação do evento | **R07** | `CT-F03-03`, `CT-F03-05` | **ATENDIDO** |
| **AC-F03-04** — O ingresso grava `price_paid_cents` vigente no ato da compra, de modo que alterações futuras no preço do evento afetam somente novas compras | **R03** | `CT-F03-04` | **ATENDIDO** |
| **CF-02** (`F01 -> F03`) — Participante recém-cadastrado pela interface (`F01`) compra ingresso na vitrine (`F03`) e visualiza apenas seus próprios ingressos em *"Meus ingressos"* | **R06**, **R09** | `CT-F03-01` | **ATENDIDO** |
| **CF-03** (`F02 -> F03`) — Evento publicado em `F02` aceita compra na vitrine (`F03`), reduz vagas disponíveis imediatamente enquanto `pending`, bloqueia redução de lotação abaixo das vagas ocupadas em `F02` e exibe `Ingressos esgotados` na vitrine quando `availableSeats = 0` | **R02**, **R03**, **R05**, **R07** | `CT-F03-02`, `CT-F03-03` | **ATENDIDO** |

### Entregas de Fronteira (`Provides`) Validadas para a Wave 4 (`F04` e `F05`)
- `P-F03-1`: Tabela `tickets` criada em `src/db/migrations.ts` com `code UNIQUE`, `buyer_user_id` anulável (suportando canal `'partner'`), `price_paid_cents > 0`, `status`, `checked_in`, `checked_in_at`, `gateway_target_status` e `gateway_due_at`.
- `P-F03-2`: Serviço transacional `purchaseTicket` (`src/features/ticketing/service.ts`) com validação prévia de 16 dígitos, lock pessimista `SELECT ... FROM events WHERE id = $1 FOR UPDATE`, fotografia de `price_paid_cents` e controle atômico de lotação sob alta concorrência.
- `P-F03-3`: Worker assíncrono `startGatewayWorker` / `processDueGatewayTickets` (`src/features/ticketing/gateway-worker.ts`) atualizando apenas ingressos `status = 'pending'` em eventos `e.status != 'cancelled'`, preservando a imutabilidade exigida por **R11**.
- `P-F03-4`: Rotas Web `POST /events/:id/purchase`, `GET /my-tickets` e componente `renderEventPurchaseBox` integrados à vitrine pública.

---

## 5. Veredito Final

**APROVADO** — Todos os itens verificáveis do contrato (`CT-F03-01` a `CT-F03-05`), os critérios de aceite `AC-F03-01` a `AC-F03-04`, os critérios cross-feature `CF-02` e `CF-03` e as invariantes de domínio **R03**, **R05**, **R06**, **R07**, **R08** e **R09** foram integralmente comprovados em ambiente real e na suíte automatizada, sem ressalvas.
