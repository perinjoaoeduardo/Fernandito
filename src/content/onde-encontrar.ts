/**
 * ONDE ENCONTRAR: os lugares que vendem Fernandito.
 *
 * Pra colocar um lugar: copie um bloco de `LUGARES` e preencha. `lat` e `lng`
 * saem do Google Maps (clique com o botão direito no lugar → o primeiro item
 * são os dois números). Cidade nova: uma linha em `CIDADES`. A contagem, o
 * mapa e a página da cidade (/onde-encontrar/<slug>) saem sozinhos daqui.
 *
 * Só entra lugar que topou aparecer. O repositório é público: nada de contato
 * pessoal do dono, só o que o cliente do lugar já pode saber.
 */

export const TIPOS = {
  bar: "Bar",
  restaurante: "Restaurante",
  mercado: "Mercado",
  bebidas: "Loja de bebidas",
  conveniencia: "Conveniência",
} as const;

export type Lugar = {
  id: string;
  nome: string;
  tipo: keyof typeof TIPOS;
  /** `slug` de uma das `CIDADES`. */
  cidade: string;
  bairro: string;
  endereco: string;
  lat: number;
  lng: number;
  /** Só o usuário, sem @. */
  instagram?: string;
};

export type Cidade = { slug: string; nome: string };

/**
 * `true` enquanto a lista é de mentira: a página avisa que é teste e NÃO abre
 * em produção. Trocar pra `false` quando os lugares de verdade entrarem.
 */
export const LUGARES_DE_EXEMPLO = true;

export const CIDADES: Cidade[] = [
  { slug: "porto-alegre", nome: "Porto Alegre" },
  { slug: "caxias-do-sul", nome: "Caxias do Sul" },
  { slug: "capao-da-canoa", nome: "Capão da Canoa" },
  { slug: "xangri-la", nome: "Xangri-lá" },
];

const exemplo = (
  n: number,
  tipo: Lugar["tipo"],
  cidade: string,
  bairro: string,
  lat: number,
  lng: number,
): Lugar => ({
  id: `exemplo-${n}`,
  nome: `${TIPOS[tipo]} exemplo ${n}`,
  tipo,
  cidade,
  bairro,
  endereco: `Rua de Exemplo, ${n * 100}`,
  lat,
  lng,
  instagram: n % 2 ? "toma.fernandito" : undefined,
});

export const LUGARES: Lugar[] = [
  exemplo(1, "bar", "porto-alegre", "Cidade Baixa", -30.0405, -51.2215),
  exemplo(2, "bar", "porto-alegre", "Moinhos de Vento", -30.0262, -51.2025),
  exemplo(3, "bebidas", "porto-alegre", "Rio Branco", -30.0365, -51.2005),
  exemplo(4, "mercado", "porto-alegre", "Bela Vista", -30.0345, -51.1875),
  exemplo(5, "restaurante", "porto-alegre", "Menino Deus", -30.0545, -51.2205),
  exemplo(6, "conveniencia", "porto-alegre", "Três Figueiras", -30.0265, -51.1705),
  exemplo(7, "bar", "caxias-do-sul", "São Pelegrino", -29.1655, -51.1915),
  exemplo(8, "bebidas", "caxias-do-sul", "Centro", -29.1682, -51.1794),
  exemplo(9, "mercado", "caxias-do-sul", "Panazzolo", -29.1745, -51.1735),
  exemplo(10, "restaurante", "capao-da-canoa", "Centro", -29.7605, -50.0135),
  exemplo(11, "conveniencia", "capao-da-canoa", "Zona Nova", -29.7535, -50.0095),
  exemplo(12, "mercado", "xangri-la", "Atlântida", -29.7795, -50.0265),
  exemplo(13, "bar", "xangri-la", "Centro", -29.8005, -50.0405),
];

export const ONDE = {
  title: "Onde encontrar",
  description: "Bares, mercados e lojas que vendem Fernandito perto de ti.",
  search: "Cidade, bairro ou lugar",
  near: "Perto de mim",
  nearLoading: "Procurando…",
  nearDenied: "Não deu pra pegar tua localização. Escolhe a cidade aqui embaixo.",
  nearOn: "Do mais perto pro mais longe",
  all: "Todas",
  directions: "Como chegar",
  onMap: "Ver no mapa",
  emptyTitle: "Ainda não chegamos aí.",
  emptyText: "Mas o Fernandito vai até ti: a gente entrega no Brasil todo.",
  onlineTitle: "Não tem perto de ti?",
  onlineText: "Pede pelo site que a gente entrega no Brasil todo.",
  onlineCta: "Comprar online",
  sellTitle: "Quer vender Fernandito?",
  sellText: "Bar, mercado, loja: chama a gente e entra no mapa.",
  sellCta: "Falar com a gente",
  mapFailed: "O mapa não carregou, mas a lista está aqui.",
  exampleNote: "Página de teste: os lugares abaixo são exemplos.",
};
