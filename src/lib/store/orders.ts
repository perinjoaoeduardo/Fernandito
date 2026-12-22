import "server-only";
import { randomBytes } from "node:crypto";
import type { Address, Customer } from "@/lib/order";
import type { ShippingOption } from "@/lib/shipping";
import { kvEval, kvMGet, kvMGetChanged, kvSAdd, kvSet, kvSetNX } from "@/lib/store/kv";

/**
 * Pedido salvo no servidor (Redis, chave `order:<id>`). Nasce "pending"
 * antes do Pix ser gerado; o webhook (ou a checagem do status) passa pra
 * "paid". Dinheiro em centavos.
 */

/** `manual`: Mercado Pago fora, pessoa paga na chave Pix da conta e a
 * Fernandito confirma à mão no painel. */
export type OrderStatus = "pending" | "paid" | "expired" | "cancelled" | "manual";

export type StoredOrderItem = {
  sku: string;
  name: string;
  qty: number;
  unitPriceCents: number;
};

export type StoredOrder = {
  id: string;
  status: OrderStatus;
  items: StoredOrderItem[];
  customer: Customer;
  address: Address;
  shipping: ShippingOption;
  subtotalCents: number;
  totalCents: number;
  ageConfirmed: true;
  ageConfirmedAt: string;
  marketingOptIn: boolean;
  /** Recado que a pessoa deixou no checkout (presente, cartinha…). */
  note?: string;
  /** Envio fora do site (bonificação / venda manual): ver src/lib/store/avulsos.ts. */
  origem?: "bonificacao" | "manual";
  /** Fora do site: link e número da nota fiscal (DANFE) lida do Bling. */
  nfLink?: string | null;
  nfNumero?: string | null;
  /** Fora do site: nota ainda sem autorização. */
  nfPendente?: boolean;
  /** Versões dos Termos e da Política aceitas (frontmatter dos .md). */
  termsVersion?: string;
  privacyVersion?: string;
  mpPaymentId: string | null;
  pix: {
    qrCode: string;
    /** PNG em base64 (sem o prefixo data:). Vazio no modo simulado. */
    qrCodeBase64: string;
    expiresAt: string;
  } | null;
  /** Cupom de frete grátis usado (src/lib/cupom.ts): o frete do pedido é 0. */
  cupom?: string;
  /** Quanto o frete custaria sem o cupom (o que a Fernandito banca). */
  freteDescontoCents?: number;
  /** Comprado pelo link especial (lote separado, src/lib/especial.ts). */
  especial?: boolean;
  /** Pago (ou a pagar) direto na chave Pix da conta — plano B. */
  manualPix?: boolean;
  /** Pago com cartão de crédito (sem isso: Pix). Ver src/lib/cartao.ts. */
  card?: CardInfo;
  /**
   * Dinheiro voltou pro cliente DEPOIS de pago (Pix ou cartão): devolução
   * feita no Mercado Pago (`refunded`) ou contestação no banco
   * (`charged_back`). Só marca e avisa; o pacote pode já ter saído.
   */
  estorno?: { tipo: "refunded" | "charged_back"; at: string };
  /** Pedido de teste desfeito (`/api/loja/confirmar&acao=estornar`). */
  refundedAt?: string;
  /** `true` = Pix simulado (sem Mercado Pago, só fora de produção). */
  simulated: boolean;
  createdAt: string;
  paidAt: string | null;
  /** Última vez que o status foi conferido direto no Mercado Pago. */
  mpCheckedAt: string | null;
  /** Pedido de venda criado no Bling depois de pago (Prompt Loja #3). */
  bling?: {
    orderId: number | null;
    number: number | null;
    syncedAt: string | null;
    /** Último erro ao enviar (fica na fila e tenta de novo). */
    error: string | null;
  };
};

/**
 * Pagamento com cartão (Mercado Pago). `status` é o do Mercado Pago:
 * approved (aprovado), in_process/pending (em análise), rejected (recusado),
 * refunded (devolvido), charged_back (contestação do cliente no banco).
 */
export type CardInfo = {
  status: string;
  /** Motivo do Mercado Pago (ex.: cc_rejected_insufficient_amount). */
  statusDetail: string;
  installments: number;
  /** Bandeira (visa, master, elo…). */
  brand: string | null;
  lastFour: string | null;
  /** Acréscimo do cartão (taxa repassada), já somado no `totalCents`. */
  acrescimoCents?: number;
};

// Pedido fica guardado 1 ano (o pago vai pro Bling no Prompt #3).
const ORDER_TTL = 60 * 60 * 24 * 365;

/** Id curto e impossível de adivinhar (a página do pedido abre só com ele). */
export function newOrderId() {
  // Sem "-" e "_": "--" no código era barrado pelo firewall do Melhor Envio
  // (a etiqueta não saía). Só letras e números, mesmo tamanho (12).
  for (;;) {
    const id = randomBytes(18).toString("base64url").replace(/[-_]/g, "").slice(0, 12);
    if (id.length === 12) return id;
  }
}

export async function getOrder(id: string): Promise<StoredOrder | null> {
  if (!/^[\w-]{6,40}$/.test(id)) return null;
  const [raw, paidAt] = await kvMGet(`order:${id}`, `paid:${id}`);
  if (!raw) return null;
  const order = JSON.parse(raw) as StoredOrder;
  // A marca `paid:<id>` manda: se alguém regravou o pedido com um status
  // velho (duas requisições ao mesmo tempo), ele continua pago.
  if (paidAt && order.status !== "paid") {
    order.status = "paid";
    order.paidAt = paidAt;
  }
  return order;
}

