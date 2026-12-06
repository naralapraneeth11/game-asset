import type { ToolCategory } from "@/lib/tools";

/**
 * Each category wears one color everywhere: its icon chips, panels and the
 * light bouncing onto the bunny. Full class names so Tailwind can see them.
 */
export const categoryTone: Record<ToolCategory, { pop: string; tone: string; color: string; sound: string }> = {
  image: { pop: "bg-pop-lavender", tone: "bg-tone-lavender", color: "var(--pop-lavender)", sound: "Squish!" },
  video: { pop: "bg-pop-pink", tone: "bg-tone-pink", color: "var(--pop-pink)", sound: "Zoom!" },
  "game-dev": { pop: "bg-pop-butter", tone: "bg-tone-butter", color: "var(--pop-butter)", sound: "Chop!" },
  developer: { pop: "bg-pop-mint", tone: "bg-tone-mint", color: "var(--pop-mint)", sound: "Zap!" },
};
