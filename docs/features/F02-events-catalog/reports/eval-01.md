# Relatório de Avaliação Independente — F02: Gestão de Eventos e Vitrine Pública (`events-catalog`)

## 1. Metadados da Avaliação

| Campo | Valor |
| :--- | :--- |
| **Feature** | `F02` — Gestão de Eventos e Vitrine Pública (`events-catalog`) |
| **Data/Hora (ISO-8601)** | `2026-12-04T10:16:47-03:00` |
| **Branch Avaliada** | `feat/f02-events-catalog` |
| **Commit (Hash Completo)** | `c59e715fa8bf15792d0d30edcb70ce5b20362446` |
| **Commit (Hash Curto)** | `c59e715` |
| **Ferramenta / Modelo** | `Antigravity Subagent (feature-evaluator) / Gemini 4 Carbon` |
| **Veredito Final** | **APROVADO** |

---

## 2. Resumo dos Itens do Contrato (`contract.md`)

| Item | Descrição Resumida | Veredito |
| :--- | :--- | :--- |
| **CT-F02-01** | Organizador A tenta criar e editar evento com data no passado, lotação `< 1` ou preço `<= 0`: todas as tentativas são rejeitadas com HTTP `422` sem persistir/mutar dados inválidos (**R01**) | **APROVADO** |
| **CT-F02-02** | Evento `E1` criado por Organizador A nasce em `draft`, não aparece em `GET /` nem em `GET /events/:id` (`404`); após `POST /organizer/events/:id/publish`, aparece em `GET /` com `R$ 100,00` e `2 vagas disponíveis` (**R02**, **R05**) | **APROVADO** |
| **CT-F02-03** | Edição impede reduzir `capacity` abaixo de `occupiedSeats` (`pending + confirmed`, ignorando `declined`/`cancelled`/`refunded`) com HTTP `422`, aceita lotação igual (`Ingressos esgotados`) ou aumento de lotação e alteração de preço (**R03**, **R05**) | **APROVADO** |
| **CT-F02-04** | URL dedicada `/organizer/events/:id` (**R04**) e isolamento total (**R13**, **CF-01**): Organizador B (`404` na URL direta/edição/publicação e lista vazia em `/organizer`), Participante (`403`) e Visitante (`403`) não recebem nenhum dado do evento de A | **APROVADO** |
| **CT-F02-05** | `./scripts/gates.sh` (`tsc --noEmit` + `vitest run`) passa integralmente com os testes de `F01`, `F02` e harness | **APROVADO** |

---

## 3. Evidências Literais por Item do Contrato

### CT-F02-01 — Validação de Domínio na Criação e Edição de Eventos (`R01`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Autenticação real via `POST /login` como Organizador A (`org.a@catraca.local`) contra `http://localhost:3000`, seguida de chamadas `POST /organizer/events` (criação) e `POST /organizer/events/:id/edit` (edição sobre o evento válido `evt_47f15d8ccbc9cba1`) enviando data no passado (`2025-01-10T20:00`), lotação `< 1` (`0` e `-2`) e preço `<= 0` (`0,00`, `-15,00` e `-10,00`), conferindo no PostgreSQL que nenhum registro inválido foi persistido e que o registro válido permaneceu intacto.
- **Evidências:**

```text
=== 0. LOGIN ACCOUNTS ===
HTTP/1.1 302 Found
location: /organizer
set-cookie: catraca_session=7953395c00d86fca8993c924cf4dd42c797099b0bdc35875402a7686ebd235a4; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax
content-length: 0

=== CT-F02-01A: CREATE INVALID EVENTS ===
CREATE [past_date] -> HTTP 422 | <div role="alert" class="flash flash-error">A data e hora de início do evento devem estar no futuro.</div>
CREATE [cap_zero] -> HTTP 422 | <div role="alert" class="flash flash-error">A lotação deve ser um número inteiro maior ou igual a 1.</div>
CREATE [cap_neg] -> HTTP 422 | <div role="alert" class="flash flash-error">A lotação deve ser um número inteiro maior ou igual a 1.</div>
CREATE [price_zero] -> HTTP 422 | <div role="alert" class="flash flash-error">Informe um preço em reais maior que zero.</div>
CREATE [price_neg] -> HTTP 422 | <div role="alert" class="flash flash-error">Informe um preço em reais maior que zero.</div>
 events_after_invalid_creates 
------------------------------
                            0
(1 row)

=== CT-F02-01B: EDIT VALID EVENT E1 WITH INVALID PAYLOADS ===
EDIT [edit_past] -> HTTP 422 | <div role="alert" class="flash flash-error">A data e hora de início do evento devem estar no futuro.</div>
EDIT [edit_cap0] -> HTTP 422 | <div role="alert" class="flash flash-error">A lotação deve ser um número inteiro maior ou igual a 1.</div>
EDIT [edit_price0] -> HTTP 422 | <div role="alert" class="flash flash-error">Informe um preço em reais maior que zero.</div>
EDIT [edit_priceneg] -> HTTP 422 | <div role="alert" class="flash flash-error">Informe um preço em reais maior que zero.</div>
          id          |            name            | capacity | price_cents | status 
----------------------+----------------------------+----------+-------------+--------
 evt_47f15d8ccbc9cba1 | Evento E1 Show Acustico QA |        2 |       10000 | draft
(1 row)
```

