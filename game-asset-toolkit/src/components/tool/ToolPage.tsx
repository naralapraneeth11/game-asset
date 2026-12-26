import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { CloudOff, ShieldCheck, WifiOff } from "lucide-react";
import { getCategory, getRelatedTools, getTool, type ToolId } from "@/lib/tools";
import { privacyNote, toolSeo, type ToolSeo } from "@/lib/seo-copy";
import { serializeJsonLd, toolJsonLd } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { Breadcrumb } from "@/components/shell/Breadcrumb";
import { BunnyBurrow } from "@/components/brand/BunnyBurrow";
import { categoryTone } from "@/components/brand/tones";
import { Faq } from "./Faq";
import { ToolCard } from "./ToolCard";

const widths = { narrow: "max-w-[1000px]", default: "max-w-[1200px]", wide: "max-w-[1400px]" } as const;

/**
 * The one template every tool uses, top to bottom: breadcrumb and header,
 * the tool itself (drop zone, presets, primary button, results, Advanced),
 * then how-to, privacy note and FAQ, then related tools. Everything except
 * the tool UI comes from the registry and src/lib/seo-copy.ts.
 *
 * `studio` is for tools that are an app in themselves: a one-line header, and
 * the tool as wide as the window.
 *
 * The comic styling stays around the edges; the work area in the middle is
 * kept calm.
 */
export function ToolPage({ id, children, width = "default", studio = false }: { id: ToolId; children: ReactNode; width?: keyof typeof widths; studio?: boolean }) {
  const tool = getTool(id);
  if (tool.status !== "live" && process.env.NODE_ENV === "production") notFound();
  const category = getCategory(tool.category);
  const tone = categoryTone[tool.category];
  const seo: ToolSeo = toolSeo[id];
  const related = getRelatedTools(id);
  const crumbs = [{ name: "Home", href: "/" }, { name: category.label, href: category.href }, { name: tool.name, href: tool.href }];
  const container = cn("mx-auto w-full px-4 sm:px-6 lg:px-8", widths[width]);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(toolJsonLd(tool)) }} />
      <div className={container}>
        {tool.status !== "live" && (
          <p role="note" className="mt-4 rounded-xl border-2 border-dashed border-[var(--warning)] px-4 py-3 text-sm text-warning">
            Hidden tool: off navigation and the sitemap, and returns 404 in production until its engine ships.
          </p>
        )}
        {studio ? (
          <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 pt-5">
            <div className="min-w-0">
              <Breadcrumb items={crumbs} />
              <h1 className="display mt-3 text-balance text-[28px] sm:text-[36px]">{seo.h1}</h1>
            </div>
            <p className="max-w-xl text-pretty text-[14px] leading-relaxed text-muted-foreground">{seo.intro}</p>
          </header>
        ) : <header className="pt-6 sm:pt-8">
          <Breadcrumb items={crumbs} />
          <div className="mt-5 flex items-start gap-4 sm:gap-5">
            <span aria-hidden className={cn("mt-1 hidden h-14 w-14 shrink-0 -rotate-6 items-center justify-center rounded-2xl border-2 border-pop-ink text-pop-ink shadow-pop sm:flex", tone.pop)}>
              <tool.icon className="h-7 w-7" strokeWidth={2.1} />
            </span>
            <div className="min-w-0">
              <h1 className="display text-balance text-[32px] sm:text-[44px]">{seo.h1}</h1>
              <p className="mt-3 max-w-2xl text-pretty text-[16px] leading-relaxed text-muted-foreground">{seo.intro}</p>
              <ul className="mt-4 flex flex-wrap gap-2" aria-label="Privacy">
                <li className="sticker bg-pop-mint !shadow-none"><CloudOff className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />No upload</li>
                <li className="sticker bg-pop-lavender !shadow-none"><ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />Runs in your browser</li>
                {tool.offline && <li className="sticker bg-pop-butter !shadow-none"><WifiOff className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />Works offline</li>}
              </ul>
            </div>
          </div>
        </header>}
        {!studio && <div className="mt-8">{children}</div>}
      </div>
      {studio && <div className="mx-auto mt-5 w-full max-w-[1900px] px-3 sm:px-5">{children}</div>}

      <div className={cn(container, "mt-24")}>
        <section aria-labelledby="how-to">
          <h2 id="how-to" className="display text-[28px]">How to use the {tool.name}</h2>
          <ol className={cn("mt-6 grid gap-4 sm:grid-cols-2", seo.steps.length < 4 ? "lg:grid-cols-3" : "lg:grid-cols-4")}>
            {seo.steps.map((step, index) => (
              <li key={step} className="relative rounded-2xl border-2 border-line bg-surface-elevated p-5 pt-6">
                <span className="flex h-9 w-9 -rotate-6 items-center justify-center rounded-xl border-2 border-pop-ink bg-pop-butter font-display text-lg font-extrabold text-pop-ink shadow-pop" aria-hidden>{index + 1}</span>
                <p className="mt-4 text-[15px] leading-relaxed"><span className="sr-only">Step {index + 1}: </span>{step}</p>
              </li>
            ))}
          </ol>
        </section>

        <div className="mt-16 max-w-3xl space-y-16">
          <section aria-labelledby="privacy" className="panel flex items-center gap-6 overflow-hidden bg-tone-mint p-6 sm:p-8">
            <div className="min-w-0 flex-1">
              <span className="sticker bg-pop-mint"><ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />Private by design</span>
              <h2 id="privacy" className="display mt-4 text-[24px]">Your files stay in the burrow</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{seo.privacy ?? privacyNote}</p>
            </div>
            <BunnyBurrow width={130} rise={0.88} className="hidden self-end sm:block" />
          </section>

          <Faq id="faq" title="Frequently asked questions" items={seo.faq} />
        </div>

        {related.length > 0 && (
          <section aria-labelledby="related" className="mt-20">
            <h2 id="related" className="display text-[28px]">Related tools</h2>
            <div className={cn("mt-6 grid gap-4 sm:grid-cols-2", width !== "narrow" && "lg:grid-cols-4")}>
              {related.map((item) => <ToolCard key={item.id} tool={item} />)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
