# Spec Técnica — F01: Identidade, Sessão e Controle de Acesso (`auth-access`)

## 1. Escopo e Decisões Técnicas

- **Persistência:** PostgreSQL com tabelas `users` e `sessions`:
  - `users`: `id TEXT PRIMARY KEY`, `name TEXT NOT NULL`, `email TEXT UNIQUE NOT NULL` (normalizado em minúsculas + `trim`), `password_hash TEXT NOT NULL`, `role TEXT NOT NULL CHECK (role IN ('organizer', 'participant'))`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
  - `sessions`: `token TEXT PRIMARY KEY`, `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `expires_at TIMESTAMPTZ NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.
- **Hashing de Senha:** `scrypt` nativo do Node.js (`node:crypto`), evitando dependências nativas C++ que dificultem build multi-arquitetura (`arm64`/`amd64`) em Docker.
- **Sessão Web:** Cookie HTTP-only `catraca_session` (`SameSite=Lax`, `Path=/`, validade de 7 dias). Em cada request, um hook Fastify `onRequest` resolve `request.user` (`{ id, name, email, role } | null`).
- **Auto-cadastro:** Apenas participantes podem se cadastrar em `GET /signup` e `POST /signup` (`role = 'participant'` fixado no servidor; qualquer campo `role` enviado pelo cliente é ignorado).
- **Guardas de Autorização (`src/features/auth/guards.ts`):**
  - `requireParticipant`: exige `request.user?.role === 'participant'` (ou redireciona para `/login` em navegação HTML / retorna `403` se autenticado como outro papel).
  - `requireOrganizer`: exige `request.user?.role === 'organizer'`. Visitantes e participantes recebem `403 Forbidden` (sem vazar dados de organizador, atendendo **R13**).
  - `requirePartnerApiKey`: lê o header `X-Api-Key` e compara em tempo constante (`timingSafeEqual`) com `PARTNER_API_KEY`. Se ausente ou inválido, responde `401` com `{"error":"unauthorized"}`.
- **Seed Idempotente (`src/db/seed.ts`):**
  - Usa `INSERT INTO users ... ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role` para garantir idempotência absoluta:
    - Organizador A: `org.a@catraca.local` / `OrgA@123` (`usr_org_a`)
    - Organizador B: `org.b@catraca.local` / `OrgB@123` (`usr_org_b`)
    - Participante Seed: `participante@catraca.local` / `Part@123` (`usr_part_seed`)
  - Chave de parceiro padrão (`PARTNER_API_KEY`): `catraca_partner_secret_key_2026`.

## 2. Rotas Expostas

- `GET /signup` e `POST /signup`: cadastro de novo participante (já inicia sessão autenticada e redireciona para `/`).
- `GET /login` e `POST /login`: login unificado por e-mail/senha; redireciona organizador para `/organizer` e participante para `/`.
- `POST /logout`: invalida sessão no banco, limpa cookie `catraca_session` e redireciona para `/`.
- `GET /organizer`: rota base protegida por `requireOrganizer` (stub inicial de listagem de eventos que será expandido por `F02`).
- `GET /api/partner/auth-check` *(ou aplicação direta do hook em `/api/partner/*`)*: garante validação `401 {"error":"unauthorized"}` para qualquer rota sob `/api/partner/*`.
