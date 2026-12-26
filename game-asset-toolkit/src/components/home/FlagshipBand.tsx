import { ArrowRight, Crown } from "lucide-react";
import { flagship } from "@/lib/tools";
import { ToolLink } from "@/components/shell/ToolLink";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";

const facts = ["Body and hands, face in beta", "FBX, GLB and BVH", "Your own character", "No suit, no upload"];

/** The dancer on the band: a camera view turning into a tracked skeleton. Decorative. */
function Performer() {
  const bone = { strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  const joints = [[150, 62], [150, 92], [118, 96], [182, 96], [92, 62], [222, 122], [76, 26], [206, 160], [150, 156], [134, 160], [168, 160], [112, 206], [190, 206], [124, 254], [212, 250]];
  return (
    <svg viewBox="0 0 300 280" className="h-full w-full" aria-hidden>
      <path d="M22 60V26h34M278 60V26h-34M22 222v34h34M278 222v34h-34" stroke="var(--pop-cream)" strokeWidth="4" {...bone} opacity=".55" />
      <g stroke="var(--pop-cream)" strokeWidth="22" opacity=".14" {...bone}><path d="M76 26 92 62l26 34h64l40 26-16 38M150 92v64M134 160l-22 46 12 48M168 160l22 46 22 44" /><circle cx="150" cy="56" r="17" /></g>
      <g strokeWidth="5" {...bone}>
        <path d="M150 62v94M118 96h64M134 160h34" stroke="var(--pop-cream)" />
        <path d="M118 96 92 62 76 26M134 160l-22 46 12 48" stroke="#5cc8ff" />
        <path d="m182 96 40 26-16 38M168 160l22 46 22 44" stroke="var(--pop-butter)" />
      </g>
      {joints.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="6" fill="var(--pop-mint)" stroke="var(--pop-ink)" strokeWidth="2.5" />)}
      <g className="motion-safe:animate-pulse"><circle cx="40" cy="44" r="6" fill="#ff6b5e" /></g>
    </svg>
  );
}

/** The headline tool's own band, on the home page and at the top of its hub. */
export function FlagshipBand({ className }: { className?: string }) {
  if (!flagship) return null;
  return (
    <section aria-labelledby="flagship-title" className={className}>
      <div className="panel relative grid items-center gap-6 overflow-hidden bg-pop-ink p-6 text-pop-cream sm:p-9 md:grid-cols-[1.35fr_1fr]">
        <span aria-hidden className="halftone pointer-events-none absolute -bottom-16 -left-10 h-56 w-56 rounded-full text-pop-cream/15" />
        <div className="relative min-w-0">
          <span className="sticker bg-pop-butter"><Crown className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden />The flagship</span>
          <h2 id="flagship-title" className="display mt-4 text-balance text-[36px] sm:text-[52px]">Dance at your webcam. Get a 3D animation.</h2>
          <p className="mt-4 max-w-xl text-pretty text-[16px] leading-relaxed text-pop-cream/80">
            {flagship.name} turns a camera or a video into motion capture for your game: feet that stay planted, fingers that move, your own character on screen, and files for Blender, Unity, Unreal and Godot.
          </p>
          <ul className="mt-5 flex flex-wrap gap-2" aria-label="What it does">
            {facts.map((fact) => <li key={fact} className="rounded-full border-2 border-pop-cream/30 px-3 py-1 text-[13px] font-semibold">{fact}</li>)}
          </ul>
          <ToolLink tool={flagship} className={cn(buttonClass("primary", "lg"), "group mt-7")}>
            Open {flagship.name}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />
          </ToolLink>
        </div>
        <div className="relative mx-auto h-56 w-full max-w-[340px] md:h-72"><Performer /></div>
      </div>
    </section>
  );
}
