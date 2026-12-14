"use client";

import { clsx } from "clsx";
import { useEffect, useId, useRef, useState } from "react";
import type { CartaoConfig, CartaoPagamento } from "@/lib/cartao";
import { formatBRL } from "@/lib/money";

/**
 * Formulário do cartão de crédito.
 *
 * - Com a chave pública do Mercado Pago: o "Card Payment Brick" deles (os
 *   campos do cartão são do Mercado Pago, dentro da nossa página; o número do
 *   cartão nunca passa pelo site, só um token de uso único).
 * - Sem a chave (preview / teste local): formulário SIMULADO, pra ver e
 *   testar o fluxo inteiro sem cartão nenhum (aprovado, em análise, recusado).
 *
 * `onPay` cobra no servidor; erro → `throw new Error("motivo")` e a mensagem
 * aparece embaixo (a pessoa tenta outro cartão ou volta pro Pix).
 */

const SDK_URL = "https://sdk.mercadopago.com/js/v2";

type MercadoPagoCtor = new (
  key: string,
  options?: { locale?: string },
) => {
  bricks: () => {
    create: (
      name: "cardPayment",
      containerId: string,
      settings: Record<string, unknown>,
    ) => Promise<{ unmount: () => void }>;
  };
};

declare global {
  interface Window {
    MercadoPago?: MercadoPagoCtor;
    MP_DEVICE_SESSION_ID?: string;
  }
}

let sdkPromise: Promise<void> | null = null;
function loadSdk() {
  if (window.MercadoPago) return Promise.resolve();
  sdkPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("sdk"));
    };
    document.head.appendChild(script);
  });
  return sdkPromise;
}

