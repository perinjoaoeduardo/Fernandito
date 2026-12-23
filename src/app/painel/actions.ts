"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { syncManualSales } from "@/lib/bling/manual";
import { retryPendingBlingOrders } from "@/lib/bling/orders";
import { painelAuthed, painelLogin, painelLogout, passwordOk } from "@/lib/painel";
import { cancelTestOrder, reconcileOpenOrders } from "@/lib/store/checkout";
import {
  advanceAllFulfillments,
  advanceFulfillment,
  markLocalDelivered,
  markPosted,
  unmarkLocalDelivered,
  reshipLabel,
  shipByMail,
  switchToHandDelivery,
  usarNotaNova,
} from "@/lib/store/fulfillment";
import {
  advanceAvulsos,
  markAvulsoDelivered,
  markAvulsoPosted,
  unmarkAvulsoDelivered,
} from "@/lib/store/avulsos";
import { markNfDelivered, unmarkNfDelivered } from "@/lib/store/fora-do-site";
import { provisoriaSchema, salvarOrigem } from "@/lib/store/origem";
import { salvarResponsavel } from "@/lib/store/responsavel";
import { adicionarCaixa, apagarCaixa, type Pessoa, type TipoCaixa } from "@/lib/caixas";
import { adicionarIdeia, apagarIdeia, type Categoria } from "@/lib/ideias";
import { kvDel, kvGet, kvSet, rateLimit } from "@/lib/store/kv";
import {
  PRODUCAO_BACKUP_V1,
  PRODUCAO_KEY,
  producaoSchema,
  type ProducaoData,
} from "@/lib/producao";

export async function entrar(_prev: { error: string } | null, form: FormData) {
  const h = await headers();
  const ip =
    h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  // 8 tentativas a cada 10 min por IP.
  if (!(await rateLimit("painel-login", ip, 8, 600)))
    return { error: "Muitas tentativas. Espera uns minutos." };
  if (!passwordOk(String(form.get("senha") ?? ""))) return { error: "Senha errada." };
  await painelLogin(form.get("lembrar") === "on");
  redirect("/painel");
}

export async function sair() {
  await painelLogout();
  redirect("/painel");
}

/** Confere Pix abertos, reenvia a fila do Bling e empurra os envios. */
export async function atualizar() {
  if (!(await painelAuthed())) redirect("/painel");
  await reconcileOpenOrders().catch(() => {});
  await retryPendingBlingOrders().catch(() => {});
  await advanceAllFulfillments().catch(() => {});
  await advanceAvulsos().catch(() => {});
  await syncManualSales();
  redirect("/painel");
}

/** Empurra só os pedidos em andamento (nota/etiqueta) — usado pelo auto-atualizar da tela. */
export async function avancarPedidos(ids: string[]) {
  if (!(await painelAuthed())) return;
  const validos = ids.filter((id) => /^[\w-]{6,40}$/.test(id)).slice(0, 6);
  await Promise.all(validos.map((id) => advanceFulfillment(id).catch(() => null)));
}

const backTo = (form: FormData) => {
  const back = String(form.get("back") ?? "");
  return back.startsWith("/painel") && !back.startsWith("//") ? back : "/painel";
};

/** "Já postei": tira de "Imprimir" e põe em "A caminho". */
export async function marcarPostado(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const id = String(form.get("id") ?? "");
  if (!(await markAvulsoPosted(id))) await markPosted(id);
  redirect(backTo(form));
}

/**
 * "Etiqueta nova": a transportadora recusou/devolveu o pacote. Compra outra
 * etiqueta (mesma nota) por outra transportadora; o pedido volta pra Imprimir.
 */
export async function refazerEtiqueta(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  if (form.get("confirmo") !== "on") redirect(backTo(form));
  const servico = String(form.get("servico") ?? "");
  await reshipLabel(String(form.get("id") ?? ""), /^me-\d+$/.test(servico) ? servico : undefined);
  redirect(backTo(form));
}

/**
 * "Enviar pelo correio": pedido de entrega própria que não vai ser entregue em
 * mãos. Compra a etiqueta pela transportadora escolhida (mesma nota).
 */
export async function enviarPeloCorreio(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  if (form.get("confirmo") !== "on") redirect(backTo(form));
  const servico = String(form.get("servico") ?? "");
  if (/^me-\d+$/.test(servico)) await shipByMail(String(form.get("id") ?? ""), servico);
  redirect(backTo(form));
}

/**
 * "Entregar em mãos": pedido que ia pelo correio (ainda não postado) passa pra
 * entrega própria. A etiqueta é cancelada à mão no Melhor Envio.
 */
export async function entregarEmMaos(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  if (form.get("confirmo") !== "on") redirect(backTo(form));
  await switchToHandDelivery(String(form.get("id") ?? ""));
  redirect(backTo(form));
}

/** Entrega própria (Porto Alegre) feita: tira da lista "pra entregar". */
export async function marcarEntregue(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const id = String(form.get("id") ?? "");
  // Segunda etapa: só marca se a caixa "Confirmo que foi entregue" do modal veio marcada.
  if (form.get("confirmo") !== "on") redirect(backTo(form));
  // Fora do site: brinde/venda só com a nota ("NF 000209") ou envio avulso
  // (etiqueta pelo link); senão, pedido do site com entrega própria.
  if (id.startsWith("NF ")) await markNfDelivered(id.slice(3));
  else if (!(await markAvulsoDelivered(id))) await markLocalDelivered(id);
  // Volta pra mesma lista (filtro, busca e página) em que a pessoa estava.
  redirect(backTo(form));
}

