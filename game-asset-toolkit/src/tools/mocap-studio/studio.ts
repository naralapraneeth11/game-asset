import { CONF, CONTACT, Engine, FRAME, NB, OUT, TP, type Profile } from './engine';
import { Tracker, type Quality, type Tracked } from './tracker';
import { Stage, type View } from './stage';
import { Character } from './retarget';
import { exportTake, type Kind } from './export';
import { allTakes, dropTake, keepTakes, RAW_FORMAT, saveTake, type Edit, type Take } from './store';
import { parseHeight } from './height';
import type { OnBytes } from './assets';
import * as THREE from 'three';

/* eslint-disable @typescript-eslint/no-explicit-any -- DOM events and errors arrive untyped */

/**
 * Runs the studio inside `root` (the markup in MocapStudio.tsx) and returns a function that stops
 * the camera, workers and render loop. Element ids are written here without their `ms-` prefix.
 */
export function mountStudio(root: HTMLElement): () => void {
const life = new AbortController(), { signal } = life;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector(`#ms-${id}`) as T;
const on = (id: string, ev: string, f: (e: any) => void) => $(id).addEventListener(ev, f, { signal });
const video = $<HTMLVideoElement>('video'), overlay = $<HTMLCanvasElement>('overlay'), tl = $<HTMLCanvasElement>('tl');
const params = new URLSearchParams(location.search);
const status = (s: string) => { $('status').textContent = s; };

// ---------------------------------------------------------------- settings
const store = { get: (k: string, d: string) => { try { return localStorage.getItem('ms.' + k) ?? d; } catch { return d; } }, set: (k: string, v: string) => { try { localStorage.setItem('ms.' + k, v); } catch { /* private window */ } } };
for (const id of ['height', 'fov', 'count', 'maxlen', 'quality']) {
  const e = $<HTMLInputElement>(id); e.value = store.get(id, { height: '', fov: '66', count: '3', maxlen: '0', quality: 'full' }[id]!); e.addEventListener('change', () => store.set(id, e.value), { signal });
}
const height = () => parseHeight($<HTMLInputElement>('height').value);
const checked = (id: string) => $<HTMLInputElement>(id).checked;
const hfov = (aspect: number) => { const f = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(+$<HTMLInputElement>('fov').value || 66, 40, 120)); return aspect >= 1 ? THREE.MathUtils.radToDeg(f) : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(f / 2) * aspect)); };

// ---------------------------------------------------------------- state
let eng: Engine, stage: Stage, tracker: Tracker | null = null;
let profile: Profile | null = null, calibrated = false;
let mode: 'live' | 'studio' | 'busy' = 'live';
let flow: 'idle' | 'pose' | 'count' | 'rec' | 'hands' = 'idle';
let thenRecord = false;
let stream: MediaStream | null = null, aspect = 16 / 9;
let takes: Take[] = [], take: Take | null = null;
let rec: { t0: number; raw: Float32Array[]; face: { t: number; v: Float32Array }[]; mr: MediaRecorder | null; chunks: Blob[]; poseAt: number; voff: number } | null = null;
let hold = 0, holdN = 0, floatFor = 0, unsaved = false;

// ---------------------------------------------------------------- sound cues: you're 9 feet from the screen
let ac: AudioContext | null = null;
function beep(f = 660, d = 0.12) { try { ac ??= new AudioContext(); const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.15, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + d); } catch { /* no audio */ } }

// ---------------------------------------------------------------- camera
async function startCamera(deviceId?: string) {
  if (!navigator.mediaDevices?.getUserMedia) { status('This browser can\'t open a camera here. Use Chrome or Edge over https, or a video file.'); return; }
  try {
    status('Waiting for camera permission…');
    stream?.getTracks().forEach((t) => t.stop());
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 15 } } });
  } catch (e: any) {
    status(e?.name === 'NotAllowedError' ? 'Camera blocked. Allow it in the address bar, then try again.' : e?.name === 'NotFoundError' ? 'No camera found. You can use a video file instead.' : e?.name === 'NotReadableError' ? 'The camera is in use by another app. Close it there, then try again.' : `Camera failed to start: ${e?.message ?? e}`);
    return;
  }
  if (signal.aborted) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0], mine = stream;
  track.addEventListener('ended', () => { if (stream === mine) cameraLost(); }, { signal });
  video.srcObject = stream; await video.play();
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const cur = track.getSettings().deviceId;
  $<HTMLSelectElement>('cam').replaceChildren(...devs.map((d, i) => new Option(d.label || `Camera ${i + 1}`, d.deviceId, false, d.deviceId === cur)));
  $('welcome').hidden = true;
  try { await ensureTracker(); } catch (e: any) { console.error(e); status(`Tracking could not start. ${e?.message ?? e}`); return; }
  if (signal.aborted) return;
  setProfile(null);
  ($('rec') as HTMLButtonElement).disabled = ($('calib') as HTMLButtonElement).disabled = false;
  status('Live. Press Start take when you\'re ready.');
  mode = 'live'; pump();
}
/** Unplugged, or taken away by the system. Keep whatever was recorded. */
function cameraLost() {
  stream = null; if (flow === 'rec') stopRecording(); else if (mode === 'live') { cancel(); goLive(); }
  status('The camera disconnected. Turn it on again to carry on.');
}
const mb = (n: number) => Math.round(n / 1e6);
/** The first visit downloads the AI models; after that they come from the browser's cache. */
const downloading = (what: string): OnBytes => (a, b) => status(a < b ? `Downloading ${what}, first time only: ${mb(a)} of ${mb(b)} MB` : `Starting ${what}…`);
async function ensureTracker(q = $<HTMLSelectElement>('quality').value as Quality) {
  if (tracker) return tracker;
  status('Loading the tracking model…');
  const t = await Tracker.create(q, params.has('cpu') ? 'CPU' : 'GPU', downloading('the tracking model'));
  if (signal.aborted) { t.close(); return t; }
  tracker = t;
  if (checked('hands')) await t.setHands(true, downloading('hand tracking')).catch((e) => { console.error(e); status('Hand tracking could not load'); });
  if (checked('face')) await t.setFace(true, downloading('face tracking')).catch(faceFail);
  return t;
}
const faceFail = (e: any) => { console.error(e); $<HTMLInputElement>('face').checked = false; status('Face tracking could not load. Check your connection and try again.'); };