export function CartaoForm({
  config,
  amountCents,
  email,
  cpf,
  onPay,
}: {
  config: CartaoConfig;
  amountCents: number;
  email: string;
  cpf: string;
  onPay: (card: CartaoPagamento) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pay(card: CartaoPagamento) {
    setBusy(true);
    setError(null);
    try {
      await onPay(card);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 font-sans">
      {config.publicKey ? (
        <MercadoPagoBrick
          config={config}
          amountCents={amountCents}
          email={email}
          cpf={cpf}
          onSubmit={pay}
        />
      ) : (
        <SimulatedCard config={config} amountCents={amountCents} busy={busy} onSubmit={pay} />
      )}
      {busy && (
        <p className="text-body mt-4" aria-live="polite">
          Processando o pagamento… não fecha esta tela.
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="text-body mt-4 rounded-2xl border-2 border-red-700/25 bg-red-700/[0.06] px-4 py-3 text-red-800"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** Card Payment Brick do Mercado Pago, com as cores da Fernandito. */
function MercadoPagoBrick({
  config,
  amountCents,
  email,
  cpf,
  onSubmit,
}: {
  config: CartaoConfig;
  amountCents: number;
  email: string;
  cpf: string;
  onSubmit: (card: CartaoPagamento) => Promise<void>;
}) {
  const containerId = `cartao-${useId().replace(/:/g, "")}`;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // O callback do Brick é criado uma vez: lê sempre a versão atual daqui.
  const submitRef = useRef(onSubmit);
  useEffect(() => {
    submitRef.current = onSubmit;
  }, [onSubmit]);

  useEffect(() => {
    let controller: { unmount: () => void } | null = null;
    let cancelled = false;
    loadSdk()
      .then(async () => {
        if (cancelled || !window.MercadoPago) return;
        const mp = new window.MercadoPago(config.publicKey, { locale: "pt-BR" });
        controller = await mp.bricks().create("cardPayment", containerId, {
          initialization: {
            amount: amountCents / 100,
            payer: { email, identification: { type: "CPF", number: cpf } },
          },
          customization: {
            paymentMethods: {
              maxInstallments: config.maxParcelas,
              types: { excluded: ["debit_card"] },
            },
            visual: {
              // A opção "Cartão" já está marcada em cima; o título do Brick
              // ("crédito ou débito") sobra e confunde (débito não vale).
              hideFormTitle: true,
              style: {
                theme: "default",
                customVariables: {
                  // baseColor = botão "Pagar": verde-escuro, igual ao do Pix.
                  baseColor: "#243022",
                  baseColorFirstVariant: "#405139",
                  baseColorSecondVariant: "#6c7d4f",
                  // Sem o recuo próprio do formulário: alinha com o resto da etapa.
                  formPadding: "0px",
                  textPrimaryColor: "#243022",
                  textSecondaryColor: "#405139",
                  inputBackgroundColor: "#ffffff",
                  formBackgroundColor: "transparent",
                  borderRadiusMedium: "16px",
                  borderRadiusLarge: "24px",
                  buttonTextColor: "#e6e6cb",
                },
              },
            },
          },
          callbacks: {
            onReady: () => {
              if (!cancelled) setState("ready");
            },
            onSubmit: (data: {
              token: string;
              installments: number;
              payment_method_id: string;
              issuer_id?: string | number;
            }) =>
              // Sempre resolve: o erro aparece embaixo, do nosso jeito, e o
              // botão do Brick volta a funcionar pra tentar outro cartão.
              submitRef
                .current({
                  token: data.token,
                  installments: Number(data.installments) || 1,
                  paymentMethodId: data.payment_method_id,
                  issuerId: data.issuer_id != null ? String(data.issuer_id) : undefined,
                  deviceId: window.MP_DEVICE_SESSION_ID,
                })
                .catch(() => undefined),
            onError: (err: unknown) => {
              console.error("[cartão] Brick:", err);
            },
          },
        });
        if (cancelled) controller?.unmount();
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
      controller?.unmount();
    };
    // Recria só se o valor ou a configuração mudarem.
  }, [config.publicKey, config.maxParcelas, amountCents, email, cpf, containerId]);

  return (
    <div>
      {state === "loading" && (
        <div className="flex flex-col gap-3" aria-live="polite">
          <span className="sr-only">Carregando o formulário do cartão…</span>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="bg-fernandito-verde-escuro/[0.06] h-14 animate-pulse rounded-2xl"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </div>
      )}
      {state === "error" && (
        <p role="alert" className="text-body text-red-800">
          Não deu pra carregar o pagamento com cartão. Confere a internet ou paga com Pix.
        </p>
      )}
      {/* mp-cartao: ajustes de CSS no formulário do Mercado Pago (globals.css). */}
      <div id={containerId} className="mp-cartao" />
    </div>
  );
}

/** Mesmas "palavras" dos cartões de teste do Mercado Pago (nome do titular). */
const RESULTADOS = [
  { id: "APRO", label: "Aprovado" },
  { id: "CONT", label: "Em análise" },
  { id: "FUND", label: "Recusado: sem limite" },
  { id: "SECU", label: "Recusado: CVV errado" },
  { id: "OTHE", label: "Recusado: outro motivo" },
] as const;

/** Formulário de TESTE (sem Mercado Pago): escolhe o resultado e "paga". */
function SimulatedCard({
  config,
  amountCents,
  busy,
  onSubmit,
}: {
  config: CartaoConfig;
  amountCents: number;
  busy: boolean;
  onSubmit: (card: CartaoPagamento) => Promise<void>;
}) {
  const [parcelas, setParcelas] = useState(1);
  const [resultado, setResultado] = useState<string>("APRO");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit({
          token: `sim-${resultado}`,
          installments: parcelas,
          paymentMethodId: "visa",
        }).catch(() => undefined);
      }}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
    >
      <p className="text-label rounded-2xl border-2 border-dashed border-amber-700/40 bg-amber-200/30 px-4 py-3 tracking-[0.04em] text-amber-900">
        Modo de teste: nenhum cartão é cobrado. Escolhe o resultado pra ver cada tela.
      </p>
      <div className="from-fernandito-verde-medio to-fernandito-verde-escuro text-fernandito-off-white relative mx-auto mb-2 aspect-[1.6] w-full max-w-[20rem] overflow-hidden rounded-2xl bg-gradient-to-br p-5 shadow-[0_8px_18px_rgba(20,28,18,0.18)]">
        <p className="text-label tracking-[0.16em] uppercase opacity-70">Cartão de teste</p>
        <p className="mt-8 font-mono text-[1.15rem] tracking-[0.12em] tabular-nums">
          4242 4242 4242 4242
        </p>
        <div className="text-label mt-4 flex justify-between tracking-[0.1em] uppercase opacity-80">
          <span>{resultado}</span>
          <span>12/30</span>
        </div>
      </div>
      <ParcelasSelect
        max={config.maxParcelas}
        amountCents={amountCents}
        value={parcelas}
        onChange={setParcelas}
      />
      <fieldset className="grid gap-2">
        <legend className="text-label mb-1.5 tracking-[0.12em] uppercase opacity-70">
          Resultado do teste
        </legend>
        <div className="flex flex-wrap gap-2">
          {RESULTADOS.map((r) => (
            <label
              key={r.id}
              className={clsx(
                "cursor-pointer rounded-full border-2 px-3.5 py-1.5 text-[0.85rem] transition-colors",
                resultado === r.id
                  ? "border-fernandito-verde-claro bg-fernandito-verde-claro/15"
                  : "border-fernandito-verde-escuro/12 bg-white/40",
              )}
            >
              <input
                type="radio"
                name="resultado"
                value={r.id}
                checked={resultado === r.id}
                onChange={() => setResultado(r.id)}
                className="sr-only"
              />
              {r.label}
            </label>
          ))}
        </div>
      </fieldset>
      <button
        type="submit"
        disabled={busy}
        className="bg-fernandito-verde-escuro hover:bg-fernandito-verde-medio text-fernandito-off-white h-[3.25rem] rounded-full px-6 font-bold transition-colors disabled:opacity-50"
      >
        {busy ? "Processando…" : `Pagar ${formatBRL(amountCents)}`}
      </button>
    </form>
  );
}

const parcelaTexto = (n: number, amountCents: number) =>
  n === 1
    ? `À vista · ${formatBRL(amountCents)}`
    : `${n}x de ${formatBRL(Math.ceil(amountCents / n))}`;

/**
 * Seletor de parcelas do formulário de teste: abre uma lista no estilo do
 * site (não o menu do sistema). Teclado: setas, Enter e Esc.
 */
function ParcelasSelect({
  max,
  amountCents,
  value,
  onChange,
}: {
  max: number;
  amountCents: number;
  value: number;
  onChange: (n: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const root = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const listId = useId();
  const options = Array.from({ length: max }, (_, i) => i + 1);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const choose = (n: number) => {
    onChange(n);
    setOpen(false);
  };

  return (
    <div ref={root} className="grid gap-1.5">
      <span id={labelId} className="text-label tracking-[0.12em] uppercase opacity-70">
        Parcelas
      </span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelId}
        onClick={() => {
          setActive(value);
          setOpen((o) => !o);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") return setOpen(false);
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
              setActive(value);
              return setOpen(true);
            }
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((a) => Math.min(max, Math.max(1, a + step)));
          }
          if ((event.key === "Enter" || event.key === " ") && open) {
            event.preventDefault();
            choose(active);
          }
        }}
        className={clsx(
          "flex h-12 w-full min-w-0 items-center justify-between gap-3 rounded-2xl border-2 bg-white/60 px-4 text-left tabular-nums transition-colors",
          open ? "border-fernandito-verde-claro" : "border-fernandito-verde-escuro/15",
        )}
      >
        <span className="truncate">{parcelaTexto(value, amountCents)}</span>
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={clsx("h-5 w-5 shrink-0 transition-transform", open && "rotate-180")}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-labelledby={labelId}
          // Abre "empurrando" o resto (não flutua): o quadro do checkout
          // corta o que passa da borda, e assim nenhuma opção some.
          className="border-fernandito-verde-escuro/12 divide-fernandito-verde-escuro/8 divide-y overflow-hidden rounded-2xl border-2 bg-white/70"
        >
          {options.map((n) => (
            <li
              key={n}
              role="option"
              aria-selected={n === value}
              onPointerEnter={() => setActive(n)}
              onClick={() => choose(n)}
              className={clsx(
                "flex cursor-pointer items-center gap-3 px-4 py-3 tabular-nums transition-colors",
                n === active && "bg-fernandito-verde-claro/15",
              )}
            >
              <span
                aria-hidden="true"
                className={clsx(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
                  n === value
                    ? "border-fernandito-verde-claro bg-fernandito-verde-claro text-fernandito-off-white"
                    : "border-fernandito-verde-escuro/20",
                )}
              >
                {n === value && (
                  <svg
                    viewBox="0 0 24 24"
                    className="h-3 w-3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                )}
              </span>
              <span className={clsx("flex-1", n === value && "font-bold")}>
                {parcelaTexto(n, amountCents)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
