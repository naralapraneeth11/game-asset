"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobProgress, JobReply } from "./job";

const idle: JobProgress = { value: 0, label: "" };

/**
 * Runs one job at a time in a fresh worker. `run` resolves with the result,
 * or with null when the job failed (see `error`) or was cancelled or
 * superseded. Workers are terminated after every job and on unmount.
 *
 * Pass a factory that calls `new Worker(new URL("./x.worker.ts", import.meta.url))`
 * so the bundler can see the worker file.
 */
export function useWorkerJob<Request, Result>(createWorker: () => Worker, fallback = "Processing stopped. Try a smaller file or reload the page.") {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<JobProgress>(idle);
  const [error, setError] = useState("");
  const worker = useRef<Worker | null>(null);
  const settle = useRef<((result: Result | null) => void) | null>(null);
  const generation = useRef(0);
  const factory = useRef(createWorker);
  factory.current = createWorker;

  const stop = useCallback(() => {
    generation.current++;
    worker.current?.terminate();
    worker.current = null;
    settle.current?.(null);
    settle.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const cancel = useCallback(() => { stop(); setBusy(false); setProgress(idle); }, [stop]);

  const run = useCallback((request: Request, label = "Starting", transfer: Transferable[] = []) => {
    stop();
    const id = generation.current;
    setBusy(true); setError(""); setProgress({ value: 0, label });
    return new Promise<Result | null>((resolve) => {
      settle.current = resolve;
      const finish = (result: Result | null, message = "") => {
        if (generation.current !== id) return;
        worker.current?.terminate(); worker.current = null; settle.current = null;
        setBusy(false); setProgress(idle);
        if (message) setError(message);
        resolve(result);
      };
      let next: Worker;
      try { next = factory.current(); }
      catch { finish(null, "Your browser could not start a background worker. Use a current version of Chrome, Edge, Firefox or Safari."); return; }
      worker.current = next;
      next.onmessage = (event: MessageEvent<JobReply<Result>>) => {
        if (generation.current !== id) return;
        const reply = event.data;
        if (reply.kind === "progress") setProgress(reply.progress);
        else if (reply.kind === "result") finish(reply.result);
        else finish(null, reply.message);
      };
      next.onerror = (event) => { event.preventDefault(); finish(null, fallback); };
      next.onmessageerror = () => finish(null, "The browser could not read the worker's reply. Reload the page and try again.");
      try { next.postMessage(request, transfer); }
      catch { finish(null, "The file could not be sent to the background worker."); }
    });
  }, [stop, fallback]);

  return { run, cancel, busy, progress, error, setError };
}
