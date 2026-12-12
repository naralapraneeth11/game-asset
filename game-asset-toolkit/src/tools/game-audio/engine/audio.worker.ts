import { FFmpeg, type FFFSType } from "@ffmpeg/ffmpeg";
import { AUDIO_LIMITS, type AudioInfo, type AudioResult, type AudioSettings, type LevelResult, type WorkerReply, type WorkerRequest } from "../types";
import { LEVEL_RANGE, deinterleave, interleave, level, loudnessOf, measure } from "../loudness";

const scope = self as unknown as { location: Location; crossOriginIsolated: boolean; postMessage: (message: WorkerReply, transfer?: Transferable[]) => void; onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null };
const assets = "/tools/video-editor/vendor";
let engine: FFmpeg | null = null;
let busy = false;
let generation = 0;
let encoderAvailable = false;
let mp3Available = false;
let logs: string[] = [];
const absolute = (path: string) => new URL(path, scope.location.origin).href;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function checkGeneration(value: number) { if (value !== generation) throw new Error("Cancelled"); }

async function load(id: string, version: number): Promise<FFmpeg> {
  if (engine?.loaded) return engine;
  scope.postMessage({ type: "progress", id, phase: "Loading local audio engine · files stay on this device", progress: null });
  for (const multi of scope.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined" ? [true, false] : [false]) {
    checkGeneration(version);
    const current = new FFmpeg();
    engine = current;
    current.on("log", ({ message: line }) => { logs.push(line); if (logs.length > 30) logs.shift(); });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const directory = multi ? "multi" : "single";
      await Promise.race([
        current.load({ classWorkerURL: absolute(`${assets}/ffmpeg/worker.js`), coreURL: absolute(`${assets}/${directory}/ffmpeg-core.js`), wasmURL: absolute(`${assets}/${directory}/ffmpeg-core.wasm`), ...(multi ? { workerURL: absolute(`${assets}/multi/ffmpeg-core.worker.js`) } : {}) }),
        new Promise<never>((_, reject) => { timer = setTimeout(() => { current.terminate(); reject(new Error("Audio engine loading timed out.")); }, 90_000); }),
      ]);
      checkGeneration(version);
      const available: string[] = [];
      const capture = ({ message: line }: { message: string }) => available.push(line);
      current.on("log", capture);
      try { await current.exec(["-hide_banner", "-encoders"], 10_000); }
      finally { current.off("log", capture); }
      encoderAvailable = available.some((line) => /\blibvorbis\b/.test(line));
      mp3Available = available.some((line) => /\blibmp3lame\b/.test(line));
      if (!encoderAvailable) throw new Error("The installed FFmpeg assets do not include libvorbis, the required OGG encoder. Prepare the pinned video-engine assets again; changing the file extension cannot convert audio.");
      return current;
    } catch (error) {
      current.terminate();
      engine = null;
      checkGeneration(version);
      if (!multi) throw new Error(`The local audio engine is unavailable. Confirm the video-engine assets were prepared. ${message(error)}`);
    } finally { clearTimeout(timer); }
  }
  throw new Error("The audio engine is unavailable.");
}

interface ProbeData {
  format?: { duration?: string };
  streams?: { codec_type?: string; codec_name?: string; duration?: string; channels?: number; sample_rate?: string }[];
}

async function inspect(current: FFmpeg, path: string): Promise<AudioInfo> {
  await current.deleteFile("/audio-probe.json").catch(() => undefined);
  // This pinned core can report -1 on a successful ffprobe; validate its report.
  await current.ffprobe(["-v", "error", "-protocol_whitelist", "file,pipe", "-show_format", "-show_streams", "-of", "json", path, "-o", "/audio-probe.json"], 30_000);
  let data: ProbeData;
  try {
    const report = await current.readFile("/audio-probe.json", "utf8");
    data = JSON.parse(typeof report === "string" ? report : new TextDecoder().decode(report)) as ProbeData;
  } catch { throw new Error("This file could not be read. Choose an unencrypted WAV, MP3, OGG, AAC, M4A or FLAC file."); }
  const audio = data.streams?.filter((stream) => stream.codec_type === "audio") ?? [];
  const primary = audio[0];
  if (!primary) throw new Error("This file has no readable audio track.");
  const streamDuration = Number(primary.duration);
  const duration = Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : Number(data.format?.duration);
  const sampleRate = Number(primary.sample_rate);
  const channels = Number(primary.channels);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isInteger(channels) || channels < 1) throw new Error("Audio duration, sample rate or channel information is missing. Re-export the source file and try again.");
  return { duration, sampleRate, channels, codec: primary.codec_name ?? "unknown", tracks: audio.length };
}

