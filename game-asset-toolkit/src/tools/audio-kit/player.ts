"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface PlayOptions {
  /** Start position in seconds. */
  offset?: number;
  /** Seconds to play; ignored when looping. */
  duration?: number;
  loop?: { start: number; end: number };
}

/**
 * Plays Float32Array channels through Web Audio. The AudioContext is created
 * on the first play, inside the click that started it, so browsers allow
 * sound without any autoplay prompt.
 */
export function useAudioPlayer() {
  const context = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const clock = useRef({ startedAt: 0, offset: 0, loop: null as PlayOptions["loop"] | null, duration: 0 });
  const [playing, setPlaying] = useState(false);

  const stop = useCallback(() => {
    const node = source.current;
    source.current = null;
    if (node) { node.onended = null; try { node.stop(); } catch { /* already stopped */ } node.disconnect(); }
    setPlaying(false);
  }, []);

  useEffect(() => () => { stop(); void context.current?.close(); context.current = null; }, [stop]);

  /** Plays raw channels, or an already decoded AudioBuffer without copying it. */
  const play = useCallback((input: readonly Float32Array[] | AudioBuffer, sampleRate: number, options: PlayOptions = {}) => {
    stop();
    const ctx = context.current ??= new AudioContext();
    void ctx.resume();
    let buffer: AudioBuffer;
    if (input instanceof AudioBuffer) buffer = input;
    else {
      if (!input.length || !input[0].length) return;
      buffer = ctx.createBuffer(input.length, input[0].length, sampleRate);
      input.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
    }
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    if (options.loop) { node.loop = true; node.loopStart = options.loop.start; node.loopEnd = options.loop.end; }
    node.connect(ctx.destination);
    node.onended = () => { if (source.current === node) { source.current = null; setPlaying(false); } };
    const offset = options.offset ?? 0;
    node.start(0, offset, options.loop ? undefined : options.duration);
    source.current = node;
    clock.current = { startedAt: ctx.currentTime, offset, loop: options.loop ?? null, duration: options.duration ?? buffer.duration - offset };
    setPlaying(true);
  }, [stop]);

  /** Seconds into the buffer that is playing now, or null when stopped. */
  const position = useCallback(() => {
    const ctx = context.current;
    if (!ctx || !source.current) return null;
    const { startedAt, offset, loop } = clock.current;
    const elapsed = ctx.currentTime - startedAt;
    if (loop && offset + elapsed > loop.end) {
      const length = loop.end - loop.start;
      return loop.start + ((offset + elapsed - loop.end) % length);
    }
    return offset + elapsed;
  }, []);

  return { play, stop, playing, position };
}
