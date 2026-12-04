# Relatório de Avaliação Independente — F05: Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`)

## 1. Metadados da Avaliação

| Campo | Valor |
| :--- | :--- |
| **Feature** | `F05` — Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`) |
| **Data/Hora (ISO-8601)** | `2026-12-04T19:24:45Z` |
| **Branch Avaliada** | `feat/f05-event-operations` |
| **Commit (Hash Completo)** | `6cad25db8a98f1e1b7df959c4bb80d00ed563aaa` |
| **Commit (Hash Curto)** | `6cad25d` |
| **Ferramenta / Modelo** | `Antigravity Subagent (feature-evaluator) / Gemini 4 Carbon` |
| **Veredito Final** | **APROVADO** |

---

## 2. Resumo dos Itens do Contrato (`contract.md`)

| Item | Descrição Resumida | Veredito |
| :--- | :--- | :--- |
| **CT-F05-01** | Check-in em `/organizer/events/:id/check-in` obedece à precedência exata de **R10** nos canais `web` e `partner`: código inexistente (`ZZZZZZZZ`) ou de evento do Organizador B -> `Ingresso inválido para este evento`; pendente (`0003`) ou recusado (`0002`) -> `Ingresso não confirmado`; confirmado inédito (`web`) -> `Entrada liberada` e `Check-ins: 1`; repetição do mesmo código -> `Ingresso já utilizado` (`Check-ins: 1`); confirmado `partner` -> `Entrada liberada`, `Check-ins: 2` e `checked_in = true` (**R10**, **CF-07**, **CF-10**) | **APROVADO** |
| **CT-F05-02** | Painel operacional em `GET /organizer/events/:id` consolida vendas `web` + `partner` e preserva `price_paid_cents` histórico após alteração de preço (`2 x R$ 100,00 + 1 x R$ 150,00 = R$ 350,00`), exibindo `Confirmados: 3`, `Pendentes: 1`, `Check-ins: 1`, `Vagas disponíveis: 2`, `Receita: R$ 350,00` e `Estornados: 0` (**R03**, **R05**, **R12**, **CF-09**, **CF-10**) | **APROVADO** |
| **CT-F05-03** | Cancelamento irreversível (`POST /organizer/events/:id/cancel`) em modo real (`gatewayDelayScale: 1`) com 1 ingresso `confirmed` (`0001`) e 1 ingresso `pending` lento (`0003`, 30–40s): conclui em `5ms` (`< 10s`), remove o evento da vitrine (`GET /` e `GET /events/:id -> 404`), bloqueia compras (`404`), edição (`422`), republicação (`422`) e novo cancelamento (`409`), converte `confirmed -> refunded` e `pending -> cancelled`, renderiza painel `Confirmados: 0`, `Pendentes: 0`, `Check-ins: 0`, `Vagas disponíveis: 0`, `Receita: R$ 0,00`, `Estornados: 1`, acusa `Evento cancelado` no check-in e, decorridos **45,5s reais** da compra lenta (`now_ts > gateway_due_at`), mantém o ingresso `0003` em `cancelled` no PostgreSQL e no painel (**R11**, **R12**, **CF-08**, **CF-09**) | **APROVADO** |
| **CT-F05-04** | Isolamento estrito de acesso e propriedade sobre o painel, check-in e cancelamento de evento do Organizador A: Organizador B recebe `404` nas 3 rotas sem vazamento de dados; Participante autenticado recebe `403` nas 3 rotas; Visitante deslogado recebe `403` nas 3 rotas, mantendo evento e ingressos intocados (**R13**, **CF-07**) | **APROVADO** |

---

## 3. Evidências Literais por Item do Contrato

A avaliação levantou uma instância HTTP real efêmera do worktree `.worktrees/f05` (`http://127.0.0.1:58658`, `gatewayDelayScale: 1` — latência real de 2–5s e 30–40s do gateway simulado) sobre banco PostgreSQL isolado (`catraca_test_18b7df1178`), exercitando todas as rotas via `fetch` HTTP real, além de executar os gates automatizados completos (`npm run gates`).

