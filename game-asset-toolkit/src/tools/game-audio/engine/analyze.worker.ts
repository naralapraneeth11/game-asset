import { level, loudnessOf, measure, type LevelSettings, type Loudness } from "../loudness";

/** What leveling will really do to a sound, from a dry run on its samples. */
export interface Preview { gain: number; limited: number; reached: number }

export type AnalyzeRequest =
  | { type: "measure"; id: number; key: string; channels: Float32Array[]; sampleRate: number }
  | { type: "plan"; id: number; key: string; settings: LevelSettings }
  | { type: "forget"; key: string };
export type AnalyzeReply = { id: number; loudness?: Loudness; preview?: Preview | null; error?: string };

const scope = self as unknown as { postMessage: (message: AnalyzeReply) => void; onmessage: ((event: MessageEvent<AnalyzeRequest>) => void) | null };

// Short sounds keep their samples here so a settings change can preview the real result. Longer ones fall back to the estimate.
const KEEP_SECONDS = 10, KEEP_BYTES = 64 * 1024 ** 2;
const kept = new Map<string, { channels: Float32Array[]; sampleRate: number; loudness: Loudness; bytes: number }>();
let total = 0;

function forget(key: string) {
  const entry = kept.get(key);
  if (entry) { total -= entry.bytes; kept.delete(key); }
}

scope.onmessage = ({ data }) => {
  if (data.type === "forget") { forget(data.key); return; }
  try {
    if (data.type === "measure") {
      const loudness = measure(data.channels, data.sampleRate);
      if (loudness.duration <= KEEP_SECONDS) {
        forget(data.key);
        const bytes = data.channels.reduce((sum, channel) => sum + channel.byteLength, 0);
        kept.set(data.key, { channels: data.channels, sampleRate: data.sampleRate, loudness, bytes });
        total += bytes;
        for (const key of kept.keys()) { if (total <= KEEP_BYTES) break; forget(key); }
      }
      scope.postMessage({ id: data.id, loudness });
      return;
    }
    const entry = kept.get(data.key);
    if (!entry) { scope.postMessage({ id: data.id, preview: null }); return; }
    const { report } = level(entry.channels, entry.sampleRate, data.settings, { before: entry.loudness });
    scope.postMessage({ id: data.id, preview: { gain: report.gain, limited: report.limited, reached: loudnessOf(report.after, data.settings.measure) } });
  } catch (error) { scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) }); }
};