/** Etiqueta recusada porque a nota está em outro envio: usa outra nota. */
export async function trocarNota(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const numero = Number(String(form.get("nota") ?? "").replace(/\D/g, ""));
  if (numero > 0) await usarNotaNova(String(form.get("id") ?? ""), numero);
  redirect(backTo(form));
}

/** "Envios saindo de": Porto Alegre ou Xangri-lá. */
export async function trocarOrigem(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const origem = form.get("origem");
  if (origem === "poa" || origem === "xangrila") {
    // Primeira vez: o endereço vem do link e fica guardado.
    const novo = form.has("rua")
      ? provisoriaSchema.safeParse({
          ...Object.fromEntries(form),
          transportadoras: form.getAll("transportadoras"),
        })
      : null;
    if (!novo || novo.success) await salvarOrigem(origem, novo?.data);
  }
  // Vindo do link com #, o redirect sozinho mostrava a tela antiga.
  revalidatePath("/painel");
  redirect(backTo(form));
}

/** "Responsável pela entrega": quem vai levar o pedido (só um lembrete). */
export async function definirResponsavel(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const id = String(form.get("id") ?? "");
  if (!id || id.length > 60) return;
  await salvarResponsavel(id, String(form.get("responsavel") ?? ""));
  revalidatePath("/painel");
}

/** Pedido de TESTE (simulado) preso aguardando: cancela e devolve o estoque. */
export async function cancelarTeste(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  await cancelTestOrder(String(form.get("id") ?? ""));
  redirect(backTo(form));
}

/** Desfaz o "Marcar entregue" (clicou sem querer): volta pra etapa de antes. */
export async function desmarcarEntregue(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const id = String(form.get("id") ?? "");
  if (id.startsWith("NF ")) await unmarkNfDelivered(id.slice(3));
  else if (!(await unmarkAvulsoDelivered(id))) await unmarkLocalDelivered(id);
  redirect(backTo(form));
}

/** Aba Produção: salva insumos, fornecedores, receita e plano (cadastro da equipe). */
export async function salvarProducao(
  data: ProducaoData,
): Promise<{ ok: boolean; error?: string; at?: string }> {
  if (!(await painelAuthed())) return { ok: false, error: "Sessão expirou. Entra de novo." };
  const parsed = producaoSchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: "Algum campo ficou inválido." };
  const at = new Date().toISOString();
  // 1ª gravação no formato novo: guarda uma cópia do cadastro antigo.
  const before = await kvGet(PRODUCAO_KEY).catch(() => null);
  if (before && !before.includes('"versao":2'))
    await kvSet(PRODUCAO_BACKUP_V1, before).catch(() => {});
  // Cópia de segurança de cada gravação (30 dias): se alguém salvar por cima
  // do cadastro de outra pessoa, dá pra recuperar.
  if (before) await kvSet(`${PRODUCAO_KEY}:bak:${at}`, before, 60 * 60 * 24 * 30).catch(() => {});
  await kvSet(PRODUCAO_KEY, JSON.stringify({ ...parsed.data, atualizadoEm: at }));
  return { ok: true, at };
}

/** Caixas da equipe: lança um movimento (pegou, entregou, brinde, passou…). */
export async function registrarCaixas(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  const para = String(form.get("para") ?? "");
  const tipo = String(form.get("tipo") ?? "");
  await adicionarCaixa({
    id: crypto.randomUUID(),
    pessoa: String(form.get("pessoa") ?? "") as Pessoa,
    tipo: tipo as TipoCaixa,
    qtd: Math.trunc(Number(form.get("qtd") ?? 0)),
    destino: String(form.get("destino") ?? ""),
    // "Passou pra": só vale no tipo "passou" e pra outra pessoa.
    para: tipo === "passou" && para && para !== form.get("pessoa") ? (para as Pessoa) : null,
    nota: String(form.get("nota") ?? ""),
    data: String(form.get("data") ?? ""),
    criadoEm: new Date().toISOString(),
  }).catch(() => {});
  redirect(backTo(form));
}

/** Caixas da equipe: apaga um lançamento errado (fica cópia por 30 dias). */
export async function apagarRegistroCaixa(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  await apagarCaixa(String(form.get("id") ?? ""));
  redirect(backTo(form));
}

/** Apaga os alertas do painel (a caixa vermelha). Pedidos e o resto ficam. */
export async function limparAlertas() {
  if (!(await painelAuthed())) redirect("/painel");
  await kvDel("loja:alertas");
  redirect("/painel");
}

/** Ideias: cola um post-it novo no mural. */
export async function registrarIdeia(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  await adicionarIdeia({
    id: crypto.randomUUID(),
    categoria: String(form.get("categoria") ?? "outras") as Categoria,
    texto: String(form.get("texto") ?? ""),
    data: String(form.get("data") ?? ""),
    criadoEm: new Date().toISOString(),
  }).catch(() => {});
  redirect("/painel?aba=ideias");
}

/** Ideias: tira um post-it do mural (fica cópia por 30 dias). */
export async function apagarIdeiaAction(form: FormData) {
  if (!(await painelAuthed())) redirect("/painel");
  await apagarIdeia(String(form.get("id") ?? ""));
  redirect("/painel?aba=ideias");
}
