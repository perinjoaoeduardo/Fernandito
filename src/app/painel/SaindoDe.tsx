"use client";

import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import type { Origem } from "@/lib/store/origem";
import { btn } from "./ui";
import { SubmitButton } from "./SubmitButton";

const CAMPOS = ["rua", "numero", "complemento", "bairro", "cidade", "cep", "telefone"] as const;

/** Endereço que veio num link (`/painel#saindo-de?rua=…&transportadoras=Jadlog`).
 * Fica depois do #, então nunca chega no servidor nem em log. */
function doLink() {
  const [nome, dados] = window.location.hash.slice(1).split("?");
  return nome === "saindo-de" && dados ? new URLSearchParams(dados) : null;
}

/** "Envios saindo de": Porto Alegre ou Xangri-lá, um clique troca. O endereço
 * de Xangri-lá é guardado uma vez só, por um link. */
export function SaindoDe({
  action,
  back,
  origem,
  temXangrila,
}: {
  action: (form: FormData) => Promise<void>;
  back: string;
  origem: Origem;
  temXangrila: boolean;
}) {
  const [link, setLink] = useState<URLSearchParams | null>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => setLink(doLink()));
    return () => cancelAnimationFrame(id);
  }, []);

  if (link)
    return (
      <form
        action={action}
        className="border-lk-hold/30 bg-lk-hold-bg flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm"
      >
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="origem" value="xangrila" />
        {CAMPOS.map((c) => (
          <input key={c} type="hidden" name={c} value={link.get(c) ?? ""} />
        ))}
        {link.getAll("transportadoras").map((t) => (
          <input key={t} type="hidden" name="transportadoras" value={t} />
        ))}
        <p>
          Enviar de <b>{link.get("cidade")}</b>: {link.get("rua")}, {link.get("numero")} ·{" "}
          {link.getAll("transportadoras").join(", ")}
        </p>
        <SubmitButton variant="primary" size="sm" pending="Salvando…">
          Salvar e usar
        </SubmitButton>
      </form>
    );

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm ${
        origem === "xangrila" ? "border-lk-hold/30 bg-lk-hold-bg" : "border-lk-border"
      }`}
    >
      <p className="flex items-center gap-2 font-medium">
        <MapPin aria-hidden className="size-4 shrink-0" />
        Envios saindo de
      </p>
      <div className="flex gap-2">
        {(
          [
            ["poa", "Porto Alegre"],
            ["xangrila", "Xangri-lá"],
          ] as const
        )
          .filter(([valor]) => valor === "poa" || temXangrila)
          .map(([valor, nome]) =>
            valor === origem ? (
              <span key={valor} aria-current="true" className={btn("primary", "sm")}>
                {nome}
              </span>
            ) : (
              <form key={valor} action={action}>
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="origem" value={valor} />
                <SubmitButton variant="secondary" size="sm" pending="Trocando…">
                  {nome}
                </SubmitButton>
              </form>
            ),
          )}
      </div>
    </div>
  );
}
