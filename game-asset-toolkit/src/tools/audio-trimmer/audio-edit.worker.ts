import { serveJob } from "../game-kit/job";
import { encodeWav } from "../audio-kit/wav";
import { renderEdit, type EditRequest, type EditResult } from "./edit";

serveJob<EditRequest, EditResult>(async ({ channels, sampleRate, edit, embedLoop }, progress) => {
  progress(0.1, "Applying edits");
  const rendered = renderEdit(channels, sampleRate, edit);
  progress(0.6, "Writing WAV");
  const bytes = encodeWav({ channels: rendered.channels, sampleRate, bitDepth: 16, loop: embedLoop && rendered.loop ? rendered.loop : undefined });
  progress(1, "Done");
  return {
    result: {
      wav: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/wav" }),
      frames: rendered.channels[0].length,
      channelCount: rendered.channels.length,
      peakDb: rendered.peakDb,
      loop: !!rendered.loop,
      warnings: rendered.warnings,
    },
  };
}, "The audio could not be processed. Try a shorter selection.");
