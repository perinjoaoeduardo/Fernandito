import type { ExpressionSpecification, StyleSpecification } from "maplibre-gl";

// Mapa nas cores da marca. Dados: OpenFreeMap (OpenStreetMap), grátis, sem
// chave e liberado pra uso comercial; pede só o crédito, que aparece no canto.
const NOME: ExpressionSpecification = ["coalesce", ["get", "name:pt"], ["get", "name"]];
// "Rio Branco (Porto Alegre)" → "Rio Branco".
const BAIRRO: ExpressionSpecification = [
  "case",
  ["in", " (", NOME],
  ["slice", NOME, 0, ["index-of", " (", NOME]],
  NOME,
];
const largura = (z10: number, z16: number): ExpressionSpecification => [
  "interpolate",
  ["exponential", 1.5],
  ["zoom"],
  10,
  z10,
  16,
  z16,
];

export const ESTILO: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: { osm: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
  layers: [
    { id: "fundo", type: "background", paint: { "background-color": "#D6D8B8" } },
    {
      id: "verde",
      type: "fill",
      source: "osm",
      "source-layer": "landcover",
      filter: ["in", ["get", "class"], ["literal", ["wood", "grass"]]],
      paint: { "fill-color": "#B9C299", "fill-opacity": 0.55 },
    },
    {
      id: "parque",
      type: "fill",
      source: "osm",
      "source-layer": "park",
      paint: { "fill-color": "#B9C299", "fill-opacity": 0.6 },
    },
    {
      id: "agua",
      type: "fill",
      source: "osm",
      "source-layer": "water",
      paint: { "fill-color": "#8FA08A" },
    },
    {
      id: "divisa",
      type: "line",
      source: "osm",
      "source-layer": "boundary",
      filter: ["<=", ["get", "admin_level"], 4],
      paint: { "line-color": "#6C7D4F", "line-dasharray": [3, 2], "line-opacity": 0.5 },
    },
    {
      id: "ruas",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 12,
      filter: ["in", ["get", "class"], ["literal", ["minor", "service", "tertiary"]]],
      paint: { "line-color": "#EDEEDB", "line-width": largura(0.4, 6) },
    },
    {
      id: "avenidas",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 7,
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#F6F6E8", "line-width": largura(1.2, 11) },
    },
    {
      id: "nome-rua",
      type: "symbol",
      source: "osm",
      "source-layer": "transportation_name",
      minzoom: 14,
      layout: {
        "symbol-placement": "line",
        "text-field": NOME,
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
      },
      paint: { "text-color": "#5B6B41", "text-halo-color": "#EDEEDB", "text-halo-width": 1.2 },
    },
    {
      id: "nome-bairro",
      type: "symbol",
      source: "osm",
      "source-layer": "place",
      minzoom: 11.5,
      filter: ["in", ["get", "class"], ["literal", ["suburb", "neighbourhood", "quarter"]]],
      layout: {
        "text-field": BAIRRO,
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-transform": "uppercase",
        "text-letter-spacing": 0.08,
      },
      paint: { "text-color": "#6C7D4F", "text-halo-color": "#D6D8B8", "text-halo-width": 1.4 },
    },
    {
      id: "nome-cidade",
      type: "symbol",
      source: "osm",
      "source-layer": "place",
      maxzoom: 12,
      filter: ["in", ["get", "class"], ["literal", ["city", "town"]]],
      layout: {
        "text-field": NOME,
        "text-font": ["Noto Sans Bold"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 11, 14],
        "text-anchor": "top",
        "text-offset": [0, 2.1],
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": "#243022", "text-halo-color": "#D6D8B8", "text-halo-width": 1.6 },
    },
  ],
};
