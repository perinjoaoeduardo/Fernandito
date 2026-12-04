import type { Promo } from "@/lib/promo";
/**
 * Catálogo da loja. Os SKUs são IGUAIS aos cadastrados no Bling — é por
 * eles que o pedido vai ser criado lá (prompt de integração). Só produto com
 * `active: true` aparece no site.
 *
 * Preço SEMPRE em centavos (inteiro): R$ 100,00 = 10000.
 */

export type ProductImage = {
  /** `null` = placeholder verde com o nome (ver PhotoSlot). */
  src: string | null;
  alt: string;
  placeholder: string;
};

/** Ícone do cartão "O que vem no kit" (ver `ContentIconView`). */
export type ContentIcon = "can" | "cup" | "sticker";

export type Product = {
  sku: string;
  /** Endereço da página do produto: /comprar/<slug>. */
  slug: string;
  /** Nome curto do cartão da Loja ("Six pack"); sem ele, o nome sem o subtítulo. */
  shortName?: string;
  /** Ordem na Loja (menor primeiro). Esgotado vai pro fim de qualquer jeito. */
  position: number;
  /** Selo da foto ("Pré-lançamento · Edição limitada"); sem ele, o padrão da loja. */
  badge?: string;
  /** Botão da chamada na home ("Ver o six pack"); padrão: o da loja. */
  teaserCta?: string;
  /** Título da lista "O que vem…" (padrão: o da loja, "O que vem no kit"). */
  contentsTitle?: string;
  /** Produto montado de outros (ex.: pack = 6 latas): a baixa no Bling sai
   * dos componentes, porque o estoque do pack lá é calculado a partir deles. */
  stockComponents?: { sku: string; qty: number }[];
  name: string;
  /** Descrição curta, uma frase. */
  description: string;
  /** O que vem dentro (lista curta, mostrada na página de compra). */
  contents: { icon: ContentIcon; qty: string; label: string }[];
  priceCents: number;
  /** Promoção com hora pra acabar (src/lib/promo.ts). Vale no site e no Pix. */
  promo?: Promo;
  images: ProductImage[];
  /** Máximo por pedido. */
  maxQty: number;
  /** Peso e dimensões da embalagem pronta pra envio — usados na cotação de
   * frete (Melhor Envio). PLACEHOLDER: medir a caixa real. */
  shipping: { weightKg: number; widthCm: number; heightCm: number; lengthCm: number };
  /** Teto de unidades à venda, contado pelo PRÓPRIO site (não depende do
   * Bling): chegou nele, esgota. `null` = sem teto (só o estoque do Bling). */
  stockCap: number | null;
  active: boolean;
  /** Aparece na Loja e tem página, mas ainda não vende: botão "Em breve" e
   * "Me avise quando chegar". Tira (ou `false`) no dia de abrir a venda. */
  comingSoon?: boolean;
};

/** Preço de teste (só pro teste de R$ 1). */
export const TEST_PRICE =
  Number(process.env.NEXT_PUBLIC_PRECO_TESTE_CENTAVOS) > 0
    ? Number(process.env.NEXT_PUBLIC_PRECO_TESTE_CENTAVOS)
    : null;