function validate(settings: AudioSettings, info: AudioInfo) {
  if (![settings.quality, settings.start, settings.end, settings.volume].every(Number.isFinite)) throw new Error("Enter valid numeric audio settings.");
  if (!Number.isInteger(settings.quality) || settings.quality < 0 || settings.quality > 10) throw new Error("Vorbis quality must be between 0 and 10.");
  if (![0, 44100, 48000].includes(settings.sampleRate) || ![0, 1, 2].includes(settings.channels)) throw new Error("Choose a supported sample rate and channel setting.");
  if (settings.volume < 0 || settings.volume > 2) throw new Error("Volume must be between 0 and 200%.");
  const { level: matching } = settings;
  if (matching.enabled) {
    if (!Number.isFinite(matching.target) || matching.target < LEVEL_RANGE.target.min || matching.target > LEVEL_RANGE.target.max) throw new Error(`Choose a target loudness between ${LEVEL_RANGE.target.min} and ${LEVEL_RANGE.target.max} LUFS.`);
    if (!Number.isFinite(matching.ceiling) || matching.ceiling < LEVEL_RANGE.ceiling.min || matching.ceiling > LEVEL_RANGE.ceiling.max) throw new Error(`Choose a peak ceiling between ${LEVEL_RANGE.ceiling.min} and ${LEVEL_RANGE.ceiling.max} dBTP.`);
    if (!["moment", "whole"].includes(matching.measure) || !["limit", "lower"].includes(matching.peaks)) throw new Error("Choose how to measure loudness and how to treat peaks.");
  }
  const start = settings.start;
  const end = settings.end === 0 ? info.duration : settings.end;
  if (start < 0 || start >= info.duration || end > info.duration + 0.02 || end - start < 0.001) throw new Error(`Choose a trim range within this file's ${info.duration.toFixed(2)} seconds, with the end after the start.`);
  const channels = settings.channels || info.channels;
  const sampleRate = settings.sampleRate || info.sampleRate;
  if (channels > 8) throw new Error("Vorbis export supports up to eight channels. Choose mono or stereo for this source.");
  if (sampleRate < 8000 || sampleRate > 192000) throw new Error("The source sample rate is outside this encoder's supported range. Choose 44.1 or 48 kHz.");
  if (matching.enabled && end - start > AUDIO_LIMITS.levelSeconds) throw new Error("Volume matching works on sounds up to 10 minutes. Trim this file, or turn Match volume off to convert it as it is.");
  return { start, end, duration: end - start, channels, sampleRate };
}

/** Decodes to 32-bit float samples in the output's channel count and rate. */
async function decodePcm(current: FFmpeg, input: string[], channels: number, sampleRate: number): Promise<Float32Array[]> {
  logs = [];
  const code = await current.exec(["-hide_banner", "-protocol_whitelist", "file,pipe", ...input, "-vn", "-sn", "-dn", "-ac", String(channels), "-ar", String(sampleRate), "-f", "f32le", "-c:a", "pcm_f32le", "-y", "/level.raw"], 10 * 60_000);
  if (code !== 0) throw new Error(`The audio could not be decoded for volume matching. ${logs.slice(-3).join(" ").slice(-400)}`);
  const bytes = await current.readFile("/level.raw");
  await current.deleteFile("/level.raw").catch(() => undefined);
  if (typeof bytes === "string" || bytes.byteLength < 4 * channels) throw new Error("The decoded audio was empty.");
  const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
  return deinterleave(new Float32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength >> 2), channels);
}

