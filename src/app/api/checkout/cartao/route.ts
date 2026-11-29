import { after } from "next/server";
import { z } from "zod";
import { orderSchema } from "@/lib/order";
import { createCardOrder, housekeeping } from "@/lib/store/checkout";
import { errorResponse, guard, json } from "@/lib/store/http";
import { publicOrder } from "@/lib/store/orders";
import { hasEspecialCookie } from "@/lib/especial";

// Dados do cartão que o formulário do Mercado Pago devolve: só o TOKEN (o
// número do cartão nunca chega aqui), parcelas e bandeira.
const cardSchema = z.object({
  token: z.string().trim().min(4).max(200),
  installments: z.number().int().min(1).max(12),
  paymentMethodId: z.string().trim().max(40).default(""),
  issuerId: z.string().trim().max(40).optional(),
  deviceId: z.string().trim().max(200).optional(),
});

// Cria o pedido + cobra no cartão. Tudo validado (zod) e recalculado no
// servidor — ver createCardOrder em src/lib/store/checkout.ts.
export async function POST(request: Request) {
  // Mais apertado que o Pix: robô testando cartão roubado é o golpe nº 1
  // de loja online ("card testing").
  const blocked = await guard(request, "cartao", 6, 10 * 60);
  if (blocked) return blocked;
  after(housekeeping);

  const idempotencyKey = request.headers.get("x-idempotency-key") ?? "";
  if (!/^[\w-]{16,64}$/.test(idempotencyKey)) return json({ error: "Requisição inválida" }, 400);

  const body = (await request.json().catch(() => null)) as {
    order?: unknown;
    card?: unknown;
  } | null;
  const order = orderSchema.safeParse(body?.order);
  const card = cardSchema.safeParse(body?.card);
  if (!order.success || !card.success)
    return json({ error: "Dados do pagamento inválidos", code: "invalid" }, 400);

  try {
    const created = await createCardOrder(order.data, card.data, idempotencyKey, {
      especial: hasEspecialCookie(request.headers.get("cookie")),
    });
    return json({ order: publicOrder(created) }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
