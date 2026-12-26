import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { categories, developerGroups, freshTools, getDeveloperToolsByGroup, getTool, getToolsByCategory, type ToolId } from "@/lib/tools";
import { Bunny } from "@/components/brand/Bunny";
import { BunnyBurrow } from "@/components/brand/BunnyBurrow";
import { categoryTone } from "@/components/brand/tones";
import { ToolCard } from "@/components/tool/ToolCard";
import { ToolLink } from "@/components/shell/ToolLink";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";

/** Sticker above a display heading, used by every home section. */
function SectionHeading({ id, sticker, stickerClass, title, highlight, intro }: { id: string; sticker: string; stickerClass: string; title: ReactNode; highlight?: string; intro?: string }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <span className={cn("sticker", stickerClass)}>{sticker}</span>
      <h2 id={id} className="display mt-4 text-balance text-[34px] sm:text-[46px]">
        {title}
        {highlight && <> <span className="marker" style={{ "--marker": "var(--pop-butter)" } as React.CSSProperties}>{highlight}</span></>}
      </h2>
      {intro && <p className="mt-4 text-pretty text-[16px] leading-relaxed text-muted-foreground">{intro}</p>}
    </div>
  );
}

const ticker = [
  { sound: "Action!", text: "Webcam to mocap", color: "text-pop-butter" },
  { sound: "Chomp!", text: "Images squished", color: "text-pop-pink" },
  { sound: "Chop!", text: "Sprite sheets split", color: "text-pop-butter" },
  { sound: "Boop!", text: "WAV to OGG", color: "text-pop-mint" },
  { sound: "Zoom!", text: "Video shrunk", color: "text-pop-lavender" },
  { sound: "Zap!", text: "JSON tidied", color: "text-pop-carrot" },
  { sound: "Pop!", text: "Favicons made", color: "text-pop-pink" },
  { sound: "Boing!", text: "Pixel art scaled", color: "text-pop-butter" },
];

/** The ink band of comic sound effects. Decorative: the same jobs are listed as real links below. */
export function Ticker() {
  const run = (
    <ul className="flex shrink-0 items-center">
      {ticker.map((item) => (
        <li key={item.sound} className="flex items-center gap-2.5 whitespace-nowrap px-6">
          <span className={cn("display text-[19px] tracking-[-0.01em]", item.color)}>{item.sound}</span>
          <span className="font-mono text-[12px] uppercase tracking-[0.14em] text-pop-cream/85">{item.text}</span>
          <span className="ml-6 text-pop-cream/40">✦</span>
        </li>
      ))}
    </ul>
  );
  return (
    <div aria-hidden className="relative -mx-10 mt-24 -rotate-[1.2deg] overflow-hidden border-y-2 border-line bg-pop-ink py-3.5">
      <div className="flex w-max [animation:marquee_38s_linear_infinite] hover:[animation-play-state:paused]">
        {run}
        {run}
      </div>
    </div>
  );
}

const reasons = [
  {
    sound: "Zoom!", label: "Panel 1", tone: "bg-tone-pink", pop: "bg-pop-pink", title: "Fast, for real",
    body: "FFmpeg, MozJPEG and OxiPNG are compiled to WebAssembly and run on your own machine, multi-threaded where your browser allows it.",
    foot: "No queue", footRight: "Your CPU",
  },
  {
    sound: "Shh!", label: "Panel 2", tone: "bg-tone-mint", pop: "bg-pop-mint", title: "Private by design",
    body: "Nothing is uploaded, logged or stored on a server. Your files stay in the burrow, and closing the tab clears them.",
    foot: "No upload", footRight: "No account",
  },
  {
    sound: "Hello!", label: "Panel 3", tone: "bg-tone-butter", pop: "bg-pop-butter", title: "Plain words",
    body: "Every tool asks one thing first: which file? Good defaults finish the job. Expert knobs wait under Advanced.",
    foot: "One question", footRight: "Then done",
  },
];

