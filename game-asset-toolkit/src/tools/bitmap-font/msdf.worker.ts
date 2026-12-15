/// <reference lib="webworker" />
/** Builds MSDF font atlases with the Rust engine, off the main thread. */

import { serveJob } from "../game-kit/job";
import { encodeRgbaPng } from "../pbr-texture/png";
import { MsdfEngine, MsdfError, buildMsdfAtlas, type MsdfAtlas, type MsdfSettings } from "./msdf";

export interface MsdfRequest { font: Blob; points: number[]; settings: MsdfSettings }
export type MsdfResult = Omit<MsdfAtlas, "rgba" | "advances"> & { png: Blob; advances: [number, number][] };

const ENGINE_URL = "/tools/bitmap-font/msdf-engine.wasm";

serveJob<MsdfRequest, MsdfResult>(async ({ font, points, settings }, progress) => {
  progress(0, "Loading the font engine");
  let engine: MsdfEngine;
  try {
    const response = await fetch(ENGINE_URL);
    if (!response.ok) throw new Error();
    engine = await MsdfEngine.fromBytes(await response.arrayBuffer());
  } catch (error) {
    throw error instanceof MsdfError ? error : new Error("The font engine couldn’t load. Check your connection and reload the page.");
  }
  const bytes = new Uint8Array(await font.arrayBuffer());
  const signature = String.fromCharCode(...bytes.subarray(0, 4));
  if (signature === "wOFF" || signature === "wOF2") throw new MsdfError("This is a WOFF web font, which is compressed. Use the TTF or OTF version of the font (Google Fonts downloads are TTF).");
  const handle = engine.open(bytes);
  try {
    const atlas = buildMsdfAtlas(handle, points, settings, (done, total) => progress((done / total) * 0.9, `Drawing glyph ${done + 1} of ${total}`));
    progress(0.95, "Saving the atlas");
    const png = new Blob([encodeRgbaPng(atlas.rgba, atlas.width, atlas.height) as BlobPart], { type: "image/png" });
    const result: MsdfResult = {
      width: atlas.width, height: atlas.height, glyphs: atlas.glyphs, kernings: atlas.kernings, emKernings: atlas.emKernings, missing: atlas.missing,
      lineHeight: atlas.lineHeight, base: atlas.base, name: atlas.name, metrics: atlas.metrics, settings: atlas.settings, png, advances: [...atlas.advances],
    };
    return { result };
  } finally { handle.close(); }
}, "The MSDF font couldn’t be built. Reload the page and retry.");