---

### CT-F02-02 — Ciclo de Rascunho, Publicação e Exibição na Vitrine Pública (`R02`, `R05`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Criação do evento válido `E1` (`Evento E1 Show Acustico QA`, lotação `2`, preço `100,00`, início `2027-06-15T20:00`) pelo Organizador A; inspeção deslogada de `GET /` e `GET /events/:id` enquanto em rascunho; publicação via `POST /organizer/events/:id/publish`; nova inspeção deslogada de `GET /`.
- **Evidências:**

```text
=== CT-F02-02: CREATE VALID EVENT E1 IN DRAFT ===
HTTP/1.1 302 Found
location: /organizer/events/evt_47f15d8ccbc9cba1
content-length: 0

E1_LOC=/organizer/events/evt_47f15d8ccbc9cba1 | E1_ID=evt_47f15d8ccbc9cba1

=== CT-F02-02 BEFORE PUBLISH: GET / (UNAUTHENTICATED) ===
GET / before publish -> HTTP 200
        <section class="card"><p>Nenhum evento publicado disponível no momento.</p></section>
GET /events/evt_47f15d8ccbc9cba1 before publish -> HTTP 404

=== CT-F02-02 PUBLISH E1 ===
HTTP/1.1 302 Found
location: /organizer/events/evt_47f15d8ccbc9cba1
content-length: 0

=== CT-F02-02 AFTER PUBLISH: GET / (UNAUTHENTICATED) ===
GET / after publish -> HTTP 200
    <article class="card">
      <h2><a href="/events/evt_47f15d8ccbc9cba1">Evento E1 Show Acustico QA</a></h2>
      <p><strong>Data e hora:</strong> 15/06/2027 às 20:00</p>
      <p><strong>Local:</strong> Porao Cultural QA</p>
      <p><strong>Preço:</strong> R$ 100,00</p>
      <p><strong>Disponibilidade:</strong> 2 vagas disponíveis</p>
      <p><a href="/events/evt_47f15d8ccbc9cba1" class="btn">Ver detalhes</a></p>
    </article>
```

---

### CT-F02-03 — Proteção de Piso de Lotação contra Vagas Ocupadas, Aumento de Lotação e Alteração de Preço (`R03`, `R05`)
- **Veredito:** `APROVADO`
- **Procedimento executado:**
  1. Via HTTP real (`POST /organizer/events/evt_47f15d8ccbc9cba1/edit`), aumento da lotação de `2` para `5` e alteração do preço de `100,00` para `185,50`, verificando atualização imediata em `GET /` (`R$ 185,50` e `5 vagas disponíveis`).
  2. Criação temporária da tabela `tickets` no PostgreSQL de avaliação com 5 registros (`1 pending`, `1 confirmed`, `1 declined`, `1 cancelled`, `1 refunded`) vinculados ao evento `evt_47f15d8ccbc9cba1`, validando o cálculo de `occupiedSeats = 2` e `availableSeats = 3` (`3 vagas disponíveis` em `GET /`), a rejeição HTTP `422` ao tentar reduzir `capacity` para `1` (`< 2`), e a aceitação HTTP `302` ao ajustar `capacity` para `2` (`== 2`), exibindo `<span class="badge">Ingressos esgotados</span>` em `GET /`.
- **Evidências:**

