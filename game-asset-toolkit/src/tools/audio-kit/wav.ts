/**
 * PCM WAV writer. Optional loop points go in a standard "smpl" chunk, which
 * Godot's importer reads when its loop mode is "Detect From WAV".
 * Pure, so the tests run it in Node.
 */

export interface WavOptions {
  /** One Float32Array per channel, samples in -1..1. All the same length. */
  channels: readonly Float32Array[];
  sampleRate: number;
  bitDepth: 8 | 16;
  /** Loop start and end in sample frames; the end is exclusive. */
  loop?: { start: number; end: number };
}

const ascii = (view: DataView, at: number, text: string) => { for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index)); };

export function encodeWav({ channels, sampleRate, bitDepth, loop }: WavOptions): Uint8Array {
  if (!channels.length) throw new Error("There is no audio to write.");
  const frames = channels[0].length;
  if (channels.some((channel) => channel.length !== frames)) throw new Error("Every channel needs the same number of samples.");
  if (!Number.isInteger(sampleRate) || sampleRate < 1000 || sampleRate > 384000) throw new Error("The sample rate is outside the WAV range.");
  if (loop && (!Number.isInteger(loop.start) || !Number.isInteger(loop.end) || loop.start < 0 || loop.end > frames || loop.end - loop.start < 2)) throw new Error("The loop points are outside the audio.");

  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels.length * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const smplBytes = loop ? 36 + 24 : 0;
  const total = 12 + (8 + 16) + (loop ? 8 + smplBytes : 0) + 8 + dataBytes + (dataBytes & 1);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  ascii(view, 0, "RIFF"); view.setUint32(4, total - 8, true); ascii(view, 8, "WAVE");
  ascii(view, 12, "fmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  let at = 36;

  if (loop) {
    ascii(view, at, "smpl"); view.setUint32(at + 4, smplBytes, true);
    const body = at + 8;
    view.setUint32(body + 8, Math.round(1e9 / sampleRate), true); // sample period in ns
    view.setUint32(body + 12, 60, true); // MIDI unity note
    view.setUint32(body + 28, 1, true); // one loop
    view.setUint32(body + 36 + 4, 0, true); // forward loop
    view.setUint32(body + 36 + 8, loop.start, true);
    view.setUint32(body + 36 + 12, loop.end - 1, true); // the spec's end frame is inclusive
    at = body + smplBytes;
  }

  ascii(view, at, "data"); view.setUint32(at + 4, dataBytes, true);
  at += 8;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const sample = Math.max(-1, Math.min(1, channel[frame] || 0));
      if (bitDepth === 16) { view.setInt16(at, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true); at += 2; }
      else { out[at++] = Math.round((sample + 1) * 127.5); }
    }
  }
  return out;
}
