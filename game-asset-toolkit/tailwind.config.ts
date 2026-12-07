import type { Config } from "tailwindcss";

// Colors come only from the CSS variables in src/app/globals.css. color-mix
// lets opacity modifiers such as `text-foreground/70` work on those variables.
const v = (name: string) => `color-mix(in srgb, var(--${name}) calc(<alpha-value> * 100%), transparent)`;

const config: Config = {
  darkMode: "class",
  content: [
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/tools/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: v("background"),
        foreground: v("foreground"),
        muted: v("muted"),
        "muted-foreground": v("muted-foreground"),
        border: v("border"),
        "border-strong": v("border-strong"),
        accent: v("accent"),
        "accent-foreground": v("accent-foreground"),
        card: v("card"),
        surface: v("surface"),
        "surface-elevated": v("surface-elevated"),
        "border-subtle": v("border-subtle"),
        "accent-hover": v("accent-hover"),
        "accent-active": v("accent-active"),
        "accent-soft": v("accent-soft"),
        "accent-text": v("accent-text"),
        "card-foreground": v("card-foreground"),
        hover: v("hover"),
        brand: v("brand"),
        primary: v("primary"),
        "primary-hover": v("primary-hover"),
        "primary-foreground": v("primary-foreground"),
        "primary-soft": v("primary-soft"),
        ring: v("ring"),
        success: v("success"),
        danger: v("danger"),
        warning: v("warning"),
        line: v("line"),
        tone: {
          lavender: v("tone-lavender"),
          butter: v("tone-butter"),
          mint: v("tone-mint"),
          pink: v("tone-pink"),
          carrot: v("tone-carrot"),
        },
        pop: {
          ink: v("pop-ink"),
          carrot: v("pop-carrot"),
          butter: v("pop-butter"),
          lavender: v("pop-lavender"),
          mint: v("pop-mint"),
          pink: v("pop-pink"),
          cream: v("pop-cream"),
        },
      },
      borderRadius: {
        lg: "var(--radius-sm)",
        xl: "var(--radius)",
        "2xl": "var(--radius-lg)",
        "3xl": "var(--radius-xl)",
      },
      boxShadow: {
        card: "var(--shadow)",
        pop: "var(--pop-shadow)",
        "pop-lg": "var(--pop-shadow-lg)",
      },
      fontFamily: {
        sans: ["var(--font-body)", "system-ui", "-apple-system", "sans-serif"],
        display: ["var(--font-display)", "var(--font-body)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
