# Relatório de Avaliação Independente — F01: Identidade, Sessão e Controle de Acesso (`auth-access`)

## 1. Metadados da Avaliação

| Campo | Valor |
| :--- | :--- |
| **Feature** | `F01` — Identidade, Sessão e Controle de Acesso (`auth-access`) |
| **Data/Hora (ISO-8601)** | `2026-12-03T20:01:41-03:00` |
| **Branch Avaliada** | `feat/f01-auth-access` |
| **Commit (Hash Completo)** | `4fbb05e9492f63c2938b19df0b3ff5f8b9c43070` |
| **Commit (Hash Curto)** | `4fbb05e` |
| **Ferramenta / Modelo** | `Antigravity Subagent (feature-evaluator) / Gemini 4 Carbon` |
| **Veredito Final** | **APROVADO** |

---

## 2. Resumo dos Itens do Contrato (`contract.md`)

| Item | Descrição Resumida | Veredito |
| :--- | :--- | :--- |
| **CT-F01-01** | Idempotência da seed (`./scripts/up.sh` e `npm run seed` 2x seguidas) e login funcional das 3 contas da seed | **APROVADO** |
| **CT-F01-02** | Auto-cadastro `POST /signup` fixa `role = 'participant'` (ignorando `role=organizer`), cria sessão por cookie HTTP-only e permite `POST /logout` | **APROVADO** |
| **CT-F01-03** | Isolamento da área `/organizer` (**R13**): `403` para visitante e participante sem vazar dados internos; `200` para Organizador A | **APROVADO** |
| **CT-F01-04** | Guarda `requirePartnerApiKey` em `/api/partner/*`: `401 {"error":"unauthorized"}` sem chave ou com chave inválida; `200` com chave válida | **APROVADO** |
| **CT-F01-05** | Execução completa de `./scripts/gates.sh` (`tsc --noEmit` + `vitest run`) com código de saída `0` | **APROVADO** |

---

## 3. Evidências Literais por Item do Contrato

### CT-F01-01 — Seed Idempotente e Autenticação das Contas Provisionadas
- **Veredito:** `APROVADO`
- **Procedimento executado:** Execução dupla consecutiva de `./scripts/up.sh` e execução dupla consecutiva de `npm run seed` contra o PostgreSQL ativo, seguidas de verificação de `/health` e `POST /login` via `curl -i` para `org.a@catraca.local`, `org.b@catraca.local` e `participante@catraca.local`.
- **Evidências:**

```text
=== [CT-F01-01] Execucao 1 e 2 de ./scripts/up.sh ===
Catraca is up at http://localhost:3000
exit_code_up_1=0
Catraca is up at http://localhost:3000
exit_code_up_2=0

=== [CT-F01-01] Execucao 1 de npm run seed ===
> catraca@1.0.0 seed
> tsx src/db/run-seed.ts
Seed completed successfully.
exit_code_seed_1=0

=== [CT-F01-01] Execucao 2 de npm run seed ===
> catraca@1.0.0 seed
> tsx src/db/run-seed.ts
Seed completed successfully.
exit_code_seed_2=0

=== Healthcheck ===
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
content-length: 15

{"status":"ok"}

=== Login Organizador A (org.a@catraca.local / OrgA@123) ===
HTTP/1.1 302 Found
location: /organizer
set-cookie: catraca_session=3b215a2702cb22244fc92a7656e4ad1abdbeb669bbcef9a58ab788b5d85b6377; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax
content-length: 0

=== Login Organizador B (org.b@catraca.local / OrgB@123) ===
HTTP/1.1 302 Found
location: /organizer
set-cookie: catraca_session=19299d15286a98496d52a740d52a6a9713d32093c8c8ab1dc2f21f90f7abf673; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax
content-length: 0

=== Login Participante Seed (participante@catraca.local / Part@123) ===
HTTP/1.1 302 Found
location: /
set-cookie: catraca_session=96c079caec5109673118ba1131307d3b50b627aa4c503bcd892619c7c686f664; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax
content-length: 0
```

---

### CT-F01-02 — Cadastro de Participante (`POST /signup`), Prevenção de Escalada de Papel, Sessão e Logout
- **Veredito:** `APROVADO`
- **Procedimento executado:** Inspeção de `GET /signup` (confirmando ausência de campo `role`), envio de `POST /signup` injetando explicitamente `role=organizer`, verificação no PostgreSQL e na navegação autenticada (`GET /` e `GET /organizer`), encerramento de sessão via `POST /logout` e tentativa de reuso do token antigo.
- **Evidências:**

