# Contrato de Avaliação — F01: Identidade, Sessão e Controle de Acesso (`auth-access`)

## 1. Pré-requisitos de Ambiente

- Stack iniciada com `./scripts/up.sh` respondendo em `http://localhost:3000`.
- Credenciais da seed disponíveis (`org.a@catraca.local` / `OrgA@123`, `org.b@catraca.local` / `OrgB@123`, `participante@catraca.local` / `Part@123`) e `KEY=catraca_partner_secret_key_2026`.

## 2. Itens Verificáveis

| Item | Descrição Verificável | Método / Evidência Esperada |
| :--- | :--- | :--- |
| **CT-F01-01** | Reexecutar a seed (`./scripts/up.sh` ou runner de seed duas vezes seguidas) conclui com código `0` e mantém login funcional para Organizador A, Organizador B e Participante da seed. | Saída do comando + HTTP `302`/`200` no login das 3 contas. |
| **CT-F01-02** | Cadastro de novo participante via `POST /signup` cria conta com papel `participant` (mesmo se tentar enviar `role=organizer`), autentica sessão por cookie e permite logout via `POST /logout`. | Respostas HTTP + inspeção do cabeçalho `Set-Cookie` e estado autenticado. |
| **CT-F01-03** | Visitante sem sessão e Participante autenticado que acessam `GET /organizer` recebem bloqueio (`401`/`403`) sem visualizar conteúdo exclusivo de organizador, enquanto Organizador A autenticado recebe `200`. | Respostas HTTP `403` para visitante/participante e `200` para organizador (**R13**). |
| **CT-F01-04** | Requisição a rota protegida sob `/api/partner/*` sem `X-Api-Key` ou com `X-Api-Key: errada` retorna HTTP `401` e corpo JSON exato `{"error":"unauthorized"}`. | Saída `curl -i` com status `401` e payload JSON. |
| **CT-F01-05** | O comando `./scripts/gates.sh` executa typecheck e testes automatizados de `F01` com saída `0`. | Saída completa de `./scripts/gates.sh`. |

## 3. Mapeamento PRD -> Contrato

| Critério PRD | Itens do Contrato |
| :--- | :--- |
| `AC-F01-01` | `CT-F01-01`, `CT-F01-05` |
| `AC-F01-02` | `CT-F01-02`, `CT-F01-05` |
| `AC-F01-03` *(R13)* | `CT-F01-03`, `CT-F01-05` |
| `AC-F01-04` | `CT-F01-04`, `CT-F01-05` |
