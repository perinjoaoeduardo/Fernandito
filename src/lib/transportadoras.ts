/** Transportadoras do checkout (nome da empresa no Melhor Envio). Correios
 * não: não levam bebida alcoólica. LATAM Cargo saiu em 22/12/2026 (problemas
 * repetidos com os envios). */
export const TRANSPORTADORAS = ["Jadlog", "J&T Express", "Loggi"] as const;
export type Transportadora = (typeof TRANSPORTADORAS)[number];

// O nome varia no Melhor Envio ("JeT", "J&T"...): compara assim.
const NOMES: Record<Transportadora, RegExp> = {
  Jadlog: /jadlog/i,
  "J&T Express": /j\s*(&|e)\s*t/i,
  Loggi: /loggi/i,
};

/** A transportadora é uma das liberadas? */
export function transportadoraLiberada(
  nome: string | undefined,
  liberadas: readonly Transportadora[] = TRANSPORTADORAS,
) {
  return Boolean(nome && liberadas.some((t) => NOMES[t].test(nome)));
}
