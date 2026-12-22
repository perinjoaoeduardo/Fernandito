import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CIDADES, LUGARES_DE_EXEMPLO, ONDE } from "@/content/onde-encontrar";
import { PRELAUNCH } from "@/content/site";
import { OndeEncontrar } from "@/components/onde/OndeEncontrar";
import { FooterSection } from "@/components/sections/FooterSection";

type Props = { params: Promise<{ cidade?: string[] }> };

export const dynamicParams = false;

// Uma página pronta por cidade: o link do story já abre na cidade certa.
export function generateStaticParams() {
  return [{ cidade: [] as string[] }, ...CIDADES.map((c) => ({ cidade: [c.slug] }))];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const slug = (await params).cidade?.[0];
  const cidade = CIDADES.find((c) => c.slug === slug);
  return {
    title: cidade ? `Onde encontrar em ${cidade.nome}` : ONDE.title,
    description: cidade
      ? `Bares, mercados e lojas que vendem Fernandito em ${cidade.nome}.`
      : ONDE.description,
    ...(LUGARES_DE_EXEMPLO ? { robots: { index: false } } : {}),
  };
}

export default async function OndeEncontrarPage({ params }: Props) {
  if (PRELAUNCH.enabled) notFound();
  // Lista de mentira nunca vai pro ar.
  if (LUGARES_DE_EXEMPLO && process.env.VERCEL_ENV === "production") notFound();
  const slug = (await params).cidade?.[0] ?? null;
  return (
    <main>
      <OndeEncontrar cidadeInicial={slug} />
      <FooterSection />
    </main>
  );
}
