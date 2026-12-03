# AGENTS.md — Guia de Engenharia em Modo Agente (Catraca)

Este arquivo é a porta de entrada obrigatória para qualquer agente implementador ou avaliador atuando neste repositório.

## 1. Comandos Oficiais do Harness

| Ação | Comando | Comportamento Esperado |
| :--- | :--- | :--- |
| **Subir ambiente** | `./scripts/up.sh` | Constrói e sobe PostgreSQL + aplicação em container, aplica migrações, carrega a seed idempotente e aguarda healthcheck em `http://localhost:3000`. |
| **Derrubar ambiente** | `./scripts/down.sh` | Encerra e remove todos os containers e redes do projeto (`docker ps` limpo e portas liberadas). |
| **Rodar gates** | `./scripts/gates.sh` | Executa `tsc --noEmit` (typecheck) e toda a suíte automatizada (`vitest run`) em bancos de teste isolados por execução. |

## 2. Endereços e Credenciais da Seed

- **Produto Web (`$WEB`):** `http://localhost:3000`
- **API de Parceiros (`$API`):** `http://localhost:3000`
- **Organizador A:** `org.a@catraca.local` / `OrgA@123`
- **Organizador B:** `org.b@catraca.local` / `OrgB@123`
- **Participante da Seed:** `participante@catraca.local` / `Part@123`
- **Chave da API de Parceiros (`$KEY`):** `catraca_partner_secret_key_2026`

## 3. Mapa dos Artefatos SDD e Estado

- **PRD (Features, Provides/Consumes, Waves, Critérios Cross-Feature e Regras R01–R13):** `docs/prd.md`
- **Estado do Projeto:** `docs/project-state.json`
- **Features:**
  - `F01` (`auth-access`): `docs/features/F01-auth-access/{spec.md,plan.md,contract.md,reports/}`
  - `F02` (`events-catalog`): `docs/features/F02-events-catalog/{spec.md,plan.md,contract.md,reports/}`
  - `F03` (`ticketing-engine`): `docs/features/F03-ticketing-engine/{spec.md,plan.md,contract.md,reports/}`
  - `F04` (`partner-api`): `docs/features/F04-partner-api/{spec.md,plan.md,contract.md,reports/}`
  - `F05` (`event-operations`): `docs/features/F05-event-operations/{spec.md,plan.md,contract.md,reports/}`

## 4. Regras Inegociáveis do Projeto

1. **Rastreabilidade ao Brief (`R01` a `R13`):** Nenhuma feature pode violar invariantes de outra feature (ex.: lotação sob concorrência `R07`, precedência exata de mensagens de check-in `R10`, imutabilidade pós-cancelamento contra resposta tardia do gateway `R11`, receita histórica por compra `R03`/`R12`, isolamento total entre organizadores `R13` e contrato fixo de parceiros).
2. **Avaliação Independente (Zero Self-Evaluation Bias):**
   - **Quem implementou NUNCA avalia.** Toda avaliação de contrato deve rodar em um agente/sessão de contexto separado e limpo.
   - **Imutabilidade dos Relatórios:** Cada avaliação cria um arquivo novo em `docs/features/<slug>/reports/eval-XX.md`. Depois de commitado, um relatório **jamais** pode ser editado ou reescrito (`git log -- <relatorio>` deve exibir um único commit). Se houver falha, corrige-se o código e gera-se `eval-(XX+1).md`.
3. **Isolamento Modular (Waves e Worktrees):**
   - Módulos ficam em `src/features/{auth,events,ticketing,partner-api,operations}`.
   - Na Wave 4 paralela (`F04` e `F05`), cada agente trabalha exclusivamente em seu worktree/branch e integra via Pull Request na `main` sem squash destrutivo que apague os commits paralelos ou reescreva relatórios já commitados.
4. **Convenção de Commits:**
   - Mensagens curtas em inglês no formato Conventional Commits: `<type>(<scope>): <short description>` (`<= 72` caracteres, sem `Co-Authored-By`).
5. **Política Web:**
   - Renderização SSR semântica determinística (HTML5 válido, formulários nativos acessíveis, zero dependência de WebSockets; recarregar a página reflete imediatamente o banco de dados).
