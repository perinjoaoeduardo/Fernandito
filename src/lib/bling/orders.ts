import "server-only";
import { getProductAny } from "@/lib/catalog";
import { isLocalShipping } from "@/lib/shipping";
import {
  IS_PRODUCTION,
  kvDel,
  kvGet,
  kvSAdd,
  kvSMembers,
  kvSRem,
  kvSet,
  kvSetNX,
} from "@/lib/store/kv";
import { getOrder, raiseAlert, saveOrder, type StoredOrder } from "@/lib/store/orders";
import { bling, BlingNotConnectedError, isBlingConnected } from "@/lib/bling/client";
import { queueFulfillment } from "@/lib/store/fulfillment";

/**
 * Pedido pago → pedido de venda no Bling (Prompt Loja #3).
 *
 * 1. Contato: procura pelo CPF; não achou → cria (nome, e-mail, celular,
 *    endereço).
 * 2. Itens pelo SKU (código igual no site e no Bling).
 * 3. Pedido de venda com `numeroLoja` = id do pedido do site (é por ele que
 *    não duplica: antes de criar, procura se já existe), frete, endereço de
 *    entrega (etiqueta) e uma parcela paga no Pix.
 *
 * Entra como "Em andamento" (já pago), na loja "Site Fernandito" e, em POA,
 * com a logística "Entrega própria POA". Contato ganha os campos
 * customizados "Aceita marketing" e "Confirmou 18+". A nota fiscal e o
 * envio continuam sendo feitos no Bling, como hoje.
 *
 * Falhou (Bling fora, token vencido…)? O pedido entra na fila `bling:retry`
 * e é reenviado a cada requisição relevante (no máximo 1x a cada 10 min,
 * `maybeRetryBling`) e pelo cron (/api/cron/bling). Nada se perde: o pedido
 * pago continua salvo no Redis.
 *
 * Preview/local: só envia com `BLING_SYNC_PREVIEW=1` (pra teste não virar
 * pedido de verdade no Bling sem querer). Pix simulado nunca vai.
 */

const RETRY_SET = "bling:retry";
// Baixas de estoque que o Bling recusou (ex.: 429 com várias vendas no mesmo
// segundo): tentadas de novo sozinhas; alerta só depois de BAIXA_TRIES.
const BAIXA_RETRY_SET = "bling:baixa:retry";
const BAIXA_TRIES = 4;
const SYNC_ENABLED = IS_PRODUCTION || process.env.BLING_SYNC_PREVIEW === "1";
const FORMA_PAGAMENTO_ID = Number(process.env.BLING_FORMA_PAGAMENTO_ID) || 0;
// Loja/canal "Site Fernandito": o "código da loja (API)" dela no Bling.
const LOJA_ID = Number(process.env.BLING_LOJA_ID) || 0;
// Situação ao entrar: 15 = "Em andamento" (o pedido só é criado DEPOIS do
// Pix pago, então já está em preparação). Trocar com BLING_SITUACAO_ID
// (6 = Em aberto).
const SITUACAO_ID = Number(process.env.BLING_SITUACAO_ID) || 15;
// Natureza de operação da venda ao consumidor final (definida pela
// contadora: "Venda de produção a não contribuinte - Consumidor final",
// CFOP 5101 no RS e 6107 fora, CSOSN 102). Fixa com BLING_NATUREZA_ID;
// sem ela, o site procura pelo nome no Bling.
const NATUREZA_ID = Number(process.env.BLING_NATUREZA_ID) || 0;
const NATUREZA_NOME = /n[ãa]o contribuinte.*consumidor final/i;

type Page<T> = { data: T[] };
type Created = { data: { id: number; numero?: number } };

