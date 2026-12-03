# Contrato de Avaliação — F02: Gestão de Eventos e Vitrine Pública (`events-catalog`)

## 1. Pré-requisitos de Ambiente

- Aplicação no ar via `./scripts/up.sh` em `http://localhost:3000`.
- Contas da seed (`F01`) carregadas: Organizador A (`org.a@catraca.local`), Organizador B (`org.b@catraca.local`) e Participante (`participante@catraca.local`).

## 2. Itens Verificáveis

| Item | Descrição Verificável | Método / Evidência Esperada |
| :--- | :--- | :--- |
| **CT-F02-01** | Organizador A tenta criar e editar evento com data no passado, lotação `< 1` ou preço `<= 0`: todas as tentativas são rejeitadas sem persistir dados inválidos (**R01**). | Respostas HTTP `400`/`422` com mensagem de validação. |
| **CT-F02-02** | Organizador A cria evento válido `E1` (lotação 2, R$ 100,00, data futura): nasce em rascunho e **não** aparece em `GET /` (vitrine deslogada). Após `POST /organizer/events/:id/publish`, `E1` aparece em `GET /` com preço `R$ 100,00` e `2` vagas disponíveis (**R02**, **R05**). | HTML de `GET /` antes e depois da publicação. |
| **CT-F02-03** | A validação de edição impede reduzir `capacity` abaixo de `occupiedSeats` e aceita aumento de lotação e alteração de preço (**R03**, **R05**). | Teste automatizado / chamada HTTP validando rejeição quando há vagas ocupadas e sucesso ao aumentar lotação. |
| **CT-F02-04** | Cada evento possui URL própria `/organizer/events/:id` (**R04**). Acessando essa URL como Organizador B, como Participante da seed e como Visitante deslogado, nenhum dado do evento de A (nome, preço, lotação) aparece no corpo da resposta; a listagem `/organizer` de B também não lista `E1` (**R13**, **CF-01**). | Respostas HTTP `403`/`404` inspecionadas para B, Participante e Visitante. |
| **CT-F02-05** | `./scripts/gates.sh` passa integralmente com os testes de `F01` e `F02`. | Saída completa de `./scripts/gates.sh` com exit code `0`. |

## 3. Mapeamento PRD -> Contrato

| Critério PRD | Itens do Contrato |
| :--- | :--- |
| `AC-F02-01` *(R01)* | `CT-F02-01`, `CT-F02-05` |
| `AC-F02-02` *(R02)* | `CT-F02-02`, `CT-F02-05` |
| `AC-F02-03` *(R03, R05)* | `CT-F02-03`, `CT-F02-05` |
| `AC-F02-04` *(R04, R13)* | `CT-F02-04`, `CT-F02-05` |
| `CF-01` *(F01 -> F02)* | `CT-F02-04`, `CT-F02-05` |
