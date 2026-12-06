/**
 * The brand mark: Rabbit's bunny on a carrot tile. The same geometry is used
 * for app/icon.svg (keep them in sync), the iOS icon and the share images.
 */
export const BRAND = { carrot: "#FF6A2B", ink: "#16120E", white: "#FFFFFF", cream: "#FFF8EF" } as const;

/** The bunny alone, in the 32 × 32 grid. */
export function LogoGlyph({ ink = BRAND.ink, fill = BRAND.white }: { ink?: string; fill?: string }) {
  return (
    <g stroke={ink} strokeWidth="1.7" strokeLinejoin="round" fill={fill}>
      <rect x="10.9" y="4.6" width="4.6" height="12.4" rx="2.3" transform="rotate(-8 13.2 16)" />
      <rect x="16.7" y="5.6" width="4.6" height="11.4" rx="2.3" transform="rotate(18 19 16.5)" />
      <path d="M6.6 25.4C6.6 18.6 10.7 14.6 16 14.6s9.4 4 9.4 10.8Z" />
      <circle cx="12.7" cy="21" r="1.25" fill={ink} stroke="none" />
      <circle cx="16.6" cy="21.7" r="1.25" fill={ink} stroke="none" />
    </g>
  );
}

/**
 * Bunny on a carrot tile. `fixed` uses the brand hex values instead of the
 * theme variables, for image generators that cannot read CSS.
 */
export function LogoMark({ size = 28, className, fixed = false }: { size?: number; className?: string; fixed?: boolean }) {
  const carrot = fixed ? BRAND.carrot : "var(--pop-carrot)";
  const ink = fixed ? BRAND.ink : "var(--pop-ink)";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect x="1" y="1" width="30" height="30" rx="8.5" fill={carrot} stroke={ink} strokeWidth="2" />
      <LogoGlyph ink={ink} />
    </svg>
  );
}