/** Data de hoje no fuso de Brasília (AAAA-MM-DD). */
function today() {
  return new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const reais = (cents: number) => Math.round(cents) / 100;

// Campos customizados do contato (tipo "lógico"). Ids descobertos pelo nome
// no Bling (ou fixados pelas variáveis). Valor lógico: "1" marcado, "0" não.
const CAMPO_MARKETING = process.env.BLING_CAMPO_MARKETING_ID;
const CAMPO_MAIORIDADE = process.env.BLING_CAMPO_18_ID;
const LOGICO = (value: boolean) => (value ? "1" : "0");

type CampoCustom = { idCampoCustomizado: number; valor: string };

/** Ids dos campos "Aceita marketing" e "Confirmou 18+" (cache de 1 dia). */
async function contactFieldIds(): Promise<{ marketing?: number; maioridade?: number }> {
  if (CAMPO_MARKETING || CAMPO_MAIORIDADE)
    return {
      marketing: Number(CAMPO_MARKETING) || undefined,
      maioridade: Number(CAMPO_MAIORIDADE) || undefined,
    };
  const cached = await kvGet("bling:campos-contato");
  if (cached) return JSON.parse(cached) as { marketing?: number; maioridade?: number };
  const modules = await bling<Page<{ id: number; nome: string; modulo?: string }>>(
    "/campos-customizados/modulos",
  );
  const contatos = modules.data.find((m) => /contato/i.test(`${m.nome} ${m.modulo ?? ""}`));
  if (!contatos) return {};
  const fields = await bling<Page<{ id: number; nome: string }>>(
    `/campos-customizados/modulos/${contatos.id}`,
  );
  const norm = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const ids = {
    marketing: fields.data.find((f) => norm(f.nome).includes("marketing"))?.id,
    maioridade: fields.data.find((f) => /18/.test(f.nome))?.id,
  };
  await kvSet("bling:campos-contato", JSON.stringify(ids), 60 * 60 * 24);
  return ids;
}

async function contactCustomFields(order: StoredOrder): Promise<CampoCustom[]> {
  const ids = await contactFieldIds();
  const fields: CampoCustom[] = [];
  if (ids.marketing)
    fields.push({ idCampoCustomizado: ids.marketing, valor: LOGICO(order.marketingOptIn) });
  if (ids.maioridade)
    fields.push({ idCampoCustomizado: ids.maioridade, valor: LOGICO(order.ageConfirmed) });
  if (!fields.length)
    console.warn("[bling] campos 'Aceita marketing'/'Confirmou 18+' não encontrados");
  return fields;
}

async function findOrCreateContact(order: StoredOrder) {
  const { customer, address } = order;
  const campos = await contactCustomFields(order).catch((error: Error) => {
    console.error("[bling] campos customizados:", error.message);
    return [] as CampoCustom[];
  });
  const found = await bling<Page<{ id: number }>>(
    `/contatos?numeroDocumento=${customer.cpf}&limite=1`,
  );
  if (found.data[0]) {
    const id = found.data[0].id;
    // Cliente que já existe: atualiza só os dois campos (a escolha de
    // marketing mais recente vale). Falhar aqui não trava o pedido.
    if (campos.length) {
      try {
        const full = await bling<{
          data: Record<string, unknown> & { camposCustomizados?: CampoCustom[] };
        }>(`/contatos/${id}`);
        const others = (full.data.camposCustomizados ?? []).filter(
          (c) => !campos.some((n) => n.idCampoCustomizado === c.idCampoCustomizado),
        );
        await bling(`/contatos/${id}`, {
          method: "PUT",
          body: { ...full.data, camposCustomizados: [...others, ...campos] },
        });
      } catch (error) {
        console.error(`[bling] não atualizou campos do contato ${id}:`, (error as Error).message);
      }
    }
    return id;
  }
  const endereco = {
    endereco: address.street,
    numero: address.number,
    complemento: address.complement,
    bairro: address.neighborhood,
    cep: address.cep,
    municipio: address.city,
    uf: address.uf,
  };
  const base = {
    nome: customer.name,
    tipo: "F",
    situacao: "A",
    numeroDocumento: customer.cpf,
    email: customer.email,
    emailNotaFiscal: customer.email,
    indicadorIe: "9",
    endereco: { geral: endereco },
    ...(campos.length ? { camposCustomizados: campos } : {}),
  };
  // O Bling recusa o contato se o "celular" não parecer celular (ex.: número
  // que não começa com 9). Aí manda como telefone fixo e, se ainda recusar,
  // sem telefone: o pedido não pode ficar preso por isso (o telefone do
  // cliente continua no pedido do site e no painel).
  let created: Created;
  try {
    created = await bling<Created>("/contatos", {
      method: "POST",
      body: { ...base, celular: customer.phone },
    });
  } catch (error) {
    if (!/celular|telefone/i.test((error as Error).message)) throw error;
    console.error(`[bling] celular recusado (${order.id}), tentando como telefone`);
    try {
      created = await bling<Created>("/contatos", {
        method: "POST",
        body: { ...base, telefone: customer.phone },
      });
    } catch {
      created = await bling<Created>("/contatos", { method: "POST", body: base });
    }
  }
  return created.data.id;
}

// Logística "Entrega própria POA" (pedidos de Porto Alegre): o código do
// serviço vai em transporte.volumes[].servico. Descoberto pelo nome da
// logística no Bling (ou fixado em BLING_LOGISTICA_POA_SERVICO).
const LOGISTICA_POA_NOME = process.env.BLING_LOGISTICA_POA_NOME?.trim() || "Entrega própria POA";
const LOGISTICA_POA_SERVICO = process.env.BLING_LOGISTICA_POA_SERVICO?.trim();

async function poaLogisticsService(): Promise<string | null> {
  if (LOGISTICA_POA_SERVICO) return LOGISTICA_POA_SERVICO;
  const cached = await kvGet("bling:logistica-poa");
  if (cached) return cached;
  const list = await bling<Page<{ id: number; descricao: string }>>("/logisticas?situacao=H");
  const logistica = list.data.find((l) => l.descricao.trim() === LOGISTICA_POA_NOME);
  if (!logistica) return null;
  const detail = await bling<{
    data: { servicos?: { id: number; codigo?: string; descricao?: string }[] };
  }>(`/logisticas/${logistica.id}`);
  const servico = detail.data.servicos?.[0];
  const code = servico?.codigo || servico?.descricao || null;
  if (code) await kvSet("bling:logistica-poa", code, 60 * 60 * 24);
  return code;
}

/** id do produto no Bling pelo SKU. */
async function productIds(skus: string[]) {
  const query = skus.map((sku) => `codigos[]=${encodeURIComponent(sku)}`).join("&");
  const page = await bling<Page<{ id: number; codigo: string }>>(`/produtos?${query}`);
  const ids = new Map(page.data.map((p) => [p.codigo, p.id]));
  for (const sku of skus) if (!ids.has(sku)) throw new Error(`SKU ${sku} não existe no Bling`);
  return ids;
}

/**
 * Dá a baixa no estoque do Bling depois que a nota do pedido sai. A natureza
 * de operação das vendas do site não movimenta estoque no Bling (conferido
 * na venda nº 7), então o site faz a saída dos itens — uma vez por pedido
 * (`bling:baixa:<id>`), com a observação do pedido. Se o Bling passar a baixar
 * sozinho (configuração dele), desligue aqui com `BLING_BAIXA_SITE=0` na
 * Vercel, senão baixaria em dobro. Nunca lança: falhou → alerta, e o pedido
 * segue (o painel/checkup mostram a diferença).
 */
export async function baixarEstoqueBling(order: StoredOrder) {
  if (process.env.BLING_BAIXA_SITE === "0") return;
  // Pedido simulado (teste, sem Pix de verdade) não mexe no estoque do Bling.
  if (order.simulated && process.env.BLING_BAIXA_SIMULADOS !== "1") return;
  if (!(await kvSetNX(`bling:baixa:${order.id}`, "1", 60 * 60 * 24 * 400))) return;
  try {
    // Pack (composição no Bling): a saída é dos componentes (6 latas cada).
    const lines = order.items.flatMap((item) => {
      const parts = getProductAny(item.sku)?.stockComponents;
      return parts?.length
        ? parts.map((c) => ({ sku: c.sku, qty: c.qty * item.qty }))
        : [{ sku: item.sku, qty: item.qty }];
    });
    const skus = [...new Set(lines.map((line) => line.sku))];
    const [ids, depositos] = await Promise.all([
      productIds(skus),
      bling<Page<{ id: number; padrao?: boolean }>>("/depositos?situacao=1&limite=100"),
    ]);
    const deposito = depositos.data.find((d) => d.padrao) ?? depositos.data[0];
    if (!deposito) throw new Error("nenhum depósito ativo");
    for (const line of lines) {
      await bling("/estoques", {
        method: "POST",
        body: {
          produto: { id: ids.get(line.sku) },
          deposito: { id: deposito.id },
          operacao: "S",
          quantidade: line.qty,
          observacoes: `Baixa do pedido do site #${order.id}`,
        },
      });
    }
    console.info(`[bling] baixa de estoque do pedido ${order.id}`);
    await kvSRem(BAIXA_RETRY_SET, order.id).catch(() => {});
  } catch (error) {
    await kvDel(`bling:baixa:${order.id}`).catch(() => {});
    const message = (error as Error).message;
    console.error("[bling] baixa de estoque:", message);
    // Tenta de novo sozinho (fila); só pede a baixa à mão depois de várias.
    const triesKey = `bling:baixa:tries:${order.id}`;
    const tries = Number((await kvGet(triesKey).catch(() => null)) ?? 0) + 1;
    await kvSet(triesKey, String(tries), 60 * 60 * 24 * 30).catch(() => {});
    if (tries < BAIXA_TRIES) {
      await kvSAdd(BAIXA_RETRY_SET, order.id).catch(() => {});
    } else {
      await kvSRem(BAIXA_RETRY_SET, order.id).catch(() => {});
      await raiseAlert(
        order.id,
        `Baixa de estoque no Bling falhou ${tries}x (${message}) — dar a baixa à mão`,
      );
    }
  }
}

/** Refaz as baixas de estoque que o Bling recusou (uma por vez, com folga). */
export async function retryPendingBaixas() {
  const ids = await kvSMembers(BAIXA_RETRY_SET);
  for (const id of ids) {
    const order = await getOrder(id);
    if (!order) {
      await kvSRem(BAIXA_RETRY_SET, id);
      continue;
    }
    await baixarEstoqueBling(order);
    // Folga pro limite do Bling (~3 chamadas por segundo).
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
}

/** Forma de pagamento "Pix" do Bling (variável ou a primeira do tipo Pix). */
async function pixPaymentMethodId() {
  if (FORMA_PAGAMENTO_ID) return FORMA_PAGAMENTO_ID;
  const cached = await kvGet("bling:forma-pix");
  if (cached) return Number(cached);
  const page = await bling<Page<{ id: number; descricao: string; tipoPagamento: number }>>(
    "/formas-pagamentos?limite=100",
  );
  // 17 = "Pagamento Instantâneo (PIX)" na tabela de tipos da NF-e.
  const pix =
    page.data.find((f) => f.tipoPagamento === 17) ??
    page.data.find((f) => /pix/i.test(f.descricao));
  if (!pix)
    throw new Error(
      "Nenhuma forma de pagamento Pix no Bling (criar ou definir BLING_FORMA_PAGAMENTO_ID)",
    );
  await kvSet("bling:forma-pix", String(pix.id), 60 * 60 * 24);
  return pix.id;
}

/**
 * Forma de pagamento "Cartão de crédito" do Bling (variável
 * `BLING_FORMA_CARTAO_ID` ou a primeira do tipo 3 = cartão de crédito na
 * tabela da NF-e). Não tem → erro claro (o pedido fica na fila e tenta de novo).
 */
async function cardPaymentMethodId() {
  const fixed = Number(process.env.BLING_FORMA_CARTAO_ID) || 0;
  if (fixed) return fixed;
  const cached = await kvGet("bling:forma-cartao");
  if (cached) return Number(cached);
  const page = await bling<Page<{ id: number; descricao: string; tipoPagamento: number }>>(
    "/formas-pagamentos?limite=100",
  );
  const card =
    page.data.find((f) => f.tipoPagamento === 3) ??
    page.data.find((f) => /cr[eé]dito/i.test(f.descricao));
  if (!card)
    throw new Error(
      "Nenhuma forma de pagamento Cartão de crédito no Bling (criar ou definir BLING_FORMA_CARTAO_ID)",
    );
  await kvSet("bling:forma-cartao", String(card.id), 60 * 60 * 24);
  return card.id;
}

/** "Pix Mercado Pago 123" / "Cartão de crédito Mercado Pago 123 · 3x" */
function pagamentoTexto(order: StoredOrder) {
  if (order.manualPix) return "Pix MANUAL direto na conta (Mercado Pago fora)";
  if (order.card)
    return `Cartão de crédito Mercado Pago ${order.mpPaymentId ?? ""} · ${order.card.installments}x${
      order.card.brand ? ` ${order.card.brand}` : ""
    }`;
  return `Pix Mercado Pago ${order.mpPaymentId ?? ""}`.trim();
}

/**
 * Natureza "Venda de produção a não contribuinte - Consumidor final"
 * (variável ou procurada pelo nome; cache de 1 dia). Não achou → null e o
 * pedido vai sem natureza, aí o Bling usa a padrão de venda — que hoje é
 * essa mesma.
 */
async function salesNatureId(): Promise<number | null> {
  if (NATUREZA_ID) return NATUREZA_ID;
  const cached = await kvGet("bling:natureza-venda");
  if (cached) return Number(cached);
  try {
    const page = await bling<Page<{ id: number; descricao: string; situacao?: number }>>(
      "/naturezas-operacoes?limite=100",
    );
    const found = page.data.find((n) => NATUREZA_NOME.test(n.descricao) && n.situacao !== 0);
    if (!found) return null;
    await kvSet("bling:natureza-venda", String(found.id), 60 * 60 * 24);
    return found.id;
  } catch (error) {
    console.error("[bling] natureza de operação:", (error as Error).message);
    return null;
  }
}

async function createSalesOrder(order: StoredOrder) {
  // Já existe (reenvio, webhook repetido)? Usa o que está lá.
  const existing = await bling<Page<{ id: number; numero: number }>>(
    `/pedidos/vendas?numerosLojas[]=${encodeURIComponent(order.id)}`,
  );
  if (existing.data[0]) return existing.data[0];

  // Entrega própria (POA ou Caxias): mesma logística de transporte próprio.
  const local = isLocalShipping(order.shipping.id);
  const [contactId, ids, formaPagamento, servicoPoa, natureza] = await Promise.all([
    findOrCreateContact(order),
    productIds(order.items.map((i) => i.sku)),
    order.card ? cardPaymentMethodId() : pixPaymentMethodId(),
    local
      ? poaLogisticsService().catch((error: Error) => {
          console.error("[bling] logística POA:", error.message);
          return null;
        })
      : null,
    salesNatureId(),
  ]);
  const { address, shipping } = order;
  const date = today();

  const created = await bling<Created>("/pedidos/vendas", {
    method: "POST",
    body: {
      numeroLoja: order.id,
      data: date,
      dataSaida: date,
      dataPrevista: date,
      contato: { id: contactId },
      situacao: { id: SITUACAO_ID },
      ...(LOJA_ID ? { loja: { id: LOJA_ID } } : {}),
      ...(natureza ? { naturezaOperacao: { id: natureza } } : {}),
      itens: order.items.map((item) => ({
        produto: { id: ids.get(item.sku) },
        codigo: item.sku,
        descricao: item.name,
        unidade: "UN",
        quantidade: item.qty,
        valor: reais(item.unitPriceCents),
      })),
      transporte: {
        // 3 = transporte próprio (entrega POA); 0 = frete por conta do remetente.
        fretePorConta: local ? "3" : "0",
        frete: reais(shipping.priceCents),
        prazoEntrega: shipping.days.max,
        ...(servicoPoa ? { volumes: [{ servico: servicoPoa }] } : {}),
        etiqueta: {
          nome: order.customer.name,
          endereco: address.street,
          numero: address.number,
          complemento: address.complement,
          bairro: address.neighborhood,
          municipio: address.city,
          uf: address.uf,
          cep: address.cep,
        },
      },
      // Acréscimo do cartão (taxa repassada) entra como "outras despesas":
      // os produtos ficam com o preço de tabela e o total bate com o pago.
      ...(order.card?.acrescimoCents ? { outrasDespesas: reais(order.card.acrescimoCents) } : {}),
      parcelas: [
        {
          dataVencimento: date,
          valor: reais(order.totalCents),
          formaPagamento: { id: formaPagamento },
          observacoes: pagamentoTexto(order),
        },
      ],
      observacoes:
        `Pedido do site fernandito.com.br #${order.id}. Entrega: ${shipping.service} (${shipping.carrier}).` +
        (order.cupom ? " Frete grátis (cupom)." : ""),
      // Recado da pessoa nas observações INTERNAS: as "observações" comuns
      // podem ir pra nota fiscal, e um recado de presente não deve aparecer lá.
      observacoesInternas:
        (order.note ? `RECADO DO CLIENTE: ${order.note}\n\n` : "") +
        `Site #${order.id} · ${pagamentoTexto(order)} · pago em ${order.paidAt ?? "-"} · ` +
        `frete ${shipping.id} (${shipping.source})` +
        (order.card?.acrescimoCents
          ? ` · acréscimo do cartão R$ ${reais(order.card.acrescimoCents).toFixed(2).replace(".", ",")}`
          : "") +
        (order.cupom
          ? ` · CUPOM ${order.cupom}: frete grátis (custaria R$ ${reais(
              order.freteDescontoCents ?? 0,
            )
              .toFixed(2)
              .replace(".", ",")})`
          : "") +
        ` · maioridade declarada em ${order.ageConfirmedAt}` +
        (order.termsVersion
          ? ` · aceitou Termos v${order.termsVersion} e Privacidade v${order.privacyVersion}`
          : "") +
        (order.marketingOptIn ? " · aceitou receber novidades" : "") +
        (IS_PRODUCTION ? "" : " · PEDIDO DE TESTE (preview)"),
    },
  });
  return { id: created.data.id, numero: created.data.numero ?? null };
}

/**
 * Põe o pedido na fila do Bling ANTES de tentar enviar: se a função cair no
 * meio (tempo esgotado, Bling travado), ele continua na fila e o reenvio
 * pega. Só sai da fila quando o Bling confirmar.
 */
export async function queueForBling(orderId: string) {
  await kvSAdd(RETRY_SET, orderId);
}

/**
 * Envia o pedido pago pro Bling. Nunca lança: erro vira `order.bling.error`
 * + fila de reenvio.
 */
export async function syncOrderToBling(orderId: string) {
  const order = await getOrder(orderId);
  if (!order || order.status !== "paid" || order.bling?.orderId) {
    // Já está no Bling (ou nem existe): nada a fazer, sai da fila.
    if (!order || order.bling?.orderId) await kvSRem(RETRY_SET, orderId);
    return order;
  }
  if (order.simulated || !SYNC_ENABLED) {
    await kvSRem(RETRY_SET, order.id);
    console.info(
      `[bling] pedido ${order.id} não enviado (${order.simulated ? "Pix simulado" : "preview"})`,
    );
    return order;
  }
  try {
    if (!(await isBlingConnected())) throw new BlingNotConnectedError();
    const result = await createSalesOrder(order);
    order.bling = {
      orderId: result.id,
      number: result.numero ?? null,
      syncedAt: new Date().toISOString(),
      error: null,
    };
    await saveOrder(order);
    await kvSRem(RETRY_SET, order.id);
    // Próximo passo, automático: nota fiscal → etiqueta → rastreio.
    await queueFulfillment(order.id);
    console.info(
      `[bling] pedido ${order.id} → venda Bling ${result.id} (nº ${result.numero ?? "?"})`,
    );
  } catch (error) {
    const message = (error as Error).message;
    order.bling = { orderId: null, number: null, syncedAt: null, error: message };
    await saveOrder(order);
    await kvSAdd(RETRY_SET, order.id);
    console.error(`[bling] pedido ${order.id} falhou, vai pra fila:`, message);
  }
  return order;
}

/**
 * Reenvio "a cada requisição relevante" (status do Pix, checkout, webhook):
 * no máximo 1x a cada 10 min no site inteiro (trava no Redis). Roda depois
 * da resposta (`after`), sem atrasar ninguém. Funciona em qualquer plano da
 * Vercel — o cron é só a rede de segurança.
 */
// Freio por instância: não pergunta pro Redis a cada polling (economiza
// comandos do banco); no máximo 1x por minuto em cada instância.
let lastRetryCheck = 0;

export async function maybeRetryBling() {
  try {
    if (!SYNC_ENABLED) return;
    if (Date.now() - lastRetryCheck < 60_000) return;
    lastRetryCheck = Date.now();
    // Baixas de estoque recusadas: refaz a cada ~2 min (independe da fila de pedidos).
    if (
      (await kvSMembers(BAIXA_RETRY_SET)).length > 0 &&
      (await kvSetNX("bling:baixa:retry-tick", "1", 2 * 60))
    )
      await retryPendingBaixas();
    // Fila vazia → nem gasta a vez (o próximo pedido que falhar não espera 10 min).
    if ((await kvSMembers(RETRY_SET)).length === 0) return;
    if (!(await kvSetNX("bling:retry-tick", "1", 10 * 60))) return;
    await retryPendingBlingOrders();
  } catch (error) {
    console.error("[bling] reenvio oportunista:", (error as Error).message);
  }
}

/** Cron: reenvia o que ficou na fila. */
export async function retryPendingBlingOrders() {
  const ids = await kvSMembers(RETRY_SET);
  const results: { id: string; ok: boolean; error?: string | null }[] = [];
  for (const id of ids) {
    const order = await syncOrderToBling(id);
    if (!order) await kvSRem(RETRY_SET, id);
    results.push({ id, ok: Boolean(order?.bling?.orderId), error: order?.bling?.error });
  }
  return results;
}

/**
 * Estoque antes de gerar o Pix: saldo virtual (físico menos o reservado em
 * pedidos abertos) do Bling. Bling desconectado → não bloqueia a venda
 * (`null`), só registra no log.
 */
export async function blingStock(skus: string[]): Promise<Map<string, number> | null> {
  try {
    if (!(await isBlingConnected())) return null;
    // Produto composto (six pack = 6 latas): o que vale é o saldo dos
    // componentes (a baixa sai deles), não o número do próprio pack no Bling.
    const parts = (sku: string) => getProductAny(sku)?.stockComponents ?? [];
    const all = [...new Set([...skus, ...skus.flatMap((sku) => parts(sku).map((c) => c.sku))])];
    const ids = await productIds(all);
    const query = [...ids.values()].map((id) => `idsProdutos[]=${id}`).join("&");
    const page = await bling<Page<{ produto: { id: number }; saldoVirtualTotal: number }>>(
      `/estoques/saldos?${query}`,
    );
    const byId = new Map(page.data.map((row) => [row.produto.id, row.saldoVirtualTotal]));
    const of = (sku: string) => byId.get(ids.get(sku)!) ?? 0;
    const available = (sku: string) => {
      const comps = parts(sku);
      if (!comps.length) return of(sku);
      return Math.min(...comps.map((c) => Math.floor(of(c.sku) / c.qty)));
    };
    return new Map(skus.map((sku) => [sku, available(sku)]));
  } catch (error) {
    console.error("[bling] não deu pra conferir estoque:", (error as Error).message);
    return null;
  }
}
