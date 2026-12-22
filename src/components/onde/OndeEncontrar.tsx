"use client";

import { clsx } from "clsx";
import { LocateFixed, Navigation, Search, X } from "lucide-react";
import dynamic from "next/dynamic";
import NextLink from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { InstagramIcon } from "@/components/ui/icons";
import {
  CIDADES,
  LUGARES,
  LUGARES_DE_EXEMPLO,
  ONDE,
  TIPOS,
  type Lugar,
} from "@/content/onde-encontrar";

const Mapa = dynamic(() => import("./Mapa"), { ssr: false });

type Ponto = { lat: number; lng: number };

const simples = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const nomeCidade = (slug: string) => CIDADES.find((c) => c.slug === slug)?.nome ?? "";
const doSlug = (slug: string) => LUGARES.filter((l) => l.cidade === slug).length;
const lugaresTexto = (n: number) => `${n} ${n === 1 ? "lugar" : "lugares"}`;

/** Distância em km (linha reta). */
function km(a: Ponto, b: Ponto) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const kmTexto = (d: number) =>
  d < 1
    ? `${Math.max(50, Math.round(d * 20) * 50)} m`
    : `${d.toLocaleString("pt-BR", { maximumFractionDigits: d < 10 ? 1 : 0 })} km`;

const rota = (l: Lugar) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${l.nome}, ${l.endereco}, ${nomeCidade(l.cidade)} - RS`,
  )}`;

function Acoes({ lugar, children }: { lugar: Lugar; children?: React.ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <a
        href={rota(lugar)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${ONDE.directions}: ${lugar.nome}`}
        className="bg-fernandito-verde-escuro text-fernandito-off-white hover:bg-fernandito-verde-medio duration-base inline-flex h-11 items-center gap-2 rounded-full px-5 text-[0.9rem] font-bold transition-colors"
      >
        <Navigation aria-hidden className="h-4 w-4" />
        {ONDE.directions}
      </a>
      {children}
      {lugar.instagram && (
        <a
          href={`https://www.instagram.com/${lugar.instagram}/`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Instagram: ${lugar.nome}`}
          className="border-fernandito-verde-escuro/25 hover:border-fernandito-verde-escuro duration-base inline-flex h-11 w-11 items-center justify-center rounded-full border transition-colors"
        >
          <InstagramIcon className="h-5 w-5" />
        </a>
      )}
    </div>
  );
}

function Dados({ lugar, distancia }: { lugar: Lugar; distancia?: number }) {
  return (
    <>
      <p className="text-fernandito-verde-medio flex justify-between gap-3 text-[0.75rem] font-bold tracking-[0.08em] uppercase">
        {TIPOS[lugar.tipo]}
        {distancia !== undefined && <span className="normal-case">{kmTexto(distancia)}</span>}
      </p>
      <h3 className="font-rampart mt-1.5 text-[1.45rem] leading-[1.05]">{lugar.nome}</h3>
      <p className="mt-2 text-[0.92rem] leading-snug">
        {lugar.endereco}
        <br />
        {lugar.bairro} · {nomeCidade(lugar.cidade)}
      </p>
    </>
  );
}

/**
 * Página "Onde encontrar". Pensada pro celular vindo do story: escolhe a
 * cidade (ou "Perto de mim"), vê no mapa e na lista, e abre a rota no Maps.
 * A cidade fica no endereço (/onde-encontrar/caxias-do-sul), então cada
 * cidade tem o seu link. A localização nunca sai do aparelho.
 */
