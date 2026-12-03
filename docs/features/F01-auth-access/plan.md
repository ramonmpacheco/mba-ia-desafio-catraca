# Plano de Implementação — F01: Identidade, Sessão e Controle de Acesso (`auth-access`)

1. **Migração e Repositório de Usuários/Sessões**
   - Garantir tabelas `users` e `sessions` em `src/db/migrations.ts`.
   - Implementar utilitário de senha (`hashPassword` / `verifyPassword` com `node:crypto` `scrypt`) em `src/features/auth/password.ts`.
   - Implementar repositório e gerenciamento de sessão em `src/features/auth/service.ts`.

2. **Seed Idempotente**
   - Implementar/validar `src/db/seed.ts` criando `org.a@catraca.local`, `org.b@catraca.local` e `participante@catraca.local` de forma idempotente (`ON CONFLICT`).

3. **Hooks e Guardas de Acesso**
   - Criar plugin/hook Fastify para popular `request.user` via cookie `catraca_session`.
   - Implementar `requireOrganizer`, `requireParticipant` e `requirePartnerApiKey` em `src/features/auth/guards.ts`.
   - Aplicar `requirePartnerApiKey` a todo o prefixo `/api/partner` e `requireOrganizer` a todo o prefixo `/organizer`.

4. **Rotas e Páginas SSR de Autenticação**
   - Implementar `GET/POST /signup`, `GET/POST /login` e `POST /logout` em `src/features/auth/routes.ts`.
   - Renderizar cabeçalho de navegação contextual conforme o papel autenticado (Visitante, Participante ou Organizador).

5. **Testes Automatizados e Gates**
   - Escrever suíte `tests/f01-auth.test.ts` cobrindo cadastro de participante, login/logout, idempotência da seed, bloqueio de `/organizer` para visitante/participante (`R13`) e `401 {"error":"unauthorized"}` sem/com `X-Api-Key` inválida.
   - Executar `./scripts/gates.sh` e confirmar aprovação integral.
