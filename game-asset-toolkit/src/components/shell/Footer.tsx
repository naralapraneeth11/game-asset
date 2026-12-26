import Link from "next/link";
import { categories, flagship } from "@/lib/tools";
import { site } from "@/lib/site";
import { Bunny } from "@/components/brand/Bunny";
import { LogoMark } from "./Logo";
import { ToolLink } from "./ToolLink";

const siteLinks = [
  { name: "About", href: "/about" },
  { name: "Privacy", href: "/privacy" },
  { name: "Open-source licenses", href: "/licenses" },
];

const link = "font-medium text-foreground/80 underline-offset-4 hover:text-foreground hover:underline hover:decoration-2";

export function Footer() {
  return (
    <footer className="mt-28 px-3 pb-3 sm:px-5">
      <div className="panel relative mx-auto max-w-[1360px] overflow-hidden bg-tone-lavender">
        <div className="grid gap-10 px-6 pb-10 pt-10 sm:px-10 md:grid-cols-[1.5fr_1fr_1fr] md:pt-12">
          <div className="max-w-sm">
            <Link href="/" className="inline-flex items-center gap-2.5 rounded-xl">
              <LogoMark size={36} />
              <span className="display text-[26px] tracking-[-0.03em]">{site.name}</span>
            </Link>
            <p className="mt-1 font-display text-[15px] font-semibold text-muted-foreground">{site.tagline}</p>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{site.promise} Built by a game developer, for game developers.</p>
            <ul className="mt-5 flex flex-wrap gap-2" aria-label="Promises">
              <li className="sticker bg-pop-mint">No upload</li>
              <li className="sticker bg-pop-butter">No sign-up</li>
              <li className="sticker bg-pop-pink">Free</li>
            </ul>
          </div>
          <nav aria-label="Tool categories">
            <h2 className="eyebrow">Tools</h2>
            <ul className="mt-4 space-y-2.5 text-[15px]">
              {flagship && <li><ToolLink tool={flagship} className={link}>{flagship.name}</ToolLink></li>}
              {categories.map((category) => (
                <li key={category.id}><Link href={category.href} className={link}>{category.label}</Link></li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Site">
            <h2 className="eyebrow">{site.name}</h2>
            <ul className="mt-4 space-y-2.5 text-[15px]">
              {siteLinks.map((item) => (
                <li key={item.href}><Link href={item.href} className={link}>{item.name}</Link></li>
              ))}
              <li><a href={site.feedback} className={link} rel="noopener">Feedback</a></li>
              <li><a href={site.repository} className={link} rel="noopener">GitHub</a></li>
            </ul>
          </nav>
        </div>

        {/* The giant wordmark, cropped by the panel edge. */}
        <div className="relative select-none border-t-2 border-line pt-6" aria-hidden>
          <p
            className="display mb-[-0.17em] whitespace-nowrap text-center text-[clamp(88px,21vw,300px)] leading-[0.8] text-transparent"
            style={{ WebkitTextStroke: "2px var(--line)" }}
          >
            {site.name.toLowerCase()}
          </p>
          {/* Napping on the divider line. */}
          <div className="absolute right-[7%] top-0 w-[clamp(84px,11vw,150px)] -translate-y-[91%]">
            <span className="display absolute -top-4 right-1 text-lg text-muted-foreground [animation:float_3s_ease-in-out_infinite]">z<span className="ml-0.5 text-xs">z</span></span>
            <Bunny size={150} mood="sleepy" shadow={false} bounce="var(--pop-lavender)" className="h-auto w-full" />
          </div>
        </div>
      </div>
    </footer>
  );
}
