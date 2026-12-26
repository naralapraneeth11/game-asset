"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Crown, Menu, Search, X } from "lucide-react";
import { categories, flagship, getToolsByCategory } from "@/lib/tools";
import { site } from "@/lib/site";
import { cn } from "@/lib/utils";
import { categoryTone } from "@/components/brand/tones";
import { CommandPalette } from "./CommandPalette";
import { LogoMark } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { ToolLink } from "./ToolLink";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export function TopBar() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcut, setShortcut] = useState("Ctrl K");
  const menuButton = useRef<HTMLButtonElement>(null);
  const mobileButton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) (window.matchMedia("(min-width: 768px)").matches ? menuButton : mobileButton).current?.focus();
  }, []);

  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setShortcut("⌘K");
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenuOpen(false);
        setPaletteOpen((open) => !open);
      } else if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isTyping(event.target) && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setMenuOpen(false);
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => { setMenuOpen(false); }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    panel.current?.querySelector<HTMLElement>("a")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeMenu(true); };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !menuButton.current?.contains(target) && !mobileButton.current?.contains(target)) closeMenu();
    };
    const small = window.matchMedia("(max-width: 767px)").matches;
    const overflow = document.body.style.overflow;
    if (small) document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [menuOpen, closeMenu]);

  return (
    <>
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-5">
      {/* A floating comic panel rather than a full-width bar. */}
      <div className="mx-auto flex h-14 max-w-[1360px] items-center gap-1 rounded-2xl border-2 border-line bg-surface-elevated/90 pl-2.5 pr-2 shadow-pop backdrop-blur-md supports-[backdrop-filter]:bg-surface-elevated/80 sm:pl-3">
        <Link href="/" className="group mr-2 flex shrink-0 items-center gap-2 rounded-xl" aria-label={`${site.name} home`}>
          <LogoMark size={32} className="transition-transform duration-200 group-hover:-rotate-6" />
          <span className="display text-[22px] leading-none tracking-[-0.03em]">{site.name}</span>
        </Link>

        <button
          ref={menuButton}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="tools-menu"
          onClick={() => setMenuOpen((open) => !open)}
          className={cn(
            "hidden h-9 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-muted-foreground transition hover:bg-hover hover:text-foreground md:inline-flex",
            menuOpen && "bg-hover text-foreground",
          )}
        >
          Tools
          <ChevronDown className={cn("h-4 w-4 transition-transform", menuOpen && "rotate-180")} aria-hidden />
        </button>

        {/* The flagship has a place of its own, at every width, rather than a line in the menu. */}
        {flagship && (
          <ToolLink
            tool={flagship}
            aria-current={pathname === flagship.href ? "page" : undefined}
            className="ml-1 inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border-2 border-pop-ink bg-pop-butter px-2.5 text-sm font-bold text-pop-ink shadow-[2px_2px_0_var(--pop-shadow-color)] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 aria-[current=page]:bg-pop-carrot sm:px-3"
          >
            <Crown className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden />
            <span className="max-[439px]:sr-only">{flagship.name}</span>
          </ToolLink>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => { setMenuOpen(false); setPaletteOpen(true); }}
          aria-label="Search tools"
          aria-keyshortcuts="Meta+K Control+K"
          className="inline-flex h-9 items-center gap-2 rounded-xl px-2.5 text-sm text-muted-foreground transition hover:bg-hover hover:text-foreground md:w-64 md:border md:border-border md:bg-background md:px-3 md:hover:border-border-strong"
        >
          <Search className="h-[18px] w-[18px] md:h-4 md:w-4" aria-hidden />
          <span className="hidden flex-1 text-left md:inline">Search tools…</span>
          <kbd className="hidden rounded-md border border-border bg-surface-elevated px-1.5 py-0.5 font-sans text-[11px] md:inline" suppressHydrationWarning>{shortcut}</kbd>
        </button>

        <ThemeToggle />

        <button
          ref={mobileButton}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="tools-menu"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          onClick={() => setMenuOpen((open) => !open)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-hover hover:text-foreground md:hidden"
        >
          {menuOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
        </button>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </header>

      {/* Outside the header: its backdrop-filter would become the containing block for this fixed panel. */}
      {menuOpen && (
        <div
          ref={panel}
          id="tools-menu"
          className="fixed inset-x-3 bottom-3 top-[78px] z-40 overflow-y-auto rounded-2xl border-2 border-line bg-surface-elevated shadow-pop-lg md:inset-x-auto md:bottom-auto md:left-1/2 md:top-[82px] md:max-h-[min(640px,calc(100vh-104px))] md:w-[min(1080px,calc(100vw-48px))] md:-translate-x-1/2"
        >
          <nav aria-label="All tools" className="grid gap-8 p-5 sm:grid-cols-2 md:p-6 lg:grid-cols-4">
            {categories.map((category) => {
              const list = getToolsByCategory(category.id).filter((tool) => !tool.flagship);
              if (!list.length) return null;
              return (
                <div key={category.id} className="min-w-0">
                  <Link href={category.href} onClick={() => closeMenu()} className="group mb-3 flex items-center gap-2.5 rounded-lg">
                    <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg border-2 border-pop-ink text-pop-ink transition-transform group-hover:-rotate-6", categoryTone[category.id].pop)}>
                      <category.icon className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden />
                    </span>
                    <span className="display text-[17px] tracking-[-0.015em] group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">{category.label}</span>
                  </Link>
                  <ul className="space-y-0.5">
                    {list.map((tool) => (
                      <li key={tool.id}>
                        <ToolLink
                          tool={tool}
                          onClick={() => closeMenu()}
                          aria-current={pathname === tool.href ? "page" : undefined}
                          className="-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-foreground/85 transition hover:bg-hover hover:text-foreground aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                        >
                          <tool.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                          <span className="truncate">{tool.name}</span>
                        </ToolLink>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </nav>
        </div>
      )}
    </>
  );
}