async function convert(id: string, file: File, settings: AudioSettings, version: number): Promise<AudioResult> {
  if (!file.size) throw new Error("The selected file is empty.");
  if (file.size > AUDIO_LIMITS.input) throw new Error("Choose a source file under 256 MiB. Large audio is decoded and encoded locally within browser memory limits.");
  const current = await load(id, version);
  if (!encoderAvailable) throw new Error("The required libvorbis encoder is not available.");
  let mounted = false;
  let expectedDuration = 0;
  const onProgress = ({ time }: { time: number }) => scope.postMessage({ type: "progress", id, phase: "Encoding OGG / Vorbis", progress: expectedDuration ? Math.min(0.97, Math.max(0, time / 1_000_000 / expectedDuration)) : null });
  current.on("progress", onProgress);
  try {
    await current.createDir("/audio-input").catch(() => undefined);
    mounted = await current.mount("WORKERFS" as FFFSType, { blobs: [{ name: "source", data: file }] }, "/audio-input");
    if (!mounted) throw new Error("The audio engine cannot read local files. Re-prepare the video-engine assets.");
    scope.postMessage({ type: "progress", id, phase: "Reading audio information", progress: null });
    const info = await inspect(current, "/audio-input/source");
    checkGeneration(version);
    const selected = validate(settings, info);
    expectedDuration = selected.duration;
    const source = ["-ss", String(selected.start), "-t", String(selected.duration), "-i", "/audio-input/source", "-map", "0:a:0"];
    const mp3 = settings.format === "mp3";
    if (mp3 && !mp3Available) throw new Error("This audio engine build has no MP3 encoder. Choose OGG instead.");
    const target = mp3 ? "/converted.mp3" : "/converted.ogg";
    // LAME's VBR scale runs the other way (0 best, 9 smallest): Vorbis q5 ≈ V4, q8 ≈ V2.
    const codec = mp3 ? ["-c:a", "libmp3lame", "-q:a", String(Math.max(0, Math.min(9, Math.round((10 - settings.quality) * 0.8))))] : ["-c:a", "libvorbis", "-q:a", String(settings.quality)];
    const output = [...codec, "-ar", String(selected.sampleRate), "-ac", String(selected.channels), "-t", String(selected.duration), "-map_metadata", "-1", "-map_chapters", "-1", "-threads", "2", "-fs", String(AUDIO_LIMITS.output), "-y", target];
    const encode = async (input: string[], filters: string[]) => {
      logs = [];
      scope.postMessage({ type: "progress", id, phase: "Encoding OGG / Vorbis", progress: 0 });
      const code = await current.exec(["-hide_banner", "-protocol_whitelist", "file,pipe", "-filter_threads", "2", ...input, "-vn", "-sn", "-dn", ...(filters.length ? ["-af", filters.join(",")] : []), ...output], 30 * 60_000);
      checkGeneration(version);
      if (code !== 0) throw new Error(`Audio encoding stopped. ${logs.slice(-4).join(" ").slice(-600) || "Try a shorter source file."}`);
    };
    let leveled: LevelResult | undefined;
    const levelNotes: string[] = [];
    const matching = settings.level;
    if (matching.enabled) {
      scope.postMessage({ type: "progress", id, phase: "Measuring loudness", progress: null });
      const pcm = await decodePcm(current, [...source, "-af", "asetpts=PTS-STARTPTS"], selected.channels, selected.sampleRate);
      checkGeneration(version);
      const before = measure(pcm, selected.sampleRate);
      // Vorbis can push peaks a little higher than the samples it was given, and trims a little loudness with the
      // detail it drops. When the encoded result misses, level again with that much more room or that much more gain.
      let ceiling = matching.ceiling, aim = matching.target;
      for (let attempt = 0; ; attempt++) {
        scope.postMessage({ type: "progress", id, phase: "Matching volume", progress: null });
        const { channels: out, report } = level(pcm, selected.sampleRate, { ...matching, target: aim }, { ceilingDb: ceiling, before });
        checkGeneration(version);
        await current.writeFile("/level.raw", new Uint8Array(interleave(out).buffer));
        try { await encode(["-f", "f32le", "-ar", String(selected.sampleRate), "-ac", String(selected.channels), "-i", "/level.raw"], []); }
        finally { await current.deleteFile("/level.raw").catch(() => undefined); }
        scope.postMessage({ type: "progress", id, phase: "Checking the result", progress: 0.97 });
        const after = measure(await decodePcm(current, ["-i", target], selected.channels, selected.sampleRate), selected.sampleRate);
        checkGeneration(version);
        leveled = { measure: matching.measure, target: matching.target, ceiling: matching.ceiling, before, after, gain: report.gain, limited: report.limited };
        levelNotes.splice(0, levelNotes.length, ...report.warnings);
        if (before.truePeak === -Infinity) break;
        const over = after.truePeak - matching.ceiling;
        const reached = loudnessOf(report.after, matching.measure);
        const shift = loudnessOf(after, matching.measure) - reached;
        // Only chase the target when leveling reached it before encoding; otherwise peaks or the boost cap set the level.
        const chase = Math.abs(reached - aim) <= 0.15 && Math.abs(matching.target - loudnessOf(after, matching.measure)) > 0.2;
        if (over <= 0.01 && !chase) break;
        if (attempt === 2) {
          if (over > 0.01) levelNotes.push(`After encoding, peaks reach ${after.truePeak.toFixed(1)} dBTP, ${over.toFixed(1)} dB over the ceiling. A higher quality setting usually keeps them closer.`);
          break;
        }
        if (over > 0.01) ceiling -= over + 0.05;
        if (chase) aim = matching.target - shift;
      }
    } else {
      await encode(source, ["asetpts=PTS-STARTPTS", ...(settings.volume !== 1 ? [`volume=${settings.volume}`] : [])]);
    }
    const bytes = await current.readFile(target);
    if (typeof bytes === "string" || !bytes.byteLength) throw new Error("The audio encoder returned no output.");
    if (bytes.byteLength >= AUDIO_LIMITS.output * 0.98) throw new Error("The output reached the 128 MiB memory limit. Shorten the trim or lower quality, then convert again.");
    scope.postMessage({ type: "progress", id, phase: "Finalizing OGG", progress: 0.98 });
    const encoded = await inspect(current, target);
    if (encoded.codec !== (mp3 ? "mp3" : "vorbis") || Math.abs(encoded.duration - selected.duration) > Math.max(0.25, selected.duration * 0.002)) throw new Error("The result was incomplete or had an unexpected audio format. Try a shorter source file.");
    const warnings = [
      ...(info.tracks > 1 ? ["Only the first audio track was exported."] : []),
      ...(info.channels > 2 && settings.channels === 0 ? ["Surround channels preserved. Confirm channel mapping in your game engine before shipping."] : []),
      ...levelNotes,
      ...(settings.volume > 1 && !matching.enabled ? ["Boosted gain may clip peaks. Listen to the result before use."] : []),
    ];
    return { blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mp3 ? "audio/mpeg" : "audio/ogg; codecs=vorbis" }), name: `${file.name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 170) || "audio"}.${mp3 ? "mp3" : "ogg"}`, info: encoded, warnings, level: leveled };
  } finally {
    current.off("progress", onProgress);
    if (current.loaded) {
      if (mounted) await current.unmount("/audio-input").catch(() => undefined);
      for (const path of ["/converted.ogg", "/converted.mp3", "/audio-probe.json", "/level.raw"]) await current.deleteFile(path).catch(() => undefined);
    }
  }
}

