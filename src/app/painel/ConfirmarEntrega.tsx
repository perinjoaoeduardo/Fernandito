"use client";

import { useId, useRef } from "react";
import { PackageCheck, X } from "lucide-react";
import { btn } from "./ui";
import { SubmitButton } from "./SubmitButton";

/**
 * "Marcar entregue" em duas etapas: o botão só abre um modal com o resumo
 * (quem, o quê, onde) e a pessoa precisa marcar "Confirmo que foi entregue"
 * antes de salvar. Evita marcar entregue sem querer.
 */
export function ConfirmarEntrega({
  action,
  id,
  back,
  nome,
  itens,
  endereco,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  back: string;
  nome: string;
  itens: string;
  endereco: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <>
      <button
        type="button"
        className={btn("primary", "sm")}
        onClick={() => ref.current?.showModal()}
      >
        <PackageCheck aria-hidden />
        Marcar entregue
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className="bg-lk-paper text-lk-ink m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl p-0 shadow-2xl backdrop:bg-black/50"
        onClick={(e) => {
          // Clique fora do cartão (no fundo escurecido) fecha.
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <form action={action} className="space-y-4 p-5 text-left text-sm">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="back" value={back} />
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-base font-semibold">
              Confirmar entrega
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
            {itens && <p className="text-lk-ink">{itens}</p>}
            {endereco && <p className="text-lk-muted text-xs">{endereco}</p>}
            {!id.startsWith("nota-") && (
              <p className="text-lk-muted text-xs">{id.startsWith("NF ") ? id : `Pedido #${id}`}</p>
            )}
          </div>
          <p className="text-lk-ink">
            Só confirma se o pedido <b>já chegou</b> na mão da pessoa. Depois de confirmar ele sai
            da lista de entregas.
          </p>
          <label className="flex cursor-pointer items-start gap-2">
            <input type="checkbox" name="confirmo" required className="mt-1" />
            <span>Confirmo que foi entregue pra {nome}</span>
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
              <PackageCheck aria-hidden />
              Confirmar entrega
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
