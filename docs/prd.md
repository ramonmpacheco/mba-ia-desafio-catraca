# PRD — Catraca: Plataforma de Venda de Ingressos para Pequenos Eventos

## 1. Visão do Produto e Contexto

A **Catraca** vende ingressos para eventos pequenos — shows em bar, workshops e meetups. O MVP atende quatro perfis de uso integrados sobre o mesmo modelo transacional de eventos e ingressos:

- **Visitante:** sem login, navega na vitrine pública de eventos publicados.
- **Participante:** cria a própria conta (`nome`, `e-mail` e `senha`), entra, sai, compra ingressos na vitrine e acompanha seus ingressos em *"Meus ingressos"*.
- **Organizador:** contas provisionadas exclusivamente pela *seed* (sem auto-cadastro); cria, edita, publica, cancela, realiza check-in e acompanha o painel operacional apenas dos seus próprios eventos.
- **Parceiro:** sistema externo autenticado por chave (`X-Api-Key`) que lista eventos disponíveis, compra ingressos e consulta o estado de ingressos pela API REST de parceiros.

Este PRD aplica **Spec-Driven Development (SDD)** para evitar falhas de fronteira entre módulos: todas as features compartilham invariantes explícitas de estado de evento (`draft`, `published`, `cancelled`), estado de ingresso (`pending`, `confirmed`, `declined`, `cancelled`, `refunded` + `checkedIn`), cálculo centralizado de vagas e controle transacional de concorrência.

---

## 2. Catálogo de Regras do Domínio (R01 a R13)

| Regra | Descrição Resumida |
| :--- | :--- |
| **R01** | Evento tem nome, data/hora de início (sempre no futuro ao criar e editar), local, lotação (inteiro >= 1) e preço em reais (> 0). |
| **R02** | Evento nasce como rascunho (`draft`). Só evento publicado (`published`) e não cancelado aparece na vitrine e na API de parceiros e aceita compras. |
| **R03** | Lotação nunca pode ficar menor que as vagas ocupadas (**R05**). Mudança de preço vale apenas para compras feitas depois dela. |
| **R04** | Cada evento tem página de gestão com URL própria (`/organizer/events/:id`), onde o organizador edita, publica, cancela, faz check-in e vê o painel. |
| **R05** | Vagas ocupadas = ingressos `pending` + `confirmed`. Vagas disponíveis = `lotação - vagas ocupadas`; em evento cancelado, são `0`. |
| **R06** | Cada compra é de 1 ingresso (vitrine ou API de parceiros), nasce `pending`, ocupa vaga imediatamente e responde sem aguardar o gateway. |
| **R07** | Sem vaga disponível, a compra é recusada: vitrine exibe `Ingressos esgotados` e API responde `409` com `sold_out`. Vagas ocupadas nunca passam da lotação, mesmo sob compras simultâneas. |
| **R08** | Quando o gateway aprova, o ingresso fica `confirmed`. Quando recusa, fica `declined` e libera a vaga. |
| **R09** | Cada ingresso tem código único usado no check-in. Em *"Meus ingressos"*, o participante vê evento, status (rótulo em PT-BR) e código de cada ingresso comprado. |
| **R10** | No check-in da página de gestão, vale a primeira condição verdadeira na ordem: (1) código inexistente ou de outro evento -> `Ingresso inválido para este evento`; (2) evento cancelado -> `Evento cancelado`; (3) ingresso não confirmado -> `Ingresso não confirmado`; (4) ingresso já utilizado -> `Ingresso já utilizado`; (5) caso contrário -> `Entrada liberada`. |
| **R11** | Cancelamento de evento publicado é irreversível: sai da vitrine e da API, não vende mais, não pode ser editado nem republicado. Em até 10s, `confirmed` -> `refunded` e `pending` -> `cancelled`. Respostas tardias do gateway não alteram esses status. |
| **R12** | Painel na página de gestão soma vendas da vitrine e da API: *Confirmados* (`confirmed`, incluindo com check-in), *Pendentes* (`pending`), *Check-ins* (`confirmed` com `checkedIn = true`), *Vagas disponíveis* (**R05**), *Receita* (soma do valor pago nos ingressos `confirmed`, pelo preço vigente na compra) e *Estornados* (`refunded`). |
| **R13** | Cada organizador só vê e opera os próprios eventos (inclusive via URL direta da página de gestão). Participante e visitante não acessam a área de organizador. |

