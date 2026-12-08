"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Eraser, Paintbrush, RotateCcw, Trash2 } from "lucide-react";
import { buttonClass } from "@/components/tool/buttons";
import { cn } from "@/lib/utils";
import { cellMask, type Tileset } from "./autotile";

const WIDTH = 20, HEIGHT = 12;

/** A starting map that uses most tile shapes: an island with a lake, a bay, thin paths, a plus and a pond. */
const START = [
  "....................",
  "..00000000.....11...",
  ".0000000000...1111..",
  ".000..00000..111111.",
  ".000..000.0...1111..",
  ".00000000.0....11...",
  "..000000..000.......",
  "....0.....0.0...0...",
  "..00000...000..000..",
  "..0...0.........0...",
  "..00000.....111.....",
  "............111.....",
];

function startMap(terrains: number): number[] {
  return START.join("").split("").map((cell) => (cell === "." ? -1 : Math.min(Number(cell), terrains - 1)));
}

/**
 * Paint terrain on a small map and watch the generated tiles connect. The
 * map uses the exact atlas that will be downloaded.
 */
export function Painter({ tileset, atlas }: { tileset: Tileset; atlas: ImageBitmap | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [map, setMap] = useState<number[]>(() => startMap(tileset.terrains.length));
  const [terrain, setTerrain] = useState(0);
  const [erase, setErase] = useState(false);
  const painting = useRef<number | null>(null);
  const count = tileset.terrains.length;

  useEffect(() => { if (terrain >= count) setTerrain(0); }, [terrain, count]);

  useEffect(() => {
    const element = canvas.current, ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const tile = tileset.tile;
    element.width = WIDTH * tile;
    element.height = HEIGHT * tile;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, element.width, element.height);
    ctx.fillStyle = "rgba(128, 120, 140, 0.16)";
    for (let x = 1; x < WIDTH; x++) ctx.fillRect(x * tile, 0, 1, element.height);
    for (let y = 1; y < HEIGHT; y++) ctx.fillRect(0, y * tile, element.width, 1);
    if (!atlas) return;
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
      const cell = map[y * WIDTH + x];
      if (cell < 0 || cell >= count) continue;
      const set = tileset.terrains[cell];
      const entry = set.tiles[set.lookup[cellMask(map, WIDTH, HEIGHT, x, y)]];
      ctx.drawImage(atlas, entry.x * tile, entry.y * tile, tile, tile, x * tile, y * tile, tile, tile);
    }
  }, [map, tileset, atlas, count]);

  const paintAt = useCallback((event: PointerEvent<HTMLCanvasElement>, value: number) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * WIDTH), y = Math.floor(((event.clientY - rect.top) / rect.height) * HEIGHT);
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    setMap((current) => {
      if (current[y * WIDTH + x] === value) return current;
      const next = current.slice();
      next[y * WIDTH + x] = value;
      return next;
    });
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    painting.current = erase || event.button === 2 ? -1 : terrain;
    paintAt(event, painting.current);
  };

  return (
    <div>
      <div className="checker border-b-2 border-dashed border-border p-3">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`A ${WIDTH} by ${HEIGHT} test map painted with the generated tiles. Drag to paint; use Erase or right-click to remove.`}
          className="block w-full cursor-crosshair touch-none select-none [image-rendering:pixelated]"
          style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}
          onPointerDown={onPointerDown}
          onPointerMove={(event) => { if (painting.current !== null) paintAt(event, painting.current); }}
          onPointerUp={() => { painting.current = null; }}
          onPointerCancel={() => { painting.current = null; }}
          onContextMenu={(event) => event.preventDefault()}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        {count > 1 && (
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Terrain to paint">
            {tileset.terrains.slice(0, 12).map((item, index) => (
              <button key={index} type="button" role="radio" aria-checked={!erase && terrain === index} onClick={() => { setTerrain(index); setErase(false); }} className={cn("flex h-8 max-w-[150px] items-center gap-1.5 rounded-full border-2 px-2.5 text-xs font-semibold", !erase && terrain === index ? "border-pop-ink bg-accent text-accent-foreground" : "border-border bg-surface-elevated")}>
                <span aria-hidden className="h-3 w-3 shrink-0 rounded-full border border-pop-ink/40" style={{ background: item.color }} />
                <span className="truncate">{item.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-1.5">
          <button type="button" aria-pressed={!erase} onClick={() => setErase(false)} className={cn(buttonClass("secondary", "sm"), !erase && count === 1 && "border-pop-ink bg-accent text-accent-foreground")}><Paintbrush className="h-3.5 w-3.5" aria-hidden />Paint</button>
          <button type="button" aria-pressed={erase} onClick={() => setErase(true)} className={cn(buttonClass("secondary", "sm"), erase && "border-pop-ink bg-accent text-accent-foreground")}><Eraser className="h-3.5 w-3.5" aria-hidden />Erase</button>
        </div>
        <div className="ml-auto flex gap-1.5">
          <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setMap(startMap(count))}><RotateCcw className="h-3.5 w-3.5" aria-hidden />Reset</button>
          <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setMap(new Array(WIDTH * HEIGHT).fill(-1))}><Trash2 className="h-3.5 w-3.5" aria-hidden />Clear</button>
        </div>
        <p className="w-full text-xs text-muted-foreground">Drag to paint. Use Erase, or right-click, to remove. Every shape uses the tiles you will download.</p>
      </div>
    </div>
  );
}
