import { Engine } from './engine';
let eng = Engine.create();
onmessage = async (e: MessageEvent) => {
  const { id, profile, raw, fps, smooth, lock } = e.data;
  try {
    const g = await eng;
    g.loadProfile(profile);
    const t = performance.now();
    const frames = g.solve(raw, fps, smooth, lock);
    postMessage({ id, frames, ms: performance.now() - t }, { transfer: [frames.buffer] });
  } catch (error) {
    eng = Engine.create(); // a trapped instance can't be reused
    eng.catch(() => {});
    postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
