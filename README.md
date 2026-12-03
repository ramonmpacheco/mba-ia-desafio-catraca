# Catraca — Do Brief ao Produto em Modo Agente

Plataforma MVP de venda de ingressos para pequenos eventos construída em modo agente com **Spec-Driven Development (SDD)**, **Harness Engineering** e **avaliação independente por feature**.

## Como rodar

### Pré-requisitos
- Linux ou macOS
- Docker (com `docker compose`)
- Git
- Node.js LTS (`>= 20`)

### Comandos do Harness

```bash
# Subir banco + aplicação com migrações e seed carregada (a partir de um clone limpo)
./scripts/up.sh

# Rodar gates de qualidade (typecheck + testes automatizados isolados)
./scripts/gates.sh

# Derrubar todos os containers e liberar todas as portas
./scripts/down.sh
```

## Endereços

- **Produto Web (`$WEB`):** `http://localhost:3000`
- **API de Parceiros (`$API`):** `http://localhost:3000`

## Credenciais da Seed e Chave de Parceiro

| Perfil | E-mail / Identificador | Senha / Valor |
| :--- | :--- | :--- |
| **Organizador A** | `org.a@catraca.local` | `OrgA@123` |
| **Organizador B** | `org.b@catraca.local` | `OrgB@123` |
| **Participante da Seed** | `participante@catraca.local` | `Part@123` |
| **Chave de Parceiro (`$KEY`)** | Header `X-Api-Key` | `catraca_partner_secret_key_2026` |

## Mapa dos Artefatos

- **Guia de Agentes:** [`AGENTS.md`](./AGENTS.md) (referenciado também por [`CLAUDE.md`](./CLAUDE.md) e [`GEMINI.md`](./GEMINI.md))
- **PRD (Features, Grafo, Waves e Critérios Cross-Feature):** [`docs/prd.md`](./docs/prd.md)
- **Estado do Projeto:** [`docs/project-state.json`](./docs/project-state.json)
- **Features (Spec, Plano, Contrato e Relatórios de Avaliação):**
  - `F01` (`auth-access`): [`docs/features/F01-auth-access/`](./docs/features/F01-auth-access/)
  - `F02` (`events-catalog`): [`docs/features/F02-events-catalog/`](./docs/features/F02-events-catalog/)
  - `F03` (`ticketing-engine`): [`docs/features/F03-ticketing-engine/`](./docs/features/F03-ticketing-engine/)
  - `F04` (`partner-api`): [`docs/features/F04-partner-api/`](./docs/features/F04-partner-api/)
  - `F05` (`event-operations`): [`docs/features/F05-event-operations/`](./docs/features/F05-event-operations/)
- **Pull Requests da Wave 4 Paralela:** *(serão adicionados na entrega da Wave 4)*

## Decisões Arquiteturais

1. **Stack (Node.js 22 LTS + TypeScript + Fastify SSR/REST + PostgreSQL 16 em Docker Compose):** Aderente às restrições da máquina de avaliação, rápida para subir a partir de clone limpo, com renderização SSR determinística (recarregar a página sempre reflete o estado transacional real do PostgreSQL sem cache obsoleto no cliente).
2. **Garantia de lotação sob concorrência (`R07`):** Toda compra abre transação explícita no PostgreSQL e adquire lock pessimista de linha no evento (`SELECT ... FROM events WHERE id = $1 FOR UPDATE`) antes de contar ingressos `pending + confirmed` e inserir o novo ingresso. Compras simultâneas são serializadas no banco para o mesmo evento, impedindo *overselling* mesmo sob rajadas concorrentes de 30 requisições simultâneas.
3. **Gateway de pagamento assíncrono simulado (`R06`, `R08`, `R11`):** Na compra, o ingresso é persistido imediatamente como `pending` com `gateway_target_status` e `gateway_due_at` calculados segundo o final do cartão (`0001`–`0004`). Um worker periódico no servidor processa os vencimentos a cada `250ms` via `UPDATE` condicional (`WHERE t.status = 'pending' AND e.status != 'cancelled'`), garantindo resposta HTTP imediata (`202`) e impedindo que respostas tardias do gateway sobrescrevam eventos cancelados.
4. **Isolamento do avaliador contra *self-evaluation bias*:** Cada feature é implementada por um subagente dedicado e avaliada por outro subagente instanciado em contexto limpo e independente, que executa os testes e chamadas HTTP/HTML contra o contrato da feature e registra um relatório imutável em commit único (`docs/features/<slug>/reports/eval-XX.md`).
