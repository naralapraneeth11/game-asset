import { cn } from "@/lib/utils";
import { Bunny, type BunnyMood } from "./Bunny";

/**
 * The bunny peeking out of its burrow. `rise` is how far it has climbed out,
 * from 0 (hidden) to 1 (sitting on the rim); changes animate, so a drop zone
 * can make it pop up while a file is dragged over.
 */
export function BunnyBurrow({ width = 180, rise = 0.6, mood = "idle", alive = true, className }: { width?: number; rise?: number; mood?: BunnyMood; alive?: boolean; className?: string }) {
  const hole = Math.round(width * 0.2);
  const bunny = Math.round(width * 0.8);
  const bunnyHeight = (bunny * 200) / 240;

  return (
    <div aria-hidden className={cn("relative shrink-0", className)} style={{ width, height: Math.round(bunnyHeight * 0.95 + hole / 2) }}>
      {/* The hole, with a chalk rim that shows at night. */}
      <span className="absolute inset-x-0 bottom-0 rounded-[50%] border-2 border-line bg-pop-ink" style={{ height: hole }} />
      {/* Everything below the hole's middle is underground; above it there is room to hop out. */}
      <div className="pointer-events-none absolute -inset-x-1/2 overflow-hidden" style={{ bottom: hole / 2, top: -bunnyHeight }}>
        <div
          className="absolute bottom-0 left-1/2 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"
          style={{ transform: `translate(-50%, ${Math.round((1 - rise) * 100)}%) translateY(6%)` }}
        >
          <Bunny size={bunny} mood={mood} alive={alive} shadow={false} bounce="var(--pop-ink)" />
        </div>
      </div>
    </div>
  );
}
