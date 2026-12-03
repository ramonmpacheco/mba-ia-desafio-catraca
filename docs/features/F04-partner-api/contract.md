# Contrato de Avaliação — F04: API de Parceiros (`partner-api`)

## 1. Pré-requisitos de Ambiente

- Aplicação iniciada em `http://localhost:3000` com `KEY=catraca_partner_secret_key_2026`.
- `F01`, `F02` e `F03` integradas na base da branch.

## 2. Itens Verificáveis

| Item | Descrição Verificável | Método / Evidência Esperada |
| :--- | :--- | :--- |
| **CT-F04-01** | Sem `X-Api-Key` e com `X-Api-Key` incorreta, todas as 3 rotas (`GET /events`, `POST /events/:id/purchases`, `GET /tickets/:id`) retornam HTTP `401` com `{"error":"unauthorized"}` (**CF-04**). | Saída `curl` nas 3 rotas sem chave e com chave inválida. |
| **CT-F04-02** | Evento em rascunho não aparece em `GET /api/partner/events` e responde `404 {"error":"event_not_available"}` na compra; após publicação, aparece com `id`, `name`, `startsAt`, `priceCents` e `availableSeats` exatos (**R02**, **R05**, **CF-05**). | Saídas `curl` antes e depois de publicar evento. |
| **CT-F04-03** | Precedência de erros e contrato de compra/consulta: `cardNumber: "123"` retorna `422 {"error":"invalid_request"}` (mesmo para `eventId` inexistente); `ticketId` inexistente retorna `404 {"error":"ticket_not_found"}`; compra válida retorna `202 {"ticketId","code","status":"pending"}` e `GET /api/partner/tickets/:ticketId` retorna `200` com `checkedIn` booleano e `status` atualizado após resposta do gateway (**R06**, **R08**, **R09**, **CF-06**). | Saídas `curl` com status codes e payloads JSON. |
| **CT-F04-04** | Em **duas rodadas** contra dois eventos novos distintos (`E4` e `E5`, ambos com lotação `5`), uma rajada de `30` requisições simultâneas (`xargs -P 30`) a `POST /api/partner/events/:id/purchases` resulta em exatamente `5` respostas `202` e `25` respostas `409` em cada rodada (**R07**). | Saída do comando `seq 30 | xargs -P 30 ... | sort | uniq -c` nas duas rodadas + testes em `./scripts/gates.sh`. |

## 3. Mapeamento PRD -> Contrato

| Critério PRD | Itens do Contrato |
| :--- | :--- |
| `AC-F04-01` *(R02, R05)* | `CT-F04-02` |
| `AC-F04-02` *(R06, R07)* | `CT-F04-02`, `CT-F04-03` |
| `AC-F04-03` *(R07)* | `CT-F04-04` |
| `AC-F04-04` *(R08, R09)* | `CT-F04-03` |
| `CF-04` *(F01 -> F04)* | `CT-F04-01` |
| `CF-05` *(F02 -> F04)* | `CT-F04-02` |
| `CF-06` *(F03 -> F04)* | `CT-F04-03`, `CT-F04-04` |
