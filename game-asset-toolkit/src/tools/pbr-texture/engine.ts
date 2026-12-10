import type { MaterialSettings } from "./material";
import type { ExportFile, MaterialReply, MaterialRequest, PreviewMaps } from "./material.worker";

export type { ExportFile, PreviewMaps };
export type Loaded = Extract<MaterialReply, { type: "loaded" }>;

type Ask = { type: "load"; file: File } | { type: "preview"; settings: MaterialSettings } | { type: "export"; settings: MaterialSettings; height16: boolean };

/**
 * One worker holds the photo: a preview-size copy that keeps every stage, so
 * slider changes recompute only what they touch, and the full-size pixels
 * for export. Requests run in order. Cancelling an export ends the worker;
 * the photo is loaded again into a fresh one.
 */
export class MaterialEngine {
  private worker: Worker | null = null;
  private next = 0;
  private waiting = new Map<number, { resolve: (reply: MaterialReply) => void; reject: (error: Error) => void; progress?: (value: number, label: string) => void }>();
  private file: File | null = null;

  load(file: File): Promise<Loaded> {
    this.file = file;
    return this.ask({ type: "load", file }) as Promise<Loaded>;
  }

  async preview(settings: MaterialSettings): Promise<PreviewMaps> {
    const reply = await this.ask({ type: "preview", settings });
    if (reply.type !== "preview") throw new Error("Unexpected reply.");
    return reply.maps;
  }

  async export(settings: MaterialSettings, height16: boolean, progress: (value: number, label: string) => void): Promise<{ files: ExportFile[]; lighterRaised: boolean }> {
    const reply = await this.ask({ type: "export", settings, height16 }, progress);
    if (reply.type !== "exported") throw new Error("Unexpected reply.");
    return { files: reply.files, lighterRaised: reply.lighterRaised };
  }

  /** Stops whatever is running and reloads the photo, so previews keep working. */
  async cancel(): Promise<void> {
    this.stop("Cancelled");
    if (this.file) await this.load(this.file).catch(() => undefined);
  }

  dispose() { this.file = null; this.stop("Stopped"); }

  /** Ends the worker. Waiting requests reject with an AbortError, or a plain error when the worker crashed. */
  private stop(reason: string, crashed = false) {
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.waiting.values()) reject(crashed ? new Error(reason) : new DOMException(reason, "AbortError"));
    this.waiting.clear();
  }

  private ask(request: Ask, progress?: (value: number, label: string) => void): Promise<MaterialReply> {
    const worker = this.worker ??= this.start();
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, progress });
      worker.postMessage({ ...request, id } satisfies MaterialRequest);
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL("./material.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<MaterialReply>) => {
      const entry = this.waiting.get(data.id);
      if (!entry) return;
      if (data.type === "progress") { entry.progress?.(data.value, data.label); return; }
      this.waiting.delete(data.id);
      if (data.type === "error") entry.reject(new Error(data.message));
      else entry.resolve(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.stop("The material worker stopped. Try a smaller photo.", true);
    };
    return worker;
  }
}
