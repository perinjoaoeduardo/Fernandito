import "server-only";
import { z } from "zod";
import { TRANSPORTADORAS } from "@/lib/transportadoras";
import { kvGet, kvSet } from "@/lib/store/kv";

/**
 * De onde saem os envios por transportadora: Porto Alegre (endereço da
 * empresa) ou Xangri-lá (verão). O painel troca com um clique: muda a cotação
 * do frete e o remetente das etiquetas NOVAS. A nota fiscal não muda. O
 * endereço de Xangri-lá fica só no banco: o repositório é público.
 */
const KEY = "envio:origem";

const texto = (max: number) => z.string().trim().min(1).max(max);
export const provisoriaSchema = z.object({
  rua: texto(80),
  numero: texto(20),
  complemento: z.string().trim().max(60),
  bairro: texto(60),
  cidade: texto(60),
  cep: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().length(8)),
  telefone: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().regex(/^(\d{10,11})?$/)),
  /** As que têm ponto de postagem perto desse endereço. */
  transportadoras: z.array(z.enum(TRANSPORTADORAS)).min(1),
});
export type Provisoria = z.infer<typeof provisoriaSchema>;

type Guardado = { provisoriaAtiva: boolean; provisoria: Provisoria | null };

async function ler(): Promise<Guardado> {
  const raw = await kvGet(KEY);
  return raw ? (JSON.parse(raw) as Guardado) : { provisoriaAtiva: false, provisoria: null };
}

export type Origem = "poa" | "xangrila";

/** `temXangrila`: o endereço de lá já foi guardado (senão não dá pra trocar). */
export async function lerOrigem(): Promise<{ origem: Origem; temXangrila: boolean }> {
  const o = await ler();
  return {
    origem: o.provisoriaAtiva && o.provisoria ? "xangrila" : "poa",
    temXangrila: Boolean(o.provisoria),
  };
}

/** Endereço de Xangri-lá se é de lá que sai, ou `null` (Porto Alegre). */
export async function origemProvisoria(): Promise<Provisoria | null> {
  const o = await ler();
  return o.provisoriaAtiva ? o.provisoria : null;
}

export async function salvarOrigem(origem: Origem, endereco?: Provisoria) {
  const provisoria = endereco ?? (await ler()).provisoria;
  await kvSet(
    KEY,
    JSON.stringify({ provisoriaAtiva: origem === "xangrila", provisoria } satisfies Guardado),
  );
}
