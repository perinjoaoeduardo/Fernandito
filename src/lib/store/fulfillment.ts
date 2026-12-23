import "server-only";
import { isLocalShipping } from "@/lib/shipping";
import { getProduct } from "@/lib/catalog";
import { bling } from "@/lib/bling/client";
import {
  addToCart,
  findShipmentByTag,
  generateLabel,
  getShipment,
  trackShipment,
  labelPrintUrl,
  payWithBalance,
} from "@/lib/melhor-envio-label";
import {
  IS_PRODUCTION,
  kvGet,
  kvMGetChanged,
  kvReleaseLock,
  kvSAdd,
  kvSMembers,
  kvSRem,
  kvSet,
  kvSetNX,
} from "@/lib/store/kv";
import { getOrder, raiseAlert, type StoredOrder } from "@/lib/store/orders";
import { isAllowedCarrier, quoteMelhorEnvio } from "@/lib/melhor-envio";

/**
 * Depois do pago, tudo automático (sem mão):
 *
 *   pedido no Bling → NOTA FISCAL gerada e enviada à Sefaz → autorizada
 *   → ETIQUETA no Melhor Envio (carrinho com a chave da nota e a tag do
 *     pedido → paga com o SALDO → gerada) → código de RASTREIO
 *   → postado → entregue (aviso do Melhor Envio ou consulta).
 *
 * Porto Alegre (entrega própria): nota → "saiu pra entrega"; entregue
 * quando o pedido vira "Atendido" no Bling.
 *
 * Cada passo é seguro de repetir: antes de agir, confere o estado real
 * (nota que já existe, envio do Melhor Envio que já tem a tag do pedido,
 * envio que já foi pago/gerado). O estado fica em `fulfill:<id>`, separado
 * do pedido. Quem empurra: o próprio pagamento, as requisições do site
 * (`housekeeping`), o cron diário, o aviso do Melhor Envio e o painel.
 * Erro → fica parado nesse passo, com o motivo no painel, e tenta de novo.
 *
 * Desligar: `FULFILL_NFE=0` (nota) e/ou `FULFILL_LABEL=0` (etiqueta).
 * Preview só roda com `BLING_SYNC_PREVIEW=1` (nunca nota de verdade sem querer).
 */

export type FulfillStage =
  | "invoice" // gerando/enviando a nota
  | "label" // comprando a etiqueta
  | "ready" // etiqueta pronta (com rastreio), falta postar
  | "posted"
  | "delivered"
  | "local" // POA/Caxias: saiu pra entrega própria
  | "local-delivered";

export type Fulfillment = {
  stage: FulfillStage;
  invoice: {
    id: number | null;
    number: string | null;
    key: string | null;
    status: number | null;
    sentAt: string | null;
    danfeUrl: string | null;
  };
  label: {
    meId: string | null;
    status: string | null;
    tracking: string | null;
    trackingUrl: string | null;
    printUrl: string | null;
    savedInBling: boolean;
    /** Marcado "Já postei" no painel antes do Melhor Envio confirmar a postagem. */
    postedByHand?: string;
    /** Datas que o Melhor Envio informou (postagem e entrega). */
    postedAt?: string | null;
    deliveredAt?: string | null;
    /** Última vez que o rastreio foi conferido no Melhor Envio. */
    checkedAt?: string;
    /** Transportadora da etiqueta (pode mudar se a etiqueta foi refeita). */
    carrier?: string | null;
  };
  error: string | null;
  updatedAt: string;
  /**
   * Etiqueta refeita (a transportadora recusou/devolveu o pacote): a nota é a
   * mesma, a etiqueta nova sai por outra transportadora. `avoid` é a que não
   * pode; `previous` guarda as etiquetas antigas (nunca reaproveitadas).
   */
  /** Era entrega própria e foi mandado pelo correio (serviço escolhido na cotação). */
  porCorreio?: { servico: string; at: string };
  /** Era pelo correio e virou entrega em mãos (a etiqueta dele é cancelada à mão no Melhor Envio). */
  emMaos?: {
    meId: string | null;
    carrier: string | null;
    tracking: string | null;
    at: string;
    /** A etiqueta já estava cancelada no Melhor Envio (nada pra cancelar). */
    canceled?: boolean;
  };
  /** Reenvio com outra nota: a que valia antes. */
  notaAnterior?: { number: string | null; at: string };
  reship?: {
    /** Serviço escolhido na cotação do modal (ex.: "me-27"); vale no lugar do automático. */
    servico?: string;
    avoid: string;
    previous: { meId: string; carrier: string | null; tracking: string | null; at: string }[];
  };
};

