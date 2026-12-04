# Catraca — Do Brief ao Produto em Modo Agente

Plataforma MVP de venda de ingressos para pequenos eventos (shows em bar, workshops e meetups) construída do zero em modo agente com **Spec-Driven Development (SDD)**, **Harness Engineering**, **execução paralela em waves com Git Worktrees / Pull Requests** e **avaliação independente por contrato**.

---

## Como rodar

### Pré-requisitos
- Linux ou macOS
- Docker (com `docker compose`)
- Git
- Node.js LTS (`>= 20`)

### Comandos

```bash
# Subir tudo a partir de um clone limpo (constrói imagem, sobe PostgreSQL + app, roda migrações e carrega a seed idempotente)
./scripts/up.sh

# Rodar os gates do projeto (typecheck estático + suíte completa de testes automatizados em bancos isolados)
./scripts/gates.sh

# Derrubar tudo que a subida iniciou (encerra e remove todos os containers e libera todas as portas)
./scripts/down.sh
```

> **Nota para desenvolvimento/testes locais acelerados:** No modo padrão usado em `./scripts/up.sh` (e pelo avaliador), o gateway de pagamento simulado respeita rigorosamente os tempos oficiais do brief (`2–5s` para cartões rápidos e `30–40s` para cartões lentos `0003`/`0004`, ou seja, `GATEWAY_DELAY_SCALE=1`). Em testes automatizados que queiram escalar a latência sem alterar a lógica do worker, a variável opcional `GATEWAY_DELAY_SCALE` permite ajustar o fator multiplicador.

---

## Endereços

- **Produto Web (`$WEB`):** `http://localhost:3000`
- **API de Parceiros (`$API`):** `http://localhost:3000`

Exemplo de exportação para linha de comando:

```bash
export WEB="http://localhost:3000"
export API="http://localhost:3000"
export KEY="catraca_partner_secret_key_2026"
```

---

## Credenciais

As contas abaixo são criadas automaticamente de forma idempotente pela *seed* na subida do projeto:

| Perfil | E-mail / Cabeçalho | Senha / Chave |
| :--- | :--- | :--- |
| **Organizador A** | `org.a@catraca.local` | `OrgA@123` |
| **Organizador B** | `org.b@catraca.local` | `OrgB@123` |
| **Participante da Seed** | `participante@catraca.local` | `Part@123` |
| **Chave de Parceiro (`$KEY`)** | Header `X-Api-Key` | `catraca_partner_secret_key_2026` |

---

## Mapa dos artefatos

- **Porta de Entrada dos Agentes:** [`AGENTS.md`](./AGENTS.md) *(referenciado por [`CLAUDE.md`](./CLAUDE.md) e [`GEMINI.md`](./GEMINI.md))*
- **PRD (Features, Provides/Consumes, Grafo de Dependências, Waves, Critérios Cross-Feature e Regras R01–R13):** [`docs/prd.md`](./docs/prd.md)
- **Estado do Projeto:** [`docs/project-state.json`](./docs/project-state.json)

### Pasta de cada Feature (Spec, Plano, Contrato e Relatórios Imutáveis)

| ID | Feature | Wave | Spec | Plano | Contrato | Relatório de Avaliação |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **F01** | Identidade, Sessão e Controle de Acesso | 1 | [`spec.md`](./docs/features/F01-auth-access/spec.md) | [`plan.md`](./docs/features/F01-auth-access/plan.md) | [`contract.md`](./docs/features/F01-auth-access/contract.md) | [`eval-01.md`](./docs/features/F01-auth-access/reports/eval-01.md) |
| **F02** | Gestão de Eventos e Vitrine Pública | 2 | [`spec.md`](./docs/features/F02-events-catalog/spec.md) | [`plan.md`](./docs/features/F02-events-catalog/plan.md) | [`contract.md`](./docs/features/F02-events-catalog/contract.md) | [`eval-01.md`](./docs/features/F02-events-catalog/reports/eval-01.md) |
| **F03** | Motor Transacional de Compras, Vitrine e Gateway Simulado | 3 | [`spec.md`](./docs/features/F03-ticketing-engine/spec.md) | [`plan.md`](./docs/features/F03-ticketing-engine/plan.md) | [`contract.md`](./docs/features/F03-ticketing-engine/contract.md) | [`eval-01.md`](./docs/features/F03-ticketing-engine/reports/eval-01.md) |
| **F04** | API de Parceiros | 4 *(Paralela)* | [`spec.md`](./docs/features/F04-partner-api/spec.md) | [`plan.md`](./docs/features/F04-partner-api/plan.md) | [`contract.md`](./docs/features/F04-partner-api/contract.md) | [`eval-01.md`](./docs/features/F04-partner-api/reports/eval-01.md) |
| **F05** | Operação do Evento: Check-in, Cancelamento e Painel | 4 *(Paralela)* | [`spec.md`](./docs/features/F05-event-operations/spec.md) | [`plan.md`](./docs/features/F05-event-operations/plan.md) | [`contract.md`](./docs/features/F05-event-operations/contract.md) | [`eval-01.md`](./docs/features/F05-event-operations/reports/eval-01.md) |

### Pull Requests da Wave 4 Paralela

As features `F04` e `F05` foram desenvolvidas simultaneamente em *git worktrees* isolados (`feat/f04-partner-api` e `feat/f05-event-operations`) por subagentes distintos e integradas à `main` via Pull Requests com commits intercalados no tempo:

