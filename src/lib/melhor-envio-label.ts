import "server-only";
import { BASE, meToken, USER_AGENT, ORIGIN_CEP } from "@/lib/melhor-envio";
import { origemProvisoria, type Provisoria } from "@/lib/store/origem";
import { transportadoraLiberada } from "@/lib/transportadoras";

/**
 * Compra automática da etiqueta no Melhor Envio (API v2), paga com o SALDO
 * da conta: carrinho → checkout (paga) → gerar → rastreio. Cada envio leva
 * a tag com o nº do pedido do site — é por ela que o site acha a etiqueta e
 * nunca compra duas vezes. Remetente: `SENDER` (dados da empresa).
 */

// Remetente (dados fiscais conferidos no Bling/LANCAMENTO.md).
const SENDER = {
  name: process.env.ME_FROM_NAME?.trim() || "FERNANDITO BEBIDAS LTDA",
  phone: process.env.ME_FROM_PHONE?.trim() || "51993383764",
  email: process.env.ME_FROM_EMAIL?.trim() || "contato@fernandito.com.br",
  company_document: process.env.ME_FROM_CNPJ?.trim() || "69252946000141",
  state_register: process.env.ME_FROM_IE?.trim() || "0964146258",
  address: process.env.ME_FROM_STREET?.trim() || "Rua Castro Alves",
  number: process.env.ME_FROM_NUMBER?.trim() || "433",
  complement: "",
  district: process.env.ME_FROM_DISTRICT?.trim() || "Rio Branco",
  city: process.env.ME_FROM_CITY?.trim() || "Porto Alegre",
  state_abbr: "RS",
  country_id: "BR",
  postal_code: ORIGIN_CEP,
  // CNAE principal da empresa (4723-7/00, comércio varejista de bebidas): a
  // LATAM Cargo exige em envio com CNPJ. Só dígitos; `ME_FROM_CNAE` troca.
  economic_activity_code: (process.env.ME_FROM_CNAE?.replace(/\D/g, "") || "4723700").slice(0, 7),
};
// Agência de postagem (opcional; sem ela vale a do painel: ponto Pegaki).
const AGENCY = Number(process.env.ME_AGENCY_ID) || undefined;

/** Remetente da etiqueta: a empresa, saindo de Porto Alegre ou do endereço
 * provisório do painel (razão social, CNPJ e IE são sempre os mesmos). */
function remetente(p: Provisoria | null) {
  if (!p) return SENDER;
  return {
    ...SENDER,
    phone: p.telefone || SENDER.phone,
    address: p.rua,
    number: p.numero,
    complement: p.complemento,
    district: p.bairro,
    city: p.cidade,
    postal_code: p.cep,
  };
}

export class MeError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

