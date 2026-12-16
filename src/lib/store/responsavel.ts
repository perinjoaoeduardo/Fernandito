import "server-only";
import { kvDel, kvMGet, kvSet } from "@/lib/store/kv";

/**
 * "Responsável pela entrega": quem da equipe vai levar o pedido (ex.: Lorenzo
 * leva na pet, Nando entrega pra um amigo, vai pelo motorista). Só um lembrete
 * pra equipe não se perder; não muda a etapa do pedido.
 */
const key = (id: string) => `entrega:resp:${id}`;
const VALIDADE = 60 * 60 * 24 * 365; // 1 ano

/** Opções do seletor (dá pra escrever outro nome em "Outro"). */
export const RESPONSAVEIS = ["Lorenzo", "Matheus", "João", "Fernando", "Motorista"] as const;

export function limparResponsavel(nome: string) {
  return nome.replace(/\s+/g, " ").trim().slice(0, 30);
}

export async function salvarResponsavel(id: string, nome: string) {
  if (!id) return;
  const limpo = limparResponsavel(nome);
  if (limpo) await kvSet(key(id), limpo, VALIDADE);
  else await kvDel(key(id));
}

/** Responsáveis dos pedidos (id → nome), numa viagem só. */
export async function lerResponsaveis(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const values = await kvMGet(...ids.map(key)).catch(() => ids.map(() => null));
  ids.forEach((id, i) => {
    if (values[i]) out.set(id, values[i]!);
  });
  return out;
}
