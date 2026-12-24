import type { Metadata } from "next";
import Link from "next/link";
import { after, connection } from "next/server";
import type { LucideIcon } from "lucide-react";
import {
  Banknote,
  BellRing,
  Boxes,
  CircleCheck,
  Clock,
  Download,
  FileText,
  Gift,
  Hand,
  LoaderCircle,
  LogOut,
  MapPin,
  Printer,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Receipt,
  CupSoda,
  TriangleAlert,
  Truck,
  Undo2,
} from "lucide-react";
import { getManualSales, manualSalesStale, syncManualSales } from "@/lib/bling/manual";
import { listLeads } from "@/lib/leads";
import { painelAuthed } from "@/lib/painel";
import { ALL_SET } from "@/lib/store/checkout";
import {
  canSwitchToHand,
  precisaNotaNova,
  getFulfillments,
  maybeAdvanceFulfillments,
  type FulfillStage,
  type Fulfillment,
} from "@/lib/store/fulfillment";
import { kvGet, kvSet, kvSMembers } from "@/lib/store/kv";
import { getOrders, type StoredOrder } from "@/lib/store/orders";
import { blingStock } from "@/lib/bling/orders";
import { stockRemaining } from "@/lib/store/stock";
import {
  atualizar,
  limparAlertas,
  enviarPeloCorreio,
  marcarEntregue,
  definirResponsavel,
  trocarOrigem,
  trocarNota,
  desmarcarEntregue,
  entregarEmMaos,
  cancelarTeste,
  marcarPostado,
  refazerEtiqueta,
  sair,
} from "./actions";
import { avulsoAsRow, listAvulsos, maybeAdvanceAvulsos } from "@/lib/store/avulsos";
import { entreguesFora } from "@/lib/store/fora-do-site";
import { garantirIniciais, listarCaixas, PESSOAS, type Pessoa } from "@/lib/caixas";
import { CaixasView } from "./Caixas";
import { garantirIdeiasIniciais, listarIdeias } from "@/lib/ideias";
import { IdeiasView } from "./Ideias";
import { listarPreps, rascunhoVazio } from "@/lib/notas";
import { EmitirNota } from "./EmitirNota";
import { LoginForm } from "./LoginForm";
import { SearchBox } from "./SearchBox";
import { EtiquetaNova } from "./EtiquetaNova";
import { ConfirmarEntrega } from "./ConfirmarEntrega";
import { EntregarEmMaos } from "./EntregarEmMaos";
import { SaindoDe } from "./SaindoDe";
import { lerOrigem } from "@/lib/store/origem";
import { ResponsavelEntrega } from "./ResponsavelEntrega";
import { lerResponsaveis, RESPONSAVEIS } from "@/lib/store/responsavel";
import { AutoAtualizar } from "./AutoAtualizar";
import { SubmitButton } from "./SubmitButton";
import { Producao } from "./Producao";
import {
  EXEMPLO,
  PRODUCAO_BACKUP_V1,
  PRODUCAO_KEY,
  aplicarImportacoes,
  disponiveis,
  hojeBR,
  lerProducao,
  planejar,
  resumo,
  totaisLote,
  totalPedido,
} from "@/lib/producao";
import {
  ClientesView,
  LotesAVenda,
  PERIODOS,
  ResultadosView,
  VendasView,
  type Periodo,
  type Venda,
} from "./views";
import {
  Badge,
  CARD,
  Code,
  Empty,
  Frame,
  KpiStrip,
  LINK,
  PageHeader,
  SectionTitle,
  FilterGroups,
  SortHead,
  StockBar,
  Shell,
  TABLE_WRAP,
  TD,
  TH,
  Tile,
  btn,
  type Aba,
  type Tone,
} from "./ui";

// "Atualizar agora" confere a fila toda no Melhor Envio: dá tempo pra isso.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Painel",
  robots: { index: false, follow: false },
};

// Estoque que o painel mostra. O kit é o que importa. Site público: teto
// `stockCap` (src/lib/catalog.ts, 159, já esgotado). Depois disso, só o link
// especial (src/lib/especial.ts), em lotes com contador próprio. Os números
// saem dos contadores, então não tem conta fixa pra trocar aqui.
const KIT_SKU = "FERN-KIT-PRE";
// TODOS os produtos que já venderam, na ordem que importa. Preço = o do Bling.
// `latas` = quantas latas vão em cada unidade (pra contar as latas que já
// saíram). Saldo vem do Bling; o six pack é calculado pelas latas.
//
// Produto que acabou NÃO sai daqui: marca `ativo: false`. Ele some da tela de
// estoque, mas as vendas dele continuam contando (latas vendidas, resultados,
// clientes). Tirar da lista apaga essas vendas das contas.
const PRODUTOS = [
  {
    sku: "FERN-350-6",
    name: "Six pack",
    priceCents: 9499,
    latas: 6,
    unit: ["pack", "packs"],
    note: "À venda no site · cada pack usa 6 latas",
    ativo: true,
  },
  {
    sku: "FERN-350",
    name: "Lata 350ml",
    priceCents: 1490,
    latas: 1,
    unit: ["lata", "latas"],
    note: "Cada six pack usa 6 latas deste saldo",
    ativo: true,
  },
  {
    // 2 Pack: caixinha com 2 latas (Bling: composição de 2 latas).
    sku: "FERN-350-2",
    name: "2 Pack",
    priceCents: 3990,
    latas: 2,
    unit: ["2 pack", "2 packs"],
    note: "Caixinha com 2 latas · usa 2 latas do saldo",
    ativo: true,
  },
  {
    // Kit Copo (dez/2026): Bling = composição 2x FERN-350 + 1x FERN-COPO.
    // Saldo do Bling = quantos kits dá pra montar (latas e copos).
    sku: "FERN-KIT-COPO",
    name: "Kit Copo",
    priceCents: 8990,
    latas: 2,
    unit: ["kit", "kits"],
    note: "Copo + 2 latas + adesivos · lote de 100 copos",
    ativo: true,
  },
  {
    // Kit Praia (dez/2026): Bling = composição 1x FERN-350 + 1x
    // FERN-PRAIA-ACESS (sacola, toalha, frisbee, adesivos).
    sku: "FERN-KIT-PRAIA",
    name: "Kit Praia",
    priceCents: 19990,
    latas: 1,
    unit: ["kit", "kits"],
    note: "Sacola, toalha, frisbee, 1 lata e adesivos · lote de 100",
    ativo: true,
  },
  {
    // Encerrado (nov/2026): fora da tela, mas as vendas continuam contando.
    sku: "FERN-KIT-PRE",
    name: "Kit Fernandito Pré-Lançamento",
    priceCents: 8990,
    latas: 2,
    unit: ["kit", "kits"],
    note: "Encerrado",
    ativo: false,
  },
  {
    sku: "FERN-PRESSKIT",
    name: "Press kit (brinde)",
    priceCents: 8990,
    latas: 0,
    unit: ["kit", "kits"],
    note: "Só bonificação",
    ativo: true,
  },
] as const;
/** Os que aparecem na tela de estoque. */
const ESTOQUE = PRODUTOS.filter((p) => p.ativo);
/** Latas por unidade de TODOS (inclusive os desativados), pras contas. */
const LATAS: Record<string, number> = Object.fromEntries(PRODUTOS.map((p) => [p.sku, p.latas]));

/**
 * Saldo do Bling com validade de 1 min no banco: o painel não precisa ir ao
 * Bling (duas chamadas lentas) a cada clique. "Atualizar agora" não limpa; em
 * no máximo 1 min o número se renova sozinho.
 */
async function cachedBlingStock(skus: string[]): Promise<Map<string, number> | null> {
  const key = "painel:estoque";
  try {
    const raw = await kvGet(key);
    if (raw) return new Map(Object.entries(JSON.parse(raw) as Record<string, number>));
  } catch {
    // Sem cache: vai direto ao Bling.
  }
  const fresh = await blingStock(skus);
  if (fresh) await kvSet(key, JSON.stringify(Object.fromEntries(fresh)), 60).catch(() => {});
  return fresh;
}

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const phone = (digits: string) => {
  const d = digits.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return d.length === 11
    ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
    : d.length === 10
      ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
      : digits;
};
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

