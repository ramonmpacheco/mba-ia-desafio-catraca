# Spec Técnica — F02: Gestão de Eventos e Vitrine Pública (`events-catalog`)

## 1. Escopo e Decisões Técnicas

- **Modelo de Dados (`events`):**
  - `id TEXT PRIMARY KEY` (formato `evt_<nanoid/hex>`)
  - `organizer_id TEXT NOT NULL REFERENCES users(id)`
  - `name TEXT NOT NULL`
  - `starts_at TIMESTAMPTZ NOT NULL`
  - `location TEXT NOT NULL`
  - `capacity INTEGER NOT NULL CHECK (capacity >= 1)`
  - `price_cents INTEGER NOT NULL CHECK (price_cents > 0)`
  - `status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'cancelled')) DEFAULT 'draft'`
  - `cancelled_at TIMESTAMPTZ NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Regras de Domínio (`src/features/events/service.ts`):**
  - **R01:** Valida nome e local não vazios, `capacity` inteiro `>= 1`, preço convertido para centavos `> 0` (aceitando formato `100`, `100.00` ou `100,00`) e `starts_at > NOW()` tanto na criação quanto na edição.
  - **R02:** Evento sempre nasce com `status = 'draft'`. A transição `draft -> published` ocorre via ação explícita de publicação (`POST /organizer/events/:id/publish`). Vitrine pública (`GET /` e `GET /events/:id`) lista/exibe apenas eventos `status = 'published'`.
  - **R03 & R05:** Função central `getEventSeatMetrics(eventId)` calcula `occupiedSeats` somando ingressos `status IN ('pending', 'confirmed')` (retornando `0` enquanto não há ingressos, e integrando nativamente com `tickets` em `F03`) e `availableSeats = status === 'cancelled' ? 0 : Math.max(0, capacity - occupiedSeats)`. Na edição, se `newCapacity < occupiedSeats`, rejeita com erro claro (`400`/`422`). Eventos `cancelled` não podem ser editados nem republicados.
  - **R04 & R13:**
    - `GET /organizer`: lista somente eventos onde `organizer_id = request.user.id`.
    - `GET /organizer/events/:id`, `POST /organizer/events/:id/edit`, `POST /organizer/events/:id/publish`: consultam `WHERE id = $1 AND organizer_id = $2`. Se o evento pertencer a outro organizador (ex.: Organizador B acessando evento de A), responde `403`/`404` renderizando página genérica de acesso negado/não encontrado **sem exibir nome, valores, métricas ou ingressos do evento**.

## 2. Rotas Expostas

- **Públicas (Vitrine):**
  - `GET /`: vitrine listando eventos `published` com nome, data/hora, local, preço formatado em BRL (`R$ 100,00`) e vagas disponíveis (ou `Ingressos esgotados` quando `availableSeats === 0`).
  - `GET /events/:id`: página de detalhes do evento publicado na vitrine (com slot para formulário de compra de `F03`).
- **Área do Organizador (protegida por `requireOrganizer`):**
  - `GET /organizer`: lista dos eventos do próprio organizador + link para criar novo evento.
  - `GET /organizer/events/new` e `POST /organizer/events`: criação de evento em rascunho.
  - `GET /organizer/events/:id`: página única de gestão do evento (**R04**) com formulário de edição, botão de publicação (quando `draft`) e seções preparadas para Painel, Check-in e Cancelamento (`F05`).
  - `POST /organizer/events/:id/edit`: atualização de nome, data/hora, local, lotação e preço.
  - `POST /organizer/events/:id/publish`: publicação do evento em rascunho.
