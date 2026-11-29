/**
 * Cartão de crédito (Mercado Pago) — regras e textos usados no navegador e no
 * servidor. A configuração (ligado/desligado, chave pública, parcelas) vem
 * das variáveis da Vercel e é lida no servidor (`cartaoConfig` em
 * src/lib/mercadopago.ts). Guia completo: docs/CARTAO-CREDITO.md.
 */

/** Configuração que o checkout recebe do servidor. */
export type CartaoConfig = {
  /** Cartão aparece no checkout. */
  ativo: boolean;
  /** Chave pública do Mercado Pago (vazia = formulário de teste simulado). */
  publicKey: string;
  /** Máximo de parcelas oferecidas. */
  maxParcelas: number;
};

/** Dados que o formulário de cartão (Brick do Mercado Pago) devolve. */
export type CartaoPagamento = {
  /** Cartão "tokenizado": o número nunca passa pelo nosso servidor. */
  token: string;
  installments: number;
  paymentMethodId: string;
  issuerId?: string;
  /** Impressão digital do aparelho (antifraude do Mercado Pago). */
  deviceId?: string;
};

/** Status do Mercado Pago → o que a gente mostra. */
export function cartaoStatusLabel(status: string) {
  switch (status) {
    case "approved":
      return "Aprovado";
    case "in_process":
    case "pending":
    case "authorized":
      return "Em análise";
    case "rejected":
      return "Recusado";
    case "cancelled":
      return "Cancelado";
    case "refunded":
      return "Devolvido";
    case "charged_back":
      return "Contestado";
    default:
      return status || "—";
  }
}

export const EM_ANALISE = ["in_process", "pending", "authorized"];

/** "Visa •••• 1234 · 3x" */
export function cartaoResumo(card: {
  brand: string | null;
  lastFour: string | null;
  installments: number;
}) {
  const brand = card.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "Cartão";
  const digits = card.lastFour ? ` •••• ${card.lastFour}` : "";
  const parcelas = card.installments > 1 ? ` · ${card.installments}x` : " · à vista";
  return `${brand}${digits}${parcelas}`;
}

/**
 * Motivo da recusa (status_detail do Mercado Pago) em português, dizendo o
 * que a pessoa pode fazer. Sem motivo conhecido: mensagem genérica.
 */
export function motivoRecusa(detail: string) {
  const outro = "Tenta outro cartão ou paga com Pix.";
  switch (detail) {
    case "cc_rejected_bad_filled_card_number":
      return "Número do cartão inválido. Confere e tenta de novo.";
    case "cc_rejected_bad_filled_date":
      return "Validade do cartão inválida. Confere e tenta de novo.";
    case "cc_rejected_bad_filled_security_code":
      return "Código de segurança (CVV) inválido. Confere e tenta de novo.";
    case "cc_rejected_bad_filled_other":
      return "Algum dado do cartão não confere. Revisa e tenta de novo.";
    case "cc_rejected_insufficient_amount":
      return `Limite insuficiente. ${outro}`;
    case "cc_rejected_call_for_authorize":
      return "Teu banco precisa autorizar essa compra: aprova no app do banco (ou liga pra eles) e tenta de novo.";
    case "cc_rejected_card_disabled":
      return `Cartão bloqueado ou ainda não ativado. ${outro}`;
    case "cc_rejected_invalid_installments":
      return "Esse cartão não aceita essa quantidade de parcelas. Escolhe outra.";
    case "cc_rejected_duplicated_payment":
      return `Já tem um pagamento igual com esse cartão. ${outro}`;
    case "cc_rejected_max_attempts":
      return `Muitas tentativas com esse cartão. ${outro}`;
    case "cc_rejected_high_risk":
    case "cc_rejected_blacklist":
      return `O pagamento não passou na análise de segurança. ${outro}`;
    default:
      return `O banco recusou o pagamento. ${outro}`;
  }
}
