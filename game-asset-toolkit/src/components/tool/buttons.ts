import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost";
type Size = "sm" | "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-[background-color,border-color,color,transform,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-45";
// Primary and secondary are comic buttons: an outline and a hard shadow that
// lift on hover and press flat on click.
const pressable = "border-2 shadow-pop hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--pop-shadow-color)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none";
const variants: Record<Variant, string> = {
  // Disabled primaries go neutral and flat: faded carrot reads as brown, especially at night.
  primary: cn(pressable, "border-pop-ink bg-accent text-accent-foreground hover:bg-accent-hover active:bg-accent-active disabled:border-border-strong disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none"),
  secondary: cn(pressable, "border-line bg-surface-elevated text-foreground active:bg-hover"),
  ghost: "text-muted-foreground hover:bg-hover hover:text-foreground active:text-accent-text",
};
const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px]",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-[15px]",
};

/** Class names for the three button styles shared by every tool. One primary button per state. */
export function buttonClass(variant: Variant = "secondary", size: Size = "md", className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}