- **PR #1 (`F04` — API de Parceiros):** <https://github.com/ramonmpacheco/mba-ia-desafio-catraca/pull/1>
  - Primeiro commit (`ea90c40`): `2026-12-04 16:10:29 -0300` · Último commit (`6c544e6`): `2026-12-04 16:26:39 -0300`
- **PR #2 (`F05` — Operação do Evento: Check-in, Cancelamento e Painel):** <https://github.com/ramonmpacheco/mba-ia-desafio-catraca/pull/2>
  - Primeiro commit (`d1b4a4e`): `2026-12-04 16:12:43 -0300` · Último commit (`9332de3`): `2026-12-04 16:26:50 -0300`

---

## Decisões

### 1. A Stack e por quê
Escolhemos **Node.js 22 LTS + TypeScript (`strict: true`) + Fastify (Web SSR + REST JSON) + PostgreSQL 16 em Docker Compose**:
- **Compatibilidade total com o ambiente de avaliação:** requer apenas Docker, Git e Node.js LTS; o `./scripts/up.sh` compila e sobe banco e aplicação em containers com `healthcheck`, sem exigir configuração manual.
- **SSR determinístico sem estado obsoleto:** todas as páginas Web são renderizadas no servidor diretamente a partir do PostgreSQL a cada requisição. Recarregar a página reflete instantaneamente transições assíncronas de pagamento, vagas restantes, estornos e métricas do painel, eliminando inconsistências de cache no cliente.
- **Modularidade para SDD em paralelo:** a aplicação foi dividida em módulos desacoplados (`src/features/{auth,events,ticketing,partner-api,operations}`) com slots explícitos de composição, permitindo que `F04` e `F05` fossem implementadas simultaneamente em *git worktrees* distintos sem conflitos destrutivos.

### 2. Como `R07` foi garantida sob concorrência
Para impedir *overselling* mesmo sob rajadas simultâneas (como 30 compras concorrentes para 5 lugares), toda compra — seja pela vitrine Web (`F03`) ou pela API de parceiros (`F04`) — passa pela mesma função transacional `purchaseTicket` (`src/features/ticketing/service.ts`) usando **lock pessimista de linha no PostgreSQL**:
1. Valida-se previamente o formato do cartão (exatos 16 dígitos) antes de abrir disputa de vaga.
2. Abre-se uma transação explícita (`BEGIN`) e executa-se `SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE`.
3. O PostgreSQL serializa na fila de lock da linha do evento todas as transações concorrentes daquele mesmo `eventId`.
4. Com o lock retido, conta-se `SELECT COUNT(*)::int FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`. Se `occupied >= capacity`, a transação faz `ROLLBACK` imediato e responde `SOLD_OUT` (`409 {"error":"sold_out"}` na API e `Ingressos esgotados` na vitrine).
5. Se houver vaga, insere-se o ingresso `pending` gravando `price_paid_cents = event.price_cents` (**R03**/**R12**) e faz-se `COMMIT`.

### 3. Como a resposta assíncrona do gateway foi implementada (e protegida no cancelamento `R11`)
- No momento da compra (`purchaseTicket`), o sistema calcula o desfecho determinístico (`confirmed` para finais `0001`/`0003`; `declined` para `0002`, `0004` e demais finais) e o instante de vencimento (`gateway_due_at`: `2,2–4,2s` para cartões rápidos e `31–38s` para cartões lentos `0003`/`0004`), persistindo o ingresso como `pending` e respondendo imediatamente sem bloquear a requisição HTTP (`202` na API / `302` na Web).
- Um worker assíncrono em background (`src/features/ticketing/gateway-worker.ts`) varre o banco a cada `250ms` executando um `UPDATE` atômico e condicional:
  ```sql
  UPDATE tickets t
  SET status = t.gateway_target_status, updated_at = NOW()
  FROM events e
  WHERE t.event_id = e.id
    AND t.status = 'pending'
    AND e.status != 'cancelled'
    AND t.gateway_due_at <= NOW()
  ```
- Quando o organizador cancela um evento (`cancelEvent` em `F05`), uma única transação converte imediatamente `events.status = 'cancelled'`, `confirmed -> refunded` e `pending -> cancelled`. Graças à dupla guarda `t.status = 'pending' AND e.status != 'cancelled'`, respostas lentas do gateway que vencerem 30–40 segundos depois jamais sobrescrevem ingressos `cancelled` ou `refunded`.

### 4. Como a avaliação foi isolada do implementador
Para eliminar o *self-evaluation bias*:
- Definimos dois papéis estritamente separados de subagentes: `feature-implementer` (proibido de criar/editar arquivos em `reports/` ou `project-state.json`) e `feature-evaluator` (proibido de editar `src/` ou `tests/`).
- Para cada uma das 5 features (`F01` a `F05`), após o término do subagente implementador, foi instanciado um **novo subagente `feature-evaluator` com contexto de conversa completamente vazio e independente**, que leu apenas a especificação/contrato da feature, executou os gates e chamadas HTTP/SQL reais contra a implementação e gravou um relatório novo `eval-01.md` com data ISO-8601, commit avaliado, ferramenta/modelo e evidências literais.
- Cada relatório foi gravado em **um único commit imutável** (`git log -- <relatorio>` retorna exatamente 1 commit para todos os 5 relatórios).
