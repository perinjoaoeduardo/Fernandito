import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { IS_PRODUCTION } from "@/lib/store/kv";
import type { CartaoConfig, CartaoPagamento } from "@/lib/cartao";

/**
 * Mercado Pago (Pix) pela API REST — SÓ NO SERVIDOR.
 *
 * - `MERCADOPAGO_ACCESS_TOKEN`: credencial da aplicação. Modo teste = a de
 *   teste (`TEST-…`); produção = a de produção (`APP_USR-…`). Trocar de modo
 *   é só trocar a variável.
 * - `MERCADOPAGO_WEBHOOK_SECRET`: "assinatura secreta" do webhook (painel
 *   do Mercado Pago → Suas integrações → Webhooks).
 *
 * Sem token e FORA de produção: Pix SIMULADO (código fictício, sem QR) pra
 * conseguir ver as telas. Em produção sem token → erro.
 */

// `MERCADOPAGO_API_URL` só pra teste local (API falsa); em produção, vazio.
const API = process.env.MERCADOPAGO_API_URL?.trim() || "https://api.mercadopago.com";
const TOKEN = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || "";
const WEBHOOK_SECRET = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || "";

export const PIX_EXPIRATION_MINUTES = 30;

/**
 * Qual API do Mercado Pago gera o Pix: `payments` (a atual, /v1/payments) ou
 * `orders` (a nova, /v1/orders — o Mercado Pago vai desligar a de payments).
 * Trocar = mudar `MERCADOPAGO_API=orders` na Vercel (+ redeploy). As duas
 * convivem: pedidos antigos continuam sendo conferidos pela API que os criou
 * (id `ORD…` = orders; número = payments).
 */
export const MP_API = process.env.MERCADOPAGO_API?.trim() === "orders" ? "orders" : "payments";

/** Sem token fora de produção → simula. */
export const MP_SIMULATED = !TOKEN && !IS_PRODUCTION;

/**
 * Pode "simular pagamento" (botão de teste na tela do Pix)? Só fora de
 * produção e só com Pix simulado ou credencial de TESTE — nunca com
 * credencial de produção, nem no site no ar.
 */
export const CAN_SIMULATE_PAYMENT = !IS_PRODUCTION && (MP_SIMULATED || TOKEN.startsWith("TEST-"));

/**
 * Pix simulado com credencial de TESTE fora de produção: o Pix do modo teste
 * do Mercado Pago dá "500 internal_error" (ver LANCAMENTO.md). Assim o preview
 * pode ter a credencial de teste (pro cartão) sem quebrar o Pix.
 */
const PIX_SIMULATED = MP_SIMULATED || (!IS_PRODUCTION && TOKEN.startsWith("TEST-"));

/**
 * Cartão de crédito no checkout (docs/CARTAO-CREDITO.md):
 * - `CARTAO_CREDITO=1` liga (desligado = checkout só com Pix, como sempre).
 * - `MERCADOPAGO_PUBLIC_KEY`: chave pública (a do mesmo modo do token:
 *   TEST-… com TEST-…, APP_USR-… com APP_USR-…). Sem ela, fora de produção,
 *   aparece um formulário de teste simulado.
 * - `CARTAO_PARCELAS_MAX`: até quantas parcelas (padrão 3).
 * - `CARTAO_TAXA_PCT`: taxa do Mercado Pago no cartão, em % (ex.: 4.98),
 *   repassada pro cliente como acréscimo. Vazia ou 0 = sem acréscimo.
 */
export function cartaoConfig(): CartaoConfig {
  const publicKey = process.env.MERCADOPAGO_PUBLIC_KEY?.trim() || "";
  // Fora do site oficial (preview/local) o cartão já vem ligado, com o
  // formulário de teste (sem chave pública: nada é cobrado), taxa 4,98% e
  // até 6x, sem precisar de variável. `CARTAO_CREDITO=0` desliga no teste.
  const env = process.env.CARTAO_CREDITO?.trim();
  const ligado = env === "1" || (!IS_PRODUCTION && env !== "0");
  // Produção: só com chave pública e token de produção (nunca o simulado).
  const pronto = IS_PRODUCTION ? Boolean(publicKey && TOKEN.startsWith("APP_USR-")) : true;
  return {
    // 14/12: decidido deixar o cartão SÓ no teste (preview). No site oficial
    // fica desligado mesmo com CARTAO_CREDITO=1; pra ligar, tirar o
    // `!IS_PRODUCTION` daqui (ver docs/CARTAO-CREDITO.md).
    ativo: ligado && pronto && !IS_PRODUCTION,
    publicKey,
    maxParcelas: Math.min(
      12,
      Math.max(1, Number(process.env.CARTAO_PARCELAS_MAX) || (IS_PRODUCTION ? 3 : 6)),
    ),
    // Aceita "4,98" ou "4.98"; fora de 0–20% vira 0 (erro de digitação não
    // pode virar um acréscimo absurdo).
    taxaPct: (() => {
      const raw = (process.env.CARTAO_TAXA_PCT ?? (IS_PRODUCTION ? "" : "4.98")).trim();
      const n = Number(raw.replace("%", "").replace(",", ".").trim());
      if (n > 0 && n <= 20) return n;
      if (raw && raw !== "0")
        console.warn(
          `[cartão] CARTAO_TAXA_PCT="${raw}" inválida (use ex.: 4.98): cartão SEM acréscimo`,
        );
      return 0;
    })(),
  };
}