---

## 3. Decomposição em Features (Provides / Consumes)

### `F01` — Identidade, Sessão e Controle de Acesso (`auth-access`)
- **Objetivo:** Autenticação de participantes e organizadores, cadastro público de participantes, autenticação de parceiros por `X-Api-Key`, seed idempotente de credenciais e guardas de autorização.
- **Consumes:** *(Nenhuma — Feature fundacional da Wave 1)*
- **Provides:**
  - `P-F01-1`: Tabela `users` (`id`, `name`, `email`, `password_hash`, `role: 'organizer' | 'participant'`) e tabela `sessions` com cookie HTTP-only.
  - `P-F01-2`: Seed idempotente criando Organizador A, Organizador B, Participante da seed e configurando a chave de parceiro (`PARTNER_API_KEY`).
  - `P-F01-3`: Fluxos Web `/signup`, `/login`, `POST /logout` para participantes e login para organizadores.
  - `P-F01-4`: Guardas `requireOrganizer`, `requireParticipant` e `requirePartnerApiKey` (retornando HTTP `401 {"error":"unauthorized"}` quando ausente/inválida).

### `F02` — Gestão de Eventos e Vitrine Pública (`events-catalog`)
- **Objetivo:** Ciclo de criação, edição e publicação de eventos pelo organizador em página dedicada (`/organizer/events/:id`), isolamento estrito entre organizadores e listagem pública na vitrine (`/`).
- **Consumes:**
  - De `F01`: `P-F01-1` (`users`), `P-F01-2` (contas de organizadores A e B na seed), `P-F01-4` (`requireOrganizer` e contexto do usuário autenticado).
- **Provides:**
  - `P-F02-1`: Tabela `events` (`id`, `organizer_id`, `name`, `starts_at`, `location`, `capacity`, `price_cents`, `status: 'draft' | 'published' | 'cancelled'`, `cancelled_at`).
  - `P-F02-2`: Serviço de domínio de eventos com validação temporal/valores (**R01**), regras de publicação (**R02**), proteção de redução de lotação abaixo das vagas ocupadas (**R03**) e função de cálculo de vagas ocupadas/disponíveis (**R05**).
  - `P-F02-3`: Área do organizador (`/organizer`, `/organizer/events/new`, `/organizer/events/:id`) com isolamento estrito por `organizer_id` (**R04**, **R13**) e slots de extensão para Check-in, Cancelamento e Painel.
  - `P-F02-4`: Vitrine pública (`GET /` e `GET /events/:id`) exibindo somente eventos `published` (**R02**).

### `F03` — Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`)
- **Objetivo:** Núcleo atômico de reserva de vagas sob concorrência, compra de ingressos pela vitrine por participantes autenticados, listagem *"Meus ingressos"* e processamento assíncrono pelo gateway simulado.
- **Consumes:**
  - De `F01`: `P-F01-1` (`users`), `P-F01-4` (`requireParticipant` e sessão Web).
  - De `F02`: `P-F02-1` (tabela `events`), `P-F02-2` (cálculo de vagas ocupadas/disponíveis), `P-F02-4` (página pública do evento na vitrine).
- **Provides:**
  - `P-F03-1`: Tabela `tickets` (`id`, `event_id`, `code` único, `buyer_user_id` anulável, `buyer_email`, `channel: 'web' | 'partner'`, `price_paid_cents`, `status: 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded'`, `checked_in`, `checked_in_at`, `gateway_target_status`, `gateway_due_at`).
  - `P-F03-2`: Serviço transacional `purchaseTicket` com lock pessimista `SELECT ... FROM events WHERE id = $1 FOR UPDATE`, validação de cartão de 16 dígitos, captura de `price_paid_cents` no ato da compra (**R03**, **R06**) e garantia estrita de lotação sob concorrência (**R07**).
  - `P-F03-3`: Worker assíncrono do gateway simulado (finais `0001`..`0004` com latências de 2–5s e 30–40s) que atualiza apenas ingressos `status = 'pending'` em eventos não cancelados (**R08**, preparando **R11**).
  - `P-F03-4`: Fluxo de compra na vitrine (`POST /events/:id/purchase`), exibição de `Ingressos esgotados` quando sem vagas (**R07**) e página `/my-tickets` (*"Meus ingressos"*) com rótulos em português (**R09**).