async function me<T>(path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
  const token = await meToken();
  if (!token) throw new MeError("Melhor Envio sem token (autorizar em /api/melhorenvio/connect)");
  const response = await fetch(`${BASE}/api/v2/me${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  // Fora do ar, o Melhor Envio (ou o Cloudflare na frente dele) devolve uma
  // página HTML em vez de JSON. Antes isso virava "Unexpected token '<'…" no
  // painel; agora vira um aviso claro, e a fila tenta de novo sozinha.
  let data: unknown = null;
  try {
    data = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    // Título da página de erro (ex.: "504 Gateway Time-out"), pra saber o que foi.
    const titulo = /<title>([^<]{1,80})<\/title>/i.exec(text)?.[1]?.trim();
    console.error(`[melhor envio] ${response.status} sem JSON em ${path}:`, text.slice(0, 300));
    throw new MeError(
      `Melhor Envio fora do ar agora (${response.status}${titulo ? ` · ${titulo}` : ""} em ${path.split("?")[0]}) — o site tenta de novo sozinho; se não sair, clica em Atualizar agora`,
      response.status || 503,
    );
  }
  if (!response.ok) {
    const message =
      (data as { message?: string; error?: string } | null)?.message ??
      (data as { error?: string } | null)?.error ??
      text.slice(0, 200);
    throw new MeError(`Melhor Envio ${response.status} em ${path}: ${message}`, response.status);
  }
  return data as T;
}

export type MeShipment = {
  id: string;
  status: string;
  tracking: string | null;
  /** Código do Melhor Rastreio (sempre existe depois de gerar). */
  selfTracking: string | null;
  trackingUrl: string | null;
  /** Quando a transportadora registrou a postagem / a entrega (se já). */
  postedAt: string | null;
  deliveredAt: string | null;
  /** Transportadora (ex.: "LATAM Cargo"), quando o Melhor Envio informa. */
  carrier: string | null;
};

type MeOrder = {
  id: string;
  status: string;
  tracking?: string | null;
  self_tracking?: string | null;
  tags?: { tag: string }[];
  generated_at?: string | null;
  posted_at?: string | null;
  delivered_at?: string | null;
  service?: { name?: string; company?: { name?: string } } | null;
};

// Situações do Melhor Envio que querem dizer "já saiu da nossa mão": recebido
// no ponto de coleta/agência ("received", ex.: Loggi), coletado, em trânsito.
// Pro site, tudo isso é "A caminho" (posted).
const ME_IN_TRANSIT = ["posted", "received", "collected", "shipped", "in_transit", "dispatched"];

function toShipment(o: MeOrder): MeShipment {
  const code = o.tracking || o.self_tracking || null;
  // Algumas transportadoras (ex.: J&T) ficam "released" depois de gerar; a
  // data de geração é o que prova que a etiqueta existe.
  // Do mesmo jeito, a situação nem sempre anda até "posted"/"delivered": as
  // datas de postagem e de entrega valem mais que ela.
  const status =
    o.status === "canceled"
      ? o.status
      : o.delivered_at
        ? "delivered"
        : o.posted_at
          ? "posted"
          : o.status === "released" && o.generated_at
            ? "generated"
            : ME_IN_TRANSIT.includes(o.status)
              ? "posted"
              : o.status;
  return {
    id: o.id,
    status,
    tracking: o.tracking ?? null,
    selfTracking: o.self_tracking ?? null,
    trackingUrl: code ? `https://www.melhorrastreio.com.br/rastreio/${code}` : null,
    postedAt: o.posted_at || null,
    deliveredAt: o.delivered_at || null,
    carrier: o.service?.company?.name ?? null,
  };
}

/**
 * Tag do pedido no Melhor Envio. Pedido com "--" no código (ex.: 2--CWzmgwEB-)
 * era barrado pelo firewall deles ("--" parece ataque de banco de dados):
 * voltava uma página HTML de erro e a etiqueta nunca saía. Na tag e na busca
 * vai com um traço só; a busca aceita as duas formas.
 */
export function meTag(orderId: string) {
  return orderId.replace(/-{2,}/g, "-");
}

/** Envio já existente com a tag do pedido (carrinho, pago ou gerado), se houver. */
export async function findShipmentByTag(
  orderId: string,
  /** Envios antigos do pedido que não valem mais (etiqueta refeita). */
  skip: string[] = [],
): Promise<MeShipment | null> {
  // Sem resultado o Melhor Envio responde vazio (null), não uma lista.
  const page = await me<{ data?: MeOrder[] } | MeOrder[] | null>(
    `/orders/search?q=${encodeURIComponent(meTag(orderId))}`,
  );
  const list = Array.isArray(page) ? page : (page?.data ?? []);
  const found = list.find(
    (o) =>
      o.tags?.some((t) => t.tag === orderId || t.tag === meTag(orderId)) &&
      o.status !== "canceled" &&
      !skip.includes(o.id),
  );
  return found ? toShipment(found) : null;
}

export async function getShipment(id: string): Promise<MeShipment> {
  return toShipment(await me<MeOrder>(`/orders/${encodeURIComponent(id)}`));
}

/**
 * Rastreio "ao vivo" (`/shipment/tracking`): o Melhor Envio consulta a
 * transportadora na hora. A ficha do envio (`/orders/<id>`) às vezes fica
 * dias sem mostrar a coleta/postagem que o rastreio já tem. Junta os dois:
 * vale o mais adiantado. Rastreio fora do ar → fica só a ficha.
 */