export const PRODUCTS: Product[] = [
  {
    sku: "FERN-KIT-PRE",
    slug: "kit-pre-lancamento",
    position: 3,
    name: "Kit Fernandito Pré-Lançamento",
    description:
      "A primeira leva do Fernandito. Pra ti que é fã e quer provar antes de todo mundo.",
    contents: [
      { icon: "can", qty: "2", label: "latas 350ml" },
      { icon: "cup", qty: "1", label: "copo Fernandito" },
      { icon: "sticker", qty: "5", label: "adesivos" },
    ],
    // R$ 89,90 (igual ao cadastro no Bling). Teste de R$ 1: a variável
    // NEXT_PUBLIC_PRECO_TESTE_CENTAVOS=100 na Vercel troca o preço (+ redeploy).
    // DESLIGAR depois do teste — o check-up (/api/loja/checkup) avisa.
    priceCents: TEST_PRICE ?? 8990,
    images: [
      // Fotos do press kit (public/images/kit, reduzidas pra 2000px; o
      // next/image entrega no tamanho de cada tela).
      {
        src: "/images/kit/kit-caixa.jpg",
        alt: "Kit Fernandito aberto: 2 latas, o copo e os adesivos na caixa com palha",
        placeholder: "Foto do kit",
      },
      {
        src: "/images/kit/kit-copo.jpg",
        alt: "Copo Fernandito com fernet com cola e gelo",
        placeholder: "Foto: copo",
      },
      {
        src: "/images/kit/kit-adesivos.jpg",
        alt: "Adesivos do Fernandito espalhados sobre fundo verde",
        placeholder: "Foto: adesivos",
      },
      {
        src: "/images/kit/kit-carta.jpg",
        alt: "Carta de boas-vindas que vai dentro do kit",
        placeholder: "Foto: carta",
      },
    ],
    // Por pedido (não existe limite por CPF): 10 kits.
    maxQty: 10,
    // Igual ao cadastro no Bling: caixa 19 × 19 × 6,5 cm, 1,2 kg.
    shipping: { weightKg: 1.2, widthCm: 19, heightCm: 6.5, lengthCm: 19 },
    // O teto conta os já vendidos: 54 da 1ª leva + 105 liberados (100 em 30/10,
    // +4 em 31/10, +1 em 1/11) = 159. O Bling começou com 108 (contagem
    // física). Site público esgotado; os últimos kits saem só pelo link
    // especial (src/lib/especial.ts, lotes próprios). Em 06/11: 2 no link.
    stockCap: 159,
    active: true,
  },
  {
    sku: "FERN-350-6",
    slug: "six-pack",
    position: 1,
    shortName: "Six pack",
    // TESTE (branch sixpack): preço, texto, fotos e teto ainda a confirmar.
    name: "Six Pack Fernandito",
    badge: "Novo · Six pack",
    teaserCta: "Ver o six pack",
    contentsTitle: "O que vem no pack",
    description: "6 latas de Fernandito, pronto pra abrir e dividir.",
    contents: [{ icon: "can", qty: "6", label: "latas 350ml" }],
    // R$ 94,99 (igual ao cadastro no Bling).
    priceCents: 9499,
    // BLACK FRIDAY (27/11): R$ 79,90 até meia-noite de Brasília. Depois disso
    // volta sozinho pros R$ 94,99 (pode apagar este bloco com calma).
    promo: { priceCents: 7990, fim: "2026-11-28T00:00:00-03:00", selo: "Black Friday" },
    images: [
      {
        src: "/images/sixpack/sixpack-caixas.jpg",
        alt: "Duas caixas do six pack Fernandito, uma lata saindo da caixa, fundo verde",
        placeholder: "Foto do six pack",
      },
      {
        src: "/images/sixpack/sixpack-mao.jpg",
        alt: "Mão tirando uma lata de Fernandito da caixa do six pack",
        placeholder: "Foto: tirando a lata",
      },
      {
        src: "/images/sixpack/sixpack-de-cima.jpg",
        alt: "Six pack visto de cima com as 6 latas nas divisórias",
        placeholder: "Foto: de cima",
      },
      {
        src: "/images/sixpack/sixpack-dupla.jpg",
        alt: "Dois six packs abertos lado a lado",
        placeholder: "Foto: dois packs",
      },
      {
        src: "/images/sixpack/sixpack-latas-geladas.jpg",
        alt: "Duas latas de Fernandito geladas, suadas, em fundo escuro",
        placeholder: "Foto: latas geladas",
      },
    ],
    // Até 6 packs por pedido.
    maxQty: 6,
    // Igual ao cadastro no Bling: caixa 24 (compr.) × 13,8 (larg.) × 16,4 (alt.) cm, 2,5 kg.
    shipping: { weightKg: 2.5, widthCm: 13.8, heightCm: 16.4, lengthCm: 24 },
    // Teto ACUMULADO de packs vendidos pelo site (o contador nunca zera).
    // 1º lote (06/11): 37, esgotado. 2º lote (24/11): +100 → 137. Envase
    // completo do 2º lote (26/11): Bling foi de 294 pra 1999 latas (49 → 333
    // packs), +284 → 421. Caixa com a equipe continua no estoque (só sai
    // quando é entregue). Pack que sai do site conta aqui; venda por fora não
    // (o Bling limita junto: vale o menor). Pra liberar mais: sobe este
    // número (e o estoque das latas no Bling).
    stockCap: 421,
    // No Bling o pack é composição de 6 latas: a baixa sai das latas.
    stockComponents: [{ sku: "FERN-350", qty: 6 }],
    active: true,
    // Vitrine antes da venda: aparece, mas a compra mostra "Em breve".
    comingSoon: false,
  },
  {
    // 2 PACK (no ar em 04/12): caixinha com 2 latas. R$ 39,90 (no Bling
    // ainda está 44,90; o pedido do site entra com o preço do site).
    // Fotos: capa = latas no fundo escuro; depois caixa aberta e fechada.
    sku: "FERN-350-2",
    slug: "2-pack",
    position: 2,
    shortName: "2 Pack",
    name: "2 Pack Fernandito",
    badge: "Novo · 2 Pack",
    teaserCta: "Ver o 2 pack",
    contentsTitle: "O que vem no pack",
    description: "2 latas de Fernandito numa caixinha, pra provar ou presentear.",
    contents: [{ icon: "can", qty: "2", label: "latas 350ml" }],
    priceCents: 3990,
    images: [
      {
        src: "/images/2pack/2pack-latas.jpg",
        alt: "Duas latas de Fernandito geladas, suadas, em fundo verde-escuro",
        placeholder: "Foto do 2 pack",
      },
      {
        src: "/images/2pack/2pack-caixa.jpg",
        alt: "Caixinha do 2 Pack aberta com 2 latas de Fernandito no papel kraft",
        placeholder: "Foto: caixa aberta",
      },
      {
        src: "/images/2pack/2pack-fechada.jpg",
        alt: "Caixinha do 2 Pack fechada, com o cavalo da Fernandito, no meio do capim",
        placeholder: "Foto: caixa fechada",
      },
    ],
    maxQty: 10,
    // Igual ao cadastro no Bling: caixa 20 × 10 × 16 cm, 0,74 kg (2 latas).
    shipping: { weightKg: 0.74, widthCm: 10, heightCm: 16, lengthCm: 20 },
    // Teto ACUMULADO de 2 packs vendidos pelo site (04/12: 50). Pra liberar
    // mais: sobe este número. O Bling limita junto (composição de 2 latas).
    stockCap: 50,
    stockComponents: [{ sku: "FERN-350", qty: 2 }],
    active: true,
  },
];