### `F04` — API de Parceiros (`partner-api`)
- **Objetivo:** Expor o canal externo de vendas e consultas com contrato HTTP/JSON fixo em `/api/partner/*`, compartilhando lotação, código único e gateway com a vitrine.
- **Consumes:**
  - De `F01`: `P-F01-4` (`requirePartnerApiKey` -> `401 {"error":"unauthorized"}`).
  - De `F02`: `P-F02-1` e `P-F02-2` (eventos publicados e cálculo `availableSeats`).
  - De `F03`: `P-F03-1`, `P-F03-2` e `P-F03-3` (tabela `tickets`, `purchaseTicket` atômico com lock `FOR UPDATE` e worker do gateway simulado).
- **Provides:**
  - `P-F04-1`: `GET /api/partner/events` listando eventos `published` com `id`, `name`, `startsAt`, `priceCents` e `availableSeats`.
  - `P-F04-2`: `POST /api/partner/events/:eventId/purchases` com precedência estrita de validação (`401` -> `422 invalid_request` -> `404 event_not_available` -> `409 sold_out` -> `202 pending`) e suporte a rajadas concorrentes (**R06**, **R07**).
  - `P-F04-3`: `GET /api/partner/tickets/:ticketId` consultando ingressos de qualquer canal (`ticketId`, `code`, `eventId`, `status`, `checkedIn`) ou `404 {"error":"ticket_not_found"}`.

### `F05` — Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`)
- **Objetivo:** Completar a operação do organizador na página de gestão do evento com check-in validado por precedência, cancelamento irreversível com liquidação de ingressos e painel financeiro/operacional consolidado.
- **Consumes:**
  - De `F01`: `P-F01-4` (`requireOrganizer`).
  - De `F02`: `P-F02-1`, `P-F02-2` e `P-F02-3` (entidade `events`, regras de edição/status e página `/organizer/events/:id`).
  - De `F03`: `P-F03-1` e `P-F03-3` (tabela `tickets` com `price_paid_cents`, `status`, `checked_in` e semântica de transição do worker do gateway).
- **Provides:**
  - `P-F05-1`: Endpoint e UI de Check-in (`POST /organizer/events/:id/check-in`) implementando a árvore exata de mensagens da **R10** e gravação atômica de `checked_in = true`.
  - `P-F05-2`: Endpoint e UI de Cancelamento irreversível (`POST /organizer/events/:id/cancel`) bloqueando novas vendas/edições e convertendo imediatamente (< 1s, respeitando o teto de 10s) `confirmed -> refunded` e `pending -> cancelled`, imune a respostas tardias do gateway (**R11**).
  - `P-F05-3`: Painel consolidado na página de gestão (`/organizer/events/:id`) contabilizando Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita (pelo `price_paid_cents` de cada compra `confirmed`) e Estornados (**R12**).

---

## 4. Grafo de Dependências e Waves de Execução

```mermaid
flowchart TD
    F01["F01: Auth, Contas e Acesso (Wave 1)"]
    F02["F02: Gestão de Eventos e Vitrine (Wave 2)"]
    F03["F03: Compras na Vitrine e Gateway (Wave 3)"]
    F04["F04: API de Parceiros (Wave 4 - Paralela)"]
    F05["F05: Check-in, Cancelamento e Painel (Wave 4 - Paralela)"]

    F01 --> F02
    F01 --> F03
    F02 --> F03
    F01 --> F04
    F02 --> F04
    F03 --> F04
    F01 --> F05
    F02 --> F05
    F03 --> F05
```

### Plano de Waves

| Wave | Features | Modo de Execução | Dependências Diretas |
| :--- | :--- | :--- | :--- |
| **Wave 1** | `F01` (`auth-access`) | Sequencial (branch dedicada -> `main`) | Nenhuma |
| **Wave 2** | `F02` (`events-catalog`) | Sequencial (branch dedicada -> `main`) | `F01` |
| **Wave 3** | `F03` (`ticketing-engine`) | Sequencial (branch dedicada -> `main`) | `F01`, `F02` |
| **Wave 4** | `F04` (`partner-api`) **+** `F05` (`event-operations`) | **Paralela** (2 *git worktrees* simultâneos integrados via PRs na `main`) | `F01`, `F02`, `F03` |

