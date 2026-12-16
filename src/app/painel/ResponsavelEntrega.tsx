"use client";

import { useRef, useState } from "react";
import { UserRound } from "lucide-react";

/**
 * Seletor "Responsável pela entrega" na linha do pedido: escolheu, já salva.
 * "Outro…" abre um campo pra escrever o nome.
 */
export function ResponsavelEntrega({
  action,
  id,
  back,
  atual,
  opcoes,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  back: string;
  atual: string;
  opcoes: readonly string[];
}) {
  const form = useRef<HTMLFormElement>(null);
  const conhecido = !atual || opcoes.includes(atual);
  const [outro, setOutro] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const enviar = () => {
    setSalvando(true);
    form.current?.requestSubmit();
  };

  return (
    <form
      ref={form}
      action={async (fd) => {
        await action(fd);
        setSalvando(false);
        setOutro(false);
      }}
      className="flex flex-wrap items-center gap-1.5 text-xs"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="back" value={back} />
      <label className="text-lk-muted flex items-center gap-1">
        <UserRound aria-hidden className="size-3.5" />
        Entrega:
      </label>
      {outro ? (
        <>
          <input
            name="responsavel"
            autoFocus
            maxLength={30}
            placeholder="Nome"
            defaultValue={conhecido ? "" : atual}
            className="border-lk-border bg-lk-paper w-28 rounded-md border px-2 py-1"
            onKeyDown={(e) => {
              if (e.key === "Escape") setOutro(false);
            }}
          />
          <button
            type="submit"
            disabled={salvando}
            className="text-lk-ink font-medium underline underline-offset-2"
          >
            {salvando ? "Salvando…" : "Salvar"}
          </button>
          <button type="button" className="text-lk-muted" onClick={() => setOutro(false)}>
            Cancelar
          </button>
        </>
      ) : (
        <select
          name="responsavel"
          aria-label="Responsável pela entrega"
          disabled={salvando}
          defaultValue={atual}
          key={atual}
          onChange={(e) => {
            if (e.target.value === "__outro") setOutro(true);
            else enviar();
          }}
          className={`border-lk-border rounded-md border px-1.5 py-1 font-medium disabled:opacity-60 ${
            atual ? "bg-lk-hold-bg text-lk-hold" : "bg-lk-paper text-lk-muted"
          }`}
        >
          <option value="">Ninguém ainda</option>
          {opcoes.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
          {!conhecido && <option value={atual}>{atual}</option>}
          <option value="__outro">Outro…</option>
        </select>
      )}
    </form>
  );
}