/** Body + camera placement. Without a calibration we show an average body so the mirror still works. */
function setProfile(p: Profile | null) {
  aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
  eng.setLens(hfov(aspect), aspect);
  calibrated = !!p;
  if (p) { profile = p; eng.loadProfile(p); }
  eng.liveReset(); stage.setBody(eng);
}

let pumping = false, fpsAvg = 0, msAvg = 0, lastT = 0;
function pump() {
  if (pumping) return; pumping = true;
  const tick = (_n?: number, meta?: { captureTime?: number; expectedDisplayTime?: number }) => {
    if (mode !== 'live' || !stream || signal.aborted) { pumping = false; return; }
    if (video.readyState >= 2 && tracker) { try { /* stamp the moment the camera saw it, not when we got round to it */ live(Math.min(meta?.captureTime ?? performance.now(), performance.now()) / 1000); } catch (e) { console.error(e); } }
    if ('requestVideoFrameCallback' in video) (video as any).requestVideoFrameCallback(tick); else requestAnimationFrame(tick);
  };
  tick();
}

function live(now: number) {
  const tr = tracker!.detect(video, now, aspect);
  const dt = Math.min(0.3, now - lastT); lastT = now;
  fpsAvg += 0.1 * (1 / Math.max(dt, 1e-3) - fpsAvg);
  const t0 = performance.now();
  const f = eng.liveStep(tr.frame, true);
  if (f) stage.show(f, 0, tr.face ? { names: tracker!.faceNames, v: tr.face } : null);
  msAvg += 0.1 * (tr.ms + performance.now() - t0 - msAvg);
  $('stats').textContent = `${fpsAvg.toFixed(0)} fps, ${msAvg.toFixed(0)} ms per frame${calibrated ? '' : ', not calibrated'}`;
  drawOverlay(tr);
  if (flow === 'pose') guidePose(tr, dt);
  else if (flow === 'hands') guideHands(tr);
  else if (flow === 'rec') record(tr, now);
  if (flow === 'idle' || flow === 'rec') advise(tr, f, dt);
}

// ---------------------------------------------------------------- overlay
const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32], [15, 19], [16, 20], [15, 17], [16, 18]];
function drawOverlay(tr: Tracked | null) {
  const w = (overlay.width = video.videoWidth || 1280), h = (overlay.height = video.videoHeight || 720), g = overlay.getContext('2d')!;
  if (flow === 'pose') ghost(g, w, h, tr);
  if (!tr) return;
  const s = h / 720; g.lineWidth = 4 * s; g.lineCap = 'round';
  if (tr.points) {
    const p = tr.points;
    for (const [a, b] of LINKS) { const v = Math.min(p[a].visibility ?? 0, p[b].visibility ?? 0); g.strokeStyle = v < 0.5 ? '#ff6b5eaa' : a % 2 && b % 2 ? '#5cc8ffdd' : a % 2 || b % 2 ? '#e8ebf0cc' : '#ffb454dd'; g.beginPath(); g.moveTo(p[a].x * w, p[a].y * h); g.lineTo(p[b].x * w, p[b].y * h); g.stroke(); }
  }
  g.fillStyle = '#46d18a'; for (const hd of tr.hands) for (const q of hd) { g.beginPath(); g.arc(q.x * w, q.y * h, 2.4 * s, 0, 7); g.fill(); }
}
/** The outline to step into. Follows you if you're in frame, so you match a shape, not a spot. */
function ghost(g: CanvasRenderingContext2D, w: number, h: number, tr: Tracked | null) {
  const p = tr?.points; let cx = w / 2, top = h * 0.1, bot = h * 0.94;
  if (p && (p[0].visibility ?? 0) > 0.5 && (p[27].visibility ?? 0) > 0.5) { cx = ((p[23].x + p[24].x) / 2) * w; bot = Math.max(p[29].y, p[30].y) * h; top = bot - (bot - p[0].y * h) / 0.92; }
  const H = bot - top, y = (k: number) => top + H * k;
  g.save(); g.strokeStyle = '#ffffff33'; g.lineCap = g.lineJoin = 'round';
  const L = (wd: number, ...pts: number[][]) => { g.lineWidth = H * wd; g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(cx + a * H, y(b)) : g.moveTo(cx + a * H, y(b)))); g.stroke(); };
  g.beginPath(); g.fillStyle = '#ffffff33'; g.ellipse(cx, y(0.07), H * 0.05, H * 0.068, 0, 0, 7); g.fill();
  L(0.055, [-0.47, 0.185], [0.47, 0.185]); L(0.15, [0, 0.24], [0, 0.46]); L(0.075, [-0.055, 0.5], [-0.06, 0.96]); L(0.075, [0.055, 0.5], [0.06, 0.96]);
  g.restore();
}