/** Resultado de uma cobrança no cartão. */
export type CardPayment = {
  id: string;
  status: string;
  statusDetail: string;
  installments: number;
  brand: string | null;
  lastFour: string | null;
  simulated: boolean;
};

/**
 * Cobra no cartão (POST /v1/payments com o token do formulário). Mesma
 * `idempotencyKey` = mesma cobrança: reenvio nunca cobra 2 vezes.
 * Sem token fora de produção: SIMULADO pelo "token" do formulário de teste
 * (sim-APRO aprova, sim-CONT fica em análise, sim-FUND sem limite, outros
 * recusam) — mesmas palavras dos cartões de teste do Mercado Pago.
 */
export async function createCardPayment(input: {
  orderId: string;
  amountCents: number;
  email: string;
  name: string;
  cpf: string;
  card: CartaoPagamento;
  idempotencyKey: string;
}): Promise<CardPayment> {
  if (!TOKEN || input.card.token.startsWith("sim-")) {
    // Fora do site oficial e sem chave pública, o formulário é o de teste:
    // aceita o cartão simulado mesmo com o token do Pix configurado.
    const formularioDeTeste = !IS_PRODUCTION && !process.env.MERCADOPAGO_PUBLIC_KEY?.trim();
    if (IS_PRODUCTION || (TOKEN && !formularioDeTeste)) {
      // Token de teste simulado com credencial real configurada: recusa.
      if (TOKEN)
        throw new Error("Cartão de teste simulado não vale com credencial do Mercado Pago");
      throw new PaymentUnavailableError();
    }
    const outcome = input.card.token.slice(4).toUpperCase();
    const [status, statusDetail] =
      outcome === "APRO"
        ? ["approved", "accredited"]
        : outcome === "CONT"
          ? ["in_process", "pending_contingency"]
          : outcome === "FUND"
            ? ["rejected", "cc_rejected_insufficient_amount"]
            : outcome === "SECU"
              ? ["rejected", "cc_rejected_bad_filled_security_code"]
              : ["rejected", "cc_rejected_other_reason"];
    return {
      id: `simc-${input.orderId}`,
      status,
      statusDetail,
      installments: input.card.installments,
      brand: input.card.paymentMethodId || "visa",
      lastFour: "4242",
      simulated: true,
    };
  }

  const [firstName, ...rest] = input.name.trim().split(/\s+/);
  // Sem resposta (tempo esgotado, conexão caiu): a cobrança PODE ter passado.
  const response = await fetch(`${API}/v1/payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": input.idempotencyKey,
      // Impressão digital do aparelho (MercadoPago.js): ajuda a aprovar.
      ...(input.card.deviceId ? { "X-meli-session-id": input.card.deviceId } : {}),
    },
    body: JSON.stringify({
      transaction_amount: input.amountCents / 100,
      token: input.card.token,
      installments: input.card.installments,
      payment_method_id: input.card.paymentMethodId,
      ...(input.card.issuerId ? { issuer_id: Number(input.card.issuerId) } : {}),
      description: `Fernandito — pedido #${input.orderId}`,
      external_reference: input.orderId,
      // Nome que aparece na fatura do cartão.
      statement_descriptor: "FERNANDITO",
      // false: deixa o Mercado Pago pôr em análise em vez de recusar na hora
      // (aprova mais; o pedido espera a resposta).
      binary_mode: false,
      payer: {
        email: input.email,
        first_name: firstName,
        last_name: rest.join(" "),
        identification: { type: "CPF", number: input.cpf },
      },
      additional_info: {
        items: [
          {
            id: input.orderId,
            title: "Fernandito",
            quantity: 1,
            unit_price: input.amountCents / 100,
          },
        ],
      },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(40000),
  }).catch((error: Error) => {
    throw new CardAmbiguousError(`sem resposta do Mercado Pago: ${error.message}`);
  });
  const data = (await response.json().catch(() => null)) as MpPaymentResponse | null;
  if (!data?.id) {
    const detail = `Mercado Pago ${response.status}: ${data?.message ?? "sem detalhes"}`;
    // 5xx ou resposta ilegível: não dá pra saber se cobrou.
    if (response.status >= 500 || !data) throw new CardAmbiguousError(detail);
    throw new Error(detail);
  }
  return {
    id: String(data.id),
    status: data.status ?? "",
    statusDetail: data.status_detail ?? "",
    installments: data.installments ?? input.card.installments,
    brand: data.payment_method_id ?? input.card.paymentMethodId ?? null,
    lastFour: data.card?.last_four_digits ?? null,
    // Credencial de TESTE: pedido de teste (nunca vai pro Bling, sem nota,
    // sem e-mail, fora do faturado), mesmo com o Bling ligado no preview.
    simulated: TOKEN.startsWith("TEST-"),
  };
}