### CT-F05-01 — Precedência Exata de Mensagens de Check-in e Suporte `web` + `partner` (`R10`, `CF-07`, `CF-10`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** O Organizador A publicou `evt_b1cce5ee9976931f` (lotação `10`, `R$ 80,00`) e o Organizador B publicou evento próprio. Foram emitidos ingressos reais `web` (`0001` confirmado, `0002` recusado, `0003` pendente) e `partner` (`0001` confirmado, além de `0001` confirmado no evento do Organizador B). Cada submissão a `POST /organizer/events/evt_b1cce5ee9976931f/check-in` respondeu `302` redirecionando para `/organizer/events/evt_b1cce5ee9976931f?checkin_msg=...` (`200 OK`), validando no HTML renderizado o alerta `data-checkin-result="true"` e as métricas `data-metric`.
- **Evidências:**

```json
{
  "contractItem": "CT-F05-01",
  "status": "PASS",
  "evidence": {
    "nonExistentZZZZZZZZ": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Ingresso%20inv%C3%A1lido%20para%20este%20evento",
      "getStatus": 200,
      "alert": "Ingresso inválido para este evento",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "0", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "otherOrganizerTicket": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Ingresso%20inv%C3%A1lido%20para%20este%20evento",
      "getStatus": 200,
      "alert": "Ingresso inválido para este evento",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "0", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "pendingTicket": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Ingresso%20n%C3%A3o%20confirmado",
      "getStatus": 200,
      "alert": "Ingresso não confirmado",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "0", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "declinedTicket": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Ingresso%20n%C3%A3o%20confirmado",
      "getStatus": 200,
      "alert": "Ingresso não confirmado",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "0", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "firstConfirmedWeb": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Entrada%20liberada",
      "getStatus": 200,
      "alert": "Entrada liberada",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "1", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "repeatConfirmedWeb": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Ingresso%20j%C3%A1%20utilizado",
      "getStatus": 200,
      "alert": "Ingresso já utilizado",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "1", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "firstConfirmedPartner": {
      "postStatus": 302,
      "redirectLocation": "/organizer/events/evt_b1cce5ee9976931f?checkin_msg=Entrada%20liberada",
      "getStatus": 200,
      "alert": "Entrada liberada",
      "metrics": { "confirmed": "2", "pending": "1", "checkIns": "2", "availableSeats": "7", "revenue": "R$ 160,00", "refunded": "0" }
    },
    "partnerCheckedInDb": true
  }
}
```

---

### CT-F05-02 — Painel Consolidado (`web` + `partner`) e Receita Histórica por Compra (`R03`, `R05`, `R12`, `CF-09`, `CF-10`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Criou-se e publicou-se `evt_1483a965dd54d6df` com lotação `6` e preço inicial `R$ 100,00`. Compraram-se 2 ingressos a `R$ 100,00` (`1 web` + `1 partner`, ambos aprovados pelo gateway em modo real). Em seguida, o Organizador A elevou o preço para `R$ 150,00` via `POST /organizer/events/:id/edit` (`302`), e realizaram-se mais 3 compras a `R$ 150,00`: `1 partner` confirmado (`0001`), `1 web` recusado (`0002`, liberando vaga e somando `R$ 0,00`) e `1 web` pendente lento (`0003`, ocupando 1 vaga e somando `R$ 0,00` enquanto pendente). Por fim, executou-se check-in no ingresso `partner` de `R$ 100,00` e inspecionou-se `GET /organizer/events/evt_1483a965dd54d6df`.
- **Evidências:**

