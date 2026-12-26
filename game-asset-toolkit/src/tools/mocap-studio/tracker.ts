// MediaPipe body + hands (+ optional face) -> one flat frame the Rust engine understands.
// Swap this file for a better model later; nothing downstream needs to change.
import { FaceLandmarker, HandLandmarker, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { fetchModel, fetchRuntime, Meter, type OnBytes } from './assets';
import { FRAME } from './engine';

export type Quality = 'full' | 'heavy';
export interface Tracked { frame: Float32Array; points: NormalizedLandmark[] | null; hands: NormalizedLandmark[][]; face: Float32Array | null; ms: number }

export class Tracker {
  private pose!: PoseLandmarker;
  private handLm: HandLandmarker | null = null;
  private faceLm: FaceLandmarker | null = null;
  private last = 0;
  private closed = false;
  delegate: 'GPU' | 'CPU' = 'GPU';
  faceNames: string[] = [];

  /** Loads the body model and, if asked, hands and face. `onBytes` reports the download. */
  static async create(quality: Quality, delegate: 'GPU' | 'CPU' = 'GPU', onBytes?: OnBytes) {
    const t = new Tracker();
    t.delegate = delegate;
    const meter = new Meter(onBytes);
    const [fs, model] = await Promise.all([fetchRuntime(meter), fetchModel(quality, meter)]);
    const make = (d: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(fs, {
      baseOptions: { modelAssetBuffer: model, delegate: d }, runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { t.pose = await make(delegate); } catch (e) { if (delegate === 'CPU') throw e; console.warn('GPU tracking unavailable, using CPU', e); t.delegate = 'CPU'; t.pose = await make('CPU'); }
    return t;
  }
  async setHands(on: boolean, onBytes?: OnBytes) {
    if (!on) { this.handLm?.close(); this.handLm = null; return; }
    if (this.handLm) return;
    const meter = new Meter(onBytes);
    const [fs, model] = await Promise.all([fetchRuntime(meter), fetchModel('hands', meter)]);
    const made = await HandLandmarker.createFromOptions(fs, { baseOptions: { modelAssetBuffer: model, delegate: this.delegate }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4 });
    if (this.closed || this.handLm) made.close(); else this.handLm = made; // switched off or loaded twice meanwhile
  }
  async setFace(on: boolean, onBytes?: OnBytes) {
    if (!on) { this.faceLm?.close(); this.faceLm = null; return; }
    if (this.faceLm) return;
    const meter = new Meter(onBytes);
    const [fs, model] = await Promise.all([fetchRuntime(meter), fetchModel('face', meter)]);
    const made = await FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetBuffer: model, delegate: this.delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true });
    if (this.closed || this.faceLm) made.close(); else this.faceLm = made;
  }
  close() { if (this.closed) return; this.closed = true; this.pose?.close(); this.handLm?.close(); this.faceLm?.close(); }

  /** @param t seconds since the take (or session) began */
  detect(src: HTMLVideoElement | HTMLCanvasElement, t: number, aspect: number): Tracked {
    const t0 = performance.now();
    // MediaPipe smooths by timestamp, so it gets the time the picture was taken, not the time we got
    // round to it. Otherwise a video would track differently on every machine. Must strictly increase.
    const ts = (this.last = Math.max(this.last + 1, Math.round(t * 1000)));
    const f = new Float32Array(FRAME);
    f[0] = t;
    const r = this.pose.detectForVideo(src, ts);
    const lm = r.landmarks[0], w = r.worldLandmarks[0];
    const hands: NormalizedLandmark[][] = [];
    let face: Float32Array | null = null;
    if (lm && w) {
      f[1] = 1;
      for (let k = 0; k < 33; k++) { f.set([lm[k].x, lm[k].y, lm[k].visibility ?? 0], 2 + k * 3); f.set([w[k].x, w[k].y, w[k].z], 101 + k * 3); }
    }
    if (this.handLm) {
      const h = this.handLm.detectForVideo(src, ts);
      // Trust the body for which hand is which: match each hand to the nearest wrist.
      const pairs: [number, number, number][] = [];
      h.landmarks.forEach((p, i) => {
        hands.push(p);
        if (!lm) return;
        const size = Math.hypot((p[9].x - p[0].x) * aspect, p[9].y - p[0].y);
        for (const s of [0, 1]) { const q = lm[15 + s]; const d = Math.hypot((q.x - p[0].x) * aspect, q.y - p[0].y); if (d < Math.max(0.05, size * 1.3)) pairs.push([d, i, s]); }
      });
      pairs.sort((a, b) => a[0] - b[0]);
      const usedH = new Set<number>(), usedS = new Set<number>();
      for (const [, i, s] of pairs) {
        if (usedH.has(i) || usedS.has(s)) continue;
        usedH.add(i); usedS.add(s);
        const b = 200 + s * 64;
        f[b] = 1;
        h.worldLandmarks[i].forEach((p, k) => f.set([p.x, p.y, p.z], b + 1 + k * 3));
      }
      // no body in shot (close-up hand scan): fall back to the model's own label
      if (!lm) h.landmarks.forEach((_, i) => { const s = h.handedness[i]?.[0]?.categoryName === 'Left' ? 1 : 0; const b = 200 + s * 64; f[b] = 1; h.worldLandmarks[i].forEach((p, k) => f.set([p.x, p.y, p.z], b + 1 + k * 3)); });
    }
    if (this.faceLm) {
      const c = this.faceLm.detectForVideo(src, ts).faceBlendshapes[0]?.categories;
      if (c) { if (!this.faceNames.length) this.faceNames = c.map((x) => x.categoryName); face = Float32Array.from(c, (x) => x.score); }
    }
    return { frame: f, points: lm ?? null, hands, face, ms: performance.now() - t0 };
  }
}
