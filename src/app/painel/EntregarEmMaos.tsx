"use client";

import { useId, useRef } from "react";
import { Hand, X } from "lucide-react";
import { btn } from "./ui";
import { SubmitButton } from "./SubmitButton";

/**
 * "Entregar em mãos" em duas etapas: o pedido que ia pelo correio vira entrega
 * própria. O modal lembra de cancelar a etiqueta e pede a confirmação.
 */
export function EntregarEmMaos({
  action,
  id,
  back,
  nome,
  etiqueta,
  cancelada,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  back: string;
  nome: string;
  etiqueta: string;
  cancelada: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <>
      <button
        type="button"
        className={btn("ghost", "sm")}
        onClick={() => ref.current?.showModal()}
      >
        <Hand aria-hidden />
        Entregar em mãos
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="bg-lk-paper text-lk-ink m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl p-0 shadow-2xl backdrop:bg-black/50"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <form action={action} className="space-y-4 p-5 text-left text-sm">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="back" value={back} />
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-base font-semibold">
              Entregar em mãos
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
          <div className="border-lk-border space-y-1 rounded-lg border p-3">
            <p className="font-medium">{nome}</p>
            <p className="text-lk-muted text-xs">Pedido #{id}</p>
            {etiqueta && <p className="text-lk-muted text-xs">Etiqueta: {etiqueta}</p>}
          </div>
          <p className="text-lk-ink">
            O pedido sai do correio e vai pra <b>Entregar em mãos</b>. A nota continua a mesma.
          </p>
          {!cancelada && (
            <p className="bg-lk-hold-bg text-lk-hold rounded-md px-2.5 py-1.5 text-xs">
              Depois, cancela a etiqueta no Melhor Envio pra receber o saldo de volta. Se o pacote
              já foi postado, não usa isso.
            </p>
          )}
          <label className="flex cursor-pointer items-start gap-2">
            <input type="checkbox" name="confirmo" required className="mt-1" />
            <span>Confirmo que vamos entregar em mãos pra {nome}</span>
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={btn("secondary", "sm")}
              onClick={() => ref.current?.close()}
            >
              Cancelar
            </button>
            <SubmitButton variant="primary" size="sm" pending="Salvando…">
              <Hand aria-hidden />
              Entregar em mãos
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