const QUEUE = "fulfill:queue";
export const CANCELED_MSG =
  'Etiqueta cancelada no Melhor Envio (a transportadora recusou ou devolveu?) — usar "Etiqueta nova"';
const key = (id: string) => `fulfill:${id}`;
const ENABLED = IS_PRODUCTION || process.env.BLING_SYNC_PREVIEW === "1";
const AUTO_NFE = process.env.FULFILL_NFE !== "0";
const AUTO_LABEL = process.env.FULFILL_LABEL !== "0";

// Situações da NF-e no Bling.
const NFE_OK = [5, 6, 7]; // autorizada / emitida DANFE / registrada
const NFE_WAIT = [3, 8, 10]; // aguardando recibo / protocolo / consulta
const NFE_FAIL: Record<number, string> = {
  2: "cancelada",
  4: "rejeitada pela Sefaz",
  9: "denegada",
  11: "bloqueada",
};

function fresh(): Fulfillment {
  return {
    stage: "invoice",
    invoice: { id: null, number: null, key: null, status: null, sentAt: null, danfeUrl: null },
    label: {
      meId: null,
      status: null,
      tracking: null,
      trackingUrl: null,
      printUrl: null,
      savedInBling: false,
    },
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

export async function getFulfillment(orderId: string): Promise<Fulfillment | null> {
  const raw = await kvGet(key(orderId));
  return raw ? (JSON.parse(raw) as Fulfillment) : null;
}

/** Vários envios de uma vez (uma ida ao banco a cada 100), pro painel. */
export async function getFulfillments(orderIds: string[]): Promise<(Fulfillment | null)[]> {
  const out: (Fulfillment | null)[] = [];
  const CHUNK = 100;
  for (let from = 0; from < orderIds.length; from += CHUNK) {
    const values = await kvMGetChanged(...orderIds.slice(from, from + CHUNK).map(key));
    for (const raw of values) out.push(raw ? (JSON.parse(raw) as Fulfillment) : null);
  }
  return out;
}

async function save(orderId: string, f: Fulfillment) {
  f.updatedAt = new Date().toISOString();
  await kvSet(key(orderId), JSON.stringify(f), 60 * 60 * 24 * 400);
}

/** Sem novidade há mais de 2 min (vale conferir de novo). */
export function isStale(f: Fulfillment | null) {
  return !f || Date.now() - new Date(f.updatedAt).getTime() > 2 * 60 * 1000;
}

/** Entra na fila (chamado quando o pedido entra no Bling). */
export async function queueFulfillment(orderId: string) {
  await kvSAdd(QUEUE, orderId);
}

type BlingNfe = {
  id: number;
  numero?: string;
  situacao?: number;
  chaveAcesso?: string;
  linkDanfe?: string;
  linkPDF?: string;
};

async function stepInvoice(order: StoredOrder, f: Fulfillment) {
  const blingId = order.bling!.orderId!;
  if (!f.invoice.id) {
    // Já tem nota (alguém gerou à mão)? Usa ela.
    const sale = await bling<{ data: { notaFiscal?: { id?: number } } }>(
      `/pedidos/vendas/${blingId}`,
    );
    let nfeId = sale.data.notaFiscal?.id || null;
    if (!nfeId) {
      if (!AUTO_NFE) return false;
      const created = await bling<{ data?: { id?: number; idNotaFiscal?: number } }>(
        `/pedidos/vendas/${blingId}/gerar-nfe`,
        { method: "POST" },
      );
      nfeId = created?.data?.id ?? created?.data?.idNotaFiscal ?? null;
      if (!nfeId) {
        const again = await bling<{ data: { notaFiscal?: { id?: number } } }>(
          `/pedidos/vendas/${blingId}`,
        );
        nfeId = again.data.notaFiscal?.id || null;
      }
      if (!nfeId) throw new Error("Bling não devolveu a nota gerada");
      console.info(`[envio ${order.id}] nota gerada no Bling (${nfeId})`);
    }
    f.invoice.id = nfeId;
    await save(order.id, f);
  }

  const nfe = (await bling<{ data: BlingNfe }>(`/nfe/${f.invoice.id}`)).data;
  f.invoice.status = nfe.situacao ?? null;
  f.invoice.number = nfe.numero ?? null;
  f.invoice.danfeUrl = nfe.linkDanfe ?? nfe.linkPDF ?? null;
  const status = nfe.situacao ?? 1;

  if (NFE_OK.includes(status)) {
    f.invoice.key = nfe.chaveAcesso ?? null;
    if (!f.invoice.key) throw new Error("Nota autorizada mas sem chave de acesso");
    f.stage = isLocalShipping(order.shipping.id) ? "local" : "label";
    f.error = null;
    await save(order.id, f);
    console.info(`[envio ${order.id}] nota ${f.invoice.number} AUTORIZADA`);
    // A natureza de venda do site não baixa estoque no Bling: o site baixa.
    // (import tardio: bling/orders já importa este arquivo)
    await import("@/lib/bling/orders").then((m) => m.baixarEstoqueBling(order));
    return true;
  }
  if (NFE_FAIL[status]) {
    const msg = `Nota ${NFE_FAIL[status]} — conferir no Bling (Notas fiscais)`;
    if (f.error !== msg) await raiseAlert(order.id, msg);
    f.error = msg;
    await save(order.id, f);
    return false;
  }
  if (status === 1 && !f.invoice.sentAt && AUTO_NFE) {
    // Pendente: envia pra Sefaz e o Bling manda o PDF/XML da nota por e-mail
    // pro cliente (e-mail da nota = o do pedido; não conta na cota do Resend).
    // Desde 4/11. `BLING_NFE_EMAIL=0` na Vercel volta a não mandar.
    const email = process.env.BLING_NFE_EMAIL === "0" ? "false" : "true";
    await bling(`/nfe/${f.invoice.id}/enviar?enviarEmail=${email}`, { method: "POST" });
    f.invoice.sentAt = new Date().toISOString();
    console.info(`[envio ${order.id}] nota enviada à Sefaz`);
  }
  // Aguardando a Sefaz (ou pendente): confere de novo na próxima volta.
  void NFE_WAIT;
  await save(order.id, f);
  return false;
}

function boxOf(order: StoredOrder) {
  // Uma caixa por pedido: soma os pesos, maior medida de cada lado.
  let weightKg = 0;
  let widthCm = 0;
  let heightCm = 0;
  let lengthCm = 0;
  for (const item of order.items) {
    const s = getProduct(item.sku)?.shipping ?? {
      weightKg: 1.2,
      widthCm: 19,
      heightCm: 6.5,
      lengthCm: 19,
    };
    weightKg += s.weightKg * item.qty;
    widthCm = Math.max(widthCm, s.widthCm);
    lengthCm = Math.max(lengthCm, s.lengthCm);
    heightCm += s.heightCm * item.qty;
  }
  return { weightKg: Math.round(weightKg * 100) / 100, widthCm, heightCm, lengthCm };
}

async function stepLabel(order: StoredOrder, f: Fulfillment) {
  if (!AUTO_LABEL) return false;
  // 1. Envio dessa compra: o que já guardamos, ou um que já tenha a tag do
  //    pedido no Melhor Envio (nunca cria um segundo).
  if (!f.label.meId) {
    const existing = await findShipmentByTag(order.id, [
      ...(f.reship?.previous.map((p) => p.meId) ?? []),
      ...(f.emMaos?.meId ? [f.emMaos.meId] : []),
    ]);
    if (existing) {
      f.label.meId = existing.id;
    } else {
      f.label.meId = await addToCart({
        orderId: order.id,
        shippingId: f.reship?.servico ?? f.porCorreio?.servico ?? order.shipping.id,
        invoiceKey: f.invoice.key!,
        to: {
          name: order.customer.name,
          phone: order.customer.phone,
          email: order.customer.email,
          cpf: order.customer.cpf,
          street: order.address.street,
          number: order.address.number,
          complement: order.address.complement,
          district: order.address.neighborhood,
          city: order.address.city,
          uf: order.address.uf,
          cep: order.address.cep,
        },
        items: order.items.map((i) => ({ name: i.name, qty: i.qty, unitCents: i.unitPriceCents })),
        totalProductsCents: order.subtotalCents,
        box: boxOf(order),
        // Escolhido na cotação: vale o escolhido. Sem escolha: evita as que já falharam.
        avoidCarrier: f.reship && !f.reship.servico ? new RegExp(f.reship.avoid, "i") : undefined,
      });
      console.info(`[envio ${order.id}] etiqueta no carrinho do Melhor Envio (${f.label.meId})`);
    }
    await save(order.id, f); // guarda ANTES de pagar
  }

  // 2. Paga e gera conforme o estado real lá (repetir não paga 2x).
  let shipment = await getShipment(f.label.meId);
  if (shipment.status === "pending") {
    try {
      await payWithBalance(f.label.meId);
    } catch (error) {
      const msg = (error as Error).message;
      const human = /saldo|balance|insufficient|insuficiente/i.test(msg)
        ? "Sem saldo no Melhor Envio — colocar saldo (a etiqueta sai sozinha depois)"
        : /abort|timeout|timed out/i.test(msg)
          ? "Melhor Envio demorou pra responder (tempo esgotado) — o site tenta de novo sozinho; se não sair, clica em Atualizar agora"
          : msg;
      if (f.error !== human) await raiseAlert(order.id, human);
      f.error = human;
      await save(order.id, f);
      return false;
    }
    console.info(`[envio ${order.id}] etiqueta PAGA com o saldo`);
    shipment = await getShipment(f.label.meId);
  }
  if (shipment.status === "released") {
    const result = await generateLabel(f.label.meId);
    console.info(`[envio ${order.id}] etiqueta GERADA`);
    shipment = await getShipment(f.label.meId);
    // "Já está gerado" mas o status não mudou: vale como gerada.
    if (result === "already" && shipment.status === "released")
      shipment = { ...shipment, status: "generated" };
  }
  if (shipment.status === "canceled") {
    if (order.cupom) return toHandDelivery(order.id, f);
    const msg = "Etiqueta cancelada no Melhor Envio — conferir";
    if (f.error !== msg) await raiseAlert(order.id, msg);
    f.error = msg;
    await save(order.id, f);
    return false;
  }

  f.label.status = shipment.status;
  if (shipment.carrier) f.label.carrier = shipment.carrier;
  f.label.tracking = shipment.tracking ?? shipment.selfTracking;
  f.label.trackingUrl = shipment.trackingUrl;
  // Chegou até aqui sem erro: o erro gravado é de uma tentativa anterior.
  f.error = null;
  if (!f.label.printUrl && ["generated", "posted"].includes(shipment.status))
    f.label.printUrl = await labelPrintUrl(f.label.meId).catch(() => null);
  if (["generated", "posted", "delivered"].includes(shipment.status)) {
    f.stage =
      shipment.status === "delivered"
        ? "delivered"
        : shipment.status === "posted"
          ? "posted"
          : "ready";
    f.error = null;
  }
  await save(order.id, f);
  if (f.label.tracking && !f.label.savedInBling) await saveTrackingInBling(order, f);
  return f.stage !== "label";
}

/** Grava o rastreio no pedido do Bling (no volume e nas observações internas). */
async function saveTrackingInBling(order: StoredOrder, f: Fulfillment) {
  try {
    const blingId = order.bling!.orderId!;
    const full = await bling<{
      data: Record<string, unknown> & {
        transporte?: { volumes?: { id?: number; servico?: string; codigoRastreamento?: string }[] };
        observacoesInternas?: string;
      };
    }>(`/pedidos/vendas/${blingId}`);
    const data = full.data;
    const volumes = data.transporte?.volumes?.length
      ? data.transporte.volumes.map((v, i) =>
          i === 0 ? { ...v, codigoRastreamento: f.label.tracking! } : v,
        )
      : [
          {
            servico: isAllowedCarrier(order.shipping.carrier)
              ? order.shipping.carrier
              : "Transportadora",
            codigoRastreamento: f.label.tracking!,
          },
        ];
    await bling(`/pedidos/vendas/${blingId}`, {
      method: "PUT",
      body: {
        ...data,
        transporte: { ...data.transporte, volumes },
        observacoesInternas:
          `${data.observacoesInternas ?? ""} · Rastreio ${f.label.tracking} ${f.label.trackingUrl ?? ""}`.trim(),
      },
    });
    f.label.savedInBling = true;
    await save(order.id, f);
    console.info(`[envio ${order.id}] rastreio gravado no Bling`);
  } catch (error) {
    // Não trava nada: o rastreio já está no site, no painel e no Melhor Envio.
    console.error(`[envio ${order.id}] rastreio no Bling falhou:`, (error as Error).message);
  }
}

async function stepTrack(order: StoredOrder, f: Fulfillment) {
  if (!f.label.meId) return false;
  const shipment = await trackShipment(f.label.meId);
  f.label.status = shipment.status;
  if (shipment.carrier) f.label.carrier = shipment.carrier;
  f.label.tracking = shipment.tracking ?? shipment.selfTracking ?? f.label.tracking;
  f.label.trackingUrl = shipment.trackingUrl ?? f.label.trackingUrl;
  f.label.postedAt = shipment.postedAt ?? f.label.postedAt ?? null;
  f.label.deliveredAt = shipment.deliveredAt ?? f.label.deliveredAt ?? null;
  f.label.checkedAt = new Date().toISOString();
  // Etiqueta cancelada/estornada depois de gerada (ex.: a transportadora
  // recusou e devolveu o pacote): avisa e o painel oferece "Etiqueta nova".
  if (shipment.status === "canceled") {
    if (order.cupom) return toHandDelivery(order.id, f);
    const msg = CANCELED_MSG;
    if (f.error !== msg) await raiseAlert(order.id, msg);
    f.error = msg;
    await save(order.id, f);
    return true;
  }
  // Conferiu sem erro: o erro gravado (ex.: tempo esgotado numa conferência
  // anterior) já não vale. Antes ele ficava pra sempre em "Precisa de olho".
  f.error = null;
  if (shipment.status === "posted") f.stage = "posted";
  if (shipment.status === "delivered") f.stage = "delivered";
  await save(order.id, f);
  if (f.label.tracking && !f.label.savedInBling) await saveTrackingInBling(order, f);
  return true;
}

/**
 * Entrega própria (POA): não há transportadora nem rastreio, então nada
 * avisa sozinho que entregou — o pedido fica em "local" até alguém marcar no
 * painel (`markLocalDelivered`). Não dá pra confiar na situação "Atendido" do
 * Bling: ela pode virar sozinha quando a nota é autorizada.
 */
async function stepLocal() {
  return true;
}

/**
 * "Já postei" no painel: o pacote foi pros Correios, mas o Melhor Envio só
 * marca "postado" quando a transportadora bipa (pode levar até um dia). Tira
 * de "Imprimir" e põe em "A caminho" já; o rastreio continua sendo conferido
 * e vira "Entregue" sozinho.
 */
export async function markPosted(orderId: string) {
  const f = await getFulfillment(orderId);
  if (!f || f.stage !== "ready") return null;
  f.stage = "posted";
  f.label.postedByHand = new Date().toISOString();
  f.error = null;
  await save(orderId, f);
  return f;
}

/**
 * Etiqueta nova por OUTRA transportadora (a de antes recusou ou devolveu o
 * pacote e o Melhor Envio já estornou). Mesma nota, mesmo endereço: guarda a
 * etiqueta antiga, volta o pedido pra "gerar etiqueta" e compra na hora a
 * mais barata das outras transportadoras. O pedido volta pra "Imprimir".
 */
/**
 * Cotação pro modal de "Etiqueta nova": só as transportadoras que o site
 * libera, na mesma caixa da etiqueta. `falhou` marca as que já deram problema
 * neste pedido (a atual e as anteriores).
 */
export async function reshipQuote(orderId: string) {
  const order = await getOrder(orderId);
  const f = await getFulfillment(orderId);
  if (!order || !f) throw new Error("Pedido não encontrado");
  const box = boxOf(order);
  const options = await quoteMelhorEnvio(order.address.cep, [
    { qty: 1, priceCents: order.subtotalCents, ...box },
  ]);
  const old = f.label.meId ? await getShipment(f.label.meId).catch(() => null) : null;
  const chave = (c: string) => (/latam/i.test(c) ? "latam" : c.split(/\s+/)[0].toLowerCase());
  const deste = [old?.carrier, ...(f.reship?.previous ?? []).map((p) => p.carrier)]
    .filter((c): c is string => Boolean(c))
    .map(chave);
  return {
    options: options.map((o) => ({
      ...o,
      falhou: deste.some((d) => o.carrier.toLowerCase().includes(d)),
    })),
  };
}

/**
 * Pedido de ENTREGA PRÓPRIA que não vai dar pra entregar em mãos: manda pelo
 * correio. Compra a etiqueta no Melhor Envio com a transportadora escolhida na
 * cotação (a nota já está emitida e é a mesma) e o pedido vai pra "Imprimir e
 * postar".
 */
export async function shipByMail(orderId: string, servico: string) {
  const f = await getFulfillment(orderId);
  if (!f || f.stage !== "local")
    return { ok: false as const, error: "Esse pedido não está em entrega própria" };
  if (!f.invoice.key) return { ok: false as const, error: "A nota ainda não foi emitida" };
  const { options } = await reshipQuote(orderId);
  if (!options.some((o) => o.id === servico))
    return { ok: false as const, error: "Essa opção não está mais disponível. Abre de novo." };
  f.porCorreio = { servico, at: new Date().toISOString() };
  f.stage = "label";
  f.error = null;
  await save(orderId, f);
  await kvSAdd(QUEUE, orderId);
  const after = await advanceFulfillment(orderId);
  return { ok: true as const, fulfillment: after };
}

export async function reshipLabel(orderId: string, servico?: string) {
  const f = await getFulfillment(orderId);
  if (!f?.label.meId || !["ready", "posted", "label"].includes(f.stage))
    return { ok: false as const, error: "Esse pedido não tem etiqueta pra refazer" };
  const order = await getOrder(orderId);
  if (!order) return { ok: false as const, error: "Pedido não encontrado" };
  const old = await getShipment(f.label.meId).catch(() => null);
  const carrier = old?.carrier ?? order.shipping.carrier ?? null;
  // As que já falharam neste pedido: a de agora e as das etiquetas anteriores
  // (2ª refeita não pode cair de volta na 1ª transportadora).
  const chave = (nome: string | null) =>
    /latam/i.test(nome ?? "")
      ? "latam"
      : (nome ?? "").split(/\s+/)[0]?.replace(/[^\p{L}\p{N}&]/gu, "") || "";
  const avoid =
    [...new Set([carrier, ...(f.reship?.previous ?? []).map((p) => p.carrier)].map(chave))]
      .filter(Boolean)
      .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|") || "latam";
  if (servico) {
    // Só vale um serviço da cotação liberada pro pedido (nunca um valor solto).
    const { options } = await reshipQuote(orderId);
    if (!options.some((o) => o.id === servico))
      return { ok: false as const, error: "Essa opção não está mais disponível. Abre de novo." };
  }
  f.reship = {
    ...(servico ? { servico } : {}),
    avoid,
    previous: [
      ...(f.reship?.previous ?? []),
      {
        meId: f.label.meId,
        carrier,
        tracking: f.label.tracking,
        at: new Date().toISOString(),
      },
    ],
  };
  f.stage = "label";
  f.label = {
    meId: null,
    status: null,
    tracking: null,
    trackingUrl: null,
    printUrl: null,
    savedInBling: false,
  };
  f.error = null;
  await save(orderId, f);
  await kvSAdd(QUEUE, orderId);
  const after = await advanceFulfillment(orderId);
  return { ok: true as const, avoid, fulfillment: after };
}

/**
 * Cupom dos amigos (entrega em mãos) com etiqueta cancelada no Melhor Envio:
 * não é problema, o pedido só vira "Entregar em mãos" (sem alerta).
 */
async function toHandDelivery(orderId: string, f: Fulfillment) {
  f.stage = "local";
  f.error = null;
  await save(orderId, f);
  console.info(`[envio ${orderId}] cupom: etiqueta cancelada → entrega em mãos`);
  return true;
}

/**
 * Pedido que ia pelo correio mas vai ser entregue em mãos (ex.: o cliente
 * escolheu frete sem querer). Só antes de postar. A nota não muda; a etiqueta
 * fica guardada em `emMaos` pra lembrar de cancelar no Melhor Envio e nunca é
 * reaproveitada. O pedido vai pra "Entregar em mãos".
 */
export function canSwitchToHand(f: Fulfillment | null) {
  if (!f) return false;
  // Etiqueta cancelada no Melhor Envio: nada está com a transportadora.
  if (f.label.status === "canceled") return ["label", "ready", "posted"].includes(f.stage);
  if (f.label.status === "posted" || f.label.postedAt) return false;
  // "Já postei" marcado à mão, mas a transportadora nunca registrou a postagem.
  return ["label", "ready"].includes(f.stage) || (f.stage === "posted" && !!f.label.postedByHand);
}

export async function switchToHandDelivery(orderId: string) {
  // Mesma trava do envio automático: uma conferência no meio não desfaz a troca.
  const owner = crypto.randomUUID();
  const lock = `fulfill-lock:${orderId}`;
  for (let i = 0; !(await kvSetNX(lock, owner, 90)); i++) {
    if (i >= 10) return { ok: false as const, error: "Pedido ocupado, tenta de novo" };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  try {
    return await switchLocked(orderId);
  } finally {
    await kvReleaseLock(lock, owner).catch(() => {});
  }
}

/** O Melhor Envio não aceita a mesma nota em dois envios ativos (ex.: o
 * primeiro ainda está voltando): só sai etiqueta com outra nota. */
export function precisaNotaNova(f: Fulfillment | null) {
  return f?.stage === "label" && /NF-e já está vinculada|^Nota nova:/i.test(f.error ?? "");
}

/**
 * Troca a nota do pedido por outra já autorizada no Bling (reenvio) e compra a
 * etiqueta com ela. Só vale nota do mesmo cliente e do mesmo valor.
 */
export async function usarNotaNova(orderId: string, numero: number) {
  const owner = crypto.randomUUID();
  const lock = `fulfill-lock:${orderId}`;
  for (let i = 0; !(await kvSetNX(lock, owner, 90)); i++) {
    if (i >= 10) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  try {
    const [f, order] = [await getFulfillment(orderId), await getOrder(orderId)];
    if (!f || !order || !precisaNotaNova(f)) return;
    try {
      // O filtro `numero` do Bling não acha "364" (a nota é "000364"): procura
      // nas 100 mais recentes, que vêm primeiro.
      const lista = await bling<{ data: BlingNfe[] }>("/nfe?tipo=1&limite=100&pagina=1");
      const achada = lista.data.find((n) => Number(n.numero) === numero);
      if (!achada) throw new Error(`não achei a nota ${numero} entre as 100 últimas do Bling`);
      const nfe = (
        await bling<{
          data: BlingNfe & { valorNota?: number; contato?: { numeroDocumento?: string } };
        }>(`/nfe/${achada.id}`)
      ).data;
      const digitos = (v?: string) => (v ?? "").replace(/\D/g, "");
      if (!NFE_OK.includes(nfe.situacao ?? 0) || !nfe.chaveAcesso)
        throw new Error(`a nota ${numero} não está autorizada`);
      if (nfe.chaveAcesso === f.invoice.key) throw new Error("essa é a nota que já está no pedido");
      if (digitos(nfe.contato?.numeroDocumento) !== digitos(order.customer.cpf))
        throw new Error(`a nota ${numero} é de outro cliente`);
      if (Math.round((nfe.valorNota ?? 0) * 100) !== order.totalCents)
        throw new Error(`a nota ${numero} tem outro valor`);
      f.notaAnterior = { number: f.invoice.number, at: new Date().toISOString() };
      f.invoice = {
        ...f.invoice,
        id: nfe.id,
        number: nfe.numero ?? null,
        key: nfe.chaveAcesso,
        status: nfe.situacao ?? null,
        danfeUrl: nfe.linkDanfe ?? nfe.linkPDF ?? null,
      };
      f.error = null;
      console.info(`[envio ${orderId}] nota trocada: ${f.notaAnterior.number} → ${nfe.numero}`);
    } catch (error) {
      f.error = `Nota nova: ${(error as Error).message}`;
    }
    await save(orderId, f);
    if (f.error) return;
    await kvSAdd(QUEUE, orderId);
  } finally {
    await kvReleaseLock(lock, owner).catch(() => {});
  }
  await advanceFulfillment(orderId);
}

async function switchLocked(orderId: string) {
  const f = await getFulfillment(orderId);
  if (!f || !canSwitchToHand(f)) return { ok: false as const, error: "Só dá antes de postar" };
  const order = await getOrder(orderId);
  if (!order || order.origem) return { ok: false as const, error: "Pedido não encontrado" };
  f.emMaos = {
    meId: f.label.meId,
    carrier: f.label.carrier ?? order.shipping.carrier ?? null,
    tracking: f.label.tracking,
    at: new Date().toISOString(),
    canceled: f.label.status === "canceled",
  };
  f.label = {
    meId: null,
    status: null,
    tracking: null,
    trackingUrl: null,
    printUrl: null,
    savedInBling: false,
  };
  f.stage = "local";
  f.error = null;
  await save(orderId, f);
  return { ok: true as const };
}

/** Marca a entrega própria como feita (botão do painel ou `&acao=entregue`). */
export async function markLocalDelivered(orderId: string, force = false) {
  const f = await getFulfillment(orderId);
  // `force` (só pelo link de admin, `&forcar=1`): caso raro de pedido com etiqueta
  // que acabou entregue em mãos. Valor e nota não mudam.
  // Cupom dos amigos (entrega em mãos) que ainda ganhou etiqueta (pedidos de
  // antes da regra): também pode marcar entregue direto.
  const amigos =
    f && !force && ["label", "ready", "posted"].includes(f.stage)
      ? Boolean((await getOrder(orderId))?.cupom)
      : false;
  const allowed = force || amigos ? ["local", "label", "ready", "posted"] : ["local"];
  if (!f || !allowed.includes(f.stage)) return null;
  f.stage = "local-delivered";
  f.error = null;
  await save(orderId, f);
  await kvSRem(QUEUE, orderId);
  return f;
}

/** Desfaz o "Marcar entregue" da entrega própria (clicou sem querer). */
export async function unmarkLocalDelivered(orderId: string) {
  const f = await getFulfillment(orderId);
  if (!f || f.stage !== "local-delivered") return null;
  f.stage = "local";
  await save(orderId, f);
  return f;
}

/**
 * Empurra o envio do pedido o máximo que der agora. Seguro de chamar várias
 * vezes e ao mesmo tempo (trava por pedido). Nunca lança.
 */
export async function advanceFulfillment(orderId: string): Promise<Fulfillment | null> {
  if (!ENABLED) return null;
  const owner = crypto.randomUUID();
  const lock = `fulfill-lock:${orderId}`;
  if (!(await kvSetNX(lock, owner, 90))) return getFulfillment(orderId);
  try {
    const order = await getOrder(orderId);
    if (!order || order.status !== "paid" || order.simulated || !order.bling?.orderId)
      return getFulfillment(orderId);
    const f = (await getFulfillment(orderId)) ?? fresh();
    try {
      if (f.stage === "invoice" && !(await stepInvoice(order, f))) return f;
      if (f.stage === "label" && !(await stepLabel(order, f))) return f;
      if (f.stage === "ready" || f.stage === "posted") await stepTrack(order, f);
      if (f.stage === "local") await stepLocal();
    } catch (error) {
      f.error = (error as Error).message;
      await save(orderId, f);
      console.error(`[envio ${orderId}] parou em "${f.stage}":`, f.error);
    }
    if (f.stage === "delivered" || f.stage === "local-delivered") await kvSRem(QUEUE, orderId);
    return f;
  } catch (error) {
    console.error(`[envio ${orderId}] erro:`, (error as Error).message);
    return getFulfillment(orderId);
  } finally {
    await kvReleaseLock(lock, owner).catch(() => {});
  }
}

/** Logo depois do pago: tenta até a nota sair e a etiqueta ficar pronta (~20 s). */
export async function fulfillNow(orderId: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const f = await advanceFulfillment(orderId);
    if (
      !f ||
      ["ready", "posted", "delivered", "local", "local-delivered"].includes(f.stage) ||
      f.error
    )
      return f;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  return getFulfillment(orderId);
}

/**
 * Todos da fila (cron, painel e de vez em quando nas requisições do site).
 * Fila grande: primeiro os conferidos há mais tempo, 3 de cada vez e com
 * limite de tempo — assim uma rodada que corta no meio não deixa sempre os
 * mesmos de fora (a próxima continua de onde parou).
 */
export async function advanceAllFulfillments({ budgetMs = 40_000 } = {}) {
  const ids = await kvSMembers(QUEUE);
  const current = await getFulfillments(ids);
  const ordered = ids
    .map((id, i) => ({ id, at: current[i]?.updatedAt ?? "" }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((x) => x.id);
  const started = Date.now();
  const results: { id: string; stage: string; error: string | null }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < ordered.length && Date.now() - started < budgetMs) {
      const id = ordered[next++];
      const f = await advanceFulfillment(id);
      results.push({ id, stage: f?.stage ?? "-", error: f?.error ?? null });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return results;
}

let lastCheck = 0;
/** Oportunista: no máximo a cada 2 min no site inteiro. */
export async function maybeAdvanceFulfillments() {
  try {
    if (!ENABLED || Date.now() - lastCheck < 60_000) return;
    lastCheck = Date.now();
    if ((await kvSMembers(QUEUE)).length === 0) return;
    if (!(await kvSetNX("fulfill:tick", "1", 120))) return;
    await advanceAllFulfillments();
  } catch (error) {
    console.error("[envio] oportunista:", (error as Error).message);
  }
}
