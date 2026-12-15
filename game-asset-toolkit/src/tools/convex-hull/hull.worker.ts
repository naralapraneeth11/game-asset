/// <reference lib="webworker" />
/** Computes convex collision hulls with the Rust engine, off the main thread. */

import { serveJob } from "../game-kit/job";
import { HullEngine, HullError, type HullSet, type HullSettings } from "./hulls";

export interface HullRequest { positions: Float32Array; indices: Uint32Array; settings: HullSettings }
export type HullResult = HullSet & { ms: number };

const ENGINE_URL = "/tools/convex-hull/hull-engine.wasm";

serveJob<HullRequest, HullResult>(async ({ positions, indices, settings }, progress) => {
  progress(0, "Loading the hull engine");
  let engine: HullEngine;
  try {
    const response = await fetch(ENGINE_URL);
    if (!response.ok) throw new Error();
    engine = await HullEngine.fromBytes(await response.arrayBuffer());
  } catch (error) {
    throw error instanceof HullError ? error : new Error("The hull engine couldn’t load. Check your connection and reload the page.");
  }
  progress(0.1, settings.mode === "decompose" ? "Splitting into convex parts" : "Wrapping the model");
  const started = performance.now();
  const set = engine.compute(positions, indices, settings);
  const result: HullResult = { ...set, ms: performance.now() - started };
  return { result, transfer: set.hulls.flatMap((hull) => [hull.points.buffer, hull.triangles.buffer]) };
}, "The hulls couldn’t be computed. Reload the page and retry.");