// ---------------------------------------------------------------- guided calibration
const CHECKS: [number, string][] = [[TP.inFrame, 'Whole body in view'], [TP.facing, 'Facing the camera'], [TP.arms, 'Arms straight out to the sides'], [TP.elbows, 'Elbows straight, palms to camera'], [TP.legs, 'Standing tall']];
function beginPose(record: boolean) {
  if (!height()) { $('height').focus(); status('Enter your height first. It sets the scale for everything else.'); return; }
  status('Match the outline and hold still');
  thenRecord = record; hold = holdN = 0; flow = 'pose'; eng.calibClear(); eng.setLens(hfov(aspect), aspect);
  $('checks').replaceChildren(...CHECKS.map(([, t]) => Object.assign(document.createElement('li'), { textContent: t })));
  $('guide').hidden = false; ui();
}
function guidePose(tr: Tracked, dt: number) {
  const { flags } = eng.tpose(tr.frame, aspect);
  [...$('checks').children].forEach((li, i) => li.classList.toggle('on', !!(flags & CHECKS[i][0])));
  const good = flags === TP.all;
  hold = good ? hold + dt : Math.max(0, hold - dt * 2);
  // half a second to settle, then 2 seconds of measuring; the engine takes medians, so brief wobble is fine
  if (good && hold > 0.5) { if (!holdN) beep(520); holdN = eng.calibPush(tr.frame); } else if (hold === 0 && holdN) { eng.calibClear(); holdN = 0; }
  const k = Math.min(1, Math.max(0, (hold - 0.5) / 2));
  ($('ring').firstElementChild as HTMLElement).style.width = `${k * 100}%`;
  $('guideMsg').textContent = good ? 'Hold it there' : !(flags & TP.person) ? 'Step in front of the camera' : !(flags & TP.inFrame) ? 'Step back until your feet and hands show' : 'Match the outline';
  if (k < 1 || holdN < 10) return;
  const p = eng.calibFinish(height()!);
  if (!p) { hold = holdN = 0; eng.calibClear(); status('That one didn\'t read clearly. Trying again.'); return; }
  setProfile(p); beep(880, 0.25); $('guide').hidden = true; status(bodyLine(p));
  if (thenRecord) countdown(); else { flow = 'idle'; ui(); }
}
const bodyLine = (p: Profile) => { const c = (v: number) => `${(v * 100).toFixed(0)} cm`; return `Body mapped: shoulders ${c(p[3])}, arm ${c(p[4] + p[5])}, leg ${c(p[6] + p[7])}`; };
function guideHands(tr: Tracked) {
  const n = +(tr.frame[200] > 0.5 || tr.frame[264] > 0.5) ? (holdN = eng.calibPush(tr.frame)) : holdN;
  ($('ring').firstElementChild as HTMLElement).style.width = `${Math.min(1, n / 45) * 100}%`;
  if (n < 45) return;
  const p = eng.calibHands(); flow = 'idle'; $('guide').hidden = true;
  if (p) { setProfile(p); beep(880, 0.25); status('Fingers measured'); } else status('Couldn\'t see your hand clearly. Try again with more light.');
  ui();
}

// ---------------------------------------------------------------- recording
async function countdown() {
  flow = 'count'; ui();
  for (let i = +$<HTMLSelectElement>('count').value; i > 0; i--) {
    if (flow !== 'count') return;
    $('big').hidden = false; $('big').textContent = String(i); beep(440);
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (signal.aborted) return;
  $('big').hidden = true; if (flow !== 'count') return;
  beep(880, 0.3);
  let mr: MediaRecorder | null = null; const chunks: Blob[] = [];
  try { mr = new MediaRecorder(stream!, { videoBitsPerSecond: 12e6 }); mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); }; mr.onstart = () => { if (rec) rec.voff = performance.now() / 1000 - rec.t0; }; } catch (e) { console.warn('Video copy unavailable', e); }
  rec = { t0: performance.now() / 1000, raw: [], face: [], mr, chunks, poseAt: 0, voff: 0 };
  try { mr?.start(500); } catch (e) { console.warn('Video copy unavailable', e); rec.mr = null; }
  flow = 'rec'; status('Recording'); ui();
}
function record(tr: Tracked, now: number) {
  const r = rec!, t = now - r.t0;
  if (t < 0) return;
  const f = tr.frame.slice(); f[0] = t; r.raw.push(f);
  if (tr.face) r.face.push({ t, v: tr.face });
  $('clock').textContent = `${t.toFixed(1)} s`; $('rec').textContent = `Stop  ${t.toFixed(1)} s`;
  const max = +$<HTMLSelectElement>('maxlen').value;
  if (max && t >= max) return void stopRecording(t);
  if (checked('tstop') && t > 2) {
    if (eng.tpose(tr.frame, aspect).flags === TP.all) { r.poseAt ||= t; if (t - r.poseAt > 0.9) stopRecording(Math.max(0.5, r.poseAt - 0.6)); } else r.poseAt = 0;
  }
}
async function stopRecording(tout?: number) {
  const r = rec!; rec = null; flow = 'idle'; beep(330, 0.3);
  const blob = await new Promise<Blob | null>((ok) => { if (!r.mr || r.mr.state === 'inactive') return ok(null); r.mr.onstop = () => ok(new Blob(r.chunks, { type: r.mr!.mimeType })); r.mr.stop(); });
  if (r.raw.length < 10) { status('Too short to use'); ui(); return; }
  const raw = join(r.raw), dur = r.raw.at(-1)![0];
  await addTake({ raw, duration: dur, tout: Math.min(tout ?? dur, dur), video: blob, voff: r.voff, profile: profile!, face: r.face.length ? { names: tracker!.faceNames, t: r.face.map((x) => x.t), v: r.face.map((x) => x.v) } : null });
}
const join = (a: Float32Array[]) => { const o = new Float32Array(a.length * FRAME); a.forEach((f, i) => o.set(f, i * FRAME)); return o; };
async function addTake(p: Pick<Take, 'raw' | 'duration' | 'profile' | 'video' | 'face'> & { voff?: number; tout?: number; name?: string }) {
  const n = Math.max(0, ...takes.map((t) => +(/^Take (\d+)$/.exec(t.name)?.[1] ?? 0))) + 1;
  const t: Take = { format: RAW_FORMAT, id: crypto.randomUUID(), name: p.name ?? `Take ${n}`, created: Date.now(), aspect, fps: 30, smooth: 0.5, lock: true, tin: 0, edits: [], voff: 0, ...p, tout: p.tout ?? p.duration };
  takes.push(t); const saved = await saveTake(t).then(() => true, (e) => { console.error(e); unsaved = true; return false; });
  if (saved) keepTakes();
  await openTake(t);
  if (!saved) status('This browser wouldn\'t save the take, so it lasts until you leave. Export it before closing.');
}