/** Erro na cobrança sem saber se o cartão foi cobrado (conferir depois). */
export class CardAmbiguousError extends Error {}

/**
 * Pagamento de cartão de um pedido, procurado pelo número do pedido
 * (`external_reference`): pra quando a cobrança ficou sem resposta e o
 * pedido não tem o id do pagamento. O mais recente; null = nenhum.
 */
export async function findPaymentByReference(orderId: string) {
  if (!TOKEN) return null;
  const response = await fetch(
    `${API}/v1/payments/search?external_reference=${encodeURIComponent(orderId)}&sort=date_created&criteria=desc`,
    {
      headers: { Authorization: `Bearer ${TOKEN}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) throw new Error(`Mercado Pago ${response.status} ao procurar o pagamento`);
  const data = (await response.json()) as { results?: MpPaymentResponse[] };
  const found = data.results?.find((p) => p.id && p.external_reference === orderId);
  return found?.id ? String(found.id) : null;
}

export class PaymentUnavailableError extends Error {
  constructor() {
    super("Mercado Pago não configurado (MERCADOPAGO_ACCESS_TOKEN)");
  }
}

export type PixPayment = {
  id: string;
  status: string;
  qrCode: string;
  qrCodeBase64: string;
  expiresAt: string;
};

/** Data no formato que o Mercado Pago pede, no fuso de Brasília. */
function toMpDate(date: Date) {
  return new Date(date.getTime() - 3 * 60 * 60 * 1000).toISOString().replace("Z", "-03:00");
}

export async function createPixPayment(input: {
  orderId: string;
  amountCents: number;
  email: string;
  name: string;
  cpf: string;
  idempotencyKey: string;
}): Promise<PixPayment> {
  const expiresAt = new Date(Date.now() + PIX_EXPIRATION_MINUTES * 60 * 1000);

  if (!TOKEN || PIX_SIMULATED) {
    if (!MP_SIMULATED && !PIX_SIMULATED) throw new PaymentUnavailableError();
    return {
      id: `sim-${input.orderId}`,
      status: "pending",
      qrCode: `00020126SIMULADO-FERNANDITO-${input.orderId}-NAO-PAGUE-ESTE-CODIGO`,
      qrCodeBase64: "",
      expiresAt: expiresAt.toISOString(),
    };
  }

  const [firstName, ...rest] = input.name.trim().split(/\s+/);
  if (MP_API === "orders") return createPixOrder(input, expiresAt, firstName, rest.join(" "));
  const response = await fetch(`${API}/v1/payments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      // Mesma chave = mesmo pagamento: um reenvio nunca cobra duas vezes.
      "X-Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      transaction_amount: input.amountCents / 100,
      description: `Fernandito — pedido #${input.orderId}`,
      payment_method_id: "pix",
      external_reference: input.orderId,
      date_of_expiration: toMpDate(expiresAt),
      payer: {
        email: input.email,
        first_name: firstName,
        last_name: rest.join(" "),
        identification: { type: "CPF", number: input.cpf },
      },
    }),
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as MpPaymentResponse | null;
  if (!response.ok || !data?.id) {
    throw new Error(`Mercado Pago ${response.status}: ${data?.message ?? "sem detalhes"}`);
  }
  const tx = data.point_of_interaction?.transaction_data;
  return {
    id: String(data.id),
    status: data.status ?? "pending",
    qrCode: tx?.qr_code ?? "",
    qrCodeBase64: tx?.qr_code_base64 ?? "",
    expiresAt: data.date_of_expiration
      ? new Date(data.date_of_expiration).toISOString()
      : expiresAt.toISOString(),
  };
}

type MpPaymentResponse = {
  id?: number | string;
  status?: string;
  status_detail?: string;
  installments?: number;
  payment_method_id?: string;
  payment_type_id?: string;
  card?: { last_four_digits?: string };
  transaction_amount?: number;
  external_reference?: string;
  date_of_expiration?: string;
  message?: string;
  point_of_interaction?: {
    transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string };
  };
};

