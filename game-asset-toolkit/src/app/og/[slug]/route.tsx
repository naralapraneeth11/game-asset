import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Sparkles } from "lucide-react";
import { categories, getCategory, tools, type ToolCategory } from "@/lib/tools";
import { hubSeo } from "@/lib/seo-copy";
import { site } from "@/lib/site";
import { siteOrigin } from "@/lib/seo";
import { BRAND, LogoMark } from "@/components/shell/Logo";

/**
 * Share cards (1200 × 630) for every page, rendered once at build time:
 * /og/home, /og/<hub-slug> and /og/<tool-id>. Referenced from the
 * metadata helpers in src/lib/seo.ts.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return ["home", ...categories.map((category) => category.href.slice(1)), ...tools.map((tool) => tool.id)].map((slug) => ({ slug }));
}

type Card = { eyebrow: string; title: string; subtitle: string; icon: LucideIcon; color: string };

// The pop colors from globals.css; image generators cannot read CSS variables.
const POP: Record<ToolCategory, string> = { image: "#B8A1FF", video: "#FF9EC5", "game-dev": "#FFD84D", developer: "#7FE0AE" };

function card(slug: string): Card | null {
  if (slug === "home") return { eyebrow: site.tagline, title: site.headline, subtitle: site.promise, icon: Sparkles, color: BRAND.carrot };
  const category = categories.find((entry) => entry.href.slice(1) === slug);
  if (category) return { eyebrow: `${site.name} · ${category.label}`, title: hubSeo[category.id].h1, subtitle: hubSeo[category.id].intro, icon: category.icon, color: POP[category.id] };
  const tool = tools.find((entry) => entry.id === slug);
  if (tool) return { eyebrow: getCategory(tool.category).label, title: tool.name, subtitle: tool.tagline, icon: tool.icon, color: POP[tool.category] };
  return null;
}

/** Satori renders plain elements; unwrap lucide's forwardRef components into their <svg>. */
function plain(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(plain);
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<{ children?: ReactNode; className?: string }>;
  const type = element.type as unknown;
  if (typeof type === "object" && type !== null && "render" in type) return plain((type as { render: (props: unknown, ref: null) => ReactNode }).render(element.props, null));
  if (typeof type === "function") return plain((type as (props: unknown) => ReactNode)(element.props));
  const props: Record<string, unknown> = { ...element.props, key: element.key ?? undefined };
  delete props.className;
  delete props.children;
  return createElement(type as string, props, element.props.children === undefined ? undefined : plain(element.props.children));
}

// The headline font, bundled because share images render without CSS (OFL-1.1, see /licenses).
const display = readFile(join(process.cwd(), "src/app/og/fonts/BricolageGrotesque-ExtraBold.ttf"));

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const content = card(slug);
  if (!content) return new Response("Not found", { status: 404 });
  const Icon = content.icon;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", padding: 28, background: content.color, fontFamily: "sans-serif" }}>
        {/* A comic panel on the category color: ink outline, hard offset shadow. */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "48px 56px", background: BRAND.cream, color: BRAND.ink, border: `4px solid ${BRAND.ink}`, borderRadius: 36, boxShadow: `10px 10px 0 ${BRAND.ink}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {plain(LogoMark({ size: 60, fixed: true }))}
            <div style={{ fontFamily: "Bricolage", fontSize: 42, letterSpacing: -1 }}>{site.name}</div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 48 }}>
            <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
              <div style={{ display: "flex", alignSelf: "flex-start", fontFamily: "Bricolage", fontSize: 22, textTransform: "uppercase", letterSpacing: 1.5, padding: "6px 18px", marginBottom: 22, background: content.color, border: `3px solid ${BRAND.ink}`, borderRadius: 999 }}>{content.eyebrow}</div>
              <div style={{ fontFamily: "Bricolage", fontSize: content.title.length > 28 ? 64 : 82, lineHeight: 1, letterSpacing: -2 }}>{content.title}</div>
              <div style={{ fontSize: 30, color: "#5E5549", marginTop: 20, lineHeight: 1.35 }}>{content.subtitle}</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 210, height: 210, borderRadius: 44, background: content.color, border: `4px solid ${BRAND.ink}`, boxShadow: `8px 8px 0 ${BRAND.ink}`, transform: "rotate(-6deg)" }}>
              {plain(<Icon size={108} color={BRAND.ink} strokeWidth={2} />)}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 24, color: "#5E5549" }}>
            <div style={{ display: "flex", fontWeight: 700 }}>No upload · No sign-up · Free</div>
            <div style={{ display: "flex" }}>{siteOrigin().host}</div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts: [{ name: "Bricolage", data: await display, weight: 800, style: "normal" }] },
  );
}
