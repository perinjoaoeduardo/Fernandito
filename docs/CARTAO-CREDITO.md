# Cartão de crédito no site (Mercado Pago)

Status: **pronto pra testar no preview**. No site oficial continua **só Pix** até
alguém ligar a chave `CARTAO_CREDITO=1` em Production.

---

## 1. Como fica pro cliente

1. Checkout igual até o frete (contato → entrega → frete + 18 anos).
2. Último passo vira **"Como tu quer pagar?"** com duas opções:
   - **Pix**: aprovação na hora (já vem marcado). "Gerar Pix" → tela do QR de sempre.
   - **Cartão de crédito**: à vista ou em até 3x (configurável).
3. No cartão, o formulário é **do próprio Mercado Pago dentro da nossa página**
   (número, validade, CVV, nome, parcelas). O número do cartão **nunca passa pelo
   site**: o Mercado Pago devolve um "token" de uso único e é só isso que a gente
   recebe.
4. Depois de "Pagar", três saídas:

| Resultado      | O que a pessoa vê                                          | O que o site faz                                                                 |
| -------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Aprovado**   | Tela "Pedido confirmado" (a mesma do Pix) + e-mail         | Igual ao Pix pago: Bling, nota, etiqueta                                         |
| **Em análise** | Tela "Pagamento em análise": atualiza sozinha, pode fechar | Latas ficam separadas; aprova ou cancela sozinho quando o Mercado Pago responder |
| **Recusado**   | Mensagem com o motivo, na hora, no próprio formulário      | Nada cobrado; latas voltam pro estoque; tenta outro cartão ou Pix                |

Motivos de recusa que aparecem em português (src/lib/cartao.ts): limite
insuficiente, CVV errado, validade errada, cartão bloqueado, "teu banco precisa
autorizar", parcelas não aceitas, muitas tentativas, análise de segurança e
recusa genérica.

## 2. O que muda no painel

- Coluna de valor mostra a forma: **"· Pix"** ou **"· Cartão 3x"** / **"Cartão à vista"**.
- Status novo **"Cartão em análise"** (amarelo): ainda não pago, latas separadas,
  não conta no faturado. Quando aprovar, segue o caminho normal (Bling → nota →
  etiqueta).
- Status novo **"Contestação no banco"** / **"Pagamento devolvido"** (vermelho), se
  o dinheiro voltar pro cliente depois de pago, mais um alerta "Precisa de olho".
  O site **não cancela nada sozinho**, porque o pacote pode já ter saído. A gente
  confere no Mercado Pago e responde a contestação lá, com a nota e o rastreio.
- Planilha: coluna de status diz "PAGO · cartão 3x", "em análise · cartão 1x",
  "CONTESTAÇÃO NO BANCO" etc.
- Bling: o pedido entra com a forma de pagamento **Cartão de crédito** (a
  primeira do tipo cartão de crédito no Bling, ou `BLING_FORMA_CARTAO_ID`) e a
  observação "Cartão de crédito Mercado Pago 123 · 3x visa". A nota sai igual.

## 3. O que fazer no Mercado Pago (João)

Tudo no site do Mercado Pago, logado na conta da Fernandito.

### 3.1 Pegar as credenciais de TESTE (pra o preview)

1. Entrar em **mercadopago.com.br/developers** → **Suas integrações** → abrir a
   aplicação que o site já usa (a do Pix).
2. Menu **Credenciais de teste**: copiar a **Public Key** (`TEST-…`) e o
   **Access Token** (`TEST-…`).
3. **Não mandar no chat.** Colar direto na Vercel (passo 4).

### 3.2 Decidir prazo e parcelamento (antes de ir pro ar)

