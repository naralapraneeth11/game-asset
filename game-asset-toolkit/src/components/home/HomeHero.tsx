"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, AudioLines, Film, Grid3x3, Search, Sparkles, Star, X } from "lucide-react";
import { popularTools, searchTools, tools } from "@/lib/tools";
import { Bunny } from "@/components/brand/Bunny";
import { ToolCard } from "@/components/tool/ToolCard";
import { navigateToTool } from "@/components/shell/ToolLink";
import { cn } from "@/lib/utils";

const quick = ["mp4", "sprite", "ogg", "png", "pixel", "json"];

/**
 * The hero's three panels: game-dev pitch, the bunny with the search box,
 * and the zero-uploads promise. Below them, search results or the "Start
 * here" picks.
 * The flagship band sits between the two until someone searches.
 */
export function HomeHero({ flagship }: { flagship?: ReactNode }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const results = useMemo(() => (query.trim() ? searchTools(query) : null), [query]);
  const mood = !results ? "idle" : results.length ? "happy" : "lost";

  useEffect(() => {
    // Focus on load for mouse and trackpad users only; on phones it would pop the keyboard.
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <div className="mx-auto mt-12 grid max-w-[1200px] gap-5 text-left lg:mt-14 lg:grid-cols-[1fr_1.3fr_1fr] lg:items-stretch lg:gap-6">
        {/* Left: who it's for */}
        <Link
          href="/game-dev-tools"
          className="panel panel-press group relative order-2 flex min-h-[260px] flex-col overflow-hidden bg-tone-lavender p-6 lg:order-1"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-pop-ink bg-pop-ink font-display text-sm font-extrabold text-pop-cream">#1</span>
          <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground">
            Made for game devs:
            <span className="mt-1 block font-display text-[22px] font-extrabold leading-[1.1] tracking-[-0.02em] text-foreground">Sprite sheets, OGG audio, pixel art &amp; GIFs.</span>
          </p>
          <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold">
            Game dev tools <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />
          </span>
          <span aria-hidden className="mt-6 flex gap-2">
            {[{ icon: Grid3x3, bg: "bg-pop-butter" }, { icon: AudioLines, bg: "bg-pop-pink" }, { icon: Sparkles, bg: "bg-pop-mint" }, { icon: Film, bg: "bg-pop-carrot" }].map(({ icon: Icon, bg }, index) => (
              <span key={index} className={cn("flex h-10 w-10 items-center justify-center rounded-xl border-2 border-pop-ink text-pop-ink transition-transform duration-200", bg, index % 2 ? "rotate-3 group-hover:-rotate-3" : "-rotate-3 group-hover:rotate-3")}>
                <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} />
              </span>
            ))}
          </span>
          <span aria-hidden className="display pointer-events-none mt-auto translate-y-3 whitespace-nowrap pt-6 text-[64px] leading-none tracking-[-0.04em]">
            Hop <span className="text-transparent [-webkit-text-stroke:2px_var(--line)]">hop</span>
          </span>
        </Link>

        {/* Center: the bunny and the search box */}
        <div className="panel relative order-1 flex flex-col items-center bg-pop-butter px-5 pb-6 pt-8 text-pop-ink sm:px-8 lg:order-2">
          <span aria-hidden className="sticker absolute -left-3 top-6 hidden -rotate-12 bg-pop-mint [--r:-12deg] [animation:float_3.4s_ease-in-out_infinite] sm:inline-flex">Boop!</span>
          <span aria-hidden className="sticker absolute -right-3 top-16 hidden rotate-6 bg-pop-pink [--r:6deg] [animation:float_3.8s_ease-in-out_infinite_0.6s] sm:inline-flex">Chomp!</span>
          <Bunny size={250} mood={mood} bounce="var(--pop-butter)" className="h-auto w-[200px] sm:w-[250px]" title={mood === "lost" ? "The bunny can't find that one" : "Rabbit's bunny"} />

          <form
            role="search"
            className="relative mt-5 w-full"
            onSubmit={(event) => {
              event.preventDefault();
              if (results?.[0]) navigateToTool(results[0], router.push);
            }}
          >
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-pop-ink/70" aria-hidden />
            <input
              ref={input}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }}
              placeholder="What are we making today?"
              aria-label="Search tools"
              autoComplete="off"
              spellCheck={false}
              className="h-14 w-full rounded-2xl border-2 border-pop-ink bg-pop-cream pl-12 pr-12 text-base font-medium text-pop-ink shadow-[3px_3px_0_var(--pop-ink)] outline-none transition-shadow placeholder:font-normal placeholder:text-pop-ink/55 focus:shadow-[5px_5px_0_var(--pop-ink)] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => { setQuery(""); input.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-pop-ink/70 hover:bg-pop-butter hover:text-pop-ink"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </form>
          <div className="mt-4 flex flex-wrap justify-center gap-1.5" aria-label="Quick searches">
            {quick.map((word) => (
              <button
                key={word}
                type="button"
                onClick={() => { setQuery(word); input.current?.focus(); }}
                className={cn(
                  "h-7 rounded-full border-2 border-pop-ink px-3 text-[12px] font-semibold transition-transform hover:-translate-y-0.5",
                  query === word ? "bg-pop-ink text-pop-cream" : "bg-pop-cream/70 text-pop-ink",
                )}
              >
                {word}
              </button>
            ))}
          </div>
        </div>

        {/* Right: the promise, as a number */}
        <div className="panel relative order-3 flex min-h-[260px] flex-col items-center overflow-hidden bg-tone-mint px-6 pt-6 text-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-pop-ink bg-pop-butter text-pop-ink">
            <Star className="h-4 w-4 fill-current" aria-hidden />
          </span>
          <p className="display mt-3 text-[88px] leading-none tracking-[-0.05em]">0</p>
          <p className="font-display text-lg font-bold leading-tight tracking-[-0.01em]">files uploaded. Ever.</p>
          <p className="mt-2 max-w-[24ch] text-[13px] leading-relaxed text-muted-foreground">All {tools.length} tools do their work right here, on your device.</p>
          <div aria-hidden className="mt-auto flex translate-y-[16%] items-end justify-center -space-x-6 pt-4">
            <Bunny size={110} mood="happy" shadow={false} alive={false} bounce="var(--pop-mint)" />
            <Bunny size={92} shadow={false} bounce="var(--pop-pink)" className="-scale-x-100" />
          </div>
        </div>
      </div>

      {!results && flagship}

      <div className="mx-auto mt-16 max-w-[1200px] text-left">
        {results ? (
          <section aria-labelledby="results-heading">
            <h2 id="results-heading" className="display mb-5 text-2xl" aria-live="polite">
              {results.length ? `${results.length} ${results.length === 1 ? "tool" : "tools"} for “${query.trim()}”` : `No tools match “${query.trim()}”`}
            </h2>
            {results.length ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {results.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
              </div>
            ) : (
              <p className="rounded-2xl border-2 border-dashed border-border-strong px-6 py-10 text-center text-sm text-muted-foreground">
                The bunny looked everywhere. Try a format or a job, such as “mp4”, “png”, “jwt” or “sprite”.
              </p>
            )}
          </section>
        ) : (
          <section aria-labelledby="start-heading">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="sticker bg-pop-carrot">Start here</span>
                <h2 id="start-heading" className="display mt-3 text-[32px] sm:text-[40px]">Pick a tool, drop a file.</h2>
              </div>
              <a href="#warren" className="group inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground">
                All {tools.length} tools <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </a>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {popularTools.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
