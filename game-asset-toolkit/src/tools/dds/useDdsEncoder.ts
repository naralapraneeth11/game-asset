"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobProgress, JobReply } from "../game-kit/job";
import type { Kind } from "../ktx2/ktx2";
import { ddsName, measuredChannels, planStrips, type DdsSettings, type Resolved } from "./dds";
import type { DdsRequest, DdsResult, Prepared } from "./dds.worker";

export interface EncodedTexture {
  /** Position in the list of files that was converted. */
  index: number;
  name: string;
  kind: Kind;
  resolved: Resolved;
  legacy: boolean;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  mips: number;
  alpha: boolean;
  before: number;
  bytes: Uint8Array;
  psnr: number;
  seconds: number;
}

class Cancelled extends Error {}

interface Task { request: DdsRequest; transfer: Transferable[]; resolve: (result: DdsResult) => void; reject: (error: Error) => void }

/**
 * A few workers sharing a queue. Block compression is the slow part and
 * every 4-pixel row of blocks is independent, so strips of one texture run
 * side by side and join into exactly what one pass would write.
 */
class Pool {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: Task[] = [];
  private stopped = false;
  private readonly factory: () => Worker;
  private readonly size: number;

  constructor(factory: () => Worker, size: number) { this.factory = factory; this.size = size; }

  run(request: DdsRequest, transfer: Transferable[] = []): Promise<DdsResult> {
    if (this.stopped) return Promise.reject(new Cancelled());
    return new Promise((resolve, reject) => { this.queue.push({ request, transfer, resolve, reject }); this.pump(); });
  }

  private pump() {
    while (!this.stopped && this.queue.length && (this.idle.length || this.workers.length < this.size)) {
      let worker = this.idle.pop();
      if (!worker) { worker = this.factory(); this.workers.push(worker); }
      const task = this.queue.shift()!, current = worker;
      const done = () => { current.onmessage = null; current.onerror = null; this.idle.push(current); this.pump(); };
      current.onmessage = (event: MessageEvent<JobReply<DdsResult>>) => {
        const reply = event.data;
        if (reply.kind === "progress") return;
        if (reply.kind === "result") task.resolve(reply.result);
        else task.reject(new Error(reply.message));
        done();
      };
      current.onerror = (event) => {
        event.preventDefault();
        // A worker that crashed (usually out of memory) is replaced, not reused.
        current.terminate();
        this.workers.splice(this.workers.indexOf(current), 1);
        task.reject(new Error("The converter ran out of memory. Try a smaller size or fewer files."));
        this.pump();
      };
      current.postMessage(task.request, task.transfer);
    }
  }

  terminate() {
    this.stopped = true;
    for (const worker of this.workers) worker.terminate();
    for (const task of this.queue.splice(0)) task.reject(new Cancelled());
  }
}

const poolSize = () => Math.max(2, Math.min(8, (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4));

async function encodeOne(pool: Pool, file: File, index: number, kind: Kind, settings: DdsSettings, report: (share: number, label: string) => void): Promise<EncodedTexture> {
  const started = performance.now();
  report(0, `Reading ${file.name}`);
  const { prepared } = await pool.run({ mode: "prepare", file, kind, settings }) as { prepared: Prepared };
  const { width, height, levels, resolved } = prepared;
  const strips = planStrips(width, height, levels.length);
  const total = strips.reduce((sum, strip) => sum + Math.max(1, width >> strip.level) * strip.height, 0);
  let done = 0;
  report(0.08, `Compressing ${file.name} as ${resolved.format.toUpperCase()}`);
  const blocks = await Promise.all(strips.map(async (strip) => {
    const w = Math.max(1, width >> strip.level);
    const rgba = levels[strip.level].slice(strip.y * w * 4, (strip.y + strip.height) * w * 4);
    const { blocks: out } = await pool.run({ mode: "encode", rgba, width: w, height: strip.height, format: resolved.format, quality: settings.quality, perceptual: resolved.perceptual }, [rgba.buffer]) as { blocks: Uint8Array };
    done += w * strip.height;
    report(0.08 + 0.85 * (done / total), `Compressing ${file.name} as ${resolved.format.toUpperCase()}`);
    return out;
  }));
  const bytes = new Uint8Array(prepared.header.length + blocks.reduce((sum, part) => sum + part.length, 0));
  bytes.set(prepared.header);
  let at = prepared.header.length;
  for (const part of blocks) { bytes.set(part, at); at += part.length; }
  report(0.95, `Checking ${file.name}`);
  const channels = measuredChannels(resolved.format, prepared.alpha);
  const { psnr } = await pool.run({ mode: "verify", dds: bytes.slice(), source: levels[0], channels }, [levels[0].buffer]) as { psnr: number };
  return {
    index, name: ddsName(file.name), kind, resolved, legacy: settings.legacy, width, height, sourceWidth: prepared.sourceWidth, sourceHeight: prepared.sourceHeight,
    mips: levels.length, alpha: prepared.alpha, before: file.size, bytes, psnr, seconds: (performance.now() - started) / 1000,
  };
}

const idle: JobProgress = { value: 0, label: "" };

/** Converts images to DDS with a pool of workers. Same shape as useWorkerJob. */
export function useDdsEncoder(createWorker: () => Worker) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<JobProgress>(idle);
  const [error, setError] = useState("");
  const pool = useRef<Pool | null>(null);
  const factory = useRef(createWorker);
  factory.current = createWorker;

  const stop = useCallback(() => { pool.current?.terminate(); pool.current = null; }, []);
  useEffect(() => stop, [stop]);
  const cancel = useCallback(() => { stop(); setBusy(false); setProgress(idle); }, [stop]);

  const run = useCallback(async (files: File[], kinds: Kind[], settings: DdsSettings) => {
    stop();
    const current = new Pool(() => factory.current(), poolSize());
    pool.current = current;
    setBusy(true); setError(""); setProgress({ value: 0, label: "Starting" });
    const textures: EncodedTexture[] = [], failed: { name: string; message: string }[] = [];
    try {
      for (const [index, file] of files.entries()) {
        try {
          textures.push(await encodeOne(current, file, index, kinds[index], settings, (share, label) => {
            if (pool.current === current) setProgress({ value: (index + share) / files.length, label: files.length > 1 ? `${label} (${index + 1} of ${files.length})` : label });
          }));
        } catch (caught) {
          if (caught instanceof Cancelled || pool.current !== current) return null;
          failed.push({ name: file.name, message: caught instanceof Error && caught.message ? caught.message : "This image couldn’t be converted." });
        }
      }
      if (pool.current !== current) return null;
      if (!textures.length) { setError(failed.length === 1 ? `${failed[0].name}: ${failed[0].message}` : "None of the images could be converted."); return null; }
      return { textures, failed };
    } finally {
      if (pool.current === current) { current.terminate(); pool.current = null; setBusy(false); setProgress(idle); }
    }
  }, [stop]);

  return { run, busy, progress, error, cancel };
}