```text
=== 2. CT-F02-03 (PART A): INCREASE CAPACITY (2 -> 5) & UPDATE PRICE (100,00 -> 185,50) ===
POST /organizer/events/evt_47f15d8ccbc9cba1/edit (cap=5, price=185,50) -> HTTP 302 Location=/organizer/events/evt_47f15d8ccbc9cba1
GET / verified: displays "R$ 185,50" and "5 vagas disponíveis"

=== 4. CT-F02-03 (PART B): CAPACITY FLOOR AGAINST OCCUPIED SEATS & R05 SEAT MATH ===
GET / with capacity=5 and tickets (pending, confirmed, declined, cancelled, refunded) -> "3 vagas disponíveis" (occupiedSeats=2)
POST /organizer/events/evt_47f15d8ccbc9cba1/edit (capacity=1 < 2 occupied) -> HTTP 422 | <div role="alert" class="flash flash-error">A lotação não pode ser menor que o número de vagas já ocupadas (2).</div>
POST /organizer/events/evt_47f15d8ccbc9cba1/edit (capacity=2 == 2 occupied) -> HTTP 302
GET / when capacity=2 and occupiedSeats=2 -> displays "<span class=\"badge\">Ingressos esgotados</span>"
```

---

### CT-F02-04 — URL Própria de Gestão e Isolamento Estrito entre Organizadores e Perfis (`R04`, `R13`, `CF-01`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Com o evento `evt_47f15d8ccbc9cba1` criado pelo Organizador A, verificação de acesso autenticado de A (`HTTP 200` em `/organizer/events/evt_47f15d8ccbc9cba1`) e inspeção completa do corpo HTML retornado para Organizador B (`org.b@catraca.local`), Participante da seed (`participante@catraca.local`) e Visitante deslogado nas rotas `GET /organizer`, `GET /organizer/events/:id`, `POST /organizer/events/:id/edit` e `POST /organizer/events/:id/publish`, garantindo ausência absoluta de `Evento E1 Show Acustico QA`, `Porao Cultural QA`, `185,50` e `evt_47f15d8ccbc9cba1` nas respostas. Ao final, limpeza completa dos dados temporários de teste no banco `catraca`.
- **Evidências:**

```text
=== 3. CT-F02-04: DEDICATED URL & STRICT ISOLATION (R04, R13, CF-01) ===
Org A GET /organizer/events/evt_47f15d8ccbc9cba1 -> HTTP 200
  [PASS] Org B GET /organizer -> HTTP 200 | <h1>Meus Eventos</h1> | zero markers leaked
  [PASS] Org B GET /organizer/events/evt_47f15d8ccbc9cba1 -> HTTP 404 | <h1>Evento não encontrado ou acesso negado</h1> | zero markers leaked
  [PASS] Org B POST /organizer/events/evt_47f15d8ccbc9cba1/edit -> HTTP 404 | <h1>Evento não encontrado ou acesso negado</h1> | zero markers leaked
  [PASS] Org B POST /organizer/events/evt_47f15d8ccbc9cba1/publish -> HTTP 404 | <h1>Evento não encontrado ou acesso negado</h1> | zero markers leaked
  [PASS] Participant GET /organizer -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Participant GET /organizer/events/evt_47f15d8ccbc9cba1 -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Participant POST /organizer/events/evt_47f15d8ccbc9cba1/edit -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Participant POST /organizer/events/evt_47f15d8ccbc9cba1/publish -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Visitor GET /organizer -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Visitor GET /organizer/events/evt_47f15d8ccbc9cba1 -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Visitor POST /organizer/events/evt_47f15d8ccbc9cba1/edit -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked
  [PASS] Visitor POST /organizer/events/evt_47f15d8ccbc9cba1/publish -> HTTP 403 | <h1>Acesso restrito</h1> | zero markers leaked

=== 5. CLEANING UP LIVE DATABASE ===
Remaining public tables: events, schema_meta, sessions, users
Remaining seed users: [{"id":"usr_org_a","email":"org.a@catraca.local","role":"organizer"},{"id":"usr_org_b","email":"org.b@catraca.local","role":"organizer"},{"id":"usr_part_seed","email":"participante@catraca.local","role":"participant"}]
Remaining events count: 0
```

---

### CT-F02-05 — Execução Completa dos Gates Automatizados (`./scripts/gates.sh`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Execução de `/Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/scripts/gates.sh` validando `tsc --noEmit` e toda a suíte `vitest run` (`harness.test.ts`, `f01-auth.test.ts` e `f02-events.test.ts`) em bancos de dados isolados por suíte.
- **Evidências:**