```text
=== [CT-F01-02] 1. GET /signup (ausencia de campo role) ===
HTTP/1.1 200 OK
content-type: text/html; charset=utf-8
        <form method="POST" action="/signup" novalidate>
          <input id="signup-name" name="name" type="text" value="" required autocomplete="name" />
          <input id="signup-email" name="email" type="email" value="" required autocomplete="email" />
          <input id="signup-password" name="password" type="password" required autocomplete="new-password" />

=== [CT-F01-02] 2. POST /signup tentando enviar role=organizer ===
HTTP/1.1 302 Found
location: /
set-cookie: catraca_session=d64d21fba211d74d57e9b3841dd77023ab117322ab099fda65a017a8fa4ff52b; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax
content-length: 0
Date: Thu, 03 Dec 2026 23:00:42 GMT

=== [CT-F01-02] 3. Consulta no PostgreSQL do usuario criado ===
          id          |      name       |                email                |    role
----------------------+-----------------+-------------------------------------+-------------
 usr_227cee0197b1dfed | Maria Avaliacao | maria.eval.1796338842@catraca.local | participant
(1 row)

=== [CT-F01-02] 4. GET / autenticado com cookie da sessao ===
HTTP/1.1 200 OK
    <nav><a href="/">Vitrine</a> <a href="/my-tickets">Meus ingressos</a> <span class="user-badge">Maria Avaliacao (Participante)</span> <form method="POST" action="/logout" class="inline-form"><button type="submit">Sair</button></form></nav>

=== [CT-F01-02] 5. GET /organizer com cookie da conta recem-criada ===
HTTP/1.1 403 Forbidden
  <title>Acesso restrito — Catraca</title>
        <h1>Acesso restrito</h1>

=== [CT-F01-02] 6. POST /logout ===
HTTP/1.1 302 Found
location: /
set-cookie: catraca_session=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax
content-length: 0
Date: Thu, 03 Dec 2026 23:00:42 GMT

=== [CT-F01-02] 7. GET / reutilizando token antigo apos logout (sessao removida do banco) ===
HTTP/1.1 200 OK
    <nav><a href="/">Vitrine</a> <a href="/login">Entrar</a> <a href="/signup">Criar conta</a></nav>
```

---

### CT-F01-03 — Controle de Acesso à Área de Organizador (`GET /organizer` e Sub-rotas — R13)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Chamadas `GET /organizer` e `GET /organizer/events/evt_test` como visitante deslogado, como Participante autenticado (`participante@catraca.local`) e como Organizador A autenticado (`org.a@catraca.local`).
- **Evidências:**

```text
=== [CT-F01-03] 1. Visitante sem cookie -> GET /organizer ===
HTTP/1.1 403 Forbidden
content-type: text/html; charset=utf-8
content-length: 3252
Date: Thu, 03 Dec 2026 23:01:08 GMT

      <section class="card">
        <h1>Acesso restrito</h1>
        <p>Esta área é exclusiva para contas de organizador.</p>
        <p><a href="/login">Entrar com uma conta de organizador</a></p>
      </section>

=== [CT-F01-03] 2. Visitante sem cookie -> GET /organizer/events/evt_test ===
HTTP/1.1 403 Forbidden
content-type: text/html; charset=utf-8
content-length: 3252

=== [CT-F01-03] 3. Participante Seed autenticado -> GET /organizer ===
HTTP/1.1 403 Forbidden
content-type: text/html; charset=utf-8
content-length: 3386
Date: Thu, 03 Dec 2026 23:01:08 GMT

      <section class="card">
        <h1>Acesso restrito</h1>
        <p>Esta área é exclusiva para contas de organizador.</p>
        <p><a href="/">Voltar para a vitrine pública</a></p>
      </section>

=== [CT-F01-03] 4. Participante Seed autenticado -> GET /organizer/events/evt_test ===
HTTP/1.1 403 Forbidden
content-type: text/html; charset=utf-8
content-length: 3386

=== [CT-F01-03] 5. Organizador A autenticado -> GET /organizer ===
HTTP/1.1 200 OK
content-type: text/html; charset=utf-8
content-length: 3327
Date: Thu, 03 Dec 2026 23:01:08 GMT

  <header>
    <a href="/" class="brand">Catraca</a>
    <nav><a href="/">Vitrine</a> <a href="/organizer">Meus Eventos (Organizador)</a> <span class="user-badge">Organizador A (Organizador)</span> <form method="POST" action="/logout" class="inline-form"><button type="submit">Sair</button></form></nav>
  </header>
  <main>
          <section class="card">
            <h1>Meus Eventos</h1>
            <p>Área de gestão de Organizador A.</p>
          </section>
  </main>
```

---

### CT-F01-04 — Autenticação de Parceiros por `X-Api-Key` (`requirePartnerApiKey`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Chamadas via `curl -i` a `GET /api/partner/auth-check` (e `GET /api/partner/events`) sem `X-Api-Key`, com `X-Api-Key: invalida`, com `X-Api-Key: errada` e com `X-Api-Key: catraca_partner_secret_key_2026`.
- **Evidências:**