No app/site do Mercado Pago: **Seu negócio → Custos** (ou "Taxas e
parcelamento"):

- **Prazo de recebimento do cartão**: na hora (taxa maior, ~4,98%), 14 dias
  (~4,49%) ou 30 dias (~3,99%). Conferir os números lá, que mudam.
- **Parcelamento**: deixar "juros por conta do comprador" (sem custo pra gente).
  "Sem juros" sai do nosso bolso.
- O site oferece até `CARTAO_PARCELAS_MAX` parcelas (padrão **3**).
- **Taxa repassada pro cliente** (decidido em 14/12): `CARTAO_TAXA_PCT` = a taxa
  do Mercado Pago no cartão (ex.: `4.98` pra "dinheiro na hora"). O preço no
  cartão vira `preço do Pix ÷ (1 − taxa)`: R$ 100 → R$ 105,25. Assim, depois que
  o Mercado Pago tira a taxa, sobra o mesmo que no Pix. O checkout mostra os dois
  valores, o resumo ganha a linha "Taxa do cartão" e no Bling ela entra como
  "outras despesas" (produtos ficam com o preço de tabela). Vazia ou 0 = sem
  acréscimo. Diferenciar preço por forma de pagamento é permitido (Lei
  13.455/2017), desde que fique claro antes de pagar.

### 3.3 Credenciais de PRODUÇÃO (só no dia de ligar)

1. Mesma aplicação → **Credenciais de produção** → **Public Key** (`APP_USR-…`).
   O Access Token de produção já está na Vercel (é o do Pix).
2. Webhook: **nada a mudar**. O mesmo aviso de "Pagamentos" do Pix já cobre o
   cartão (aprovação depois da análise, recusa, devolução, contestação).

## 4. Testar no preview (passo a passo)

O código está na branch **`claude/cartao-credito`**. A Vercel cria sozinha um
endereço de preview pra ela (Vercel → projeto → **Deployments** → o deploy
dessa branch → "Visit"). Ele não mexe no site oficial.

**Teste A: sem configurar nada no Mercado Pago (formulário simulado)**

1. Vercel → **Settings → Environment Variables** → adicionar, marcando **só
   Preview** e, em "Git branch", só `claude/cartao-credito`:
   - `CARTAO_CREDITO` = `1`
   - `CARTAO_PARCELAS_MAX` = `3`
2. Redeploy do preview (Deployments → ⋯ → Redeploy).
3. No preview: comprar → no pagamento escolher **Cartão** → aparece um
   **cartão de teste** com botões de resultado (Aprovado, Em análise, Recusado
   sem limite, CVV errado, outro motivo). Nada é cobrado.

**Teste B: com o formulário de verdade do Mercado Pago (cartões de teste)**

1. Além das duas acima, só no Preview e na branch `claude/cartao-credito`:
   - `MERCADOPAGO_PUBLIC_KEY` = Public Key de teste (`TEST-…`)
   - `MERCADOPAGO_ACCESS_TOKEN` = Access Token de teste (`TEST-…`)
2. Redeploy. O Pix nesse preview continua simulado (o Pix de teste do Mercado
   Pago não funciona), e o cartão usa o formulário real.
3. Cartões de teste do Mercado Pago (ver a lista completa no site deles, em
   "Cartões de teste"). O **nome do titular** decide o resultado:
   - `APRO` = aprovado · `CONT` = em análise · `FUND` = sem limite ·
     `SECU` = CVV inválido · `OTHE` = recusado
   - CPF do titular: `12345678909`. Validade: qualquer data futura. CVV: `123`.
4. Pedido pago com credencial de teste **nunca** vai pro Bling, não gera nota
   nem e-mail e aparece no painel como "Pedido de teste (cartão simulado)".

**O que conferir no teste**

- [ ] Celular e computador: escolha Pix × Cartão, formulário, parcelas.
- [ ] Aprovado → tela de confirmado; painel mostra "Cartão 3x".
- [ ] Em análise → tela de análise; botão "Teste: simular aprovação" → vira
      confirmado.
- [ ] Recusado → mensagem com o motivo, dá pra tentar de novo na mesma tela.
- [ ] Pix continua funcionando igual.

## 5. Ligar no site oficial (checklist)

- [ ] Testes do passo 4 ok.
- [ ] Prazo de recebimento e parcelamento decididos no Mercado Pago.
- [ ] Bling tem uma forma de pagamento **Cartão de crédito** (Cadastros → Formas
      de pagamento). Se tiver mais de uma, pôr o id em `BLING_FORMA_CARTAO_ID`.
- [ ] Vercel, **Production**: `CARTAO_CREDITO=1`, `CARTAO_PARCELAS_MAX=3`,
      `MERCADOPAGO_PUBLIC_KEY=APP_USR-…` (produção).
- [ ] Juntar a branch `claude/cartao-credito` na principal e publicar.
- [ ] Uma compra real pequena no cartão, conferir painel, Bling, nota e etiqueta.
- [ ] Pra desligar a qualquer momento: apagar `CARTAO_CREDITO` em Production
      e fazer Redeploy (volta a ser só Pix).

Trava de segurança: em produção o cartão só aparece se tiver a chave pública
**e** o token de produção (`APP_USR-…`). Faltou um dos dois, o checkout segue só
com Pix.

## 6. Custos e riscos (resumo)

- Taxa: ~4 a 5% por venda no cartão contra ~1% no Pix. Num pedido de R$ 120,
  dá ~R$ 5 contra ~R$ 1,20.
- **Contestação (chargeback)**: a pessoa diz no banco que "não reconhece" e o
  dinheiro volta. Com nota fiscal + rastreio + entrega confirmada, dá pra
  contestar no Mercado Pago. O painel avisa quando acontecer.
- **Robô testando cartão roubado**: o site limita a 6 tentativas de cartão por
  10 minutos por pessoa, e o antifraude do Mercado Pago barra o resto (por isso
  existe o "em análise").
- **3-D Secure** (aquela confirmação no app do banco): ainda não ligado. Dá pra
  ligar depois se as contestações aparecerem.

## 7. Onde está no código

| Parte                                                     | Arquivo                                                        |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| Regras, textos de recusa, resumo "Visa •••• 4242 · 3x"    | `src/lib/cartao.ts`                                            |
| Chave liga/desliga e cobrança no Mercado Pago             | `src/lib/mercadopago.ts` (`cartaoConfig`, `createCardPayment`) |
| Pedido + cobrança, análise, recusa, devolução/contestação | `src/lib/store/checkout.ts` (`createCardOrder`, `syncPayment`) |
| Rota do checkout                                          | `src/app/api/checkout/cartao/route.ts`                         |
| Formulário (Brick do Mercado Pago ou simulado)            | `src/components/checkout/CartaoForm.tsx`                       |
| Tela "em análise / não aprovado"                          | `src/components/checkout/CartaoStatus.tsx`                     |
| Escolha Pix × Cartão                                      | `src/components/checkout/CheckoutClient.tsx`                   |
| Forma de pagamento no Bling                               | `src/lib/bling/orders.ts` (`cardPaymentMethodId`)              |
| Painel                                                    | `src/app/painel/page.tsx` (`forma`, `status`)                  |
