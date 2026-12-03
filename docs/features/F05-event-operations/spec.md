# Spec Técnica — F05: Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`)

## 1. Escopo e Decisões Técnicas

- **Isolamento de Módulo (Wave 4 Paralela):**
  - Lógica de domínio e rotas operacionais ficam em `src/features/operations/service.ts` e `src/features/operations/routes.ts`, com renderizador do painel/controles operacionais integrado à página `/organizer/events/:id` e testes em `tests/f05-operations.test.ts`.
  - Todas as ações verificam `requireOrganizer` e propriedade estrita `event.organizer_id === request.user.id` (**R13**).
- **Check-in (`R10` — `POST /organizer/events/:id/check-in`):**
  - Recebe `code` (normalizado com `trim().toUpperCase()`).
  - Dentro de transação (com lock na linha do ingresso/evento quando encontrado), avalia **estritamente nesta ordem**:
    1. Se ingresso não existe pelo `code` OU `ticket.event_id !== event.id` -> retorna mensagem `Ingresso inválido para este evento`.
    2. Se `event.status === 'cancelled'` -> retorna mensagem `Evento cancelado`.
    3. Se `ticket.status !== 'confirmed'` -> retorna mensagem `Ingresso não confirmado`.
    4. Se `ticket.checked_in === true` -> retorna mensagem `Ingresso já utilizado`.
    5. Caso contrário -> executa `UPDATE tickets SET checked_in = true, checked_in_at = NOW(), updated_at = NOW() WHERE id = $1 AND checked_in = false` e retorna mensagem `Entrada liberada`.
  - Na interface de `/organizer/events/:id`, em evento cancelado exibe aviso claro `Evento cancelado` e mantém a resposta exata da lista caso o formulário seja submetido.
- **Cancelamento Irreversível (`R11` — `POST /organizer/events/:id/cancel`):**
  - Permitido apenas quando `event.status === 'published'`.
  - Executa atomicamente na mesma transação PostgreSQL (concluindo em milissegundos, muito abaixo do limite de 10 segundos):
    1. `UPDATE events SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1 AND organizer_id = $2 AND status = 'published'`
    2. `UPDATE tickets SET status = 'refunded', updated_at = NOW() WHERE event_id = $1 AND status = 'confirmed'`
    3. `UPDATE tickets SET status = 'cancelled', updated_at = NOW() WHERE event_id = $1 AND status = 'pending'`
  - Como o evento passa a `status = 'cancelled'`, ele some imediatamente da vitrine (`F02`) e da API de parceiros (`F04`), rejeita edições/republicações (`F02`) e novas compras (`F03`/`F04`), e o worker do gateway (`F03`) ignora definitivamente quaisquer respostas tardias (`t.status = 'pending' AND e.status != 'cancelled'`).
- **Painel do Evento (`R12`):**
  - Consulta agregada sobre `tickets` de ambos os canais (`web` e `partner`) para o `event_id`:
    - **Confirmados:** `COUNT(*) FILTER (WHERE status = 'confirmed')`
    - **Pendentes:** `COUNT(*) FILTER (WHERE status = 'pending')`
    - **Check-ins:** `COUNT(*) FILTER (WHERE status = 'confirmed' AND checked_in = true)`
    - **Vagas disponíveis:** `0` se `event.status === 'cancelled'`, senão `event.capacity - (confirmados + pendentes)` (**R05**)
    - **Receita:** `COALESCE(SUM(price_paid_cents) FILTER (WHERE status = 'confirmed'), 0)` formatada como `R$ X,XX` (ex.: `R$ 350,00`, `R$ 0,00`) — usa `price_paid_cents` gravado em cada compra (**R03**) e exclui `refunded`!
    - **Estornados:** `COUNT(*) FILTER (WHERE status = 'refunded')`