> **Isolamento de arquivos na Wave 4 paralela:** `F04` atua em `src/features/partner-api/*` e `tests/partner-api.*`, enquanto `F05` atua em `src/features/operations/*`, na seção operacional da página de gestão e em `tests/operations.*`. O registro de plugins no servidor (`src/app.ts`) usa módulos desacoplados para minimizar conflitos de merge.

---

## 5. Critérios de Aceite por Feature

### Critérios de `F01` (`auth-access`)
- **AC-F01-01:** A seed cria de forma idempotente as contas do Organizador A, Organizador B e Participante da seed, além de disponibilizar a chave da API de parceiros sem erro ao reexecutar.
- **AC-F01-02:** Um visitante consegue criar conta de participante informando nome, e-mail válido e senha, autenticar-se e encerrar sessão; não existe rota pública para auto-cadastro de organizador.
- **AC-F01-03 (R13):** Visitantes deslogados e participantes autenticados são impedidos de acessar qualquer rota da área de organizador (`/organizer` e sub-rotas), sem exibição de dados internos.
- **AC-F01-04:** Requisições sem cabeçalho `X-Api-Key` ou com chave inválida recebem `401` com `{"error":"unauthorized"}` pelo middleware `requirePartnerApiKey`.

### Critérios de `F02` (`events-catalog`)
- **AC-F02-01 (R01):** Criar ou editar evento exige nome, local, lotação inteira `>= 1`, preço `> 0` e data/hora de início estritamente no futuro; datas no passado são rejeitadas.
- **AC-F02-02 (R02):** Todo evento criado nasce em `draft`, ficando invisível na vitrine pública; ao ser publicado pelo organizador, passa a `published` e aparece na vitrine.
- **AC-F02-03 (R03, R05):** A edição de evento rejeita alteração de lotação para valor menor que as vagas ocupadas (`pending + confirmed`), permite aumento de lotação e calcula vagas disponíveis como `lotação - vagas ocupadas` (`0` se cancelado).
- **AC-F02-04 (R04, R13):** Cada evento possui URL própria de gestão (`/organizer/events/:id`), e um organizador autenticado nunca vê eventos de outro organizador nem na listagem nem acessando a URL direta da página de gestão.

### Critérios de `F03` (`ticketing-engine`)
- **AC-F03-01 (R06, R09):** Participante autenticado compra 1 ingresso por vez na vitrine informando cartão de 16 dígitos; cartões fora de 16 dígitos são rejeitados antes de criar ingresso; a compra válida nasce `pending` com código único, ocupa vaga imediatamente e aparece em *"Meus ingressos"* com nome do evento, rótulo em português (`pendente`, `confirmado`, `recusado`, `cancelado`, `estornado`) e código.
- **AC-F03-02 (R05, R08):** No modo padrão do gateway simulado, cartão final `0001` aprova em 2–5s (`confirmed`), `0002` recusa em 2–5s (`declined` liberando a vaga), `0003` aprova em 30–40s (`confirmed`), `0004` recusa em 30–40s (`declined` liberando a vaga) e demais finais recusam em 2–5s.
- **AC-F03-03 (R07):** Quando vagas disponíveis chegam a `0`, a vitrine exibe `Ingressos esgotados` e recusa novas compras; compras simultâneas jamais ultrapassam a lotação do evento.
- **AC-F03-04 (R03):** O ingresso grava `price_paid_cents` vigente no ato da compra, de modo que alterações futuras no preço do evento afetam somente novas compras.

