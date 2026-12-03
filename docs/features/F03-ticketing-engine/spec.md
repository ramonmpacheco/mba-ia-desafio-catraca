# Spec Técnica — F03: Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`)

## 1. Escopo e Decisões Técnicas

- **Modelo de Dados (`tickets`):**
  - `id TEXT PRIMARY KEY` (formato `tkt_<hex>`)
  - `event_id TEXT NOT NULL REFERENCES events(id)`
  - `code TEXT UNIQUE NOT NULL` (8 caracteres alfanuméricos maiúsculos `A-Z0-9` sem caracteres ambíguos se desejado, ex.: `K7Q2M9XA`)
  - `buyer_user_id TEXT NULL REFERENCES users(id)` (`NOT NULL` para vitrine; `NULL` para compras de parceiro)
  - `buyer_email TEXT NOT NULL`
  - `channel TEXT NOT NULL CHECK (channel IN ('web', 'partner'))`
  - `price_paid_cents INTEGER NOT NULL CHECK (price_paid_cents > 0)` (fotografia de `events.price_cents` no ato da compra — **R03**, **R12**)
  - `status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded'))`
  - `checked_in BOOLEAN NOT NULL DEFAULT FALSE`
  - `checked_in_at TIMESTAMPTZ NULL`
  - `gateway_target_status TEXT NOT NULL CHECK (gateway_target_status IN ('confirmed', 'declined'))`
  - `gateway_due_at TIMESTAMPTZ NOT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Controle de Concorrência (`R07`):**
  - Toda compra passa por `purchaseTicket` (`src/features/ticketing/service.ts`) dentro de uma transação PostgreSQL (`BEGIN` / `COMMIT`):
    1. Valida `cardNumber` com regex estrito `/^\d{16}$/` antes de tocar no banco.
    2. Adquire lock de linha pessimista no evento: `SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE`.
    3. Se inexistente ou `status !== 'published'`, faz `ROLLBACK` e retorna erro de domínio `EVENT_NOT_AVAILABLE`.
    4. Calcula ocupação dentro da mesma transação serializada pelo lock do evento: `SELECT COUNT(*)::int AS occupied FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`.
    5. Se `occupied >= event.capacity`, faz `ROLLBACK` e retorna `SOLD_OUT`.
    6. Insere 1 ingresso com `status = 'pending'`, `price_paid_cents = event.price_cents`, código único e agendamento do gateway (`gateway_target_status` + `gateway_due_at`), faz `COMMIT` e retorna imediatamente (**R06**).
- **Gateway de Pagamento Simulado (`R08`):**
  - Regras determinísticas pelo sufixo de 4 dígitos do cartão (com fator multiplicador `GATEWAY_DELAY_SCALE`, padrão `1.0` em produção/avaliação):
    - Final `0001`: `confirmed`, atraso aleatório em `[2200ms, 4200ms]` (entre 2 e 5s)
    - Final `0002`: `declined`, atraso aleatório em `[2200ms, 4200ms]` (entre 2 e 5s)
    - Final `0003`: `confirmed`, atraso aleatório em `[31000ms, 38000ms]` (entre 30 e 40s)
    - Final `0004`: `declined`, atraso aleatório em `[31000ms, 38000ms]` (entre 30 e 40s)
    - Qualquer outro final: `declined`, atraso aleatório em `[2200ms, 4200ms]` (entre 2 e 5s)
  - Worker em background (`src/features/ticketing/gateway-worker.ts`) executa a cada `250ms`:
    ```sql
    UPDATE tickets t
    SET status = t.gateway_target_status, updated_at = NOW()
    FROM events e
    WHERE t.event_id = e.id
      AND t.status = 'pending'
      AND e.status != 'cancelled'
      AND t.gateway_due_at <= NOW()
    ```
    Isso garante atomicidade, sobrevivência a reinícios e blindagem nativa contra sobrescrita de eventos cancelados (**R08**, **R11**).
- **Rótulos na Interface (`R09`):**
  - Mapeamento canônico: `pending -> pendente`, `confirmed -> confirmado`, `declined -> recusado`, `cancelled -> cancelado`, `refunded -> estornado`.

## 2. Rotas Expostas

- `GET /events/:id` e `GET /`: exibem `Ingressos esgotados` no lugar do botão/formulário de compra quando `availableSeats === 0` (**R07**).
- `POST /events/:id/purchase`: exige participante autenticado (`requireParticipant`), valida cartão de 16 dígitos, cria ingresso `pending` e redireciona para `/my-tickets` (ou exibe `Ingressos esgotados` se esgotar na tentativa).
- `GET /my-tickets` (*"Meus ingressos"*): lista todos os ingressos de `request.user.id` exibindo nome do evento, rótulo do status em português e código único (**R09**).