export async function trackShipment(id: string): Promise<MeShipment> {
  const base = await getShipment(id);
  // Cancelada (estornada) vale mais que qualquer rastreio antigo dela.
  if (base.status === "canceled") return base;
  const live = await me<Record<string, Partial<MeOrder>> | null>("/shipment/tracking", {
    orders: [id],
  }).catch((error: Error) => {
    console.warn(`[envio] rastreio ao vivo falhou (${id}):`, error.message);
    return null;
  });
  const t = live?.[id];
  if (!t) return base;
  const merged = toShipment({
    id,
    status: t.status ?? base.status,
    tracking: t.tracking ?? base.tracking,
    self_tracking: base.selfTracking,
    posted_at: t.posted_at || base.postedAt,
    delivered_at: t.delivered_at || base.deliveredAt,
    generated_at: t.generated_at,
  });
  const rank = (s: string) =>
    ["pending", "released", "generated", "posted", "delivered"].indexOf(s);
  return rank(merged.status) >= rank(base.status) ? { ...merged, carrier: base.carrier } : base;
}

/** Serviço liberado mais barato pro CEP (quando o pedido foi pela tabela fixa).
 * `preferido` (o que a pessoa escolheu) vale se ainda atende desta origem. */
async function cheapestService(
  input: LabelInput,
  p: Provisoria | null,
  preferido?: number,
): Promise<number> {
  const services = await me<
    {
      id: number;
      error?: string;
      price?: string;
      custom_price?: string;
      company?: { name?: string };
    }[]
  >("/shipment/calculate", {
    from: { postal_code: p?.cep ?? ORIGIN_CEP },
    to: { postal_code: input.to.cep },
    products: [packageOf(input)],
    options: { receipt: false, own_hand: false },
  });
  const ok = services
    .filter((s) => !s.error && (s.custom_price ?? s.price))
    .filter((s) => transportadoraLiberada(s.company?.name, p?.transportadoras))
    .filter((s) => !input.avoidCarrier || !input.avoidCarrier.test(s.company?.name ?? ""))
    .sort((a, b) => Number(a.custom_price ?? a.price) - Number(b.custom_price ?? b.price));
  if (!ok[0]) throw new MeError("Nenhuma transportadora liberada atende esse CEP");
  return ok.find((s) => s.id === preferido)?.id ?? ok[0].id;
}

export type LabelInput = {
  orderId: string;
  /** "me-<id>" quando a pessoa escolheu um serviço do Melhor Envio. */
  shippingId: string;
  invoiceKey: string;
  to: {
    name: string;
    phone: string;
    email: string;
    cpf: string;
    /** Destinatário empresa: CNPJ e IE (só números). */
    cnpj?: string;
    ie?: string;
    street: string;
    number: string;
    complement: string;
    district: string;
    city: string;
    uf: string;
    cep: string;
  };
  items: { name: string; qty: number; unitCents: number }[];
  totalProductsCents: number;
  /** Etiqueta refeita: transportadora que NÃO pode (ex.: recusou o pacote).
   * Com isso o serviço escolhido na compra é ignorado e vale o mais barato
   * das outras. */
  avoidCarrier?: RegExp;
  /** Caixa (soma do pedido). */
  box: { weightKg: number; widthCm: number; heightCm: number; lengthCm: number };
  /** Quantas caixas iguais a `box` vão no MESMO envio (multivolume, ex.: 10
   * six packs soltos com uma etiqueta 1/10, 2/10…). Padrão 1. Só algumas
   * transportadoras aceitam (Jadlog, Latam…); as outras o Melhor Envio recusa
   * já no carrinho, antes de pagar. */
  volumes?: number;
};

function packageOf(input: LabelInput) {
  return {
    id: "1",
    width: input.box.widthCm,
    height: input.box.heightCm,
    length: input.box.lengthCm,
    weight: input.box.weightKg,
    insurance_value: input.totalProductsCents / 100,
    quantity: 1,
  };
}

