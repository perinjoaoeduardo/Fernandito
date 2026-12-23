import "server-only";
import { z } from "zod";
import { TRANSPORTADORAS, type Transportadora } from "@/lib/transportadoras";
import { kvGet, kvSet } from "@/lib/store/kv";

/**
 * De onde saem os envios por transportadora. Normal: Porto Alegre (o endereço
 * da empresa). Quando a equipe está em outro lugar (ex.: verão na praia), o
 * painel troca pra um endereço provisório: muda a cotação do frete e o
 * remetente das etiquetas NOVAS. O endereço fica só no banco (o repositório é
 * público). A nota fiscal não muda.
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

export type Origem = { provisoriaAtiva: boolean; provisoria: Provisoria | null };

export async function lerOrigem(): Promise<Origem> {
  const raw = await kvGet(KEY);
  return raw ? (JSON.parse(raw) as Origem) : { provisoriaAtiva: false, provisoria: null };
}

/** Endereço provisório em uso, ou `null` (sai de Porto Alegre, como sempre). */
export async function origemProvisoria(): Promise<Provisoria | null> {
  const o = await lerOrigem();
  return o.provisoriaAtiva ? o.provisoria : null;
}

export async function usarProvisoria(provisoria: Provisoria) {
  await kvSet(KEY, JSON.stringify({ provisoriaAtiva: true, provisoria } satisfies Origem));
}

/** Volta pra Porto Alegre; o endereço provisório fica guardado pra próxima. */
export async function usarPortoAlegre() {
  const { provisoria } = await lerOrigem();
  await kvSet(KEY, JSON.stringify({ provisoriaAtiva: false, provisoria } satisfies Origem));
}

export type { Transportadora };
