import { sniffSampleRate } from "@/tools/audio-trimmer/edit";
import type { LevelSettings, Loudness } from "../loudness";
import type { AnalyzeReply, AnalyzeRequest, Preview } from "./analyze.worker";

export type { Preview };

type Ask = { type: "measure"; key: string; channels: Float32Array[]; sampleRate: number } | { type: "plan"; key: string; settings: LevelSettings };

/**
 * Measures files as they are added, so the queue shows how loud each one is
 * before anything is converted. The browser decodes (no engine download) and
 * a worker measures. Formats this browser cannot decode return null and are
 * measured during conversion instead. For short sounds the worker keeps the
 * samples, so `plan` can dry-run leveling and preview its real result.
 */
export class LoudnessMeter {
  private worker: Worker | null = null;
  private next = 0;
  private waiting = new Map<number, (reply: AnalyzeReply) => void>();

  async measure(file: File, key: string): Promise<Loudness | null> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffSampleRate(bytes.subarray(0, 65536));
    const rate = sniffed && sniffed >= 8000 && sniffed <= 192000 ? sniffed : 48000;
    let buffer: AudioBuffer;
    try { buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer); }
    catch { return null; }
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index).slice());
    return (await this.ask({ type: "measure", key, channels, sampleRate: buffer.sampleRate }, channels.map((channel) => channel.buffer))).loudness ?? null;
  }

  async plan(key: string, settings: LevelSettings): Promise<Preview | null> {
    return (await this.ask({ type: "plan", key, settings })).preview ?? null;
  }

  forget(key: string) { this.worker?.postMessage({ type: "forget", key } satisfies AnalyzeRequest); }

  private ask(request: Ask, transfer: Transferable[] = []): Promise<AnalyzeReply> {
    const worker = this.worker ??= this.start();
    const id = ++this.next;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      worker.postMessage({ ...request, id } satisfies AnalyzeRequest, transfer);
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL("./analyze.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<AnalyzeReply>) => { this.waiting.get(data.id)?.(data); this.waiting.delete(data.id); };
    worker.onerror = (event) => {
      event.preventDefault();
      this.settle("The loudness meter stopped.");
      this.worker = null;
      worker.terminate();
    };
    return worker;
  }

  private settle(error: string) {
    for (const [id, resolve] of this.waiting) resolve({ id, error });
    this.waiting.clear();
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.settle("Stopped.");
  }
}