// ---------------------------------------------------------------- live advice
const probe = document.createElement('canvas'); probe.width = 32; probe.height = 18;
let light = 128, tick = 0;
function advise(tr: Tracked, f: Float32Array | null, dt: number) {
  if (tick++ % 30 === 0) { const g = probe.getContext('2d', { willReadFrequently: true })!; g.drawImage(video, 0, 0, 32, 18); const d = g.getImageData(0, 0, 32, 18).data; light = 0; for (let i = 0; i < d.length; i += 4) light += (d[i] + d[i + 1] + d[i + 2]) / 3 / (d.length / 4); }
  let m = ''; const p = tr.points;
  if (f && p) { const low = Math.min(f[1], ...[16, 20].map((j) => { stage.fk(f); return stage.p[j].y; })); floatFor = low > 0.22 ? floatFor + dt : 0; }
  if (!p) m = 'I can\'t see you';
  else if (light < 45) m = 'Too dark. More light means steadier tracking';
  else if (p[0].y < 0.02) m = 'Step back, your head is cut off';
  else if (Math.max(p[29].y, p[30].y, p[31].y, p[32].y) > 0.99) m = 'Step back, your feet are cut off';
  else if (p[29].y - p[0].y < 0.33 && p[29].y - p[23].y > 0.12) m = 'Come closer, you\'re small in the picture';
  else if (Math.min(p[15].x, p[16].x) < 0 || Math.max(p[15].x, p[16].x) > 1) m = 'A hand is out of the picture';
  else if (calibrated && floatFor > 2.5) m = 'Did the camera move? Recalibrate for a better result';
  else if (fpsAvg < 13 && tick > 60) m = 'Running slowly. Switch Tracking to Fast or turn off Hands';
  $('hint').hidden = !m; $('hint').textContent = m;
}

