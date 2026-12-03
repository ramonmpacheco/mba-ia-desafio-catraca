# Contrato de Avaliação — F05: Operação do Evento: Check-in, Cancelamento e Painel (`event-operations`)

## 1. Pré-requisitos de Ambiente

- Aplicação rodando via `./scripts/up.sh` em `http://localhost:3000`.
- `F01`, `F02` e `F03` integradas.

## 2. Itens Verificáveis

| Item | Descrição Verificável | Método / Evidência Esperada |
| :--- | :--- | :--- |
| **CT-F05-01** | No check-in de um evento publicado: código confirmado inédito exibe `Entrada liberada` e incrementa `Check-ins` para `1`; repetir o mesmo código exibe `Ingresso já utilizado`; código recusado/pendente exibe `Ingresso não confirmado`; código inexistente (`ZZZZZZZZ`) ou pertencente a evento de outro organizador exibe `Ingresso inválido para este evento` (**R10**, **CF-07**, **CF-10**). | Respostas HTML de `/organizer/events/:id` após cada check-in. |
| **CT-F05-02** | Painel calcula `Confirmados`, `Pendentes`, `Check-ins`, `Vagas disponíveis`, `Receita` e `Estornados` somando vendas `web` e `partner`, e preserva o preço vigente de cada compra quando o preço do evento sobe (ex.: 2 compras a R$ 100,00 + 1 compra a R$ 150,00 = `R$ 350,00`) (**R03**, **R05**, **R12**, **CF-09**, **CF-10**). | HTML do painel em `/organizer/events/:id` + testes automatizados. |
| **CT-F05-03** | Ao cancelar um evento publicado que possui 1 ingresso `confirmed` e 1 ingresso `pending` de cartão lento (`0003`): o evento sai da vitrine, não permite mais edição, em até 10s os ingressos ficam `refunded` e `cancelled`, o painel exibe `Confirmados 0`, `Pendentes 0`, `Check-ins 0`, `Vagas disponíveis 0`, `Receita R$ 0,00` e `Estornados 1`, o check-in acusa `Evento cancelado`, e passados 45s da compra lenta o ingresso continua `cancelled` (**R11**, **R12**, **CF-08**, **CF-09**). | HTML/estado antes e após 45s + saída de testes. |
| **CT-F05-04** | Organizador B, Participante e Visitante não conseguem visualizar o painel nem acionar check-in ou cancelamento de evento do Organizador A (**R13**, **CF-07**). | Respostas HTTP `403`/`404` nas rotas operacionais. |

## 3. Mapeamento PRD -> Contrato

| Critério PRD | Itens do Contrato |
| :--- | :--- |
| `AC-F05-01` *(R10)* | `CT-F05-01` |
| `AC-F05-02` *(R11)* | `CT-F05-03` |
| `AC-F05-03` *(R11)* | `CT-F05-03` |
| `AC-F05-04` *(R03, R05, R12)* | `CT-F05-02`, `CT-F05-03` |
| `CF-07` *(F01 -> F05)* | `CT-F05-01`, `CT-F05-04` |
| `CF-08` *(F02 -> F05)* | `CT-F05-03` |
| `CF-09` *(F03 -> F05)* | `CT-F05-02`, `CT-F05-03` |
| `CF-10` *(F04 <-> F05)* | `CT-F05-01`, `CT-F05-02`, `CT-F05-03` |
