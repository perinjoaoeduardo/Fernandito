// Ícones inline minimalistas, compartilhados entre componentes (evita
// duplicar o mesmo SVG no Footer e na SocialGallerySection).

export function InstagramIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
    >
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

type IconProps = { className?: string };

const strokeProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

/** Sacola de compras (carrinho). */
export function CartIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9L5 8Z" />
      <path d="M9 10V7a3 3 0 0 1 6 0v3" />
    </svg>
  );
}

export function PlusIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function MinusIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function CloseIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export default InstagramIcon;

/** Lata de bebida. */
export function CanIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M7 6c0-1.1 2.2-2 5-2s5 .9 5 2v12c0 1.1-2.2 2-5 2s-5-.9-5-2V6Z" />
      <path d="M7 6c0 1.1 2.2 2 5 2s5-.9 5-2" />
      <path d="M7 16c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </svg>
  );
}

/** Copo. */
export function CupIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M6 4h12l-1.4 15.1a2 2 0 0 1-2 1.9H9.4a2 2 0 0 1-2-1.9L6 4Z" />
      <path d="M6.6 10h10.8" />
    </svg>
  );
}

/** Adesivo (folha com a ponta dobrada). */
export function StickerIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M5 5a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v8l-6 7H6a1 1 0 0 1-1-1V5Z" />
      <path d="M19 13h-5a1 1 0 0 0-1 1v6" />
    </svg>
  );
}

/** Sacola (ecobag). */
export function BagIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M5 8h14l-1 12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 8Z" />
      <path d="M9 10V7a3 3 0 0 1 6 0v3" />
    </svg>
  );
}

/** Toalha (dobrada, com listras). */
export function TowelIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M6 4h12v16H6z" />
      <path d="M6 8h12M6 16h12" />
    </svg>
  );
}

/** Frisbee (disco visto de lado). */
export function DiscIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <ellipse cx="12" cy="11" rx="9" ry="4" />
      <path d="M3 11v1.5c0 2.2 4 4 9 4s9-1.8 9-4V11" />
    </svg>
  );
}

/** Lixeira (remover item). */
export function TrashIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  );
}

/** Seta pra direita (avançar). */
export function ArrowRightIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export function CookieIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <path d="M12 3a9 9 0 1 0 9 9 3 3 0 0 1-3.5-3A3 3 0 0 1 14 5.5 3 3 0 0 1 12 3Z" />
      <circle cx="8.5" cy="10" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="15.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="14.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="13" cy="11" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Pix (losango de 4 peças, forma simplificada do símbolo). */
export function PixIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <g transform="rotate(45 12 12)">
        <rect x="4.2" y="4.2" width="6.9" height="6.9" rx="1.7" />
        <rect x="12.9" y="4.2" width="6.9" height="6.9" rx="1.7" />
        <rect x="4.2" y="12.9" width="6.9" height="6.9" rx="1.7" />
        <rect x="12.9" y="12.9" width="6.9" height="6.9" rx="1.7" />
      </g>
    </svg>
  );
}

/** Cartão de crédito. */
export function CreditCardIcon({ className = "h-6 w-6" }: IconProps) {
  return (
    <svg {...strokeProps} className={className}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M6.5 15h4" />
    </svg>
  );
}
