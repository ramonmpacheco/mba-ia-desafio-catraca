# Contrato de Avaliação — F03: Motor Transacional de Compras, Vitrine e Gateway Simulado (`ticketing-engine`)

## 1. Pré-requisitos de Ambiente

- Aplicação rodando em modo padrão via `./scripts/up.sh` em `http://localhost:3000` (`GATEWAY_DELAY_SCALE=1`).
- Funcionalidades `F01` e `F02` ativas.

## 2. Itens Verificáveis

| Item | Descrição Verificável | Método / Evidência Esperada |
| :--- | :--- | :--- |
| **CT-F03-01** | Participante recém-cadastrado compra ingresso na vitrine com cartão `4000000000000001`: resposta imediata, ingresso aparece em `/my-tickets` como `pendente` com nome do evento e código único, e em até 5s passa a `confirmado`. Cartão inválido (`123`) é rejeitado sem criar ingresso (**R06**, **R08**, **R09**, **CF-02**). | HTML de `/my-tickets` imediato (`pendente`) e após 5s (`confirmado`). |
| **CT-F03-02** | Compra com cartão `4000000000000002` (ou `0004` em janela lenta) ocupa vaga imediatamente enquanto `pendente` e, após recusa do gateway (`recusado`), devolve a vaga disponível ao evento (**R05**, **R08**). | Vagas na vitrine antes, durante `pending` e após `declined`. |
| **CT-F03-03** | Em evento lotado (`availableSeats = 0`), a vitrine exibe exatamente `Ingressos esgotados` e recusa tentativa adicional de compra; além disso, o organizador não consegue reduzir a lotação do evento abaixo das vagas ocupadas (**R03**, **R07**, **CF-03**). | HTML contendo `Ingressos esgotados` + rejeição HTTP na tentativa de compra e na redução de lotação. |
| **CT-F03-04** | Ao alterar o preço do evento após uma compra, o `price_paid_cents` do ingresso anterior permanece intacto e apenas novas compras registram o novo preço (**R03**). | Verificação via teste automatizado / estado persistido. |
| **CT-F03-05** | Sob disparo simultâneo de múltiplas compras concorrentes acima da lotação, o número de ingressos `pending + confirmed` nunca excede `capacity` (**R07**). | Teste de concorrência passando em `./scripts/gates.sh`. |

## 3. Mapeamento PRD -> Contrato

| Critério PRD | Itens do Contrato |
| :--- | :--- |
| `AC-F03-01` *(R06, R09)* | `CT-F03-01` |
| `AC-F03-02` *(R05, R08)* | `CT-F03-01`, `CT-F03-02` |
| `AC-F03-03` *(R07)* | `CT-F03-03`, `CT-F03-05` |
| `AC-F03-04` *(R03)* | `CT-F03-04` |
| `CF-02` *(F01 -> F03)* | `CT-F03-01` |
| `CF-03` *(F02 -> F03)* | `CT-F03-02`, `CT-F03-03` |