// ---------------------------------------------------------------- the after-Stop pass
interface Solved { frames: Float32Array; ms: number; error?: string }
let worker: Worker, jobId = 0;
const jobs = new Map<number, (r: Solved) => void>();
function startWorker() {
  worker = new Worker(new URL('./solve.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => { jobs.get(e.data.id)?.(e.data); jobs.delete(e.data.id); };
  worker.onerror = (e) => { e.preventDefault(); worker.terminate(); const waiting = [...jobs.values()]; jobs.clear(); startWorker(); for (const done of waiting) done({ frames: new Float32Array(), ms: 0, error: e.message || 'the solver stopped' }); };
}
const solveRaw = (t: Take) => new Promise<Solved>((ok) => { const id = ++jobId; jobs.set(id, ok); worker.postMessage({ id, profile: t.profile, raw: t.raw, fps: t.fps, smooth: t.smooth, lock: t.lock }); });
async function resolve(t: Take) {
  status('Solving with the whole take in view…');
  const token = (solving = {});
  const r = await solveRaw(t);
  if (token !== solving || signal.aborted) return;
  if (r.error) { console.error(r.error); status(`Solving ${t.name} failed (${r.error}). The recording is safe: change Smoothing to try again.`); t.frames = undefined; return; }
  if (!r.frames.length) { status('Couldn\'t find a person in this take'); t.frames = undefined; return; }
  for (const e of t.edits) bridge(r.frames, t.fps, e);
  t.frames = r.frames;
  const weak = weakShare(t), rate = t.raw.length / FRAME / Math.max(t.duration, 0.1);
  status(`${t.name}: ${(r.frames.length / OUT)} frames solved in ${(r.ms / 1000).toFixed(1)} s${weak > 0.05 ? `. ${Math.round(weak * 100)}% has limbs the camera couldn't see (red on the timeline)` : ''}${rate < 14 && t.video ? `. Only ${Math.round(rate)} pictures a second were tracked live: Re-track in high quality will use them all` : ''}`);
}
let solving: object = {};
const confAt = (f: Float32Array, i: number) => { let m = 1; for (const j of [7, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20]) m = Math.min(m, f[i * OUT + CONF + j]); return m; };
const weakShare = (t: Take) => { const n = t.frames!.length / OUT; let c = 0; for (let i = 0; i < n; i++) if (confAt(t.frames!, i) < 0.35) c++; return c / n; };

/** Replace a bad stretch with a clean blend between its two good ends. Times in seconds. */
function bridge(f: Float32Array, fps: number, e: Edit) {
  const n = f.length / OUT, a = Math.max(0, Math.round(e.a * fps)), b = Math.min(n - 1, Math.round(e.b * fps));
  if (b - a < 2) return;
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
  for (let i = a + 1; i < b; i++) {
    let k = (i - a) / (b - a); k = k * k * (3 - 2 * k);
    if (e.root) for (let c = 0; c < 3; c++) f[i * OUT + c] = f[a * OUT + c] * (1 - k) + f[b * OUT + c] * k;
    for (const j of e.joints) { const o = 3 + j * 4; q0.fromArray(f, a * OUT + o); q1.fromArray(f, b * OUT + o); q0.slerp(q1, k).toArray(f, i * OUT + o); if (j < NB) f[i * OUT + CONF + j] = Math.max(0.5, f[i * OUT + CONF + j]); }
  }
}
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
const PARTS: Record<string, number[]> = { all: range(0, 52), la: [...range(6, 10), ...range(22, 37)], ra: [...range(10, 14), ...range(37, 52)], ll: range(14, 18), rl: range(18, 22), up: range(1, 6) };

// ---------------------------------------------------------------- studio
/** The video file starts a moment after the tracking clock. */
const off = () => take?.voff ?? 0;
let time = 0, playing = false, mark: [number, number] | null = null, vurl = '';
async function openTake(t: Take) {
  take = t; mode = 'studio'; flow = 'idle'; time = t.tin; playing = false; mark = null;
  $('hint').hidden = $('guide').hidden = $('big').hidden = true; $('welcome').hidden = true;
  video.pause(); video.srcObject = null; if (vurl) URL.revokeObjectURL(vurl); vurl = '';
  if (t.video) { vurl = URL.createObjectURL(t.video); video.src = vurl; } else video.removeAttribute('src');
  $<HTMLInputElement>('smooth').value = String(t.smooth); $<HTMLInputElement>('lock').checked = t.lock; $<HTMLSelectElement>('fps').value = String(t.fps);
  eng.loadProfile(t.profile); stage.setBody(eng); ui();
  if (!t.frames) await resolve(t);
  if (take === t) refresh();
}
function refresh() { stage.setTrail(take?.frames ?? null); draw(); seek(time); }
function faceAt(t: number) { const f = take?.face; if (!f) return null; let i = f.t.findIndex((x) => x >= t); if (i < 0) i = f.t.length - 1; return { names: f.names, v: f.v[i] }; }
const blend = new Float32Array(OUT), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
function seek(t: number, fromPlay = false) {
  if (!take?.frames) return;
  const f = take.frames, n = f.length / OUT;
  time = THREE.MathUtils.clamp(t, 0, (n - 1) / take.fps);
  // blend between solved frames so slow motion stays smooth
  const x = time * take.fps, i = Math.min(n - 1, Math.floor(x + 1e-4)), j = Math.min(n - 1, i + 1), k = Math.max(0, x - i);
  for (let c = 0; c < OUT; c++) blend[c] = f[i * OUT + c] * (1 - k) + f[j * OUT + c] * k;
  for (let c = 3; c < CONTACT; c += 4) { qa.fromArray(f, i * OUT + c).slerp(qb.fromArray(f, j * OUT + c), k).toArray(blend, c); }
  stage.show(blend, 0, faceAt(time));
  if (video.src && (!fromPlay || Math.abs(video.currentTime + off() - time) > 0.12)) video.currentTime = Math.max(0, time - off() + 0.017); // mid-frame, never the one before
  drawRaw(time);
  $('clock').textContent = `${time.toFixed(2)} / ${((n - 1) / take.fps).toFixed(2)} s, frame ${Math.round(x)}`;
  draw();
}
/** Shows what the tracker saw over the recorded video, to compare with the solved motion. */
function drawRaw(t: number) {
  const r = take!.raw, n = r.length / FRAME; let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (r[m * FRAME] < t) lo = m + 1; else hi = m; }
  const o = lo * FRAME;
  drawOverlay(r[o + 1] > 0.5 ? { points: range(0, 33).map((k) => ({ x: r[o + 2 + k * 3], y: r[o + 3 + k * 3], z: 0, visibility: r[o + 4 + k * 3] })), hands: [], face: null, ms: 0, frame: r } : null);
}
let lastRaf = 0;
function playLoop(now: number) {
  if (!playing || !take) return;
  const rate = +$<HTMLSelectElement>('speed').value;
  let t = time + ((now - lastRaf) / 1000) * rate; lastRaf = now;
  if (t >= take.tout) { t = take.tin; if (video.src) video.currentTime = Math.max(0, t - off()); }
  if (t < take.tin) t = take.tin;
  seek(t, true); requestAnimationFrame(playLoop);
}
function setPlaying(p: boolean) { playing = p && !!take?.frames; $('play').textContent = playing ? 'Pause' : 'Play'; if (playing) { lastRaf = performance.now(); if (video.src) { video.playbackRate = +$<HTMLSelectElement>('speed').value; video.play().catch(() => {}); } requestAnimationFrame(playLoop); } else if (mode === 'studio') { video.pause(); if (take) seek(time); } }

let curve: { of: Float32Array | null; v: Float32Array } = { of: null, v: new Float32Array() };
function draw() {
  if (!take?.frames || $('studio').hidden) return;
  const dpr = devicePixelRatio, W = tl.clientWidth, H = tl.clientHeight;
  if (tl.width !== W * dpr) tl.width = W * dpr; if (tl.height !== H * dpr) tl.height = H * dpr;
  const g = tl.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const f = take.frames, n = f.length / OUT, X = (t: number) => (t / ((n - 1) / take!.fps)) * W;
  // movement curve, coloured by how well the camera could see
  if (curve.of !== f) {
    const v = new Float32Array(n);
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < 22; j++) { const o = 3 + j * 4; let d = 0; for (let k = 0; k < 4; k++) d += f[i * OUT + o + k] * f[(i + 1) * OUT + o + k]; v[i] += Math.acos(Math.min(1, Math.abs(d))); }
    const top = v.slice().sort()[Math.floor(n * 0.97)] || 1; curve = { of: f, v: v.map((x) => x / top) };
  }
  for (let px = 0; px < W; px++) {
    const i = Math.min(n - 2, Math.floor((px / W) * (n - 1))), c = confAt(f, i);
    const h = 2 + 38 * Math.min(1, curve.v[i]);
    g.fillStyle = c < 0.35 ? '#ff6b5e' : c < 0.65 ? '#ffb454' : '#5b6b80'; g.fillRect(px, 46 - h, 1, h);
    for (const s of [0, 1]) if (Math.max(f[i * OUT + CONTACT + s * 2], f[i * OUT + CONTACT + s * 2 + 1]) > 0.4) { g.fillStyle = '#46d18a'; g.fillRect(px, 52 + s * 10, 1, 6); }
  }
  if (mark) { g.fillStyle = '#5cc8ff44'; g.fillRect(X(mark[0]), 0, X(mark[1]) - X(mark[0]), H); }
  g.fillStyle = '#0c0d10b0'; g.fillRect(0, 0, X(take.tin), H); g.fillRect(X(take.tout), 0, W, H);
  g.fillStyle = '#e8ebf0'; g.fillRect(X(take.tin), 0, 4, H); g.fillRect(X(take.tout) - 4, 0, 4, H);
  g.fillStyle = '#5cc8ff'; g.fillRect(X(time) - 1, 0, 2, H);
  $('fixbox').hidden = !mark; $('undo').hidden = !take.edits.length;
}
let drag: 'in' | 'out' | 'head' | 'mark' | null = null, m0 = 0;
const tAt = (e: PointerEvent) => { const r = tl.getBoundingClientRect(), n = take!.frames!.length / OUT; return THREE.MathUtils.clamp((e.clientX - r.left) / r.width, 0, 1) * ((n - 1) / take!.fps); };
tl.addEventListener('pointerdown', (e) => {
  if (!take?.frames) return; tl.setPointerCapture(e.pointerId); setPlaying(false);
  const t = tAt(e), px = (take.frames.length / OUT / take.fps / tl.clientWidth) * 10;
  drag = e.shiftKey ? 'mark' : Math.abs(t - take.tin) < px ? 'in' : Math.abs(t - take.tout) < px ? 'out' : 'head';
  m0 = t; if (drag === 'mark') mark = [t, t]; else if (drag === 'head') mark = null; move(e);
});
const move = (e: PointerEvent) => { if (!drag || !take) return; const t = tAt(e); if (drag === 'in') take.tin = Math.min(t, take.tout - 0.1); else if (drag === 'out') take.tout = Math.max(t, take.tin + 0.1); else if (drag === 'mark') mark = [Math.min(m0, t), Math.max(m0, t)]; seek(t); };
tl.addEventListener('pointermove', move);
tl.addEventListener('pointerup', () => { if ((drag === 'in' || drag === 'out') && take) saveTake(take).catch(console.error); if (mark && mark[1] - mark[0] < 0.08) mark = null; drag = null; draw(); });

// ---------------------------------------------------------------- video files & high-quality re-tracking
let stopTracking: AbortController | null = null;
const STOPPED = 'Stopped';
async function trackVideo(blob: Blob, q: Quality, label: string) {
  const ctl = (stopTracking = new AbortController());
  const check = () => { if (ctl.signal.aborted || signal.aborted) throw new Error(STOPPED); };
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
  const url = URL.createObjectURL(blob); v.src = url;
  const seekTo = (t: number) => new Promise<void>((ok, no) => { const late = setTimeout(() => no(new Error('This video stopped responding. Try an MP4 (H.264) copy of it.')), 15000); v.onseeked = () => { clearTimeout(late); ok(); }; v.currentTime = t; });
  let tk: Tracker | null = null;
  try {
  await new Promise<void>((ok, no) => { v.onloadeddata = () => ok(); v.onerror = () => no(new Error('This browser can\'t play that video. Try an MP4 (H.264).')); });
  if (!isFinite(v.duration)) await seekTo(1e7); // recorded webm has no length until you ask
  const dur = isFinite(v.duration) ? v.duration : v.currentTime, asp = v.videoWidth / v.videoHeight;
  if (dur > 600) throw new Error('That video is over 10 minutes. Trim it to the part you need first.');
  tk = await Tracker.create(q, tracker?.delegate ?? (params.has('cpu') ? 'CPU' : 'GPU'), downloading('the most accurate model')); check();
  if (checked('hands')) await tk.setHands(true, downloading('hand tracking')); if (checked('face')) await tk.setFace(true, downloading('face tracking')).catch(faceFail);
  const raw: Float32Array[] = [], face: { t: number; v: Float32Array }[] = [], n = Math.floor(dur * 30), began = performance.now();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / 30;
    await seekTo(t); check();
    const d = tk.detect(v, i / 30, asp); raw.push(d.frame); if (d.face) face.push({ t: i / 30, v: d.face });
    if (i % 5 === 0) { const left = ((performance.now() - began) / (i + 1)) * (n - i) / 1000; status(`${label} ${Math.round((i / n) * 100)}%${i > 15 ? `, about ${left > 90 ? `${Math.round(left / 60)} min` : `${Math.ceil(left / 5) * 5} s`} left` : ''}`); await new Promise((r) => setTimeout(r)); }
  }
  const names = tk.faceNames;
  if (raw.filter((f) => f[1] > 0.5).length < 10) throw new Error('No person found in that video');
  return { raw: join(raw), dur: (n - 1) / 30, asp, face: face.length ? { names, t: face.map((x) => x.t), v: face.map((x) => x.v) } : null };
  } finally { tk?.close(); v.onseeked = v.onerror = null; v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); if (stopTracking === ctl) stopTracking = null; }
}
async function openVideo(file: File) {
  const h = height(); if (!h) { $('height').focus(); status('Enter the height of the person in the video first'); return; }
  mode = 'busy'; ui();
  try {
    const r = await trackVideo(file, 'heavy', `Tracking ${file.name}`);
    aspect = r.asp; eng.setLens(hfov(r.asp), r.asp);
    const c = eng.calibTake(r.raw, h); if (!c.profile) throw new Error('Couldn\'t measure the person in that video');
    await addTake({ raw: r.raw, duration: r.dur, video: file, profile: c.profile, face: r.face, name: file.name.replace(/\.[^.]+$/, '') });
    if (c.how === 1) status(`${take!.name}: no T-pose in the clip, so body proportions are estimated`);
  } catch (e: any) { if (signal.aborted) return; if (e.message === STOPPED) status(`Stopped tracking ${file.name}`); else { console.error(e); status(e.message ?? String(e)); } mode = take ? 'studio' : 'live'; ui(); if (mode === 'live' && stream) pump(); }
}
async function retrack() {
  const t = take!; setPlaying(false); mode = 'busy'; ui();
  try { const r = await trackVideo(t.video!, 'heavy', 'Re-tracking'); t.raw = r.raw; const o = t.voff ?? 0; t.voff = 0; t.duration = r.dur; t.tin = Math.max(0, t.tin - o); t.tout = Math.min(r.dur, t.tout - o); for (const e of t.edits) { e.a -= o; e.b -= o; } if (r.face) t.face = r.face; t.frames = undefined; await saveTake(t).catch(console.error); }
  catch (e: any) { if (signal.aborted) return; if (e.message === STOPPED) status('Re-tracking stopped. The take is unchanged.'); else { console.error(e); status(e.message ?? String(e)); } }
  await openTake(t);
}