/** Põe no carrinho (com a nota e a tag do pedido). Devolve o id do envio. */
export async function addToCart(input: LabelInput): Promise<string> {
  const chosen = input.avoidCarrier ? undefined : /^me-(\d+)$/.exec(input.shippingId)?.[1];
  const p = await origemProvisoria();
  // Saindo do provisório, a transportadora escolhida pode não ter ponto lá:
  // aí vai a mais barata das que têm (o cliente não paga diferença).
  const service =
    chosen && !p
      ? Number(chosen)
      : await cheapestService(input, p, chosen ? Number(chosen) : undefined);
  const created = await me<{ id: string }>("/cart", {
    service,
    // A agência fixa é a de Porto Alegre; no provisório vale a do painel deles.
    ...(AGENCY && !p ? { agency: AGENCY } : {}),
    from: remetente(p),
    to: {
      name: input.to.name,
      phone: input.to.phone,
      email: input.to.email,
      document: input.to.cpf,
      // Empresa (venda B2B): CNPJ e inscrição estadual do destinatário.
      ...(input.to.cnpj ? { company_document: input.to.cnpj } : {}),
      ...(input.to.ie ? { state_register: input.to.ie } : {}),
      address: input.to.street,
      number: input.to.number,
      complement: input.to.complement,
      district: input.to.district,
      city: input.to.city,
      state_abbr: input.to.uf,
      country_id: "BR",
      postal_code: input.to.cep,
    },
    products: input.items.map((i) => ({
      name: i.name,
      quantity: i.qty,
      unitary_value: i.unitCents / 100,
    })),
    volumes: Array.from({ length: Math.max(1, input.volumes ?? 1) }, () => ({
      height: input.box.heightCm,
      width: input.box.widthCm,
      length: input.box.lengthCm,
      weight: input.box.weightKg,
    })),
    options: {
      insurance_value: input.totalProductsCents / 100,
      receipt: false,
      own_hand: false,
      reverse: false,
      non_commercial: false,
      invoice: { key: input.invoiceKey },
      platform: "Site Fernandito",
      tags: [
        {
          tag: meTag(input.orderId),
          // Traço codificado: "--" no corpo também pode cair no firewall.
          url: `https://fernandito.com.br/pedido/${input.orderId.replace(/-/g, "%2D")}`,
        },
      ],
    },
  });
  if (!created?.id) throw new MeError("Melhor Envio não devolveu o id do carrinho");
  return created.id;
}

/** Paga com o saldo da conta (falta saldo → erro do Melhor Envio). */
export async function payWithBalance(id: string) {
  // Pagar e gerar às vezes passam de 20 s no Melhor Envio: espera até 55 s.
  await me("/shipment/checkout", { orders: [id] }, 55000);
}

/** Gera a etiqueta (sai o código de rastreio). */
export async function generateLabel(id: string) {
  // Responde 200 mesmo quando não gera: { "<id>": { status: false, message } }.
  const result = await me<Record<string, { status?: boolean; message?: string }> | null>(
    "/shipment/generate",
    { orders: [id] },
    55000,
  );
  const item = result?.[id];
  if (item && item.status === false) {
    if (/j[aá] est[aá] gerad/i.test(item.message ?? "")) return "already";
    throw new MeError(`Melhor Envio não gerou a etiqueta: ${item.message ?? "sem motivo"}`);
  }
  return "generated";
}

/** Link do PDF da etiqueta, pra imprimir e colar na caixa. */
export async function labelPrintUrl(id: string): Promise<string | null> {
  return labelsPrintUrl([id]);
}

/** Um PDF só com várias etiquetas (botão "Imprimir todas" do painel). */
export async function labelsPrintUrl(ids: string[]): Promise<string | null> {
  if (!ids.length) return null;
  const data = await me<{ url?: string }>("/shipment/print", { mode: "private", orders: ids });
  return data?.url ?? null;
}

/** Saldo da conta do Melhor Envio, em centavos (pra não emitir nota sem saldo pra etiqueta). */
export async function meBalanceCents(): Promise<number> {
  const data = await me<{ balance?: number | string }>("/balance");
  return Math.round(Number(data?.balance ?? 0) * 100);
}