```json
{
  "contractItem": "CT-F05-02",
  "status": "PASS",
  "evidence": {
    "manageUrl": "/organizer/events/evt_1483a965dd54d6df",
    "httpStatus": 200,
    "metrics": {
      "confirmed": "3",
      "pending": "1",
      "checkIns": "1",
      "availableSeats": "2",
      "revenue": "R$ 350,00",
      "refunded": "0"
    },
    "ticketBreakdown": [
      { "channel": "web", "price_paid_cents": 10000, "status": "confirmed", "checked_in": false },
      { "channel": "partner", "price_paid_cents": 10000, "status": "confirmed", "checked_in": true },
      { "channel": "partner", "price_paid_cents": 15000, "status": "confirmed", "checked_in": false },
      { "channel": "web", "price_paid_cents": 15000, "status": "declined", "checked_in": false },
      { "channel": "web", "price_paid_cents": 15000, "status": "pending", "checked_in": false }
    ]
  }
}
```

---

### CT-F05-03 — Cancelamento Irreversível, Liquidação Imediata e Imunidade a Resposta Tardia do Gateway após 45s Reais (`R11`, `R12`, `CF-08`, `CF-09`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** No modo real (`gatewayDelayScale: 1`), publicou-se o evento `E3 Evento Cancelamento Real 45s` (`R$ 50,00`, lotação `5`). Realizaram-se 1 compra lenta com cartão `4000000000000003` (`tkt_575101431aec2f11`, `gateway_target_status = 'confirmed'`, `gateway_due_at = 2026-12-04T19:24:05.879Z`) e 1 compra rápida com cartão `4000000000000001` (`tkt_dff4b5e2321ce498`). Após `4228ms` da compra lenta (com `0001` já `confirmed` e `0003` ainda `pending`), acionou-se `POST /organizer/events/:id/cancel` (concluído em `5ms`, muito abaixo do teto de `10s`):
  1. Verificou-se imediatamente a remoção de `GET /` e `GET /events/:id -> 404`, bloqueio de compra `POST /events/:id/purchase -> 404`, bloqueio de edição `POST .../edit -> 422`, republicação `POST .../publish -> 422` e segundo cancelamento `POST .../cancel -> 409`.
  2. Verificou-se no banco e no HTML que `confirmed -> refunded` e `pending -> cancelled`, com painel exibindo `Confirmados: 0`, `Pendentes: 0`, `Check-ins: 0`, `Vagas disponíveis: 0`, `Receita: R$ 0,00` e `Estornados: 1`, além do banner `Evento cancelado` e precedência de check-in (`Evento cancelado` para ingresso do evento; `Ingresso inválido para este evento` para `ZZZZZZZZ`).
  3. Aguardaram-se **45.500ms reais** desde a compra lenta (`now_ts = 2026-12-04T19:24:17.905Z`, ~12s após o vencimento `gateway_due_at = 2026-12-04T19:24:05.879Z` com o worker ativo a cada 250ms), comprovando no PostgreSQL e em `GET /organizer/events/:id` que o ingresso `0003` permaneceu inalterado como `cancelled`.
- **Evidências:**

```json
{
  "contractItem": "CT-F05-03",
  "status": "PASS",
  "evidence": {
    "elapsedBeforeCancelMs": 4228,
    "cancelDurationMs": 5,
    "storefrontRemoved": true,
    "publicEventStatus": 404,
    "purchaseAfterCancelStatus": 404,
    "editAfterCancelStatus": 422,
    "republishAfterCancelStatus": 422,
    "duplicateCancelStatus": 409,
    "immediateMetrics": {
      "confirmed": "0",
      "pending": "0",
      "checkIns": "0",
      "availableSeats": "0",
      "revenue": "R$ 0,00",
      "refunded": "1"
    },
    "cancelledBanner": "Evento cancelado",
    "checkInWithEventTicketAlert": "Evento cancelado",
    "checkInWithMissingCodeAlert": "Ingresso inválido para este evento",
    "totalElapsedAfterSlowPurchaseMs": 45500,
    "ticketsAfter45sDb": [
      {
        "id": "tkt_575101431aec2f11",
        "status": "cancelled",
        "gateway_target_status": "confirmed",
        "gateway_due_at": "2026-12-04T19:24:05.879Z",
        "now_ts": "2026-12-04T19:24:17.905Z"
      },
      {
        "id": "tkt_dff4b5e2321ce498",
        "status": "refunded",
        "gateway_target_status": "confirmed",
        "gateway_due_at": "2026-12-04T19:23:35.753Z",
        "now_ts": "2026-12-04T19:24:17.905Z"
      }
    ],
    "metricsAfter45s": {
      "confirmed": "0",
      "pending": "0",
      "checkIns": "0",
      "availableSeats": "0",
      "revenue": "R$ 0,00",
      "refunded": "1"
    }
  }
}
```

