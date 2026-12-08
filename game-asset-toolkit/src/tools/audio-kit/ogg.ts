"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AudioWorkerClient } from "@/tools/game-audio/engine/client";
import { DEFAULT_SETTINGS } from "@/tools/game-audio/types";

/**
 * OGG Vorbis export through the same local FFmpeg engine as the WAV to OGG
 * tool. The engine loads on the first export and stays ready for the next.
 */
export function useOggEncoder() {
  const client = useRef<AudioWorkerClient | null>(null);
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => () => { client.current?.cancel(); client.current = null; }, []);

  const encode = useCallback(async (wav: Blob, name: string, quality = 5): Promise<Blob> => {
    const engine = client.current ??= new AudioWorkerClient();
    setBusy(true);
    setPhase("Loading the local audio engine (first time only)");
    try {
      const file = new File([wav], name.replace(/\.[^.]+$/, "") + ".wav", { type: "audio/wav" });
      const result = await engine.convert(file, { ...DEFAULT_SETTINGS, quality }, (next) => setPhase(next));
      return result.blob;
    } finally { setBusy(false); setPhase(""); }
  }, []);

  const cancel = useCallback(() => { client.current?.cancel(); client.current = null; setBusy(false); setPhase(""); }, []);

  return { encode, cancel, busy, phase };
}
