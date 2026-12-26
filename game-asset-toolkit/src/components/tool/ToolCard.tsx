import { ArrowUpRight, Crown } from "lucide-react";
import { isFresh, type Tool } from "@/lib/tools";
import { ToolLink } from "@/components/shell/ToolLink";
import { categoryTone } from "@/components/brand/tones";
import { cn } from "@/lib/utils";

/**
 * Icon, tool name, and one line naming the job. Outlined and flat at rest so
 * a grid of them stays calm; it lifts into a comic panel under the pointer.
 */
export function ToolCard({ tool, className }: { tool: Tool; className?: string }) {
  const fresh = isFresh(tool.id);
  return (
    <ToolLink
      tool={tool}
      className={cn(
        "panel-press group relative flex items-start gap-3.5 rounded-2xl border-2 border-line bg-surface-elevated p-4",
        className,
      )}
    >
      <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 border-pop-ink text-pop-ink transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-105", categoryTone[tool.category].pop)}>
        <tool.icon className="h-5 w-5" strokeWidth={2.2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 pr-5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-foreground">{tool.name}</span>
          {tool.flagship
            ? <span className="sticker bg-pop-butter !gap-1 !px-1.5 !py-px !text-[10px] !shadow-none"><Crown className="h-3 w-3" strokeWidth={2.6} aria-hidden />Flagship</span>
            : fresh && <span className="sticker bg-pop-carrot !px-1.5 !py-px !text-[10px] !shadow-none">New</span>}
        </span>
        <span className="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{tool.tagline}</span>
      </span>
      <ArrowUpRight className="absolute right-3.5 top-3.5 h-4 w-4 text-muted-foreground transition-[color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden />
    </ToolLink>
  );
}
