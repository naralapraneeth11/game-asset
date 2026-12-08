/**
 * A sample in the simple template layout, drawn pixel by pixel: grass and
 * water, each a 3 × 3 island plus a 2 × 2 block with a hole. Borders sit the
 * same distance from every tile edge and textures repeat every half tile,
 * so the quarters join without seams. Also shows people what to draw.
 */

import { TEMPLATES, type Image } from "./autotile";

interface Look { outline: number[]; light: number[]; fill: number[]; dark: number[]; bright: number[] }

const LOOKS: readonly Look[] = [
  { outline: [37, 86, 46], light: [157, 230, 78], fill: [93, 175, 60], dark: [74, 145, 49], bright: [126, 207, 79] },
  { outline: [30, 58, 110], light: [130, 210, 255], fill: [56, 140, 220], dark: [44, 112, 190], bright: [96, 180, 245] },
];

/** A small hash of a pixel's position inside its quarter, for texture that repeats every half tile. */
const speck = (x: number, y: number, half: number) => {
  let h = (x % half) * 374761393 + (y % half) * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) % 100;
};

export function sampleTemplate(tile = 16, terrains = 2): Image {
  const { cols, rows } = TEMPLATES.simple;
  const width = cols * tile * terrains, height = rows * tile, half = tile / 2;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const inset = Math.max(1, Math.round(tile / 8));
  const radius = half - inset;
  for (let t = 0; t < terrains; t++) {
    const look = LOOKS[t % LOOKS.length], ox = t * cols * tile;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < cols * tile; x++) {
        const px = x + 0.5, py = y + 0.5;
        let depth: number; // distance inside the terrain; negative is outside
        if (x < 3 * tile) {
          // A rounded 3 × 3 island; corner arcs stay inside the corner quarters.
          const qx = Math.abs(px - 1.5 * tile) - (1.5 * tile - inset - radius), qy = Math.abs(py - 1.5 * tile) - (1.5 * tile - inset - radius);
          depth = -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius);
        } else if (y < 2 * tile) {
          // Filled ground with a hole where the four tiles meet; its radius matches the edge inset.
          depth = Math.hypot(px - 4 * tile, py - tile) - inset;
        } else continue;
        if (depth <= 0) continue;
        const color = depth < 1 ? look.outline : depth < 2 ? look.light : (() => { const s = speck(x, y, half); return s < 8 ? look.dark : s < 14 ? look.bright : look.fill; })();
        rgba.set([...color, 255], (y * width + ox + x) * 4);
      }
    }
  }
  return { rgba, width, height };
}

export const SAMPLE_NAMES = ["Grass", "Water"] as const;