---

### CT-F05-04 — Isolamento Estrito entre Organizadores e Bloqueio de Participante / Visitante (`R13`, `CF-07`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Contra um evento publicado do Organizador A (`Evento Secreto Org A 778899`) contendo ingresso confirmado, dispararam-se chamadas HTTP `GET /organizer/events/:id`, `POST /organizer/events/:id/check-in` e `POST /organizer/events/:id/cancel` autenticadas como Organizador B (`404` nas 3 rotas, sem vazamento do nome ou dados do evento), como Participante (`403` nas 3 rotas) e como Visitante sem cookie (`403` nas 3 rotas), confirmando ao final que o evento permaneceu `published` e o ingresso `confirmed` com `checked_in = false`.
- **Evidências:**

```json
{
  "contractItem": "CT-F05-04",
  "status": "PASS",
  "evidence": {
    "organizerB": {
      "getManage": 404,
      "postCheckIn": 404,
      "postCancel": 404,
      "leakedEventName": false
    },
    "participant": {
      "getManage": 403,
      "postCheckIn": 403,
      "postCancel": 403
    },
    "visitor": {
      "getManage": 403,
      "postCheckIn": 403,
      "postCancel": 403
    },
    "untouchedState": {
      "eventStatus": "published",
      "ticketStatus": "confirmed",
      "ticketCheckedIn": false
    }
  }
}
```

---

### Gates Automatizados do Repositório (`npm run gates`)
- **Comando executado:** `npm --prefix /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/.worktrees/f05 run gates`
- **Resultado:** `tsc --noEmit` sem erros e `5/5` suítes (`43/43` testes) aprovadas, incluindo concorrência atômica de check-in (`10` chamadas simultâneas sobre o mesmo código produzindo `1 Entrada liberada` e `9 Ingresso já utilizado`) e liquidação de ingressos do canal `partner` em `tests/f05-operations.test.ts`.

```text
> catraca@1.0.0 gates
> npm run typecheck && npm test

> catraca@1.0.0 typecheck
> tsc --noEmit

> catraca@1.0.0 test
> vitest run

 RUN  v3.2.7 /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca/.worktrees/f05

 ✓ tests/harness.test.ts (2 tests) 370ms
 ✓ tests/f02-events.test.ts (9 tests) 566ms
 ✓ tests/f01-auth.test.ts (13 tests) 661ms
 ✓ tests/f05-operations.test.ts (7 tests) 2308ms
 ✓ tests/f03-ticketing.test.ts (12 tests) 6544ms

 Test Files  5 passed (5)
      Tests  43 passed (43)
   Start at  16:22:49
   Duration  6.86s
```

---

## 4. Mapeamento de Cobertura dos Critérios do PRD (`docs/prd.md`)