/** Why Rabbit, as comic panels. */
export function WhyPanels() {
  return (
    <section aria-labelledby="why" className="mx-auto mt-28 max-w-[1200px] px-4 sm:px-6 lg:px-8">
      <SectionHeading id="why" sticker="Why Rabbit" stickerClass="bg-pop-lavender" title="Panels that" highlight="pop!" intro="Three promises, kept by how the tools are built rather than by a policy page." />
      <div className="mt-12 grid gap-6 md:grid-cols-3">
        {reasons.map((reason) => (
          <article key={reason.title} className={cn("panel relative flex flex-col overflow-hidden p-6", reason.tone)}>
            <span aria-hidden className="halftone pointer-events-none absolute -right-6 -top-6 h-28 w-28 rounded-full text-foreground/15" />
            <div className="relative flex items-start justify-between gap-3">
              <span aria-hidden className={cn("display -rotate-3 rounded-xl border-2 border-pop-ink px-2.5 py-1 text-[26px] text-pop-ink shadow-pop", reason.pop)}>{reason.sound}</span>
              <span className="rounded-md bg-pop-ink px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-pop-cream">{reason.label}</span>
            </div>
            <h3 className="mt-6 font-display text-[22px] font-extrabold tracking-[-0.02em]">{reason.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{reason.body}</p>
            <div className="mt-6 flex justify-between border-t-2 border-dashed border-line/30 pt-3 font-mono text-[11px] uppercase tracking-[0.14em]">
              <span className="text-muted-foreground">{reason.foot}</span>
              <span className="font-semibold">{reason.footRight}</span>
            </div>
          </article>
        ))}
        <article className="panel relative flex flex-col gap-6 overflow-hidden bg-tone-lavender p-6 md:col-span-3 md:flex-row md:items-center md:p-8">
          <div className="flex-1">
            <div className="flex items-center gap-3">
              <span aria-hidden className="display -rotate-3 rounded-xl border-2 border-pop-ink bg-pop-lavender px-2.5 py-1 text-[26px] text-pop-ink shadow-pop">Free!</span>
              <span className="rounded-md bg-pop-ink px-2 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-pop-cream">Panel 4</span>
            </div>
            <h3 className="mt-5 font-display text-[26px] font-extrabold tracking-[-0.02em]">Free. Actually free.</h3>
            <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              No watermarks, no daily limits, no “upgrade to export”. The Image Compressor even keeps working offline after your first visit.
            </p>
          </div>
          <ul className="grid gap-2.5 sm:grid-cols-3 md:w-[46%] md:grid-cols-1">
            {["No watermarks", "No daily limits", "No sign-up wall"].map((item) => (
              <li key={item} className="flex items-center gap-3 rounded-xl border-2 border-line bg-surface-elevated px-4 py-3 text-[15px] font-semibold">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-pop-ink bg-pop-mint text-pop-ink"><Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /></span>
                {item}
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}

/** Recently shipped tools, as a comic strip. */
export function FreshStrip() {
  if (!freshTools.length) return null;
  return (
    <section aria-labelledby="fresh" className="mx-auto mt-28 max-w-[1200px] px-4 sm:px-6 lg:px-8">
      <SectionHeading id="fresh" sticker="Fresh from the burrow" stickerClass="bg-pop-mint" title="Just" highlight="shipped" intro="The newest tools in the warren, made for the asset jobs game devs do every week." />
      <div className="panel mt-12 overflow-hidden bg-surface-elevated">
        <div className="flex items-center justify-between gap-3 border-b-2 border-line bg-pop-ink px-5 py-2.5 text-pop-cream">
          <span className="font-mono text-[11px] uppercase tracking-[0.16em]">The daily hop</span>
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-pop-cream/70">{freshTools.length} new tools</span>
        </div>
        <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
          {freshTools.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
        </div>
      </div>
    </section>
  );
}

/** Three numbered panels from file to download. */
export function HowItWorks() {
  const steps = [
    {
      title: "Drop it in the burrow",
      body: "Drag files onto the page or choose them. They are opened right here and never uploaded.",
      art: (
        <div className="flex h-full items-end justify-center pb-5">
          <BunnyBurrow width={190} rise={0.9} />
        </div>
      ),
    },
    {
      title: "Pick a preset",
      body: "Sensible defaults for games and the web. Fine-tune under Advanced when you want to.",
      art: (
        <div className="flex h-full flex-col justify-end gap-2 pb-5 pl-16 pr-6">
          {["Small", "Balanced", "Best quality"].map((label, index) => (
            <span key={label} className={cn("flex items-center justify-between rounded-xl border-2 border-pop-ink px-3 py-1.5 text-[13px] font-semibold text-pop-ink", index === 1 ? "bg-pop-carrot shadow-[2px_2px_0_var(--pop-ink)]" : "bg-pop-cream")}>
              {label}
              {index === 1 && <Check className="h-4 w-4" strokeWidth={3} aria-hidden />}
            </span>
          ))}
        </div>
      ),
    },
    {
      title: "Hop it home",
      body: "Download the result, or one ZIP for a batch. Your original never left your device.",
      art: (
        <div className="relative flex h-full items-end justify-center pb-3">
          <span className="sticker absolute right-5 top-4 bg-pop-pink [animation:sticker-in_0.6s_ease-out_both]" aria-hidden>Done!</span>
          <Bunny size={160} mood="happy" bounce="var(--pop-mint)" className="h-auto w-[150px]" />
        </div>
      ),
    },
  ];

  return (
    <section aria-labelledby="how" className="mx-auto mt-28 max-w-[1200px] px-4 sm:px-6 lg:px-8">
      <SectionHeading id="how" sticker="The story so far" stickerClass="bg-pop-butter" title="Three panels to" highlight="your file" />
      <ol className="mt-12 grid gap-6 md:grid-cols-3">
        {steps.map((step, index) => (
          <li key={step.title} className="panel relative flex flex-col overflow-hidden bg-surface-elevated">
            <span className="absolute left-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-xl border-2 border-pop-ink bg-pop-butter font-display text-lg font-extrabold text-pop-ink shadow-pop" aria-hidden>{index + 1}</span>
            <div aria-hidden className={cn("h-44 border-b-2 border-line", ["bg-tone-lavender", "bg-tone-carrot", "bg-tone-mint"][index])}>{step.art}</div>
            <div className="p-6">
              <h3 className="font-display text-[20px] font-extrabold tracking-[-0.02em]"><span className="sr-only">Step {index + 1}: </span>{step.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const issues: { number: number; title: string; cover: string; blurb: string; ids: readonly ToolId[]; edition?: string }[] = [
  { number: 1, title: "The Audio Issue", cover: "bg-pop-pink", blurb: "Make it, loop it, ship it as OGG.", ids: ["sound-effect-generator", "audio-trimmer", "wav-to-ogg"] },
  { number: 2, title: "The Sprite Issue", cover: "bg-pop-butter", blurb: "Atlases in, frames out, and back again.", ids: ["sprite-sheet-packer", "gif-to-sprite-sheet", "sprite-sheet-splitter"], edition: "Collector's edition" },
  { number: 3, title: "The Pixel Issue", cover: "bg-pop-lavender", blurb: "Crisp sprites, fonts and lighting.", ids: ["pixel-art-scaler", "bitmap-font-generator", "normal-map-generator"] },
];

/** A starburst badge, as printed on comic covers. */
function Burst({ children, className }: { children: ReactNode; className?: string }) {
  const points = Array.from({ length: 28 }, (_, index) => {
    const angle = (index / 28) * Math.PI * 2;
    const radius = index % 2 ? 40 : 50;
    return `${50 + Math.cos(angle) * radius},${50 + Math.sin(angle) * radius}`;
  }).join(" ");
  return (
    <span className={cn("absolute flex h-[86px] w-[86px] items-center justify-center", className)}>
      <svg viewBox="-2 -2 104 104" className="absolute inset-0 h-full w-full" aria-hidden>
        <polygon points={points} fill="var(--pop-cream)" stroke="var(--pop-ink)" strokeWidth="3" strokeLinejoin="round" />
      </svg>
      <span className="relative text-center font-display text-[13px] font-extrabold uppercase leading-[1.05] text-pop-ink">{children}</span>
    </span>
  );
}

/** Tool packs dressed as limited-edition comic covers. */
export function Issues() {
  return (
    <section aria-labelledby="issues" className="mx-auto mt-28 max-w-[1200px] px-4 sm:px-6 lg:px-8">
      <SectionHeading id="issues" sticker="Pick your issue" stickerClass="bg-pop-pink" title="Comic covers," highlight="handy insides" intro="Three tools that work well together in each pack. Every issue is free, and so is every tool inside it." />
      <div className="mt-14 grid gap-8 md:grid-cols-3 md:gap-6">
        {issues.map((issue, index) => {
          const list = issue.ids.map(getTool).filter((tool) => tool.status === "live");
          const first = list[0];
          return (
            <article
              key={issue.number}
              className={cn("panel group relative flex flex-col overflow-visible bg-surface-elevated transition-transform duration-300 hover:rotate-0", ["md:-rotate-[1.5deg]", "md:-translate-y-3", "md:rotate-[1.5deg]"][index])}
            >
              <div className={cn("relative overflow-hidden rounded-t-[19px] border-b-2 border-line px-5 pb-6 pt-4 text-pop-ink", issue.cover)}>
                <span aria-hidden className="halftone pointer-events-none absolute inset-0 text-pop-ink/[0.12]" />
                <div className="relative flex items-center gap-2 pr-16">
                  <span className="rounded-md bg-pop-ink px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-pop-cream">Issue #{issue.number}</span>
                  <span className="font-mono text-[10px] font-medium uppercase tracking-[0.16em]">Rabbit Comics</span>
                </div>
                {issue.edition && <span className="sticker relative mt-3 bg-pop-cream !text-[10px]">{issue.edition}</span>}
                <h3 className={cn("display relative text-[38px] uppercase leading-[0.9] tracking-[-0.02em]", issue.edition ? "mt-3" : "mt-6")}>{issue.title.replace("The ", "")}</h3>
                <p className="relative mt-2 text-[14px] font-medium">{issue.blurb}</p>
              </div>
              <Burst className="-right-4 -top-5 rotate-12">{list.length} tools<br />free</Burst>
              <ul className="space-y-2 p-5">
                {list.map((tool) => (
                  <li key={tool.id}>
                    <ToolLink tool={tool} className="group/row flex items-center gap-3 rounded-xl border-2 border-border bg-background px-3 py-2.5 transition-colors hover:border-line">
                      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 border-pop-ink text-pop-ink", categoryTone[tool.category].pop)}>
                        <tool.icon className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{tool.name}</span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover/row:translate-x-0.5 group-hover/row:text-foreground" aria-hidden />
                    </ToolLink>
                  </li>
                ))}
              </ul>
              {first && (
                <div className="mt-auto px-5 pb-5">
                  <ToolLink tool={first} className={buttonClass("primary", "md", "w-full")}>Start with {first.shortName}</ToolLink>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** Every tool, by category. The internal links search engines follow. */
export function Warren() {
  return (
    <section aria-labelledby="warren-heading" id="warren" className="mx-auto mt-28 max-w-[1200px] scroll-mt-24 px-4 sm:px-6 lg:px-8">
      <SectionHeading id="warren-heading" sticker="The whole warren" stickerClass="bg-pop-butter" title="Every tool," highlight="one burrow" />
      <div className="mt-14 space-y-16">
        {categories.map((category) => {
          const list = category.id === "developer"
            ? developerGroups.flatMap((group) => getDeveloperToolsByGroup(group))
            : getToolsByCategory(category.id);
          if (!list.length) return null;
          const tone = categoryTone[category.id];
          return (
            <section key={category.id} aria-labelledby={`category-${category.id}`}>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <span className={cn("flex h-12 w-12 -rotate-3 items-center justify-center rounded-2xl border-2 border-pop-ink text-pop-ink shadow-pop", tone.pop)}>
                    <category.icon className="h-6 w-6" strokeWidth={2.2} aria-hidden />
                  </span>
                  <div>
                    <h3 id={`category-${category.id}`} className="display text-[26px]">{category.label}</h3>
                    <p className="mt-0.5 text-sm text-muted-foreground">{category.description}</p>
                  </div>
                </div>
                <Link href={category.href} aria-label={`All ${category.label} tools`} className={buttonClass("secondary", "sm", "group")}>
                  View all
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </Link>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