/** Decodes any supported file to float samples, for formats the browser can't decode itself (AIFF in Chrome, for one). */
async function decodeFile(id: string, file: File, sampleRate: number, channels: number, version: number): Promise<Float32Array[]> {
  if (!file.size || file.size > AUDIO_LIMITS.input) throw new Error("Choose a non-empty audio file under 256 MiB.");
  const current = await load(id, version);
  let mounted = false;
  try {
    await current.createDir("/audio-input").catch(() => undefined);
    mounted = await current.mount("WORKERFS" as FFFSType, { blobs: [{ name: "source", data: file }] }, "/audio-input");
    if (!mounted) throw new Error("The audio engine cannot read local files.");
    scope.postMessage({ type: "progress", id, phase: "Decoding with the audio engine", progress: null });
    const decoded = await decodePcm(current, ["-i", "/audio-input/source", "-map", "0:a:0"], channels, sampleRate);
    checkGeneration(version);
    return decoded;
  } finally {
    if (current.loaded && mounted) await current.unmount("/audio-input").catch(() => undefined);
  }
}

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === "cancel") {
    generation++;
    engine?.terminate(); engine = null; encoderAvailable = false;
    scope.postMessage({ type: "cancelled" });
    return;
  }
  if (busy) { scope.postMessage({ type: "error", id: request.id, message: "An audio job is already running." }); return; }
  busy = true;
  const version = generation;
  const job = request.type === "decode"
    ? decodeFile(request.id, request.file, request.sampleRate, request.channels, version).then((channels) => { if (version === generation) scope.postMessage({ type: "decoded", id: request.id, channels, sampleRate: request.sampleRate }, channels.map((channel) => channel.buffer)); })
    : convert(request.id, request.file, request.settings, version).then((result) => { if (version === generation) scope.postMessage({ type: "result", id: request.id, result }); });
  void job.catch((error: unknown) => {
    if (version === generation) scope.postMessage({ type: "error", id: request.id, message: message(error) });
  }).finally(() => { busy = false; });
};