export const ACTIVE_PRODUCTS = PRODUCTS.filter((product) => product.active);

/** Produto ativo pelo SKU (inativo ou inexistente → undefined). */
export function getProduct(sku: string) {
  return ACTIVE_PRODUCTS.find((product) => product.sku === sku);
}

/** Qualquer produto do catálogo pelo SKU, ativo ou não (pedidos antigos). */
export function getProductAny(sku: string) {
  return PRODUCTS.find((product) => product.sku === sku);
}

/** Produto ativo pelo endereço da página (/comprar/<slug>). */
export function getProductBySlug(slug: string) {
  return ACTIVE_PRODUCTS.find((product) => product.slug === slug);
}

/** O que a home mostra na chamada da loja: o primeiro da Loja (posição). */
export const HOME_PRODUCT = [...ACTIVE_PRODUCTS].sort((a, b) => a.position - b.position)[0];

/** O produto em destaque na seção/página de compra. */
export const FEATURED_PRODUCT = ACTIVE_PRODUCTS[0];

/** Divide o nome em título e subtítulo na palavra com hífen
 * ("Kit Fernandito" + "Pré-Lançamento"). Sem hífen, só o título. */
export function splitName(name: string) {
  const words = name.split(" ");
  const at = words.findIndex((word) => word.includes("-"));
  if (at <= 0) return { main: name, sub: "" };
  return { main: words.slice(0, at).join(" "), sub: words.slice(at).join(" ") };
}