```text
> catraca@1.0.0 gates
> npm run typecheck && npm test


> catraca@1.0.0 typecheck
> tsc --noEmit


> catraca@1.0.0 test
> vitest run


 RUN  v3.2.7 /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca

 ✓ tests/harness.test.ts (2 tests) 293ms
 ✓ tests/f02-events.test.ts (9 tests) 520ms
 ✓ tests/f01-auth.test.ts (13 tests) 657ms

 Test Files  3 passed (3)
      Tests  24 passed (24)
   Start at  20:32:57
   Duration  1.01s (transform 95ms, setup 0ms, collect 406ms, tests 1.47s, environment 0ms, prepare 91ms)

exit_code=0
```

---

## 4. Mapeamento de Cobertura dos Critérios do PRD (`docs/prd.md`)

| Critério PRD / Cross-Feature | Regra(s) | Itens do Contrato Verificados | Status |
| :--- | :--- | :--- | :--- |
| **AC-F02-01** — Criar ou editar evento exige nome, local, lotação inteira `>= 1`, preço `> 0` e data/hora de início estritamente no futuro; datas no passado são rejeitadas | **R01** | `CT-F02-01`, `CT-F02-05` | **ATENDIDO** |
| **AC-F02-02** — Todo evento criado nasce em `draft`, ficando invisível na vitrine pública; ao ser publicado pelo organizador, passa a `published` e aparece na vitrine | **R02** | `CT-F02-02`, `CT-F02-05` | **ATENDIDO** |
| **AC-F02-03** — Edição rejeita alteração de lotação para valor menor que as vagas ocupadas (`pending + confirmed`), permite aumento de lotação e calcula vagas disponíveis como `lotação - vagas ocupadas` (`0` se cancelado) | **R03**, **R05** | `CT-F02-03`, `CT-F02-05` | **ATENDIDO** |
| **AC-F02-04** — Cada evento possui URL própria de gestão (`/organizer/events/:id`), e um organizador autenticado nunca vê eventos de outro organizador nem na listagem nem acessando a URL direta | **R04**, **R13** | `CT-F02-04`, `CT-F02-05` | **ATENDIDO** |
| **CF-01** (`F01 -> F02`) — Organizador A autenticado (`F01`) cria/opera evento em `/organizer/events/:id` (`F02`), enquanto Organizador B autenticado, Participante da seed e Visitante deslogado não visualizam nenhum dado do evento de A nem pela lista nem pela URL direta | **R04**, **R13** | `CT-F02-04`, `CT-F02-05` | **ATENDIDO** |

### Entregas de Fronteira (`Provides`) Validadas para as Próximas Waves
- `P-F02-1`: Tabela `events` criada em `src/db/migrations.ts` com `CHECK (capacity >= 1)`, `CHECK (price_cents > 0)`, `CHECK (status IN ('draft', 'published', 'cancelled'))` e índices em `organizer_id` e `status`.
- `P-F02-2`: Serviço `src/features/events/service.ts` com `createEvent`, `updateEvent` (lock `SELECT ... FOR UPDATE`), `publishEvent`, `computeAvailableSeats`, `getOccupiedSeats` e `getEventSeatMetrics` integrando dinamicamente com `public.tickets`.
- `P-F02-3`: Área do organizador (`/organizer`, `/organizer/events/new`, `/organizer/events/:id`, `/edit`, `/publish`) protegida por `requireOrganizer`, filtrada por `organizer_id` e integrada ao slot `renderEventOperationsSection` de `F05`.
- `P-F02-4`: Vitrine pública (`GET /` e `GET /events/:id`) expondo apenas eventos `published`, integrada ao slot `renderEventPurchaseBox` de `F03` e exibindo `Ingressos esgotados` quando `availableSeats <= 0`.

---

## 5. Veredito Final

**APROVADO** — Todos os itens verificáveis do contrato (`CT-F02-01` a `CT-F02-05`), os critérios de aceite `AC-F02-01` a `AC-F02-04`, o critério cross-feature `CF-01` (`F01 -> F02`) e as invariantes de domínio **R01**, **R02**, **R03**, **R04**, **R05** e **R13** foram integralmente verificados e aprovados sem ressalvas.