/** Vários pedidos de uma vez (uma ida ao banco a cada 100), pro painel. Vem sem
 * a imagem do QR do Pix: só pra mostrar, nunca regravar um pedido daqui. */
export async function getOrders(ids: string[]): Promise<(StoredOrder | null)[]> {
  const valid = ids.map((id) => (/^[\w-]{6,40}$/.test(id) ? id : null));
  const out: (StoredOrder | null)[] = valid.map(() => null);
  const CHUNK = 100;
  for (let from = 0; from < valid.length; from += CHUNK) {
    const part = valid.slice(from, from + CHUNK);
    const keys = part.flatMap((id) => (id ? [`order:${id}`, `paid:${id}`] : ["x:-", "x:-"]));
    const values = await kvMGetChanged(...keys);
    part.forEach((id, i) => {
      const raw = values[i * 2];
      if (!id || !raw) return;
      const order = JSON.parse(raw) as StoredOrder;
      const paidAt = values[i * 2 + 1];
      if (paidAt && order.status !== "paid") {
        order.status = "paid";
        order.paidAt = paidAt;
      }
      out[from + i] = order;
    });
  }
  return out;
}

/**
 * Marca de "pago" separada do pedido, gravada uma vez só e nunca apagada.
 * É ela que garante que um pagamento confirmado não se perde se o pedido
 * for regravado ao mesmo tempo por outra requisição (o polling da tela do
 * Pix e o webhook podem rodar juntos). `true` = foi esta chamada que marcou.
 */
export async function setPaidMarker(id: string, paidAt: string) {
  return kvSetNX(`paid:${id}`, paidAt, ORDER_TTL);
}

export async function saveOrder(order: StoredOrder) {
  // Pago: a imagem do QR não serve pra mais nada e é a maior parte do pedido.
  const stored =
    order.status === "paid" && order.pix?.qrCodeBase64
      ? { ...order, pix: { ...order.pix, qrCodeBase64: "" } }
      : order;
  await kvSet(`order:${order.id}`, JSON.stringify(stored), ORDER_TTL);
}

// Dentro do Redis (atômico e sem baixar o pedido); a validade continua a mesma.
const SLIM_SCRIPT = `
local slimmed = 0
for i = 1, #KEYS, 2 do
  if redis.call("EXISTS", KEYS[i + 1]) == 1 then
    local v = redis.call("GET", KEYS[i])
    if v then
      local novo, n = string.gsub(v, '"qrCodeBase64":"[^"]+"', '"qrCodeBase64":""')
      if n > 0 then
        redis.call("SET", KEYS[i], novo, "KEEPTTL")
        slimmed = slimmed + 1
      end
    end
  end
end
return slimmed`;

/** Tira a imagem do QR dos pedidos já pagos (cron diário). Devolve quantos. */
export async function slimPaidOrders(allIds: string[]) {
  const ids = allIds.filter((id) => /^[\w-]{6,40}$/.test(id));
  let slimmed = 0;
  for (let from = 0; from < ids.length; from += 100) {
    const keys = ids.slice(from, from + 100).flatMap((id) => [`order:${id}`, `paid:${id}`]);
    slimmed += Number((await kvEval(SLIM_SCRIPT, keys, [])) ?? 0);
  }
  return slimmed;
}

/** Só o que a tela do pedido precisa — sem CPF, e-mail ou telefone. */
export function publicOrder(order: StoredOrder) {
  return {
    id: order.id,
    status: order.status,
    items: order.items,
    shipping: order.shipping,
    subtotalCents: order.subtotalCents,
    totalCents: order.totalCents,
    firstName: order.customer.name.split(/\s+/)[0] ?? "",
    address: {
      street: order.address.street,
      number: order.address.number,
      complement: order.address.complement,
      neighborhood: order.address.neighborhood,
      city: order.address.city,
      uf: order.address.uf,
    },
    pix: order.pix,
    card: order.card
      ? {
          status: order.card.status,
          installments: order.card.installments,
          brand: order.card.brand,
          lastFour: order.card.lastFour,
          acrescimoCents: order.card.acrescimoCents ?? 0,
        }
      : null,
    manualPix: order.manualPix ?? false,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
  };
}

export type PublicOrder = ReturnType<typeof publicOrder>;

/**
 * Algo que precisa de olho humano (valor pago diferente, pago depois de
 * expirar…). Fica no Redis (`loja:alertas`) e aparece no diagnóstico da
 * loja (`/api/loja/diagnostico`). Nunca lança.
 */
export async function raiseAlert(orderId: string, problem: string) {
  console.error(`[ALERTA pedido ${orderId}] ${problem}`);
  // Sem e-mail pra equipe (cota do Resend): o alerta aparece no painel.
  try {
    await kvSAdd(
      "loja:alertas",
      JSON.stringify({ at: new Date().toISOString(), orderId, problem }),
    );
  } catch (error) {
    console.error("[alerta] não gravou:", (error as Error).message);
  }
}

/** Pra log: CPF só com os 2 últimos dígitos, e-mail com o começo escondido. */
export function maskCpf(cpf: string) {
  return `***.***.***-${cpf.slice(-2)}`;
}
export function maskEmail(email: string) {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 2)}***@${domain}`;
}
