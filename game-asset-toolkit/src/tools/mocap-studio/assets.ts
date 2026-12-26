/**
 * Everything the studio downloads. Model files carry the first 8 characters of their SHA-256 in
 * the name and the runtime folder carries its version, so both are served with year-long caching
 * (see `withMocapStudio` in config/next.ts). `tests/assets.test.mjs` checks the names.
 */
const BASE = '/tools/mocap-studio';
export const ENGINE_URL = `${BASE}/engine.wasm`;
/** Must match the @mediapipe/tasks-vision version in package.json. */
export const RUNTIME_VERSION = '1.5.0';
const RUNTIME = `${BASE}/vendor/${RUNTIME_VERSION}`;

export const MODELS = {
  full: { url: `${BASE}/models/pose_full.4eaa5eb7.task`, bytes: 9398198 },
  heavy: { url: `${BASE}/models/pose_heavy.64437af8.task`, bytes: 30664242 },
  hands: { url: `${BASE}/models/hands.fbc2a300.task`, bytes: 7819105 },
  face: { url: `${BASE}/models/face_landmarker.64184e22.task`, bytes: 3758596 },
} as const;
const WASM_BYTES = 13793926;

/** Loaded and total bytes across the files being fetched right now. */
export type OnBytes = (loaded: number, total: number) => void;

/** Adds several downloads up into one progress figure. */
export class Meter {
  private files = new Map<string, [number, number]>();
  private report?: OnBytes;
  constructor(report?: OnBytes) { this.report = report; }
  track(url: string, loaded: number, total: number) {
    this.files.set(url, [loaded, total]);
    let a = 0, b = 0;
    for (const [l, t] of this.files.values()) { a += Math.min(l, t); b += t; }
    this.report?.(a, b);
  }
}

async function download(url: string, bytes: number, meter: Meter): Promise<Uint8Array> {
  meter.track(url, 0, bytes);
  const r = await fetch(url).catch(() => null);
  if (!r?.ok || !r.body) throw new Error('A tracking file could not be downloaded. Check your connection and try again.');
  const out = new Uint8Array(bytes), reader = r.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes) throw new Error('A tracking file is not the version this page expects. Reload the page.');
    out.set(value, at); at += value.length; meter.track(url, at, bytes);
  }
  if (at !== bytes) throw new Error('A tracking file did not download completely. Try again.');
  return out;
}
export const fetchModel = (k: keyof typeof MODELS, meter: Meter) => download(MODELS[k].url, MODELS[k].bytes, meter);

let runtime: Promise<{ wasmLoaderPath: string; wasmBinaryPath: string }> | null = null;
/** MediaPipe's runtime, from this site. Fetched once per page and shared by every model. */
export function fetchRuntime(meter: Meter) {
  runtime ??= download(`${RUNTIME}/vision_wasm_internal.wasm`, WASM_BYTES, meter)
    .then((b) => ({ wasmLoaderPath: `${RUNTIME}/vision_wasm_internal.js`, wasmBinaryPath: URL.createObjectURL(new Blob([b as BlobPart], { type: 'application/wasm' })) }))
    .catch((e) => { runtime = null; throw e; });
  return runtime;
}