### Critérios de `F04` (`partner-api`)
- **AC-F04-01 (R02, R05):** `GET /api/partner/events` retorna `200` listando apenas eventos `published` (excluindo rascunhos e cancelados) com `id`, `name`, `startsAt`, `priceCents` e `availableSeats` atualizado conforme **R05**.
- **AC-F04-02 (R06, R07):** `POST /api/partner/events/:eventId/purchases` valida após a chave, exatamente nesta ordem: corpo inválido (`422 {"error":"invalid_request"}`), evento inexistente/rascunho/cancelado (`404 {"error":"event_not_available"}`), sem vagas (`409 {"error":"sold_out"}`), e em caso válido retorna `202` com `{"ticketId","code","status":"pending"}` sem vincular conta de participante.
- **AC-F04-03 (R07):** Em duas rodadas independentes em eventos novos com lotação `5`, `30` compras simultâneas via `POST /api/partner/events/:eventId/purchases` produzem exatamente `5` respostas `202` e `25` respostas `409`.
- **AC-F04-04 (R08, R09):** `GET /api/partner/tickets/:ticketId` retorna `200` com `ticketId`, `code`, `eventId`, `status` e `checkedIn` para ingressos comprados tanto na API quanto na vitrine, e `404 {"error":"ticket_not_found"}` para ID inexistente.

### Critérios de `F05` (`event-operations`)
- **AC-F05-01 (R10):** O check-in na página de gestão do evento avalia na ordem exata e retorna a mensagem correspondente: (1) código inexistente ou de outro evento -> `Ingresso inválido para este evento`; (2) evento cancelado -> `Evento cancelado`; (3) ingresso não confirmado -> `Ingresso não confirmado`; (4) ingresso já com check-in -> `Ingresso já utilizado`; (5) caso contrário marca `checkedIn = true` e exibe `Entrada liberada`.
- **AC-F05-02 (R11):** Cancelar um evento publicado é irreversível, impede edição e republicação, tira o evento de venda imediatamente e, em até 10 segundos, converte todos os ingressos `confirmed` para `refunded` e `pending` para `cancelled`.
- **AC-F05-03 (R11):** Respostas tardias do gateway simulado (ex.: cartões finais `0003` ou `0004` respondendo 30–40s após a compra) não alteram o status de ingressos de eventos cancelados (`cancelled` e `refunded` permanecem inalterados).
- **AC-F05-04 (R03, R05, R12):** O painel na página de gestão exibe valores exatos para *Confirmados*, *Pendentes*, *Check-ins*, *Vagas disponíveis* (`0` se cancelado), *Receita* (soma dos valores pagos nos ingressos `confirmed`, respeitando mudanças históricas de preço e excluindo estornados) e *Estornados*.

---

## 6. Critérios Cross-Feature (Cobertura Completa das Arestas do Grafo)

Cada aresta `Origem -> Destino` do grafo de dependências possui ao menos um critério verificável de integração:

| ID | Aresta | Critério Cross-Feature | Regras |
| :--- | :--- | :--- | :--- |
| **CF-01** | `F01 -> F02` | Organizador A autenticado (`F01`) cria/opera evento em `/organizer/events/:id` (`F02`), enquanto Organizador B autenticado (`F01`), Participante da seed (`F01`) e Visitante deslogado não visualizam nenhum dado do evento de A nem pela lista nem pela URL direta. | R04, R13 |
| **CF-02** | `F01 -> F03` | Participante recém-cadastrado pela interface (`F01`) compra ingresso na vitrine (`F03`) e visualiza apenas seus próprios ingressos em *"Meus ingressos"*. | R06, R09 |
| **CF-03** | `F02 -> F03` | Evento publicado em `F02` aceita compra na vitrine (`F03`), reduz vagas disponíveis imediatamente enquanto `pending`, bloqueia redução de lotação abaixo das vagas ocupadas em `F02` e exibe `Ingressos esgotados` na vitrine quando `availableSeats = 0`. | R02, R03, R05, R07 |
| **CF-04** | `F01 -> F04` | Todas as 3 rotas de `/api/partner/*` (`F04`) consomem `requirePartnerApiKey` (`F01`), respondendo `401 {"error":"unauthorized"}` sem cabeçalho `X-Api-Key` ou com chave incorreta, e aceitando a chave configurada na seed. | R06 |
| **CF-05** | `F02 -> F04` | Eventos em `draft` criados em `F02` não aparecem em `GET /api/partner/events` e respondem `404 {"error":"event_not_available"}` na compra (`F04`); ao publicar em `F02`, passam a aparecer com `priceCents` e `availableSeats` sincronizados. | R02, R05 |
| **CF-06** | `F03 -> F04` | Compras na vitrine (`F03`) e na API de parceiros (`F04`) competem pelo mesmo pool transacional de vagas (`R05`/`R07`), são processadas pelo mesmo gateway assíncrono (`R08`) e podem ser consultadas por `GET /api/partner/tickets/:ticketId`. | R05, R06, R07, R08 |
| **CF-07** | `F01 -> F05` | Somente o organizador dono do evento autenticado via `F01` pode executar check-in, cancelar o evento ou visualizar o painel operacional em `F05`. | R04, R13 |
| **CF-08** | `F02 -> F05` | Cancelar um evento em `F05` retira-o imediatamente da vitrine pública (`F02`) e da listagem de venda, desabilita permanentemente sua edição/republicação em `F02` e zera suas vagas disponíveis. | R02, R05, R11 |
| **CF-09** | `F03 -> F05` | Ingressos comprados antes e depois de uma alteração de preço (`F02`/`F03`) somam receita exata pelos preços vigentes em cada compra no painel (`F05`); e ao cancelar o evento (`F05`) com uma compra lenta (`0003`) ainda `pending` em `F03`, ela vira `cancelled` em até 10s e permanece `cancelled` mesmo após 45s. | R03, R08, R11, R12 |
| **CF-10** | `F04 <-> F05` *(Integração Pós-Wave 4 via `F02`/`F03`)* | Ingressos comprados via API de parceiros (`F04`) são validados no check-in (`F05`, atualizando `checkedIn: true` em `GET /api/partner/tickets/:ticketId`), contabilizados no painel (`F05`) e convertidos para `cancelled`/`refunded` no cancelamento do evento (`F05`), enquanto o evento cancelado passa a responder `404 {"error":"event_not_available"}` na API (`F04`). | R10, R11, R12 |

