"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import { TRANSPORTADORAS, type Transportadora } from "@/lib/transportadoras";
import { btn } from "./ui";
import { SubmitButton } from "./SubmitButton";

type Provisoria = {
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  cep: string;
  telefone: string;
  transportadoras: Transportadora[];
};

/** Endereço que veio num link (`/painel#saindo-de?rua=…&transportadoras=Jadlog`).
 * Fica depois do #, então nunca chega no servidor nem em log. */
function doLink(): Provisoria | null {
  const [nome, dados] = window.location.hash.slice(1).split("?");
  if (nome !== "saindo-de" || !dados) return null;
  const q = new URLSearchParams(dados);
  const v = (k: string) => q.get(k) ?? "";
  return {
    rua: v("rua"),
    numero: v("numero"),
    complemento: v("complemento"),
    bairro: v("bairro"),
    cidade: v("cidade"),
    cep: v("cep"),
    telefone: v("telefone"),
    transportadoras: TRANSPORTADORAS.filter((t) => q.getAll("transportadoras").includes(t)),
  };
}

/**
 * De onde saem os envios por transportadora: Porto Alegre ou um endereço
 * provisório (ex.: a praia). Muda o frete do site e as etiquetas novas.
 */
export function SaindoDe({
  action,
  back,
  ativa,
  provisoria: salva,
}: {
  action: (form: FormData) => Promise<void>;
  back: string;
  ativa: boolean;
  provisoria: Provisoria | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [outro, setOutro] = useState(ativa);
  const [marcadas, setMarcadas] = useState<Transportadora[]>(salva?.transportadoras ?? []);
  const [link, setLink] = useState<Provisoria | null>(null);
  const p = link ?? salva;

  // Link com o endereço: abre a janela já preenchida; só vale depois do Salvar.
  useEffect(() => {
    const abrir = requestAnimationFrame(() => {
      const veio = doLink();
      if (!veio) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setLink(veio);
      setMarcadas(veio.transportadoras);
      setOutro(true);
      ref.current?.showModal();
    });
    return () => cancelAnimationFrame(abrir);
  }, []);

  const campo = (
    nome: string,
    rotulo: string,
    valor: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label className="block">
      <span className="text-lk-muted text-xs">{rotulo}</span>
      <input
        name={nome}
        defaultValue={valor}
        required
        className="border-lk-border mt-1 h-10 w-full rounded-lg border bg-white px-3 text-base sm:text-sm"
        {...extra}
      />
    </label>
  );

  return (
    <>
      <div
        className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm ${
          ativa ? "border-lk-hold/30 bg-lk-hold-bg text-lk-hold" : "border-lk-border"
        }`}
      >
        <p className="flex items-center gap-2">
          <MapPin aria-hidden className="size-4 shrink-0" />
          <span>
            Envios saindo de <b>{ativa && salva ? salva.cidade : "Porto Alegre"}</b>
            {ativa && salva && ` · ${salva.transportadoras.join(", ")}`}
          </span>
        </p>
        <button
          type="button"
          className={btn("secondary", "sm")}
          onClick={() => ref.current?.showModal()}
        >
          Trocar
        </button>
      </div>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="bg-lk-paper text-lk-ink m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl p-0 shadow-2xl backdrop:bg-black/50"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <form
          key={link ? "link" : "salva"}
          action={action}
          className="space-y-4 p-5 text-left text-sm"
        >
          <input type="hidden" name="back" value={back} />
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-base font-semibold">
              De onde saem os envios?
            </h2>
            <button
              type="button"
              aria-label="Fechar"
              className={btn("ghost", "sm")}
              onClick={() => ref.current?.close()}
            >
              <X aria-hidden />
            </button>
          </div>
          <div className="space-y-2">
            {[
              { valor: "poa", rotulo: "Porto Alegre (endereço da empresa)", on: !outro },
              { valor: "outro", rotulo: "Outro lugar, por enquanto", on: outro },
            ].map((o) => (
              <label
                key={o.valor}
                className="border-lk-border flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3"
              >
                <input
                  type="radio"
                  name="origem"
                  value={o.valor}
                  checked={o.on}
                  onChange={() => setOutro(o.valor === "outro")}
                />
                {o.rotulo}
              </label>
            ))}
          </div>
          {outro && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  {campo("rua", "Rua", p?.rua ?? "", { maxLength: 80 })}
                </div>
                {campo("numero", "Número", p?.numero ?? "", { maxLength: 20 })}
                {campo("complemento", "Complemento", p?.complemento ?? "", {
                  required: false,
                  maxLength: 60,
                })}
                {campo("bairro", "Bairro", p?.bairro ?? "", { maxLength: 60 })}
                {campo("cidade", "Cidade (RS)", p?.cidade ?? "", { maxLength: 60 })}
                {campo("cep", "CEP", p?.cep ?? "", {
                  inputMode: "numeric",
                  pattern: "\\d{5}-?\\d{3}",
                  title: "8 números",
                })}
                {campo("telefone", "Telefone de quem posta", p?.telefone ?? "", {
                  required: false,
                  type: "tel",
                  pattern: "[\\d\\s\\(\\)\\-]{10,16}",
                  title: "DDD + número",
                })}
              </div>
              <fieldset>
                <legend className="font-medium">Quais têm ponto de postagem perto?</legend>
                <p className="text-lk-muted mt-0.5 text-xs">
                  O site só vende as marcadas. Confere no Melhor Envio antes.
                </p>
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                  {TRANSPORTADORAS.map((t) => (
                    <label key={t} className="flex min-h-10 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        name="transportadoras"
                        value={t}
                        checked={marcadas.includes(t)}
                        required={marcadas.length === 0}
                        onChange={(e) =>
                          setMarcadas(
                            e.target.checked ? [...marcadas, t] : marcadas.filter((m) => m !== t),
                          )
                        }
                      />
                      {t}
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          )}
          <p className="bg-lk-hold-bg text-lk-hold rounded-md px-2.5 py-1.5 text-xs">
            Vale pro frete do site e pras etiquetas novas. As já compradas não mudam. O ponto de
            postagem padrão se troca no Melhor Envio.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={btn("secondary", "sm")}
              onClick={() => ref.current?.close()}
            >
              Cancelar
            </button>
            <SubmitButton variant="primary" size="sm" pending="Salvando…">
              Salvar
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