type St = { label: string; tone: Tone; icon: LucideIcon };

// Estados fixos (cor + ícone + palavra, iguais em todo o painel): petrol =
// espera por ti; azul = o sistema trabalhando; âmbar = com a transportadora;
// verde = entregue; vermelho = problema.
const STAGE: Record<FulfillStage, St> = {
  invoice: { label: "Emitindo a nota", tone: "running", icon: LoaderCircle },
  label: { label: "Comprando a etiqueta", tone: "running", icon: LoaderCircle },
  ready: { label: "Imprimir e postar", tone: "action", icon: Printer },
  posted: { label: "A caminho", tone: "hold", icon: Truck },
  delivered: { label: "Entregue pelo correio", tone: "pass", icon: CircleCheck },
  local: { label: "Entregar em mãos", tone: "action", icon: Hand },
  "local-delivered": { label: "Entregue em mãos", tone: "pass", icon: CircleCheck },
};

// Situação do envio como o Melhor Envio responde (diagnóstico no painel).
const ME_STATUS: Record<string, string> = {
  pending: "no carrinho",
  released: "paga, sem etiqueta",
  generated: "etiqueta gerada, sem registro de postagem",
  posted: "postado",
  received: "recebido no ponto de coleta",
  collected: "coletado",
  delivered: "entregue",
  canceled: "cancelada",
  undelivered: "não entregue",
};

/** Entregue em mãos: a etiqueta (se houve) foi cancelada, então não mostra botão nem rastreio. */
const byHand = (f: Fulfillment) => f.stage === "local-delivered";

/** A partir daqui, brinde/venda por fora (só a nota) entra como "Entregar em mãos". */
const ENTREGA_FORA_DESDE = "2026-11-25T03:00:00.000Z";

/** " · Pix" / " · Cartão 3x" (só pedidos do site). */
function forma(o: StoredOrder) {
  if (o.origem) return "";
  if (o.card) return ` · Cartão ${o.card.installments > 1 ? `${o.card.installments}x` : "à vista"}`;
  return o.manualPix ? " · Pix manual" : " · Pix";
}

function status(o: StoredOrder, f: Fulfillment | null): St {
  if (o.refundedAt) return { label: "Estornado", tone: "muted", icon: Undo2 };
  // Dinheiro voltou pro cliente depois de pago (devolução ou contestação).
  if (o.estorno)
    return {
      label: o.estorno.tipo === "charged_back" ? "Contestação no banco" : "Pagamento devolvido",
      tone: "fail",
      icon: TriangleAlert,
    };
  // Cartão em análise no Mercado Pago (latas separadas, ainda não pago).
  if (o.status === "pending" && o.card)
    return { label: "Cartão em análise", tone: "hold", icon: Clock };
  if (o.status === "manual")
    return { label: "Pix manual: conferir", tone: "fail", icon: TriangleAlert };
  if (o.status !== "paid") return { label: "Aguardando Pix", tone: "muted", icon: Clock };
  if (f?.error) return { label: "Precisa de olho", tone: "fail", icon: TriangleAlert };
  if (f) return STAGE[f.stage];
  // Fora do site, só a nota (sem envio pelo Melhor Envio).
  if (o.origem)
    return o.nfPendente
      ? { label: "Nota pendente", tone: "hold", icon: Clock }
      : { label: "Nota emitida", tone: "pass", icon: CircleCheck };
  return {
    label: o.bling?.orderId ? "Na fila de envio" : "Entrando no Bling",
    tone: "running",
    icon: LoaderCircle,
  };
}

const PAGE_SIZE = 20;

// Na ordem do caminho do pedido. "Todos" é o padrão.
const FILTERS = [
  ["todos", "Todos"],
  ["imprimir", "Imprimir"],
  ["entregar", "Entregar"],
  ["caminho", "A caminho"],
  ["entregues-maos", "Entregues"],
  ["entregues-correio", "Entregues"],
  ["olho", "Precisam de olho"],
  ["estornados", "Estornados"],
  ["fora", "Fora do site"],
] as const;

// Filtros agrupados pelo caminho do pedido.
const FILTER_LABEL = Object.fromEntries(FILTERS) as Record<(typeof FILTERS)[number][0], string>;
const FILTER_GROUPS = [
  // "Fora do site" virou o filtro de Canal (B2C / B2B / Brindes), logo acima.
  { title: "Etapa", keys: ["todos"] },
  { title: "Correio", keys: ["imprimir", "caminho", "entregues-correio"] },
  { title: "Em mãos", keys: ["entregar", "entregues-maos"] },
  { title: "Atenção", keys: ["olho", "estornados"] },
] as const;

/**
 * Canal da venda (pra ninguém se perder entre consumidor e empresa):
 *  - b2c: consumidor final — pedidos do site e vendas por fora pra CPF.
 *  - b2b: empresa (CNPJ) — bares, mercados, distribuidores.
 *  - brinde: bonificação (ninguém paga).
 */
type Canal = "b2c" | "b2b" | "brinde";
const CANAIS = [
  ["todos", "Todos"],
  ["b2c", "B2C · Consumidor"],
  ["b2b", "B2B · Empresas"],
  ["brinde", "Brindes"],
] as const;
/** Venda por fora lida do Bling: CNPJ/CPF da nota; sem ele (nota antiga), pela natureza. */
function canalDaNota(m: { tipo: string; pessoa?: "PJ" | "PF"; natureza: string }): Canal {
  if (m.tipo === "bonificacao") return "brinde";
  if (m.pessoa) return m.pessoa === "PJ" ? "b2b" : "b2c";
  return /consumidor final|n[ãa]o contribuinte/i.test(m.natureza) ? "b2c" : "b2b";
}
const CANAL_BADGE: Record<Canal, { tone: Tone; label: (site: boolean) => string }> = {
  b2c: { tone: "action", label: (site) => (site ? "B2C · Site" : "B2C · Por fora") },
  b2b: { tone: "hold", label: () => "B2B · Empresa" },
  brinde: { tone: "review", label: () => "Brinde" },
};

const ABAS: Aba[] = [
  "pedidos",
  "clientes",
  "estoque",
  "caixas",
  "producao",
  "compras",
  "resultados",
  "ideias",
  "notas",
];
// Endereços antigos continuam abrindo a aba certa.
const ABA_ANTIGA: Record<string, Aba> = { fora: "pedidos", vendas: "pedidos", lista: "clientes" };
// Abas que leem o cadastro de produção (lotes, insumos, compras).
const COM_PRODUCAO: Aba[] = ["producao", "compras", "estoque", "resultados"];

/** "Bom dia, equipe / sexta-feira, 6 de novembro" (hora de Brasília). */
function greeting() {
  const now = new Date();
  const hour = Number(
    now.toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }),
  );
  const hi = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const date = now.toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <>
      <span className="text-lk-ink font-medium">{hi}, equipe</span>
      <span aria-hidden className="text-lk-border mx-2">
        /
      </span>
      {date}
    </>
  );
}

/** Transportadora que vale: a da etiqueta refeita, se houver; senão a da compra. */
function carrierOf(r: { order: { shipping: { carrier: string } }; f: Fulfillment | null }) {
  return (r.f?.reship && r.f.label.carrier) || r.order.shipping.carrier;
}