---

## 7. Matriz de Rastreabilidade de Regras (R01 a R13)

| Regra | Critérios por Feature | Critérios Cross-Feature |
| :--- | :--- | :--- |
| **R01** | `AC-F02-01` | — |
| **R02** | `AC-F02-02`, `AC-F04-01` | `CF-03`, `CF-05`, `CF-08` |
| **R03** | `AC-F02-03`, `AC-F03-04`, `AC-F05-04` | `CF-03`, `CF-09` |
| **R04** | `AC-F02-04` | `CF-01`, `CF-07` |
| **R05** | `AC-F02-03`, `AC-F03-02`, `AC-F04-01`, `AC-F05-04` | `CF-03`, `CF-05`, `CF-06`, `CF-08` |
| **R06** | `AC-F03-01`, `AC-F04-02` | `CF-02`, `CF-04`, `CF-06` |
| **R07** | `AC-F03-03`, `AC-F04-02`, `AC-F04-03` | `CF-03`, `CF-06` |
| **R08** | `AC-F03-02`, `AC-F04-04` | `CF-06`, `CF-09` |
| **R09** | `AC-F03-01`, `AC-F04-04` | `CF-02` |
| **R10** | `AC-F05-01` | `CF-10` |
| **R11** | `AC-F05-02`, `AC-F05-03` | `CF-08`, `CF-09`, `CF-10` |
| **R12** | `AC-F05-04` | `CF-09`, `CF-10` |
| **R13** | `AC-F01-03`, `AC-F02-04` | `CF-01`, `CF-07` |

---

## 8. Fora de Escopo

Estão explicitamente fora do escopo deste MVP:

1. **Deploy em nuvem ou ambientes remotos:** apenas execução local reproduzível via Docker e Node.js LTS.
2. **Gateway de pagamento real, envio de e-mails e notificações externas:** todo processamento de pagamento usa o gateway simulado determinístico embutido.
3. **Aplicativo mobile nativo e sofisticação estética:** a interface Web prioriza clareza funcional, acessibilidade semântica e determinismo em recarregamentos de página.
4. **Auto-cadastro de organizador pela interface:** contas de organizador provêm exclusivamente da *seed*.
5. **Compra de múltiplos ingressos na mesma transação, mapa de assentos numerados e cancelamento/transferência individual pelo participante.**
6. **Atualização em tempo real via WebSockets/SSE:** o recarregamento da página reflete imediatamente o estado persistido no banco.
7. **Gestão avançada multi-fuso horário por usuário.**