| Critério PRD / Cross-Feature | Regra(s) | Itens do Contrato Verificados | Status |
| :--- | :--- | :--- | :--- |
| **AC-F05-01** — Check-in na página de gestão avalia na ordem exata e retorna a mensagem correspondente: (1) código inexistente ou de outro evento -> `Ingresso inválido para este evento`; (2) evento cancelado -> `Evento cancelado`; (3) ingresso não confirmado -> `Ingresso não confirmado`; (4) ingresso já com check-in -> `Ingresso já utilizado`; (5) caso contrário marca `checkedIn = true` e exibe `Entrada liberada` | **R10** | `CT-F05-01`, `CT-F05-03` | **ATENDIDO** |
| **AC-F05-02** — Cancelar evento publicado é irreversível, impede edição e republicação, tira o evento de venda imediatamente e, em até 10 segundos, converte `confirmed -> refunded` e `pending -> cancelled` | **R11** | `CT-F05-03` | **ATENDIDO** |
| **AC-F05-03** — Respostas tardias do gateway simulado (ex.: cartões finais `0003` ou `0004` respondendo 30–40s após a compra) não alteram o status de ingressos de eventos cancelados (`cancelled` e `refunded` permanecem inalterados) | **R11** | `CT-F05-03` | **ATENDIDO** |
| **AC-F05-04** — Painel na página de gestão exibe valores exatos para *Confirmados*, *Pendentes*, *Check-ins*, *Vagas disponíveis* (`0` se cancelado), *Receita* (soma de `price_paid_cents` nos ingressos `confirmed`, respeitando mudanças históricas de preço e excluindo estornados) e *Estornados* | **R03**, **R05**, **R12** | `CT-F05-02`, `CT-F05-03` | **ATENDIDO** |
| **CF-07** (`F01 -> F05`) — Somente o organizador dono do evento autenticado via `F01` pode executar check-in, cancelar o evento ou visualizar o painel operacional em `F05` | **R04**, **R13** | `CT-F05-01`, `CT-F05-04` | **ATENDIDO** |
| **CF-08** (`F02 -> F05`) — Cancelar evento em `F05` retira-o imediatamente da vitrine pública (`F02`), desabilita permanentemente sua edição/republicação em `F02` e zera suas vagas disponíveis | **R02**, **R05**, **R11** | `CT-F05-03` | **ATENDIDO** |
| **CF-09** (`F03 -> F05`) — Ingressos comprados antes e depois de alteração de preço somam receita exata pelos preços vigentes em cada compra no painel (`F05`); e ao cancelar evento com compra lenta (`0003`) ainda `pending`, ela vira `cancelled` em `< 10s` e permanece `cancelled` mesmo após 45s | **R03**, **R08**, **R11**, **R12** | `CT-F05-02`, `CT-F05-03` | **ATENDIDO** |
| **CF-10** (`F04 <-> F05`) — Ingressos do canal `partner` são validados no check-in (`checked_in = true`), contabilizados no painel e convertidos para `cancelled`/`refunded` no cancelamento do evento | **R10**, **R11**, **R12** | `CT-F05-01`, `CT-F05-02`, `CT-F05-03` | **ATENDIDO** |

### Entregas de Fronteira (`Provides`) Validadas
- `P-F05-1`: `POST /organizer/events/:id/check-in` e seção UI de Check-in com lock transacional `FOR UPDATE` e precedência estrita de **R10**.
- `P-F05-2`: `POST /organizer/events/:id/cancel` transacional e irreversível convertendo `confirmed -> refunded` e `pending -> cancelled` em milissegundos, imune a respostas tardias do gateway (**R11**).
- `P-F05-3`: `getEventDashboard` e renderização SSR determinística do painel operacional em `/organizer/events/:id` (**R12**).

---

## 5. Veredito Final

**APROVADO** — Todos os itens verificáveis do contrato (`CT-F05-01` a `CT-F05-04`), os critérios de aceite `AC-F05-01` a `AC-F05-04`, os critérios cross-feature `CF-07` a `CF-10` e as regras **R03**, **R04**, **R05**, **R10**, **R11**, **R12** e **R13** foram integralmente comprovados via servidor HTTP real em modo padrão (`gatewayDelayScale: 1`, incluindo janela real de 45s) e suíte automatizada (`43/43` testes), sem ressalvas.