export function OndeEncontrar({ cidadeInicial }: { cidadeInicial: string | null }) {
  const [cidade, setCidade] = useState(cidadeInicial);
  const [busca, setBusca] = useState("");
  const [eu, setEu] = useState<Ponto | null>(null);
  const [local, setLocal] = useState<"parado" | "buscando" | "negado">("parado");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [semMapa, setSemMapa] = useState(false);
  const quadro = useRef<HTMLDivElement>(null);
  const trilho = useRef<HTMLElement>(null);

  // Link do story direto numa cidade: o botão dela aparece no trilho.
  useEffect(() => {
    const nav = trilho.current;
    const ativo = nav?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!nav || !ativo) return;
    nav.scrollTo({
      left: cidade ? ativo.offsetLeft - (nav.clientWidth - ativo.offsetWidth) / 2 : 0,
    });
  }, [cidade]);

  const lista = useMemo(() => {
    const palavras = simples(busca).split(" ").filter(Boolean);
    const achados = LUGARES.filter((l) => {
      if (palavras.length) {
        const texto = simples(
          `${l.nome} ${TIPOS[l.tipo]} ${l.bairro} ${l.endereco} ${nomeCidade(l.cidade)}`,
        );
        return palavras.every((p) => texto.includes(p));
      }
      return !cidade || l.cidade === cidade;
    });
    return eu ? achados.sort((a, b) => km(eu, a) - km(eu, b)) : achados;
  }, [busca, cidade, eu]);

  // Com a localização, uma lista só pela distância; sem ela, por cidade.
  const grupos = eu
    ? [{ titulo: ONDE.nearOn, itens: lista }]
    : CIDADES.map((c) => ({
        titulo: c.nome,
        itens: lista.filter((l) => l.cidade === c.slug),
      })).filter((g) => g.itens.length);
  const aberto = LUGARES.find((l) => l.id === selecionado);

  const irPara = (slug: string | null) => {
    setCidade(slug);
    setBusca("");
    setEu(null);
    setLocal("parado");
    setSelecionado(null);
    window.history.replaceState(null, "", `/onde-encontrar${slug ? `/${slug}` : ""}`);
  };

  const pertoDeMim = () => {
    if (eu) return irPara(null);
    if (!navigator.geolocation) return setLocal("negado");
    setLocal("buscando");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        irPara(null);
        setEu({ lat: coords.latitude, lng: coords.longitude });
      },
      () => setLocal("negado"),
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

  const verNoMapa = (id: string) => {
    setSelecionado(id);
    quadro.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const chip = (ativo: boolean) =>
    clsx(
      "duration-base inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-[0.92rem] font-bold whitespace-nowrap transition-colors",
      ativo
        ? "border-fernandito-verde-escuro bg-fernandito-verde-escuro text-fernandito-off-white"
        : "border-fernandito-verde-escuro/25 hover:border-fernandito-verde-escuro",
    );

  return (
    <section className="bg-fernandito-off-white text-fernandito-verde-escuro font-sans">
      <div className="mx-auto w-full max-w-[84rem] px-5 pt-[calc(7rem+var(--announcement-h))] pb-16 sm:px-8 lg:px-12 lg:pb-24">
        {LUGARES_DE_EXEMPLO && (
          <p className="border-fernandito-verde-escuro/40 mb-5 rounded-lg border border-dashed px-4 py-2.5 text-[0.85rem]">
            {ONDE.exampleNote}
          </p>
        )}
        <h1 className="font-rampart text-[clamp(1.95rem,8.6vw,5rem)] leading-[0.95] whitespace-nowrap">
          {ONDE.title}
        </h1>

        <label className="border-fernandito-verde-escuro/25 focus-within:border-fernandito-verde-escuro mt-5 flex h-13 items-center gap-3 rounded-full border bg-white/50 px-5 sm:mt-7 sm:max-w-xl">
          <Search aria-hidden className="h-5 w-5 shrink-0 opacity-60" />
          <span className="sr-only">{ONDE.search}</span>
          <input
            type="search"
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setSelecionado(null);
            }}
            placeholder={ONDE.search}
            className="placeholder:text-fernandito-verde-escuro/60 h-full w-full min-w-0 bg-transparent text-[1rem] outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {busca && (
            <button type="button" aria-label="Limpar busca" onClick={() => setBusca("")}>
              <X aria-hidden className="h-5 w-5" />
            </button>
          )}
        </label>
        <p aria-live="polite" className={clsx("text-[0.9rem]", local === "negado" && "mt-3")}>
          {local === "negado" && ONDE.nearDenied}
        </p>

        <nav
          ref={trilho}
          aria-label="Cidades"
          className="relative -mx-5 mt-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden"
        >
          <button
            type="button"
            onClick={pertoDeMim}
            aria-pressed={Boolean(eu)}
            disabled={local === "buscando"}
            className={clsx(
              chip(Boolean(eu)),
              !eu && "bg-fernandito-verde-medio text-fernandito-off-white border-transparent",
              "disabled:opacity-70",
            )}
          >
            {eu ? (
              <X aria-hidden className="h-4.5 w-4.5" />
            ) : (
              <LocateFixed aria-hidden className="h-4.5 w-4.5" />
            )}
            {local === "buscando" ? ONDE.nearLoading : ONDE.near}
          </button>
          {[{ slug: null, nome: ONDE.all }, ...CIDADES].map((c) => {
            const ativo = !busca && !eu && cidade === c.slug;
            const n = c.slug ? doSlug(c.slug) : LUGARES.length;
            return (
              <button
                key={c.nome}
                type="button"
                aria-pressed={ativo}
                onClick={() => irPara(c.slug)}
                className={chip(ativo)}
              >
                {c.nome}
                <span className="font-normal opacity-70">{n}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-5 grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-10">
          <div className="lg:order-2">
            <div
              ref={quadro}
              className="relative h-[46svh] min-h-80 overflow-hidden rounded-2xl bg-[#D6D8B8] lg:sticky lg:top-28 lg:h-[calc(100svh-9rem)]"
            >
              {semMapa ? (
                <p className="flex h-full items-center justify-center px-8 text-center">
                  {ONDE.mapFailed}
                </p>
              ) : (
                <Mapa
                  lugares={lista}
                  selecionado={selecionado}
                  eu={eu}
                  onSelecionar={setSelecionado}
                  onCidade={irPara}
                  onFalha={() => setSemMapa(true)}
                />
              )}
              {aberto && !semMapa && (
                <div
                  role="group"
                  aria-label={aberto.nome}
                  className="bg-fernandito-off-white absolute inset-x-3 bottom-3 rounded-xl p-4 shadow-[0_12px_32px_rgba(36,48,34,0.35)] sm:right-auto sm:w-80"
                >
                  <button
                    type="button"
                    aria-label="Fechar"
                    onClick={() => setSelecionado(null)}
                    className="absolute top-1 right-1 flex h-11 w-11 items-center justify-center"
                  >
                    <X aria-hidden className="h-5 w-5" />
                  </button>
                  <div className="pr-8">
                    <Dados lugar={aberto} />
                  </div>
                  <Acoes lugar={aberto} />
                </div>
              )}
            </div>
          </div>

          <div aria-live="polite" className="lg:order-1">
            {lista.length === 0 ? (
              <div className="py-4">
                <h2 className="font-rampart text-[1.9rem] leading-none">{ONDE.emptyTitle}</h2>
                <p className="mt-3">{ONDE.emptyText}</p>
                <NextLink href="/comprar" className={clsx(chip(true), "mt-5")}>
                  {ONDE.onlineCta}
                </NextLink>
              </div>
            ) : (
              grupos.map((g) => (
                <div key={g.titulo} className="mb-9 last:mb-0">
                  <h2 className="flex items-baseline justify-between gap-4 text-[0.95rem] font-bold">
                    {g.titulo}
                    <span className="font-normal opacity-75">{lugaresTexto(g.itens.length)}</span>
                  </h2>
                  <ul className="border-fernandito-verde-escuro/20 mt-3 border-t">
                    {g.itens.map((l) => (
                      <li key={l.id} className="border-fernandito-verde-escuro/20 border-b py-5">
                        <Dados lugar={l} distancia={eu ? km(eu, l) : undefined} />
                        <Acoes lugar={l}>
                          {!semMapa && (
                            <button
                              type="button"
                              onClick={() => verNoMapa(l.id)}
                              aria-label={`${ONDE.onMap}: ${l.nome}`}
                              className="border-fernandito-verde-escuro/25 hover:border-fernandito-verde-escuro duration-base inline-flex h-11 items-center rounded-full border px-4 text-[0.9rem] font-bold transition-colors"
                            >
                              {ONDE.onMap}
                            </button>
                          )}
                        </Acoes>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="bg-fernandito-verde-medio text-fernandito-off-white">
        <div className="mx-auto grid w-full max-w-[84rem] gap-10 px-5 py-14 sm:grid-cols-2 sm:px-8 lg:px-12 lg:py-20">
          {[
            [ONDE.onlineTitle, ONDE.onlineText, ONDE.onlineCta, "/comprar"],
            [ONDE.sellTitle, ONDE.sellText, ONDE.sellCta, "/contato"],
          ].map(([titulo, texto, cta, href]) => (
            <div key={href}>
              <h2 className="font-rampart text-[clamp(1.7rem,3vw,2.4rem)] leading-none">
                {titulo}
              </h2>
              <p className="mt-3 max-w-sm">{texto}</p>
              <NextLink
                href={href}
                className="bg-fernandito-off-white text-fernandito-verde-escuro duration-base mt-5 inline-flex h-12 items-center rounded-full px-6 font-bold transition-colors hover:bg-white"
              >
                {cta}
              </NextLink>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
