import type { Metadata } from "next";
import { site } from "@/lib/site";
import { homeSeo } from "@/lib/seo-copy";
import { ogImage, pageMetadata, serializeJsonLd, siteJsonLd } from "@/lib/seo";
import { FlagshipBand } from "@/components/home/FlagshipBand";
import { HomeHero } from "@/components/home/HomeHero";
import { LogoGlyph } from "@/components/shell/Logo";
import { FreshStrip, HowItWorks, Issues, Ticker, Warren, WhyPanels } from "@/components/home/HomeSections";

export const metadata: Metadata = pageMetadata({ title: homeSeo.title, description: homeSeo.description, path: "/", image: ogImage("home", site.name) });

export default function Home() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteJsonLd()) }} />
      <section className="px-4 pt-14 text-center sm:px-6 sm:pt-20 lg:px-8">
        <span className="sticker bg-pop-lavender">
          <svg viewBox="4 3 24 24" className="-ml-1 h-4 w-4" aria-hidden><LogoGlyph ink="var(--pop-ink)" /></svg>
          {site.tagline}
        </span>
        <h1 className="display mx-auto mt-6 max-w-[1100px] text-[44px] sm:text-[68px] lg:text-[84px]">
          <span className="block text-balance">{site.headline}</span>
          <span className="marker mt-2 sm:mt-3">Zero uploads.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
          Sprites, game audio, pixel art, video, images and code. {site.promise}
        </p>
        <HomeHero flagship={<FlagshipBand className="mx-auto mt-14 max-w-[1200px] text-left" />} />
      </section>

      <Ticker />
      <WhyPanels />
      <FreshStrip />
      <HowItWorks />
      <Issues />
      <Warren />
    </>
  );
}