export default async function PainelPage(props: PageProps<"/painel">) {
  await connection();

  if (!(await painelAuthed())) {
    return (
      <Shell>
        <main className="bg-lk-paper flex min-h-full items-center justify-center px-6 py-16">
          <div className={`${CARD} w-full max-w-sm p-7 shadow-[0_1px_2px_rgb(24_34_46/0.04)]`}>
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo/fernandito-selo.webp" alt="" className="size-10 rounded-full" />
              <div>
                <p className="font-lk-brand text-xl leading-none font-semibold tracking-[-0.03em]">
                  Fernandito
                </p>
                <p className="font-lk-mono text-lk-action-strong mt-1.5 text-[10px] leading-none font-medium tracking-[0.18em] uppercase">
                  Painel da loja
                </p>
              </div>
            </div>
            <p className="text-lk-muted mt-6 text-sm">Só pra equipe. Entra com a senha.</p>
            <LoginForm />
          </div>
        </main>
      </Shell>
    );
  }

  const sp = await props.searchParams;
  const abaPedida = typeof sp.aba === "string" ? (ABA_ANTIGA[sp.aba] ?? sp.aba) : "pedidos";
  const aba: Aba = ABAS.includes(abaPedida as Aba) ? (abaPedida as Aba) : "pedidos";
  const periodo: Periodo = PERIODOS.some(([k]) => k === sp.periodo)
    ? (sp.periodo as Periodo)
    : "tudo";
  const raw = sp.ver;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 80);
  const page = Math.max(1, Number.parseInt(String(sp.p ?? "1"), 10) || 1);
  const ver = FILTERS.some(([k]) => k === raw) ? String(raw) : "todos";
  const canal = CANAIS.some(([k]) => k === sp.canal) ? String(sp.canal) : "todos";
  const ORDENS = ["cliente", "valor", "pago", "status"] as const;
  type Ordem = (typeof ORDENS)[number];
  const ordem: Ordem | null = ORDENS.includes(sp.ordem as Ordem) ? (sp.ordem as Ordem) : null;
  const dir: "asc" | "desc" = sp.dir === "asc" ? "asc" : "desc";
  // Confere rastreio/nota/etiqueta em segundo plano a cada abertura (no máx.
  // a cada 2 min): "A caminho" e "Entregue" atualizam sem apertar botão.
  after(() => maybeAdvanceFulfillments());

  // Tudo que não depende um do outro sai numa ida só ao banco (antes era em
  // fila: pedidos → envios → notas → avulsos → leads, cada um esperando o outro).
  const ids = await kvSMembers(ALL_SET);
  const [ordersRaw, manualStored, avulsosRaw, leadsRaw] = await Promise.all([
    getOrders(ids),
    getManualSales(),
    listAvulsos().catch(() => []),
    listLeads().catch(() => []),
  ]);
  const orders = ordersRaw
    .filter(
      (o): o is StoredOrder =>
        Boolean(o) &&
        (o!.status === "paid" || o!.status === "manual" || (o!.status === "pending" && !!o!.card)),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const fulfillments = await getFulfillments(orders.map((o) => o.id));
  // Envios fora do site (bonificação / venda manual) entram na mesma lista,
  // com a tag "Fora do site". Não contam em faturado, vendas nem ticket médio.
  after(() => maybeAdvanceAvulsos());
  // Vendas fora do site (Bling): sem nada guardado ainda → busca agora; velho →
  // mostra o que tem e atualiza depois da resposta.
  let manual = manualStored;
  if (!manual) manual = await syncManualSales();
  else if (manualSalesStale(manual)) after(() => syncManualSales().then(() => undefined));
  const NFE_OK = [5, 6, 7];
  const nfNum = (t: string | null | undefined) => Number(String(t ?? "").replace(/\D/g, "")) || 0;
  const iso = (d: string) => new Date(d.replace(" ", "T") + "-03:00").toISOString();
  // Envio registrado (com etiqueta) já tem a nota: o DANFE vem da nota do Bling.
  const nfDe = new Map((manual?.sales ?? []).map((m) => [nfNum(m.numero), m]));
  const avulsos = avulsosRaw.map((a) => {
    const row = avulsoAsRow(a);
    const m = nfDe.get(nfNum(a.nf.numero));
    row.order.nfLink = m?.danfeUrl ?? null;
    (row.order as { canal?: Canal }).canal =
      a.tipo === "bonificacao" ? "brinde" : m ? canalDaNota(m) : "b2b";
    row.order.nfNumero = a.nf.numero;
    return row;
  });
  const comEnvio = new Set(avulsosRaw.map((a) => nfNum(a.nf.numero)));
  // Venda manual / bonificação lida do Bling SEM envio registrado: entra na
  // mesma tabela (só com a nota), pra ter tudo num lugar só.
  // Nota cancelada (2), rejeitada (4) ou denegada (9) não vale: não aparece.
  const notasFora = (manual?.sales ?? []).filter(
    (m) => !comEnvio.has(nfNum(m.numero)) && ![2, 4, 9].includes(m.situacao),
  );
  // Brinde/venda por fora entregue em mãos: "Entregar em mãos" até marcar
  // entregue (só das notas a partir de 25/11; as antigas já foram entregues).
  const entregues = await entreguesFora(notasFora.map((m) => m.numero)).catch(
    () => new Map<string, string>(),
  );
  const soNota = notasFora.map((m) => {
    const quando = m.data ? iso(m.data) : new Date().toISOString();
    const emMaos = quando >= ENTREGA_FORA_DESDE && NFE_OK.includes(m.situacao);
    const order = {
      id: `NF ${m.numero}`,
      status: "paid",
      items: m.itens.map((i) => ({
        sku: i.codigo,
        name: i.descricao,
        qty: i.quantidade,
        unitPriceCents: 0,
      })),
      customer: { name: m.cliente || "—", email: "", phone: "", cpf: "" },
      address: {
        cep: m.endereco?.cep ?? "",
        street: m.endereco?.rua ?? "",
        number: m.endereco?.numero ?? "",
        complement: m.endereco?.complemento ?? "",
        neighborhood: m.endereco?.bairro ?? "",
        city: m.cidade ?? "",
        uf: m.uf ?? "",
      },
      shipping: { carrier: emMaos ? "Entrega em mãos" : "Sem envio registrado", priceCents: 0 },
      subtotalCents: m.totalCents,
      totalCents: m.totalCents,
      paidAt: quando,
      createdAt: quando,
      simulated: false,
      origem: m.tipo === "bonificacao" ? "bonificacao" : "manual",
      canal: canalDaNota(m),
      nfLink: m.danfeUrl ?? null,
      nfNumero: String(m.numero),
      nfPendente: !NFE_OK.includes(m.situacao),
    } as unknown as StoredOrder;
    const f: Fulfillment | null = emMaos
      ? {
          stage: entregues.has(String(nfNum(m.numero))) ? "local-delivered" : "local",
          invoice: {
            id: m.id,
            number: m.numero,
            key: null,
            status: m.situacao,
            sentAt: null,
            danfeUrl: m.danfeUrl ?? null,
          },
          label: {
            meId: null,
            status: null,
            tracking: null,
            trackingUrl: null,
            printUrl: null,
            savedInBling: true,
          },
          error: null,
          updatedAt: entregues.get(String(nfNum(m.numero))) ?? quando,
        }
      : null;
    return { order, f };
  });
  const canalOf = (o: StoredOrder): Canal =>
    (o as { canal?: Canal }).canal ?? (o.origem === "bonificacao" ? "brinde" : "b2c");
  const every = [
    ...orders.map((order, i) => ({
      order,
      f: fulfillments[i],
      st: status(order, fulfillments[i]),
      canal: "b2c" as Canal,
    })),
    ...[...avulsos, ...soNota].map(({ order, f }) => ({
      order,
      f,
      st: status(order, f),
      canal: canalOf(order),
    })),
  ].sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt));
  // Quem da equipe vai levar cada pedido (lembrete do painel).
  const responsaveis = await lerResponsaveis(every.map((r) => r.order.id));
  // Pedidos simulados (Pix de mentira dos testes do preview) ficam fora das
  // contas e da lista; só aparecem em "Todos".
  const all = every.filter((r) => !r.order.simulated);
  const active = all.filter((r) => !r.order.refundedAt);

  const toPrint = active.filter((r) => r.f?.stage === "ready");
  const toDeliver = active.filter((r) => r.f?.stage === "local");
  const stuck = active.filter((r) => r.f?.error || r.order.status === "manual");
  const inTransit = active.filter((r) => r.f?.stage === "posted");
  const deliveredByHand = active.filter((r) => r.f?.stage === "local-delivered");
  const deliveredByMail = active.filter((r) => r.f?.stage === "delivered");
  const delivered = [...deliveredByHand, ...deliveredByMail];
  const revenue = active
    .filter((r) => r.order.status === "paid" && !r.order.origem)
    // Taxa do cartão repassada fica com o Mercado Pago: não é faturamento.
    .reduce((sum, r) => sum + r.order.totalCents - (r.order.card?.acrescimoCents ?? 0), 0);

  const byFilter =
    ver === "imprimir"
      ? toPrint
      : ver === "entregar"
        ? toDeliver
        : ver === "caminho"
          ? inTransit
          : ver === "entregues-maos"
            ? deliveredByHand
            : ver === "entregues-correio"
              ? deliveredByMail
              : ver === "olho"
                ? stuck
                : ver === "estornados"
                  ? all.filter((r) => r.order.refundedAt)
                  : ver === "fora"
                    ? every.filter((r) => r.order.origem)
                    : every;

  // Busca: nome, telefone, cidade, itens, nota, rastreio e código do pedido.
  const norm = (t: string) =>
    t
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const needle = norm(q);
  const digits = q.replace(/\D/g, "");
  // Canal (B2C / B2B / Brindes) combina com o filtro de etapa.
  const canalCounts = Object.fromEntries(
    CANAIS.map(([k]) => [
      k,
      k === "todos" ? byFilter.length : byFilter.filter((r) => r.canal === k).length,
    ]),
  ) as Record<string, number>;
  const byCanal = canal === "todos" ? byFilter : byFilter.filter((r) => r.canal === canal);
  const rows = [
    ...(needle
      ? byCanal.filter(({ order: o, f }) => {
          const hay = norm(
            [
              o.id,
              o.customer.name,
              o.customer.phone,
              o.address.city,
              o.address.neighborhood,
              o.address.cep,
              o.items.map((i) => i.name).join(" "),
              f?.invoice.number,
              f?.label.tracking,
              responsaveis.get(o.id),
            ].join(" "),
          );
          return (
            hay.includes(needle) || (digits.length >= 4 && hay.replace(/\D/g, "").includes(digits))
          );
        })
      : byCanal),
  ];
  // Ordenar pela coluna clicada (padrão: mais novo primeiro).
  const STATUS_RANK: Record<Tone, number> = {
    fail: 0,
    action: 1,
    running: 2,
    hold: 3,
    pass: 4,
    review: 5,
    muted: 6,
  };
  if (ordem) {
    const by = (r: (typeof rows)[number]) =>
      ordem === "cliente"
        ? norm(r.order.customer.name)
        : ordem === "valor"
          ? r.order.totalCents
          : ordem === "pago"
            ? (r.order.paidAt ?? r.order.createdAt)
            : STATUS_RANK[r.st.tone] * 100 + r.st.label.length;
    rows.sort((a, b) => {
      const x = by(a);
      const y = by(b);
      const c = typeof x === "number" ? x - (y as number) : String(x).localeCompare(String(y));
      return dir === "asc" ? c : -c;
    });
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const cur = Math.min(page, pages);
  const shown = rows.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE);
  // "Imprimir todas": etiquetas prontas (não canceladas) da lista que está na
  // tela — com o filtro Imprimir, são todas pra imprimir e postar.
  const paraImprimir = rows
    .filter((r) => !r.order.refundedAt && !r.f?.error)
    .filter((r) => r.f?.stage === "ready" && r.f.label.meId && r.f.label.status !== "canceled")
    .map((r) => r.f!.label.meId!);
  const href = (o: {
    ver?: string;
    canal?: string;
    p?: number;
    q?: string;
    ordem?: string;
    dir?: string;
  }) => {
    const v = o.ver ?? ver;
    const c = o.canal ?? canal;
    const qs = new URLSearchParams();
    if (v !== "todos") qs.set("ver", v);
    if (c !== "todos") qs.set("canal", c);
    const query = o.q ?? q;
    if (query) qs.set("q", query);
    const ord = o.ordem ?? ordem;
    if (ord) {
      qs.set("ordem", ord);
      qs.set("dir", o.dir ?? dir);
    }
    if (o.p && o.p > 1) qs.set("p", String(o.p));
    const t = qs.toString();
    return t ? `/painel?${t}` : "/painel";
  };

  const manualSales = (manual?.sales ?? []).filter((m) => m.tipo === "venda");
  const bonus = (manual?.sales ?? []).filter((m) => m.tipo === "bonificacao");
  const manualRevenue = manualSales
    .filter((m) => NFE_OK.includes(m.situacao))
    .reduce((sum, m) => sum + m.totalCents, 0);

  const waitlist = leadsRaw.filter((l) => l.form === "aviso");
  // Aba Produção: cadastro salvo no banco (sem nada salvo → exemplos).
  const producao = await (async () => {
    if (!COM_PRODUCAO.includes(aba)) return EXEMPLO;
    try {
      const raw = await kvGet(PRODUCAO_KEY);
      const dados = (raw && lerProducao(JSON.parse(raw))) || EXEMPLO;
      // Importações de dados (rodam uma vez só e ficam salvas no banco).
      const importado = aplicarImportacoes(dados);
      if (!importado) return dados;
      // Falhar ao salvar não pode cair nos exemplos: mostra o importado mesmo assim.
      if (raw && !raw.includes('"versao":2')) await kvSet(PRODUCAO_BACKUP_V1, raw).catch(() => {});
      await kvSet(
        PRODUCAO_KEY,
        JSON.stringify({ ...importado, atualizadoEm: new Date().toISOString() }),
      ).catch(() => {});
      return importado;
    } catch {
      return EXEMPLO;
    }
  })();

  // Vendas: pedidos pagos do site + vendas manuais com nota autorizada.
  // Unidades por produto (site, manual e brindes) e as latas que já saíram.
  const sitePaid = active.filter((r) => r.order.status === "paid" && !r.order.origem);
  const manualOk = manualSales.filter((m) => NFE_OK.includes(m.situacao));
  const unitsBy = (pairs: [string, number][]) => {
    const map = new Map<string, number>();
    for (const [sku, n] of pairs) map.set(sku, (map.get(sku) ?? 0) + n);
    return map;
  };
  const soldUnits = unitsBy([
    ...sitePaid.flatMap((r) => r.order.items.map((i) => [i.sku, i.qty] as [string, number])),
    ...manualOk.flatMap((m) => m.itens.map((i) => [i.codigo, i.quantidade] as [string, number])),
  ]);
  const giftUnits = unitsBy(
    bonus.flatMap((m) => m.itens.map((i) => [i.codigo, i.quantidade] as [string, number])),
  );
  const latasOf = (map: Map<string, number>) =>
    [...map].reduce((n, [sku, qty]) => n + (LATAS[sku] ?? 0) * qty, 0);
  const salesCount = sitePaid.length + manualOk.length;
  // B2C (site + vendas por fora pra CPF) × B2B (vendas pra CNPJ).
  const manualB2b = manualOk.filter((m) => canalDaNota(m) === "b2b");
  const manualB2c = manualOk.filter((m) => canalDaNota(m) === "b2c");
  const somaNotas = (l: typeof manualOk) => l.reduce((sum, m) => sum + m.totalCents, 0);
  const b2bRevenue = somaNotas(manualB2b);
  const b2cRevenue = revenue + somaNotas(manualB2c);
  const totalRevenue = revenue + manualRevenue;
  const ticket = salesCount ? Math.round(totalRevenue / salesCount) : 0;
  const latasSold = latasOf(soldUnits);
  const latasGift = latasOf(giftUnits);

  // Todas as vendas num formato só (abas Vendas, Clientes e Resultados).
  const hoje = hojeBR();
  const diaDe = (iso: string) =>
    new Date(new Date(iso).getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const vendas: Venda[] = [
    ...sitePaid.map(({ order: o }) => ({
      id: o.id,
      data: diaDe(o.paidAt ?? o.createdAt),
      canal: "site" as const,
      cliente: o.customer.name,
      contato: o.customer.phone || o.customer.email,
      cidade: o.address.city,
      uf: o.address.uf,
      itens: o.items.map((i) => ({
        sku: i.sku,
        nome: i.name,
        qtd: i.qty,
        valorCents: i.unitPriceCents * i.qty,
      })),
      totalCents: o.totalCents,
      freteCents: o.shipping.priceCents,
      pendente: false,
      marketing: o.marketingOptIn,
      ref: `#${o.id}`,
      link: `/pedido/${o.id}/confirmado`,
    })),
    ...(manual?.sales ?? []).map((m) => ({
      id: `nf-${m.id}`,
      data: m.data ? m.data.slice(0, 10) : hoje,
      canal:
        m.tipo === "bonificacao"
          ? ("bonificacao" as const)
          : canalDaNota(m) === "b2b"
            ? ("b2b" as const)
            : ("manual" as const),
      cliente: m.cliente,
      contato: "",
      cidade: m.cidade,
      uf: m.uf,
      itens: m.itens.map((i) => ({
        sku: i.codigo,
        nome: i.descricao,
        qtd: i.quantidade,
        valorCents: Math.round(i.quantidade * i.valor * 100),
      })),
      totalCents: m.totalCents,
      freteCents: 0,
      pendente: !NFE_OK.includes(m.situacao),
      marketing: false,
      ref: `NF ${m.numero}`,
      link: m.danfeUrl,
    })),
  ];

  const [stockMap, alertsRaw, siteLeft, origem] = await Promise.all([
    cachedBlingStock(ESTOQUE.map((p) => p.sku)),
    kvSMembers("loja:alertas"),
    stockRemaining(KIT_SKU).catch(() => null),
    lerOrigem(),
  ]);
  // Kit. A conta vem dos contadores do site (anda junto com a compra; o Bling
  // só baixa depois da nota):
  //   restam    = livres no site público + livres no link especial (limitado ao Bling)
  //   em Pix    = kits reservados em Pix aberto (ainda não pagos)
  //   vendidos  = (teto do site − livres) + saídos pelo link − em Pix
  const kitBling = stockMap?.get(KIT_SKU) ?? null;
  const kitFree = siteLeft;
  // Alerta só aparece enquanto o pedido ainda está ativo (estornado não conta).
  const refunded = new Set(all.filter((r) => r.order.refundedAt).map((r) => r.order.id));
  const pedidosDoSite = new Set(ids);
  const ativos = new Set(every.map((r) => r.order.id));
  const alerts = alertsRaw
    .map((a) => JSON.parse(a) as { at: string; orderId: string; problem: string })
    .filter((a) => !refunded.has(a.orderId))
    // Pedido do site cancelado ou expirado (ex.: Pix manual que não foi pago):
    // o alerta dele não pede mais nada.
    .filter((a) => !pedidosDoSite.has(a.orderId) || ativos.has(a.orderId))
    // "Sem saldo no Melhor Envio" some sozinho quando a etiqueta já saiu.
    .filter((a) => {
      if (!/sem saldo no melhor envio|tempo esgotado|aborted|timeout/i.test(a.problem)) return true;
      const row = every.find((r) => r.order.id === a.orderId);
      return !(row?.f && !row.f.error && row.f.stage !== "invoice" && row.f.stage !== "label");
    })
    // Problema de nota/etiqueta só aparece enquanto o pedido ainda está com
    // erro. Resolveu (etiqueta nova comprada, nota reemitida), o alerta some.
    .filter((a) => {
      if (!/etiqueta cancelada|nota (rejeitada|cancelada|denegada|bloqueada)/i.test(a.problem))
        return true;
      const row = every.find((r) => r.order.id === a.orderId);
      return !row?.f || Boolean(row.f.error);
    })
    // Mesmo aviso repetido no mesmo pedido: fica só o mais novo.
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter(
      (a, i, list) =>
        list.findIndex((x) => x.orderId === a.orderId && x.problem === a.problem) === i,
    )
    .slice(0, 10);

  // Números das etapas dentro do canal escolhido (B2B mostra só os B2B).
  const noCanal = <T extends { canal: Canal }>(l: T[]) =>
    canal === "todos" ? l.length : l.filter((r) => r.canal === canal).length;
  const counts: Record<string, number> = {
    imprimir: noCanal(toPrint),
    entregar: noCanal(toDeliver),
    caminho: noCanal(inTransit),
    "entregues-maos": noCanal(deliveredByHand),
    "entregues-correio": noCanal(deliveredByMail),
    olho: noCanal(stuck),
    estornados: noCanal(all.filter((r) => r.order.refundedAt)),
    fora: noCanal(every.filter((r) => r.order.origem)),
    todos: noCanal(every),
  };
  const waLink = (digits: string) =>
    `https://wa.me/55${digits.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "")}`;
  const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

  type Row = (typeof every)[number];
  const first = (list: Row[]) => list[list.length - 1]?.order.customer.name.split(/\s+/)[0];

  const actions = (
    <>
      <form action={atualizar}>
        <SubmitButton variant="primary" pending="Atualizando…">
          <RefreshCw aria-hidden />
          Atualizar agora
        </SubmitButton>
      </form>
      <a href="/painel/planilha" className={btn("secondary")}>
        <Download aria-hidden />
        Baixar planilha
      </a>
      <form action={sair}>
        <button className={btn("ghost")}>
          <LogOut aria-hidden />
          Sair
        </button>
      </form>
    </>
  );

  const alertBox = alerts.length > 0 && (
    <section
      aria-label="Alertas"
      className="border-lk-fail/25 bg-lk-fail-bg text-lk-fail rounded-xl border px-5 py-4 text-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold">
          <TriangleAlert aria-hidden className="size-4" />
          {alerts.length === 1 ? "1 alerta" : `${alerts.length} alertas`}
        </p>
        <form action={limparAlertas}>
          <button className="text-xs font-medium underline underline-offset-4 opacity-80 hover:opacity-100">
            Limpar alertas
          </button>
        </form>
      </div>
      <ul className="text-lk-ink mt-2 space-y-1.5">
        {alerts.map((a) => (
          <li key={a.at + a.orderId} className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-lk-muted text-xs">{when(a.at)}</span>
            <Code>{a.orderId}</Code>
            <span>{a.problem}</span>
          </li>
        ))}
      </ul>
    </section>
  );

  // ── Peças de uma linha de pedido (tabela no computador, cartão no celular) ──
  const cliente = ({ order: o }: Row) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="text-lk-ink flex min-w-0 items-center gap-2 font-semibold">
        <span className="truncate">{o.customer.name}</span>
        {(() => {
          const c = canalOf(o);
          return <Badge tone={CANAL_BADGE[c].tone}>{CANAL_BADGE[c].label(!o.origem)}</Badge>;
        })()}
      </p>
      <p className="text-lk-muted text-xs">
        {o.items.map((i) => `${i.qty}x ${i.name}`).join(" + ")}
        {o.address.city ? ` · ${o.address.city}/${o.address.uf}` : ""}
      </p>
      {o.address.street && (
        <p className="text-lk-ink3 text-xs">
          {o.address.street}, {o.address.number}
          {o.address.complement ? ` (${o.address.complement})` : ""}
          {o.address.neighborhood ? ` · ${o.address.neighborhood}` : ""}
          {o.address.cep ? ` · CEP ${o.address.cep}` : ""}
          {o.customer.phone && (
            <>
              {" · "}
              <a className={`${LINK} font-normal`} href={waLink(o.customer.phone)} {...ext}>
                {phone(o.customer.phone)}
              </a>
            </>
          )}
        </p>
      )}
      {o.note && (
        <p className="bg-lk-hold-bg text-lk-hold mt-1.5 rounded-md px-2.5 py-1.5 text-xs">
          <span className="font-medium">Recado:</span> {o.note}
        </p>
      )}
    </div>
  );

  // Pedido que alguém da equipe ainda vai entregar em mãos (mesma regra do "Marcar entregue").
  const aEntregar = (o: Row["order"], f: Row["f"]) =>
    !o.refundedAt &&
    (f?.stage === "local" ||
      ((o.origem || o.cupom) &&
        (f?.stage === "ready" || f?.stage === "posted" || (o.cupom && f?.stage === "label"))));

  const estado = ({ order: o, f, st }: Row) => (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <Badge tone={st.tone} icon={st.icon}>
        {st.label}
      </Badge>
      {f?.error && <p className="text-lk-fail text-xs">{f.error}</p>}
      {f && precisaNotaNova(f) && (
        <form action={trocarNota} className="flex items-center gap-2">
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="back" value={href({})} />
          <input
            name="nota"
            required
            inputMode="numeric"
            pattern="[0-9]{1,9}"
            aria-label="Número da nota nova"
            placeholder="Nº da nota nova"
            className="border-lk-border h-9 w-36 rounded-lg border bg-white px-2.5 text-base sm:text-sm"
          />
          <SubmitButton variant="primary" size="sm" pending="Comprando…">
            Usar nota
          </SubmitButton>
        </form>
      )}
      {f?.notaAnterior && (
        <p className="text-lk-ink3 text-xs">Reenvio · a nota antiga era a {f.notaAnterior.number}</p>
      )}
      {aEntregar(o, f) && (
        <ResponsavelEntrega
          action={definirResponsavel}
          id={o.id}
          back={href({})}
          atual={responsaveis.get(o.id) ?? ""}
          opcoes={RESPONSAVEIS}
        />
      )}
      {(f?.stage === "local-delivered" || (o.origem && f?.stage === "delivered")) &&
        responsaveis.get(o.id) && (
          <p className="text-lk-ink3 text-xs">Entregue por {responsaveis.get(o.id)}</p>
        )}
      {o.status === "paid" && !o.bling?.orderId && o.bling?.error && (
        <p className="text-lk-fail text-xs">Não entrou no Bling: {o.bling.error}</p>
      )}
      {o.simulated && (
        <p className="text-lk-ink3 text-xs">
          {o.card ? "Pedido de teste (cartão simulado)" : "Pedido de teste (Pix simulado)"}
        </p>
      )}
      {f?.label.meId && (f.stage === "ready" || f.stage === "posted") && (
        <p className="text-lk-ink3 text-xs">
          Melhor Envio: {ME_STATUS[f.label.status ?? ""] ?? f.label.status ?? "—"}
          {f.label.postedAt ? ` · postado ${when(f.label.postedAt)}` : ""}
          {f.label.postedByHand ? ' · "Já postei" marcado' : ""}
          {` · conferido ${f.label.checkedAt ? when(f.label.checkedAt) : "ainda não"}`}
        </p>
      )}
      {f?.porCorreio && !f.reship && (
        <p className="text-lk-ink3 text-xs">
          Era entrega própria · mandado pelo correio{f.label.carrier ? ` (${f.label.carrier})` : ""}
        </p>
      )}
      {f?.emMaos && !f.emMaos.canceled && f.stage === "local" && (
        <p className="text-lk-hold text-xs">
          Era pelo correio · cancelar a etiqueta
          {f.emMaos.carrier ? ` ${f.emMaos.carrier}` : ""}
          {f.emMaos.tracking ? ` (${f.emMaos.tracking})` : ""} no Melhor Envio
        </p>
      )}
      {f?.reship && (
        <p className="text-lk-ink3 text-xs">
          Etiqueta nova{f.label.carrier ? ` pela ${f.label.carrier}` : ""} · a da{" "}
          {f.reship.previous.at(-1)?.carrier ?? "transportadora anterior"} não vale mais
        </p>
      )}
      <p className="flex flex-wrap gap-x-3">
        {f?.label.tracking && !byHand(f) && <Code>{f.label.tracking}</Code>}
        {o.origem ? (
          <Code>{o.id}</Code>
        ) : (
          <a href={`/pedido/${o.id}/confirmado`} {...ext} className="hover:underline">
            <Code>#{o.id}</Code>
          </a>
        )}
      </p>
    </div>
  );

  const acoes = ({ order: o, f }: Row) => (
    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
      {/* Teste do site de teste (nada cobrado) que ficou aguardando. */}
      {o.simulated && (o.status === "pending" || (o.status === "paid" && !o.refundedAt)) && (
        <form action={cancelarTeste}>
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="back" value={href({})} />
          <SubmitButton variant="ghost" size="sm">
            <Undo2 aria-hidden />
            Cancelar teste
          </SubmitButton>
        </form>
      )}
      {/* Marcou entregue sem querer: desfaz (entrega em mãos, nota por fora
          ou envio avulso). Pedido do site com rastreio não: quem marca é o
          Melhor Envio. */}
      {(f?.stage === "local-delivered" || (o.origem && f?.stage === "delivered")) && (
        <form action={desmarcarEntregue}>
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="back" value={href({})} />
          <SubmitButton variant="ghost" size="sm">
            <Undo2 aria-hidden />
            Desfazer entregue
          </SubmitButton>
        </form>
      )}
      {(f?.stage === "local" ||
        ((o.origem || o.cupom) &&
          (f?.stage === "ready" ||
            f?.stage === "posted" ||
            (o.cupom && f?.stage === "label")))) && (
        <ConfirmarEntrega
          action={marcarEntregue}
          id={o.id}
          back={href({})}
          nome={o.customer.name}
          itens={o.items.map((i) => `${i.qty}x ${i.name}`).join(" + ")}
          endereco={[
            o.address.street &&
              `${o.address.street}, ${o.address.number}${o.address.complement ? ` (${o.address.complement})` : ""}`,
            o.address.neighborhood,
            o.address.city && `${o.address.city}/${o.address.uf}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
      {f?.stage === "local" && !o.origem && (
        <EtiquetaNova
          modo="correio"
          action={enviarPeloCorreio}
          id={o.id}
          back={href({})}
          nome={o.customer.name}
          antiga=""
          destaque={false}
        />
      )}
      {f?.label.printUrl && !byHand(f) && f.label.status !== "canceled" && (
        <a
          className={btn(f.stage === "ready" ? "primary" : "secondary", "sm")}
          href={f.label.printUrl}
          {...ext}
        >
          <Printer aria-hidden />
          Etiqueta
        </a>
      )}
      {f?.stage === "ready" && (
        <form action={marcarPostado}>
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="back" value={href({})} />
          <SubmitButton variant="secondary" size="sm">
            <Truck aria-hidden />
            Já postei
          </SubmitButton>
        </form>
      )}
      {!o.origem &&
        !o.cupom &&
        !o.refundedAt &&
        canSwitchToHand(f ?? null) && (
          <EntregarEmMaos
            action={entregarEmMaos}
            id={o.id}
            back={href({})}
            nome={o.customer.name}
            cancelada={f?.label.status === "canceled"}
            etiqueta={[f?.label.carrier ?? o.shipping.carrier, f?.label.tracking]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
      {!o.origem && f?.label.meId && (f.stage === "ready" || f.stage === "posted") && (
        <EtiquetaNova
          action={refazerEtiqueta}
          id={o.id}
          back={href({})}
          nome={o.customer.name}
          antiga={f.reship?.previous.at(-1)?.carrier ?? f.label.carrier ?? o.shipping.carrier}
          destaque={f.label.status === "canceled"}
        />
      )}
      {!f?.invoice.danfeUrl && o.nfLink && (
        <a className={btn("ghost", "sm")} href={o.nfLink} {...ext}>
          <FileText aria-hidden />
          Nota {o.nfNumero ?? ""}
        </a>
      )}
      {f?.invoice.danfeUrl && (
        <a className={btn("ghost", "sm")} href={f.invoice.danfeUrl} {...ext}>
          <FileText aria-hidden />
          Nota {f.invoice.number ?? ""}
        </a>
      )}
      {f?.label.trackingUrl && !byHand(f) && f.label.status !== "canceled" && (
        <a className={btn("ghost", "sm")} href={f.label.trackingUrl} {...ext}>
          <MapPin aria-hidden />
          Rastrear
        </a>
      )}
    </div>
  );

  // Pedidos ainda sendo processados (nota saindo, etiqueta sendo comprada): a
  // tela se atualiza sozinha até terminarem (sem precisar de "Atualizar agora").
  const emAndamento = every
    .filter((r) => r.f && !r.f.error && (r.f.stage === "invoice" || r.f.stage === "label"))
    .map((r) => r.order.id)
    .slice(0, 6);
  const pedidosView = (
    <>
      <AutoAtualizar ids={emAndamento} />
      <PageHeader eyebrow={greeting()} title="Vendas" actions={actions} />
      {alertBox}
      <SaindoDe action={trocarOrigem} back={href({})} {...origem} />
      <KpiStrip cols={4}>
        <Tile
          icon={Printer}
          label="Imprimir e postar"
          value={toPrint.length}
          note={toPrint.length ? `Mais antigo: ${first(toPrint)}` : "Tudo impresso"}
          href={href({ ver: ver === "imprimir" ? "todos" : "imprimir", p: 1 })}
          selected={ver === "imprimir"}
        />
        <Tile
          icon={Hand}
          label="Entregar em mãos"
          value={toDeliver.length}
          note={toDeliver.length ? `Mais antigo: ${first(toDeliver)}` : "Nada pra entregar"}
          href={href({ ver: ver === "entregar" ? "todos" : "entregar", p: 1 })}
          selected={ver === "entregar"}
        />
        <Tile
          icon={Truck}
          label="A caminho"
          value={inTransit.length}
          tone="hold"
          note={`${delivered.length} entregues até agora`}
          href={href({ ver: ver === "caminho" ? "todos" : "caminho", p: 1 })}
          selected={ver === "caminho"}
        />
        <Tile
          icon={TriangleAlert}
          label="Precisam de olho"
          value={stuck.length}
          tone="fail"
          note={stuck.length ? "Abre pra ver o motivo" : "Tudo certo"}
          href={href({ ver: ver === "olho" ? "todos" : "olho", p: 1 })}
          selected={ver === "olho"}
        />
        <Tile
          icon={Banknote}
          label="Faturado"
          value={brl(totalRevenue)}
          note={`B2C ${brl(b2cRevenue)} · B2B ${brl(b2bRevenue)}`}
        />
        <Tile
          icon={ShoppingBag}
          label="Vendas"
          value={salesCount}
          note={`${sitePaid.length + manualB2c.length} B2C · ${manualB2b.length} B2B`}
        />
        <Tile icon={Receipt} label="Ticket médio" value={brl(ticket)} note="Faturado ÷ vendas" />
        <Tile
          icon={CupSoda}
          label="Latas vendidas"
          value={latasSold}
          note={latasGift ? `+${latasGift} em brindes` : "Kit = 2 latas · six pack = 6"}
        />
      </KpiStrip>

      <section className="flex flex-col gap-4">
        <SectionTitle
          title="Pedidos"
          count={rows.length}
          aside={
            paraImprimir.length > 1 && (
              <a
                className={btn("primary", "sm")}
                href={`/painel/etiquetas?envios=${paraImprimir.join(",")}`}
                {...ext}
              >
                <Printer aria-hidden />
                Imprimir todas ({paraImprimir.length})
              </a>
            )
          }
        />
        <div className="flex flex-col gap-3">
          <SearchBox q={q} />
          <FilterGroups
            label="Filtrar por canal"
            groups={[
              {
                title: "Canal · consumidor, empresa ou brinde",
                items: CANAIS.map(([key, label]) => ({
                  key,
                  label,
                  count: canalCounts[key],
                  href: href({ canal: key, p: 1 }),
                  active: canal === key,
                })),
              },
            ]}
          />
          <FilterGroups
            label="Filtrar pedidos"
            groups={[
              ...FILTER_GROUPS.map((g) => ({
                title: g.title,
                items: g.keys.map((key) => ({
                  key,
                  label: FILTER_LABEL[key],
                  count: counts[key],
                  href: href({ ver: key, p: 1 }),
                  active: ver === key,
                })),
              })),
            ]}
          />
        </div>

        {rows.length === 0 ? (
          <Empty>{q ? "Nenhum pedido bate com a busca." : "Nada por aqui."}</Empty>
        ) : (
          <>
            {/* Computador: tabela. */}
            <div className={`${TABLE_WRAP} hidden lg:block`}>
              <table className="w-full table-fixed text-sm">
                <thead>
                  <tr>
                    {(
                      [
                        ["cliente", "Cliente", "w-[34%]", "left", "asc"],
                        ["valor", "Valor", "w-[10%]", "right", "desc"],
                        ["pago", "Pago", "w-[10%]", "left", "desc"],
                        ["status", "Status", "w-[24%]", "left", "asc"],
                      ] as const
                    ).map(([key, label, w, align, first]) => (
                      <SortHead
                        key={key}
                        label={label}
                        align={align}
                        className={w}
                        dir={ordem === key ? dir : undefined}
                        href={href({
                          ordem: key,
                          dir: ordem === key ? (dir === "asc" ? "desc" : "asc") : first,
                          p: 1,
                        })}
                      />
                    ))}
                    <th className={TH}>
                      <span className="sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-lk-border divide-y">
                  {shown.map((r) => (
                    <tr
                      key={r.order.id}
                      className={`hover:bg-lk-paper/60 transition-colors duration-100 ${r.order.refundedAt ? "opacity-60" : ""}`}
                    >
                      <td className={TD}>{cliente(r)}</td>
                      <td className={`${TD} text-right`}>
                        {r.canal === "brinde" ? (
                          <>
                            <p
                              className="text-lk-review font-medium"
                              title={`Valor de tabela na nota: ${brl(r.order.totalCents)} (ninguém paga)`}
                            >
                              Brinde
                            </p>
                          </>
                        ) : (
                          <p className="font-medium">{brl(r.order.totalCents)}</p>
                        )}
                        <p className="text-lk-muted text-xs">
                          {carrierOf(r)}
                          {forma(r.order)}
                        </p>
                      </td>
                      <td className={`${TD} text-lk-muted`}>{when(r.order.paidAt)}</td>
                      <td className={TD}>{estado(r)}</td>
                      <td className={TD}>{acoes(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Celular e tablet: lista de cartões. */}
            <ul className={`${TABLE_WRAP} divide-lk-border divide-y lg:hidden`}>
              {shown.map((r) => (
                <li
                  key={r.order.id}
                  className={`flex flex-col gap-3 px-4 py-4 ${r.order.refundedAt ? "opacity-60" : ""}`}
                >
                  {cliente(r)}
                  <p className="text-lk-muted text-xs">
                    {r.canal === "brinde" ? (
                      <span className="text-lk-review font-medium">
                        Brinde (tabela {brl(r.order.totalCents)})
                      </span>
                    ) : (
                      <span className="text-lk-ink font-medium">{brl(r.order.totalCents)}</span>
                    )}{" "}
                    · {carrierOf(r)}
                    {forma(r.order)} ·{" "}
                    {r.order.paidAt ? `pago ${when(r.order.paidAt)}` : "não pago"}
                  </p>
                  {estado(r)}
                  {acoes(r)}
                </li>
              ))}
            </ul>
          </>
        )}

        {pages > 1 && (
          <nav aria-label="Páginas" className="flex items-center justify-between gap-3 text-sm">
            {cur > 1 ? (
              <Link href={href({ p: cur - 1 })} className={btn("secondary")}>
                ← Anterior
              </Link>
            ) : (
              <span />
            )}
            <span className="text-lk-muted">
              Página {cur} de {pages}
            </span>
            {cur < pages ? (
              <Link href={href({ p: cur + 1 })} className={btn("secondary")}>
                Próxima →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
    </>
  );

  // Resultados: custo por lata = média real dos lotes concluídos (pelas latas
  // boas); sem lote com custo, o planejado da calculadora.
  const lotesConcluidos = producao.lotes.filter(
    (l) => l.etapa === "concluido" && (l.latasBoas ?? 0) > 0,
  );
  const comCusto = lotesConcluidos
    .map((l) => ({ l, c: totaisLote(l).lataReal }))
    .filter((x): x is { l: (typeof lotesConcluidos)[number]; c: number } => (x.c ?? 0) > 0);
  const plano = resumo(producao, planejar(producao, disponiveis(producao)));
  const latasComCusto = comCusto.reduce((n, x) => n + (x.l.latasBoas ?? 0), 0);
  const custoLata = latasComCusto
    ? Math.round(comCusto.reduce((n, x) => n + x.c * (x.l.latasBoas ?? 0), 0) / latasComCusto)
    : plano.lataCents;
  const custoLataBase = latasComCusto
    ? `média real de ${comCusto.map((x) => x.l.codigo).join(", ")}`
    : "planejado na calculadora";
  const LATAS_SKU = LATAS;

  const estoqueView = (
    <>
      <PageHeader eyebrow={greeting()} title="Estoque de produtos" actions={actions} />
      <KpiStrip cols={4}>
        {ESTOQUE.map((p) => {
          const saldo = stockMap?.get(p.sku) ?? null;
          return (
            <Tile
              key={p.sku}
              icon={p.sku === "FERN-PRESSKIT" ? Gift : p.sku === "FERN-350" ? CupSoda : Boxes}
              label={p.name}
              value={saldo === null ? "—" : saldo}
              note={
                saldo === null
                  ? "Bling sem resposta"
                  : `${saldo === 1 ? p.unit[0] : p.unit[1]} no Bling`
              }
            />
          );
        })}
      </KpiStrip>

      <section className="flex flex-col gap-4">
        <SectionTitle
          title="Produtos"
          count={ESTOQUE.length}
          aside={
            <span className="text-lk-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="bg-lk-action size-2.5 rounded-full" /> Vendidos
              </span>
              <span className="flex items-center gap-1.5">
                <span className="bg-lk-review size-2.5 rounded-full" /> Brindes
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-[#b9c4ca]" /> Em estoque
              </span>
            </span>
          }
        />
        <ul className={`${TABLE_WRAP} divide-lk-border divide-y`}>
          {ESTOQUE.map((p) => {
            const sold = soldUnits.get(p.sku) ?? 0;
            const gift = giftUnits.get(p.sku) ?? 0;
            const left = stockMap?.get(p.sku) ?? null;
            const word = (n: number) => (n === 1 ? p.unit[0] : p.unit[1]);
            return (
              <li
                key={p.sku}
                className="grid gap-4 px-5 py-5 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)_9rem] lg:items-center lg:gap-8"
              >
                <div className="min-w-0">
                  <p className="font-semibold">{p.name}</p>
                  <p className="text-lk-muted mt-0.5 text-xs">
                    {brl(p.priceCents)} · <Code>{p.sku}</Code>
                  </p>
                  <p className="text-lk-ink3 mt-1 text-xs">{p.note}</p>
                </div>
                <div className="flex min-w-0 flex-col gap-2">
                  <StockBar sold={sold} gift={gift} left={Math.max(0, left ?? 0)} />
                  <p className="text-lk-muted flex flex-wrap gap-x-4 text-xs tabular-nums">
                    <span>
                      <span className="text-lk-ink font-medium">{sold}</span> vendidos
                    </span>
                    {gift > 0 && (
                      <span>
                        <span className="text-lk-ink font-medium">{gift}</span> em brindes
                      </span>
                    )}
                    <span>
                      <span className="text-lk-ink font-medium">{left ?? "—"}</span> em estoque
                    </span>
                  </p>
                </div>
                <div className="lg:text-right">
                  <p
                    className={`text-[28px] leading-none font-semibold tracking-[-0.02em] tabular-nums ${
                      left === 0 ? "text-lk-muted/45" : "text-lk-action-strong"
                    }`}
                  >
                    {left ?? "—"}
                  </p>
                  <p className="text-lk-muted mt-1 text-xs">
                    {left === null ? "Bling sem resposta" : `${word(left)} no Bling`}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="text-lk-ink3 text-xs">
          Vendidos = pedidos pagos do site + vendas manuais com nota. Brindes = bonificações. O
          saldo é o do Bling (atualiza a cada minuto).
        </p>
      </section>
      <LotesAVenda
        lotes={lotesConcluidos.map((l) => ({
          codigo: l.codigo,
          latasBoas: l.latasBoas ?? 0,
          envaseEm: l.envaseEm,
          validade: l.validade,
          lataCents: totaisLote(l).lataReal,
        }))}
        latasEmEstoque={stockMap?.get("FERN-350") ?? null}
        hoje={hoje}
      />
    </>
  );

  return (
    <Frame aba={aba} counts={{ pedidos: toPrint.length + toDeliver.length + stuck.length }}>
      {aba === "producao" || aba === "compras" ? (
        <>
          <PageHeader
            eyebrow={
              aba === "producao"
                ? "Lotes, planejamento e ficha técnica"
                : "Estoque de insumos, pedidos de compra e fornecedores"
            }
            title={aba === "producao" ? "Produção" : "Compras e insumos"}
            actions={actions}
          />
          <Producao key={aba} initial={producao} modo={aba} />
        </>
      ) : aba === "notas" ? (
        <>
          <PageHeader
            eyebrow="Venda por fora do site ou brinde · na dúvida, para e chama o João"
            title="Emitir nota"
            actions={actions}
          />
          <EmitirNota
            vazio={rascunhoVazio()}
            recentes={(await listarPreps().catch(() => [])).slice(0, 20)}
          />
        </>
      ) : aba === "ideias" ? (
        <IdeiasView
          ideias={await garantirIdeiasIniciais()
            .catch(() => {})
            .then(() => listarIdeias())
            .catch(() => [])}
          hoje={hoje}
          actions={actions}
        />
      ) : aba === "caixas" ? (
        <CaixasView
          registros={await garantirIniciais()
            .catch(() => {})
            .then(() => listarCaixas())
            .catch(() => [])}
          pessoa={PESSOAS.includes(String(sp.p ?? "") as Pessoa) ? (String(sp.p) as Pessoa) : null}
          hoje={hoje}
          actions={actions}
        />
      ) : aba === "estoque" ? (
        estoqueView
      ) : aba === "clientes" ? (
        <ClientesView
          vendas={vendas}
          espera={waitlist.map((l) => ({
            id: l.id,
            nome: l.fields.nome ?? "",
            contato: l.fields.contato ?? "",
            produto: l.fields.produto ?? "",
            quando: l.createdAt,
          }))}
          pagina={Number.parseInt(String(sp.lp ?? "1"), 10) || 1}
          actions={actions}
          latas={LATAS_SKU}
        />
      ) : aba === "resultados" ? (
        <ResultadosView
          vendas={vendas}
          compras={producao.pedidos
            .filter((pc) => pc.data)
            .map((pc) => ({ data: pc.data!, totalCents: totalPedido(pc) }))}
          periodo={periodo}
          hoje={hoje}
          latas={LATAS_SKU}
          custoLata={custoLata}
          custoLataBase={custoLataBase}
          embalagemPackCents={plano.embalagemPackCents}
          valorInsumos={producao.insumos.reduce((n, i) => n + i.valorEstoqueCents, 0)}
          latasEmEstoque={stockMap?.get("FERN-350") ?? null}
          margens={[
            {
              nome: "Lata 350ml",
              preco: PRODUTOS.find((p) => p.sku === "FERN-350")!.priceCents,
              custo: custoLata,
            },
            {
              nome: "Six pack",
              preco: PRODUTOS.find((p) => p.sku === "FERN-350-6")!.priceCents,
              custo: custoLata === null ? null : custoLata * 6 + plano.embalagemPackCents,
            },
          ]}
          actions={actions}
        />
      ) : (
        <>
          {pedidosView}
          <VendasView
            semTopo
            vendas={vendas}
            periodo={periodo}
            hoje={hoje}
            latas={LATAS_SKU}
            actions={actions}
            pendentesNotas={
              (manual?.sales ?? []).filter(
                (m) => !NFE_OK.includes(m.situacao) && ![2, 4, 9].includes(m.situacao),
              ).length
            }
            erroNotas={manual?.error ?? null}
          />
        </>
      )}
    </Frame>
  );
}
