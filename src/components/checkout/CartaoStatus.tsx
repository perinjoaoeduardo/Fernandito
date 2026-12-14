"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { OrderStatus, PublicOrder } from "@/lib/store/orders";
import { cartaoResumo } from "@/lib/cartao";
import { OrderReceipt } from "@/components/checkout/OrderReceipt";
import { whatsappHref } from "@/components/ui/WhatsAppButton";
import { formatBRL } from "@/lib/money";

/**
 * Pedido pago no CARTÃO que não foi aprovado na hora:
 * - em análise (o Mercado Pago confere em até 2 dias): a tela pergunta a cada
 *   ~5s e vira "confirmado" sozinha quando aprovar;
 * - recusado / cancelado depois da análise: explica e leva de volta pro
 *   checkout (o carrinho continua lá) pra tentar outro cartão ou Pix.
 */
const POLL_MS = 5000;

export function CartaoStatus({ order, canSimulate }: { order: PublicOrder; canSimulate: boolean }) {
  const router = useRouter();
  const [status, setStatus] = useState<OrderStatus>(order.status);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status !== "pending") return;
    let stopped = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/orders/${order.id}/status`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { status: OrderStatus };
        if (!stopped) setStatus(data.status);
      } catch {
        // Rede caiu: tenta no próximo ciclo.
      }
    };
    const id = window.setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [status, order.id]);

  useEffect(() => {
    if (status === "paid") router.replace(`/pedido/${order.id}/confirmado`);
  }, [status, order.id, router]);

  async function simulatePaid() {
    setBusy(true);
    const response = await fetch(`/api/orders/${order.id}/simulate-paid`, { method: "POST" });
    if (response.ok) setStatus("paid");
    else setBusy(false);
  }

  const analise = status === "pending";
  const card = order.card;
  const help = whatsappHref(
    analise
      ? `Oi! Meu pagamento no cartão do pedido #${order.id} ficou em análise. Pode conferir?`
      : `Oi! Meu cartão foi recusado no pedido #${order.id}. Pode me ajudar?`,
  );

  return (
    <div className="grid gap-8 font-sans lg:grid-cols-[1.1fr_1fr] lg:items-start">
      <section className="bg-fernandito-off-white text-fernandito-verde-escuro rounded-[2rem] p-6 shadow-[0_30px_70px_rgba(20,28,18,0.35)] sm:p-8">
        <p className="text-label tracking-[0.16em] uppercase opacity-60">
          Pedido #{order.id} · cartão de crédito
        </p>
        <h1 className="font-rampart mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.02]">
          {analise
            ? "Pagamento em análise"
            : status === "paid"
              ? "Aprovado!"
              : "Pagamento não aprovado"}
        </h1>
        {analise ? (
          <div className="text-body mt-4 grid gap-3 opacity-85">
            <p>
              O Mercado Pago está conferindo teu pagamento de <b>{formatBRL(order.totalCents)}</b>
              {card ? ` (${cartaoResumo(card)})` : ""}. Isso costuma levar alguns minutos, mas pode
              levar até 2 dias úteis.
            </p>
            <p>
              Tuas latas já estão separadas. Pode fechar esta tela: quando aprovar, tu recebe o
              e-mail de pedido confirmado. Se não aprovar, nada é cobrado.
            </p>
            <p className="text-label flex items-center gap-2 tracking-[0.08em] uppercase opacity-70">
              <span className="bg-fernandito-verde-claro h-2 w-2 animate-pulse rounded-full" />
              Atualizando sozinho
            </p>
          </div>
        ) : (
          <div className="text-body mt-4 grid gap-3 opacity-85">
            <p>
              O banco não aprovou o pagamento e <b>nada foi cobrado</b>. Dá pra tentar de novo com
              outro cartão ou pagar com Pix (aprovação na hora).
            </p>
            <NextLink
              href="/checkout"
              className="bg-fernandito-verde-escuro hover:bg-fernandito-verde-medio text-fernandito-off-white mt-2 inline-flex h-[3.25rem] items-center justify-center rounded-full px-6 font-bold transition-colors sm:justify-self-start"
            >
              Tentar de novo →
            </NextLink>
          </div>
        )}
        {help && (
          <p className="text-label mt-6 tracking-[0.04em] opacity-60">
            Dúvida?{" "}
            <a href={help} target="_blank" rel="noopener" className="underline underline-offset-4">
              Fala com a gente no WhatsApp
            </a>
          </p>
        )}
        {analise && canSimulate && (
          <button
            type="button"
            onClick={simulatePaid}
            disabled={busy}
            className="text-label mt-6 rounded-full border-2 border-dashed border-amber-700/50 px-4 py-2 tracking-[0.08em] text-amber-900 uppercase disabled:opacity-50"
          >
            Teste: simular aprovação
          </button>
        )}
      </section>
      <OrderReceipt order={order} />
    </div>
  );
}
