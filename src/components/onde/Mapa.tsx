"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import { CIDADES, LUGARES, type Lugar } from "@/content/onde-encontrar";
import { ESTILO } from "./estilo-mapa";

// Longe: uma bolinha por cidade com a quantidade. Perto: um pino por lugar.
const ZOOM_PINOS = 10;

type Props = {
  /** Lugares que o mapa enquadra (a lista filtrada). */
  lugares: Lugar[];
  selecionado: string | null;
  eu: { lat: number; lng: number } | null;
  onSelecionar: (id: string | null) => void;
  onCidade: (slug: string) => void;
  onFalha: () => void;
};

type Bolha = {
  nome: string;
  daqui: Lugar[];
  el: HTMLButtonElement;
  centro: maplibregl.LngLat;
  junto: Bolha[];
};

function limites(pontos: { lat: number; lng: number }[]) {
  const b = new maplibregl.LngLatBounds();
  pontos.forEach((p) => b.extend([p.lng, p.lat]));
  return b;
}

export default function Mapa({ lugares, selecionado, eu, onSelecionar, onCidade, onFalha }: Props) {
  const caixa = useRef<HTMLDivElement>(null);
  const mapa = useRef<maplibregl.Map | null>(null);
  const pinos = useRef(new Map<string, HTMLButtonElement>());
  const acoes = useRef({ onSelecionar, onCidade, onFalha });
  const inicio = useRef(lugares);
  useEffect(() => {
    acoes.current = { onSelecionar, onCidade, onFalha };
  });

  useEffect(() => {
    if (!caixa.current) return;
    const reduzir = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const toque = matchMedia("(pointer: coarse)").matches;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: caixa.current,
        style: ESTILO,
        bounds: limites(inicio.current.length ? inicio.current : LUGARES),
        fitBoundsOptions: { padding: 56, maxZoom: 14 },
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        // No toque, um dedo rola a página e dois movem o mapa.
        cooperativeGestures: toque,
        scrollZoom: false,
        fadeDuration: reduzir ? 0 : 200,
        locale: {
          "CooperativeGesturesHandler.MobileHelpText": "Usa dois dedos pra mover o mapa",
          "NavigationControl.ZoomIn": "Aproximar",
          "NavigationControl.ZoomOut": "Afastar",
          "AttributionControl.ToggleAttribution": "Créditos do mapa",
        },
      });
    } catch {
      // Sem WebGL: a lista continua funcionando.
      acoes.current.onFalha();
      return;
    }
    mapa.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const guardados = pinos.current;
    for (const lugar of LUGARES) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "onde-pino";
      el.setAttribute("aria-label", `${lugar.nome}, ${lugar.bairro}`);
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        acoes.current.onSelecionar(lugar.id);
      });
      guardados.set(lugar.id, el);
      new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([lugar.lng, lugar.lat])
        .addTo(map);
    }
    const bolhas = CIDADES.flatMap((cidade) => {
      const daqui = LUGARES.filter((l) => l.cidade === cidade.slug);
      if (!daqui.length) return [];
      const el = document.createElement("button");
      el.type = "button";
      el.className = "onde-cidade";
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (bolha.junto.length === 1) acoes.current.onCidade(cidade.slug);
        else
          map.fitBounds(limites(bolha.junto.flatMap((b) => b.daqui)), {
            padding: 72,
            maxZoom: 14,
            duration: 900,
          });
      });
      const centro = limites(daqui).getCenter();
      new maplibregl.Marker({ element: el }).setLngLat(centro).addTo(map);
      const bolha: Bolha = { nome: cidade.nome, daqui, el, centro, junto: [] };
      return [bolha];
    });

    // Cidades coladas (ex.: Capão e Xangri-lá) viram uma bolinha só de longe.
    const nivel = () => {
      caixa.current?.setAttribute("data-perto", String(map.getZoom() >= ZOOM_PINOS));
      const donas: Bolha[] = [];
      for (const b of bolhas) {
        const p = map.project(b.centro);
        const dona = donas.find((d) => map.project(d.centro).dist(p) < 50);
        b.junto = dona ? [] : [b];
        if (dona) dona.junto.push(b);
        else donas.push(b);
        b.el.toggleAttribute("data-fora", Boolean(dona));
      }
      for (const { el, junto } of donas) {
        const n = junto.reduce((soma, b) => soma + b.daqui.length, 0);
        el.textContent = String(n);
        el.setAttribute(
          "aria-label",
          `${junto.map((b) => b.nome).join(" e ")}: ${n} ${n === 1 ? "lugar" : "lugares"}`,
        );
      }
    };
    nivel();
    map.on("zoom", nivel);
    // O crédito começa fechado (só o "i"): aberto, cobria o mapa no celular.
    map.once("load", () =>
      caixa.current
        ?.querySelector(".maplibregl-ctrl-attrib")
        ?.classList.remove("maplibregl-compact-show"),
    );
    map.on("click", () => acoes.current.onSelecionar(null));

    return () => {
      guardados.clear();
      map.remove();
      mapa.current = null;
    };
  }, []);

  // Trocou de cidade, busca ou localização: enquadra o que está na lista.
  const chave = lugares.map((l) => l.id).join();
  const primeira = useRef(true);
  useEffect(() => {
    const map = mapa.current;
    const visiveis = new Set(chave.split(","));
    pinos.current.forEach((el, id) => el.toggleAttribute("data-fora", !visiveis.has(id)));
    if (primeira.current && !eu) {
      primeira.current = false;
      return;
    }
    primeira.current = false;
    if (!map || !chave) return;
    const alvo = LUGARES.filter((l) => visiveis.has(l.id));
    const perto = eu
      ? [
          eu,
          ...chave
            .split(",")
            .slice(0, 3)
            .map((id) => LUGARES.find((l) => l.id === id)!),
        ]
      : alvo;
    map.fitBounds(limites(perto), { padding: 56, maxZoom: 14, duration: 900 });
  }, [chave, eu]);

  useEffect(() => {
    const map = mapa.current;
    if (!map || !eu) return;
    const el = document.createElement("div");
    el.className = "onde-eu";
    const marca = new maplibregl.Marker({ element: el }).setLngLat([eu.lng, eu.lat]).addTo(map);
    return () => {
      marca.remove();
    };
  }, [eu]);

  useEffect(() => {
    pinos.current.forEach((el, id) => el.toggleAttribute("data-ativo", id === selecionado));
    const lugar = LUGARES.find((l) => l.id === selecionado);
    if (lugar)
      mapa.current?.easeTo({
        center: [lugar.lng, lugar.lat],
        zoom: Math.max(mapa.current.getZoom(), 14),
        offset: [0, -50],
        duration: 700,
      });
  }, [selecionado]);

  return <div ref={caixa} className="onde-mapa h-full w-full" />;
}