// ---------------------------------------------------------------- wiring
function ui() {
  const st = mode === 'studio' || (mode === 'busy' && !!take);
  $('studio').hidden = !st; $('liveBar').hidden = st; $('stopJob').hidden = mode !== 'busy';
  const r = $<HTMLButtonElement>('rec'); r.textContent = flow === 'idle' ? 'Start take' : flow === 'rec' ? 'Stop' : 'Cancel'; r.classList.toggle('stop', flow === 'rec');
  $<HTMLButtonElement>('calib').hidden = flow !== 'idle';
  const mir = mode === 'live' && checked('mirror') && !!stream;
  for (const e of [video, overlay, stage.renderer.domElement]) e.classList.toggle('mir', mir);
  root.querySelectorAll<HTMLButtonElement>('[data-bar] button').forEach((b) => { if (b.id !== 'ms-rec' && b.id !== 'ms-calib') b.disabled = mode === 'busy' || (flow !== 'idle'); });
  if (take) { $<HTMLButtonElement>('retrack').disabled = mode === 'busy' || !take.video; $('xface').hidden = !take.face; }
  $('takes').replaceChildren(...takes.map((t) => { const d = document.createElement('div'); d.className = 'take' + (t === take && st ? ' on' : ''); const a = document.createElement('button'), x = document.createElement('button'); a.textContent = `${t.name}  ${t.duration.toFixed(1)} s`; a.title = 'Double-click to rename'; a.disabled = x.disabled = mode === 'busy' || flow !== 'idle'; a.onclick = () => openTake(t); a.ondblclick = () => { const n = window.prompt('Take name', t.name)?.trim(); if (n) { t.name = n; saveTake(t).catch(console.error); ui(); } }; x.textContent = '×'; x.setAttribute('aria-label', `Delete ${t.name}`); x.onclick = async () => { if (!window.confirm(`Delete ${t.name}? This can't be undone.`)) return; await dropTake(t.id); takes = takes.filter((q) => q !== t); if (take === t) goLive(); else ui(); }; d.append(a, x); return d; }));
  if (st) draw();
}
function goLive() {
  setPlaying(false); take = null; mode = 'live'; stage.setTrail(null); video.removeAttribute('src'); video.load();
  overlay.getContext('2d')!.clearRect(0, 0, overlay.width, overlay.height);
  if (stream) { video.srcObject = stream; video.play().then(() => { setProfile(calibrated ? profile : null); pump(); }); } else $('welcome').hidden = false;
  ui();
}
function cancel() { flow = 'idle'; $('guide').hidden = $('big').hidden = true; ui(); }
on('startCam', 'click', () => startCamera());
on('cam', 'change', (e) => { calibrated = false; startCamera(e.target.value); });
on('rec', 'click', () => { if (flow === 'rec') stopRecording(); else if (flow !== 'idle') cancel(); else if (calibrated) countdown(); else beginPose(true); });
on('calib', 'click', () => beginPose(false));
on('handscan', 'click', () => { ($('more') as HTMLDetailsElement).open = false; if (!stream || !checked('hands')) { status('Turn on the camera and Hands first'); return; } if (!calibrated) { status('Do the T-pose calibration first'); return; } eng.calibClear(); holdN = 0; flow = 'hands'; $('checks').replaceChildren(); $('guideMsg').textContent = 'Hold one open hand up close, palm to the camera'; $('guide').hidden = false; ui(); });
root.querySelectorAll('[data-open-video]').forEach((b) => b.addEventListener('click', () => $('vidFile').click(), { signal }));
on('stopJob', 'click', () => stopTracking?.abort());
on('full', 'click', () => { if (document.fullscreenElement) document.exitFullscreen(); else root.requestFullscreen?.().catch(() => status('This browser can\'t go full screen')); });
document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement === root ? 'Exit full screen' : 'Full screen'; draw(); }, { signal });
on('vidFile', 'change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openVideo(f); });
on('quality', 'change', async () => { if (!tracker) return; const old = tracker; tracker = null; old.close(); try { await ensureTracker(); status('Tracking model changed'); } catch (e: any) { console.error(e); status(`That model could not load. ${e?.message ?? e}`); } });
on('hands', 'change', () => tracker?.setHands(checked('hands'), downloading('hand tracking')).then(() => status('Ready')).catch((e) => { console.error(e); status('Hand tracking could not load'); }));
on('face', 'change', () => { if (tracker) { status('Loading face tracking…'); tracker.setFace(checked('face'), downloading('face tracking')).then(() => status('Ready')).catch(faceFail); } });
on('fov', 'change', () => { calibrated = false; if (mode === 'live' && stream) { setProfile(null); status('View angle changed. Recalibrate before recording.'); } });
on('height', 'change', () => { calibrated = false; }); on('mirror', 'change', ui);
on('toLive', 'click', goLive); on('play', 'click', () => setPlaying(!playing)); on('speed', 'change', () => { if (video.src) video.playbackRate = +$<HTMLSelectElement>('speed').value; });
const step = (d: number) => { if (!take) return; setPlaying(false); seek((Math.round(time * take.fps) + d) / take.fps); };
on('stepB', 'click', () => step(-1)); on('stepF', 'click', () => step(1));
const redo = async () => { if (!take) return; const t = take; t.smooth = +$<HTMLInputElement>('smooth').value; t.lock = checked('lock'); t.fps = +$<HTMLSelectElement>('fps').value; await resolve(t); saveTake(t).catch(console.error); if (take === t) refresh(); };
for (const id of ['smooth', 'lock', 'fps']) on(id, 'change', redo);
on('retrack', 'click', retrack);
on('bridge', 'click', async () => { if (!take?.frames || !mark) return; const k = $<HTMLSelectElement>('part').value; const e: Edit = { a: mark[0], b: mark[1], joints: PARTS[k], root: k === 'all' }; take.edits.push(e); bridge(take.frames, take.fps, e); mark = null; await saveTake(take).catch(console.error); refresh(); });
on('undo', 'click', async () => { if (!take) return; take.edits.pop(); await redo(); });
root.querySelectorAll<HTMLElement>('[data-look]').forEach((b) => (b.onclick = () => stage.look(b.dataset.look as any)));
on('view', 'change', (e) => { stage.setView(e.target.value as View); if (take) seek(time); });
on('loadChar', 'click', () => $('charFile').click());
async function loadCharacter(f: File) {
  try {
    status(`Loading ${f.name}…`); const c = await Character.load(f);
    if (c.missing.length) { status(`Couldn't match these bones in ${f.name}: ${c.missing.join(', ')}`); return; }
    stage.setCharacter(c); const v = $<HTMLSelectElement>('view'); v.options[2].disabled = false; v.value = 'character'; if (take) seek(time);
    status(`${c.name}: ${c.mapped.size} bones matched`);
  } catch (e: any) { console.error(e); status(`Couldn't load ${f.name}: ${e.message ?? e}`); }
}
on('charFile', 'change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadCharacter(f); });
async function doExport(kind: Kind) {
  const t = take!; setPlaying(false); status('Exporting…'); await new Promise((r) => setTimeout(r, 20));
  try {
    const data = await exportTake(kind, t, eng, stage, checked('inplace'), faceAt);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = `${t.name.replace(/[^\w.-]+/g, '_')}${kind === 'face' ? '_face.csv' : '.' + kind}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    status(`Exported ${a.download}`);
  } catch (e: any) { console.error(e); status(`Export failed: ${e.message ?? e}`); }
  seek(time);
}
root.querySelectorAll<HTMLElement>('[data-x]').forEach((b) => (b.onclick = () => doExport(b.dataset.x as Kind)));
// A clicked button would keep focus and swallow the next Space, which should play, pause or stop.
root.addEventListener('click', (e) => { if (e.detail > 0) (e.target as HTMLElement).closest('button')?.blur(); }, { signal });
window.addEventListener('keydown', (e) => {
  const at = e.target as HTMLElement;
  if (e.ctrlKey || e.metaKey || e.altKey || (at !== document.body && at.id !== 'main' && !root.contains(at))) return; // the rest of the page keeps its own keys
  if (/INPUT|SELECT|TEXTAREA/.test(at.tagName) && (at as HTMLInputElement).type !== 'checkbox') return;
  if (e.code === 'Space' && flow !== 'rec' && /BUTTON|SUMMARY|INPUT/.test(at.tagName)) return; // reached with the keyboard: Space presses it
  if (e.code === 'Space') { e.preventDefault(); if (mode === 'studio') setPlaying(!playing); else if (mode === 'live' && stream) $('rec').click(); }
  else if (e.key === ',' || e.key === 'ArrowLeft') step(-1); else if (e.key === '.' || e.key === 'ArrowRight') step(1); else if (e.key === 'Escape' && mode === 'busy') stopTracking?.abort(); else if (e.key === 'Escape' && flow !== 'idle' && flow !== 'rec') cancel();
}, { signal });
window.addEventListener('resize', draw, { signal });
// Browsers stop delivering camera frames to a hidden tab: finish the take rather than record a hole.
document.addEventListener('visibilitychange', () => { if (document.hidden && flow === 'rec') stopRecording(); }, { signal });
window.addEventListener('beforeunload', (e) => { if (flow === 'rec' || mode === 'busy' || unsaved) e.preventDefault(); }, { signal });

(async () => {
  try {
    eng = await Engine.create(); if (signal.aborted) return;
    stage = new Stage($('stage')); stage.setBody(eng); startWorker();
    takes = (await allTakes().catch(() => [])).sort((a, b) => a.created - b.created);
    if (signal.aborted) return;
    ui(); status('Ready');
    if (params.has('debug')) (window as any).__ms = { get take() { return take; }, get flow() { return flow; }, get profile() { return profile; }, eng, stage, openVideo, loadCharacter, exportTake: (k: Kind) => exportTake(k, take!, eng, stage, false, faceAt) };
  } catch (e: any) { console.error(e); status(`Couldn't start: ${e.message ?? e}`); }
})();

return () => {
  life.abort(); stopTracking?.abort(); flow = 'idle'; playing = false;
  if (rec?.mr && rec.mr.state !== 'inactive') rec.mr.stop();
  rec = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null;
  tracker?.close(); tracker = null; worker?.terminate(); stage?.dispose();
  ac?.close().catch(() => {}); if (vurl) URL.revokeObjectURL(vurl);
};
}