```text
=== [CT-F01-04] 1. GET /api/partner/auth-check SEM X-Api-Key ===
HTTP/1.1 401 Unauthorized
content-type: application/json; charset=utf-8
content-length: 24
Date: Thu, 03 Dec 2026 23:01:08 GMT

{"error":"unauthorized"}

=== [CT-F01-04] 2. GET /api/partner/auth-check COM X-Api-Key: invalida ===
HTTP/1.1 401 Unauthorized
content-type: application/json; charset=utf-8
content-length: 24
Date: Thu, 03 Dec 2026 23:01:08 GMT

{"error":"unauthorized"}

=== [CT-F01-04] 3. GET /api/partner/auth-check COM X-Api-Key: errada ===
HTTP/1.1 401 Unauthorized
content-type: application/json; charset=utf-8
content-length: 24
Date: Thu, 03 Dec 2026 23:01:08 GMT

{"error":"unauthorized"}

=== [CT-F01-04] 4. GET /api/partner/events SEM X-Api-Key ===
HTTP/1.1 401 Unauthorized
content-type: application/json; charset=utf-8
content-length: 24
Date: Thu, 03 Dec 2026 23:01:08 GMT

{"error":"unauthorized"}

=== [CT-F01-04] 5. GET /api/partner/auth-check COM X-Api-Key: catraca_partner_secret_key_2026 ===
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
content-length: 22
Date: Thu, 03 Dec 2026 23:01:08 GMT

{"authenticated":true}
```

---

### CT-F01-05 — Execução dos Gates Automatizados (`./scripts/gates.sh`)
- **Veredito:** `APROVADO`
- **Procedimento executado:** Execução integral de `./scripts/gates.sh` (`tsc --noEmit` + `vitest run` em bancos isolados).
- **Evidências:**

```text
> catraca@1.0.0 gates
> npm run typecheck && npm test

> catraca@1.0.0 typecheck
> tsc --noEmit

> catraca@1.0.0 test
> vitest run

 RUN  v3.2.7 /Users/ramonmp/Developer/mba/mba-ia-desafio-catraca

 ✓ tests/harness.test.ts (2 tests) 239ms
 ✓ tests/f01-auth.test.ts (13 tests) 614ms

 Test Files  2 passed (2)
      Tests  15 passed (15)
   Start at  20:01:40
   Duration  906ms (transform 57ms, setup 0ms, collect 221ms, tests 853ms, environment 0ms, prepare 64ms)

exit_code_gates=0
```

---

## 4. Mapeamento de Cobertura dos Critérios do PRD (`docs/prd.md`)

| Critério PRD | Regra(s) | Itens do Contrato Verificados | Status |
| :--- | :--- | :--- | :--- |
| **AC-F01-01** — Seed idempotente criando Organizador A, Organizador B, Participante da seed e disponibilizando chave da API de parceiros sem erro ao reexecutar | — | `CT-F01-01`, `CT-F01-05` | **ATENDIDO** |
| **AC-F01-02** — Visitante cria conta de participante (`nome`, `e-mail` válido, `senha`), autentica-se e encerra sessão; inexistência de auto-cadastro público de organizador | — | `CT-F01-02`, `CT-F01-05` | **ATENDIDO** |
| **AC-F01-03** — Visitantes deslogados e participantes autenticados são impedidos de acessar qualquer rota da área de organizador (`/organizer` e sub-rotas), sem exibição de dados internos | **R13** | `CT-F01-03`, `CT-F01-05` | **ATENDIDO** |
| **AC-F01-04** — Requisições sem cabeçalho `X-Api-Key` ou com chave inválida recebem `401` com `{"error":"unauthorized"}` via `requirePartnerApiKey` | — | `CT-F01-04`, `CT-F01-05` | **ATENDIDO** |

### Entregas de Fronteira (`Provides`) Validadas para as Próximas Waves
- `P-F01-1`: Tabelas `users` e `sessions` com cookie HTTP-only `catraca_session` (`SameSite=Lax`, `Path=/`, 7 dias).
- `P-F01-2`: Seed idempotente (`ON CONFLICT (email) DO UPDATE`) e `PARTNER_API_KEY` configurada.
- `P-F01-3`: Fluxos Web SSR `/signup`, `/login` e `POST /logout`.
- `P-F01-4`: Guardas `requireOrganizer`, `requireParticipant` e `requirePartnerApiKey` testados e ativos.

---

## 5. Veredito Final

**APROVADO** — Todos os itens verificáveis (`CT-F01-01` a `CT-F01-05`) e todos os critérios de aceite de `F01` (`AC-F01-01` a `AC-F01-04`, incluindo a invariante **R13**) foram comprovados na prática sem ressalvas.
