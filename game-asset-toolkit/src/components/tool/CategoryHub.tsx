import { developerGroups, flagship, getCategory, getDeveloperToolsByGroup, getToolsByCategory, type ToolCategory } from "@/lib/tools";
import { hubSeo } from "@/lib/seo-copy";
import { hubJsonLd, serializeJsonLd } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { Breadcrumb } from "@/components/shell/Breadcrumb";
import { Bunny } from "@/components/brand/Bunny";
import { categoryTone } from "@/components/brand/tones";
import { FlagshipBand } from "@/components/home/FlagshipBand";
import { Faq } from "./Faq";
import { ToolCard } from "./ToolCard";

/** A category landing page: "video tools online" and "developer tools online" are real searches. */
export function CategoryHub({ id }: { id: ToolCategory }) {
  const category = getCategory(id);
  const tone = categoryTone[id];
  const seo = hubSeo[id];
  const list = getToolsByCategory(id);
  const groups = id === "developer"
    ? developerGroups.map((group) => ({ name: group as string, tools: getDeveloperToolsByGroup(group) })).filter((group) => group.tools.length)
    : [{ name: "", tools: list.filter((tool) => !tool.flagship) }];

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(hubJsonLd(id, list)) }} />
      <header className="pt-6 sm:pt-8">
        <Breadcrumb items={[{ name: "Home", href: "/" }, { name: category.label, href: category.href }]} />
        <div className={cn("panel relative mt-5 flex items-center gap-8 overflow-hidden px-6 py-8 sm:px-10 sm:py-10", tone.tone)}>
          <span aria-hidden className="halftone pointer-events-none absolute -bottom-12 right-16 h-48 w-48 rounded-full text-foreground/10" />
          <div className="relative min-w-0 flex-1">
            <span className={cn("sticker", tone.pop)}>
              <category.icon className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />
              {list.length} {category.label} tools
            </span>
            <h1 className="display mt-4 text-balance text-[36px] sm:text-[52px]">{seo.h1}</h1>
            <p className="mt-4 max-w-2xl text-pretty text-[17px] leading-relaxed text-muted-foreground">{seo.intro}</p>
          </div>
          <div aria-hidden className="relative hidden shrink-0 md:block">
            <span className={cn("absolute -right-1 top-2 z-10 flex h-14 w-14 rotate-12 items-center justify-center rounded-2xl border-2 border-pop-ink text-pop-ink shadow-pop [--r:12deg] [animation:float_3.6s_ease-in-out_infinite]", tone.pop)}>
              <category.icon className="h-7 w-7" strokeWidth={2.2} />
            </span>
            <span className="display absolute -left-6 top-10 z-10 -rotate-12 text-[26px] text-foreground">{tone.sound}</span>
            <Bunny size={230} bounce={tone.color} />
          </div>
        </div>
      </header>

      {flagship?.category === id && <FlagshipBand className="mt-12" />}

      <div className="mt-12 space-y-12">
        {groups.map((group) => (
          <section key={group.name || "all"} aria-label={group.name || `${category.label} tools`}>
            {group.name && <h2 className="display mb-4 text-[22px]">{group.name}</h2>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {group.tools.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-24 max-w-3xl space-y-14">
        <section className="space-y-4 text-[16px] leading-relaxed text-muted-foreground">
          {seo.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        </section>
        <Faq id="hub-faq" title="Questions" items={seo.faq} />
      </div>
    </div>
  );
}