// ── API nova: Orders ───────────────────────────────────────────────────────
type MpOrderResponse = {
  id?: string;
  status?: string;
  status_detail?: string;
  external_reference?: string;
  total_amount?: string;
  total_paid_amount?: string;
  message?: string;
  transactions?: {
    payments?: {
      id?: string;
      status?: string;
      amount?: string;
      paid_amount?: string;
      date_of_expiration?: string;
      payment_method?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string };
    }[];
  };
};

async function createPixOrder(
  input: Parameters<typeof createPixPayment>[0],
  expiresAt: Date,
  firstName: string,
  lastName: string,
): Promise<PixPayment> {
  const amount = (input.amountCents / 100).toFixed(2);
  const response = await fetch(`${API}/v1/orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "X-Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      type: "online",
      processing_mode: "automatic",
      external_reference: input.orderId,
      description: `Fernandito — pedido #${input.orderId}`,
      total_amount: amount,
      payer: {
        email: input.email,
        first_name: firstName,
        last_name: lastName,
        identification: { type: "CPF", number: input.cpf },
      },
      transactions: {
        payments: [
          {
            amount,
            payment_method: { id: "pix", type: "bank_transfer" },
            expiration_time: `PT${PIX_EXPIRATION_MINUTES}M`,
          },
        ],
      },
    }),
    cache: "no-store",
  });
  const data = (await response.json().catch(() => null)) as MpOrderResponse | null;
  if (!response.ok || !data?.id)
    throw new Error(`Mercado Pago ${response.status}: ${data?.message ?? "sem detalhes"}`);
  const payment = data.transactions?.payments?.[0];
  return {
    id: data.id,
    status: data.status ?? "action_required",
    qrCode: payment?.payment_method?.qr_code ?? "",
    qrCodeBase64: payment?.payment_method?.qr_code_base64 ?? "",
    expiresAt: payment?.date_of_expiration
      ? new Date(payment.date_of_expiration).toISOString()
      : expiresAt.toISOString(),
  };
}

async function getOrderPayment(orderId: string) {
  const response = await fetch(`${API}/v1/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Mercado Pago ${response.status} ao buscar a order`);
  const data = (await response.json()) as MpOrderResponse;
  // "processed" = pago e creditado. O resto (action_required, expired,
  // canceled…) não conta como pago.
  const paid = data.status === "processed";
  const payment = data.transactions?.payments?.[0];
  return {
    id: String(data.id),
    status: paid ? "approved" : (data.status ?? ""),
    statusDetail: "",
    amount: Number(data.total_paid_amount ?? payment?.paid_amount ?? data.total_amount ?? 0),
    externalReference: data.external_reference ?? "",
  };
}

/** Busca o pagamento direto na API (a fonte da verdade, não o webhook). */
export async function getPayment(paymentId: string) {
  if (!TOKEN) return null;
  // Id da API nova ("ORD…"; o aviso pode chegar em minúsculas).
  if (/^ord/i.test(paymentId)) return getOrderPayment(paymentId.toUpperCase());
  const response = await fetch(`${API}/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Mercado Pago ${response.status} ao buscar pagamento`);
  const data = (await response.json()) as MpPaymentResponse;
  return {
    id: String(data.id),
    status: data.status ?? "",
    statusDetail: data.status_detail ?? "",
    amount: data.transaction_amount ?? 0,
    externalReference: data.external_reference ?? "",
  };
}

/**
 * Valida o `x-signature` do webhook (documentação do Mercado Pago):
 * manifest = `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (partes
 * ausentes saem), HMAC-SHA256 com a assinatura secreta, comparado ao `v1`.
 */
export function verifyWebhookSignature(input: {
  signature: string | null;
  requestId: string | null;
  dataId: string | null;
}) {
  if (!WEBHOOK_SECRET || !input.signature) return false;
  const parts = Object.fromEntries(
    input.signature.split(",").map((part) => {
      const [key, ...value] = part.trim().split("=");
      return [key, value.join("=")];
    }),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;

  const id =
    input.dataId && /^[a-z0-9]+$/i.test(input.dataId) ? input.dataId.toLowerCase() : input.dataId;
  let manifest = "";
  if (id) manifest += `id:${id};`;
  if (input.requestId) manifest += `request-id:${input.requestId};`;
  manifest += `ts:${ts};`;

  const expected = createHmac("sha256", WEBHOOK_SECRET).update(manifest).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(v1, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
