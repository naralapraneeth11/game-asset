"use client";

import { useId, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

export type BunnyMood = "idle" | "happy" | "sleepy" | "lost";

interface BunnyProps {
  /** Width in px; the height follows the 6:5 artboard. */
  size?: number;
  mood?: BunnyMood;
  /** Blink, twitch an ear and breathe. Off for static uses such as share cards. */
  alive?: boolean;
  /** Hop in place, for work in progress. */
  hopping?: boolean;
  /** Light bounced up from the ground onto the belly, like the color of the card it sits on. */
  bounce?: string;
  /** Draw the soft ground shadow. Off when the bunny peeks out of something. */
  shadow?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Accessible name. Decorative when omitted. */
  title?: string;
}

const EYE = "#2a1d1a";

// Ear geometry in the 240 × 200 artboard: base point, angle and length.
const EARS = {
  up: [{ x: 106, y: 100, angle: -7, length: 80 }, { x: 140, y: 102, angle: 23, length: 72 }],
  lost: [{ x: 98, y: 108, angle: -68, length: 70 }, { x: 146, y: 108, angle: 72, length: 64 }],
} as const;

/**
 * Rabbit's mascot: a soft, squishy dome of a bunny. Pure SVG with shading
 * built from gradients, so it stays crisp and costs a few hundred bytes.
 * Every loop pauses for people who prefer reduced motion (see globals.css).
 */
export function Bunny({ size = 240, mood = "idle", alive = true, hopping = false, bounce = "var(--pop-carrot)", shadow = true, className, style, title }: BunnyProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = { body: `${uid}-body`, ear: `${uid}-ear`, inner: `${uid}-inner`, base: `${uid}-base`, bounce: `${uid}-bounce`, ground: `${uid}-ground` };
  const ears = mood === "lost" ? EARS.lost : EARS.up;
  const loop = (animation: string, origin: string): CSSProperties | undefined =>
    alive ? { animation, transformBox: "fill-box", transformOrigin: origin } : undefined;

  return (
    <svg
      viewBox="0 0 240 200"
      width={size}
      height={(size * 200) / 240}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("overflow-visible", className)}
      style={style}
    >
      <defs>
        <radialGradient id={ids.body} cx="0.36" cy="0.26" r="0.9">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.42" stopColor="#fdfbfd" />
          <stop offset="0.78" stopColor="#ece7f1" />
          <stop offset="1" stopColor="#d8d0e0" />
        </radialGradient>
        <linearGradient id={ids.ear} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#f7f3f9" />
          <stop offset="1" stopColor="#ddd5e5" />
        </linearGradient>
        <linearGradient id={ids.inner} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#ffd3e3" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffd3e3" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={ids.base} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0.62" stopColor="#5a4a6e" stopOpacity="0" />
          <stop offset="1" stopColor="#5a4a6e" stopOpacity="0.14" />
        </linearGradient>
        <linearGradient id={ids.bounce} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0.74" stopColor={bounce} stopOpacity="0" />
          <stop offset="1" stopColor={bounce} stopOpacity="0.24" />
        </linearGradient>
        <radialGradient id={ids.ground} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#1a0f08" stopOpacity="0.34" />
          <stop offset="0.6" stopColor="#1a0f08" stopOpacity="0.12" />
          <stop offset="1" stopColor="#1a0f08" stopOpacity="0" />
        </radialGradient>
      </defs>

      {shadow && (
        <ellipse
          cx="122"
          cy="182"
          rx="88"
          ry="11"
          fill={`url(#${ids.ground})`}
          style={hopping ? { animation: "bunny-hop-shadow 0.9s cubic-bezier(0.45,0,0.55,1) infinite", transformBox: "fill-box", transformOrigin: "center" } : undefined}
        />
      )}

      <g style={hopping ? { animation: "bunny-hop 0.9s cubic-bezier(0.45,0,0.55,1) infinite", transformBox: "fill-box", transformOrigin: "50% 100%" } : loop("bunny-breathe 4.2s ease-in-out infinite", "50% 100%")}>
        {ears.map((ear, index) => (
          <g key={index} transform={`translate(${ear.x} ${ear.y}) rotate(${ear.angle})`}>
            <g style={index === 1 && mood !== "lost" ? loop("bunny-ear 6.5s ease-in-out infinite 1.2s", "50% 100%") : undefined}>
              <rect x="-13" y={-ear.length} width="26" height={ear.length + 10} rx="13" fill={`url(#${ids.ear})`} />
              <rect x="-6" y={-ear.length + 9} width="10" height={ear.length - 18} rx="5" fill={`url(#${ids.inner})`} />
            </g>
          </g>
        ))}

        {/* The dome */}
        <path d="M40 164C40 111 75 76 120 76s80 35 80 88c0 12-9 19-26 19H66c-17 0-26-7-26-19Z" fill={`url(#${ids.body})`} />
        <path d="M40 164C40 111 75 76 120 76s80 35 80 88c0 12-9 19-26 19H66c-17 0-26-7-26-19Z" fill={`url(#${ids.base})`} />
        <path d="M40 164C40 111 75 76 120 76s80 35 80 88c0 12-9 19-26 19H66c-17 0-26-7-26-19Z" fill={`url(#${ids.bounce})`} />
        {/* Specular highlight */}
        <ellipse cx="92" cy="104" rx="20" ry="11" fill="#ffffff" opacity="0.85" transform="rotate(-28 92 104)" />

        {/* Cheeks */}
        <ellipse cx="78" cy="152" rx="9" ry="4.5" fill="#ff9ec5" opacity="0.35" />
        <ellipse cx="124" cy="158" rx="9" ry="4.5" fill="#ff9ec5" opacity="0.35" />

        <Face mood={mood} alive={alive} />
      </g>
    </svg>
  );
}

function Face({ mood, alive }: { mood: BunnyMood; alive: boolean }) {
  const eyes = [{ x: 88, y: 136 }, { x: 113, y: 142 }];

  if (mood === "happy" || mood === "sleepy") {
    // Happy eyes curve up like smiles; sleepy eyes are closed and curve down.
    const d = mood === "happy" ? "M-7 3Q0-7 7 3" : "M-7-1Q0 6 7-1";
    return (
      <g fill="none" stroke={EYE} strokeWidth="4" strokeLinecap="round">
        {eyes.map((eye) => <path key={eye.x} d={d} transform={`translate(${eye.x} ${eye.y})`} />)}
      </g>
    );
  }

  return (
    <g style={alive ? { animation: "bunny-blink 5.4s ease-in-out infinite 0.6s", transformBox: "fill-box", transformOrigin: "center" } : undefined}>
      {eyes.map((eye) => (
        <g key={eye.x} transform={`translate(${eye.x} ${eye.y})`}>
          <ellipse rx="6.4" ry="8.6" fill={EYE} />
          {/* Lost bunnies look up, wondering where they are. */}
          <circle cx={mood === "lost" ? 1.5 : -2} cy={mood === "lost" ? -4.5 : -3} r="2.2" fill="#ffffff" />
        </g>
      ))}
    </g>
  );
}
