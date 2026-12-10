/**
 * Animated sources for GIF to Sprite Sheet, read in the worker: GIF (decoded
 * here, so it works in every browser), animated WebP and APNG (the
 * browser's ImageDecoder) and short videos (mediabunny). Each gives full
 * frames, one at a time, on a reused canvas.
 */

import { decompressFrame, parseGIF } from "gifuct-js";
import { ALL_FORMATS, BlobSource, CanvasSink, HLS, Input } from "mediabunny";
import { makeCanvas } from "./canvas";
import { gifCompositor } from "./frames";
import { SPRITE_LIMITS, type SourceKind, type VideoOptions } from "./types";

type GifFrame = Parameters<typeof decompressFrame>[0];
type GifData = ReturnType<typeof parseGIF>;

/** A frame visitor; return false to stop early. */
export type FrameVisitor = (index: number, canvas: OffscreenCanvas, duration: number) => Promise<boolean | void> | boolean | void;

export interface FrameSource {
  kind: SourceKind;
  width: number;
  height: number;
  /** Frames the source has (for video, at the chosen rate and range). */
  count: number;
  /** Times the GIF or WebP asks to play, 0 for forever, null when it does not say. */
  loop: number | null;
  /** The GIF's background color, which some GIFs expect behind transparent pixels. */
  background: [number, number, number, number] | null;
  /** The video's full length in seconds. */
  videoDuration: number | null;
  warnings: string[];
  frames(visit: FrameVisitor, options?: { gifBackground?: boolean }): Promise<void>;
  close(): void;
}

/** What a file is, from its first bytes rather than its name. */
export async function sniff(file: File): Promise<SourceKind | "png" | "static-webp" | null> {
  const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const text = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
  if (text(0, 6) === "GIF87a" || text(0, 6) === "GIF89a") return "gif";
  if (text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    // VP8X chunk flags: bit 1 means animated.
    return text(12, 4) === "VP8X" && bytes[20] & 2 ? "webp" : "static-webp";
  }
  if (bytes[0] === 137 && text(1, 3) === "PNG") {
    const view = new DataView(bytes.buffer);
    for (let at = 8; at + 8 <= bytes.length;) {
      const length = view.getUint32(at), kind = text(at + 4, 4);
      if (kind === "acTL") return "apng";
      if (kind === "IDAT") break;
      at += length + 12;
    }
    return "png";
  }
  if (file.type.startsWith("video/") || /\.(mp4|m4v|webm|mov|mkv)$/i.test(file.name)) return "video";
  return null;
}

// ------------------------------------------------------------------ GIF

/** Bounds frame tables and decode work before the GIF parser allocates objects. */
function preflight(bytes: Uint8Array, width: number, height: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 13 + ((bytes[10] & 128) ? 3 * (1 << ((bytes[10] & 7) + 1)) : 0);
  let count = 0, pixels = 0;
  const blocks = () => {
    for (;;) {
      if (at >= bytes.length) throw new Error("This GIF ends inside a data block. Choose the complete original file.");
      const size = bytes[at++];
      if (!size) break;
      at += size;
      if (at > bytes.length) throw new Error("This GIF contains a truncated data block.");
    }
  };
  while (at < bytes.length) {
    const marker = bytes[at++];
    if (marker === 0x3b) return;
    if (marker === 0x21) {
      if (at >= bytes.length) break;
      at++;
      blocks();
    } else if (marker === 0x2c) {
      if (at + 9 > bytes.length) break;
      const left = view.getUint16(at, true), top = view.getUint16(at + 2, true);
      const frameWidth = view.getUint16(at + 4, true), frameHeight = view.getUint16(at + 6, true), flags = bytes[at + 8];
      if (!frameWidth || !frameHeight || left + frameWidth > width || top + frameHeight > height) throw new Error("This GIF contains an invalid frame rectangle.");
      pixels += frameWidth * frameHeight;
      if (++count > SPRITE_LIMITS.inputFrames) throw new Error(`This GIF has more than ${SPRITE_LIMITS.inputFrames} frames. Trim it before importing.`);
      if (pixels > SPRITE_LIMITS.decodePixels) throw new Error("This animation is too large to decode safely in the browser. Shorten or resize the GIF first.");
      at += 9 + ((flags & 128) ? 3 * (1 << ((flags & 7) + 1)) : 0);
      if (at >= bytes.length || bytes[at] < 2 || bytes[at] > 8) throw new Error("This GIF has an invalid LZW code size.");
      at++;
      blocks();
    } else {
      throw new Error("This GIF contains a damaged block. Re-export it as a standard GIF.");
    }
  }
  // Many encoders leave out the final trailer byte; every frame has been read by now.
  if (!count) throw new Error("This GIF contains no image frames.");
}

const gifDelay = (frame: GifFrame) => (frame.gce?.delay ? frame.gce.delay * 10 : 100);

function gifLoop(gif: GifData): number | null {
  for (const frame of gif.frames) {
    if (!("application" in frame)) continue;
    const app = frame.application as { id: string; blocks?: number[] };
    if ((app.id.startsWith("NETSCAPE") || app.id.startsWith("ANIMEXTS")) && (app.blocks?.length ?? 0) >= 3 && app.blocks![0] === 1) return app.blocks![1] | (app.blocks![2] << 8);
  }
  return null;
}

async function openGif(file: File): Promise<FrameSource> {
  if (file.size > SPRITE_LIMITS.gifBytes) throw new Error("Choose a GIF up to 32 MB.");
  const buffer = await file.arrayBuffer(), bytes = new Uint8Array(buffer);
  if (bytes.length < 13) throw new Error("This GIF is incomplete.");
  const view = new DataView(buffer), width = view.getUint16(6, true), height = view.getUint16(8, true);
  if (!width || !height || width * height > SPRITE_LIMITS.gifPixels || width > SPRITE_LIMITS.canvasSide || height > SPRITE_LIMITS.canvasSide) throw new Error("Use a GIF up to 4 megapixels and 8192 pixels on either side.");
  preflight(bytes, width, height);
  const gif = parseGIF(buffer);
  const frames = gif.frames.filter((frame): frame is GifFrame => "image" in frame);
  if (!frames.length) throw new Error("This GIF contains no image frames.");
  const colors = gif.gct?.[gif.lsd.backgroundColorIndex];
  const warnings: string[] = [];
  if (frames.some((frame) => !frame.gce?.delay)) warnings.push("Some frames have no delay set; they play for 100 ms, as browsers show them.");
  return {
    kind: "gif", width, height, count: frames.length, loop: gifLoop(gif), videoDuration: null, warnings,
    background: colors ? [colors[0], colors[1], colors[2], 255] : null,
    async frames(visit, options = {}) {
      const compose = gifCompositor(width, height, options.gifBackground && colors ? [colors[0], colors[1], colors[2], 255] : null);
      const [canvas, context] = makeCanvas(width, height);
      const image = new ImageData(width, height);
      for (let index = 0; index < frames.length; index++) {
        const frame = decompressFrame(frames[index], gif.gct, true);
        const pixels = compose.draw({ left: frame.dims.left, top: frame.dims.top, width: frame.dims.width, height: frame.dims.height, disposal: frame.disposalType || 0, patch: frame.patch });
        image.data.set(pixels);
        context.putImageData(image, 0, 0);
        if ((await visit(index, canvas, gifDelay(frames[index]))) === false) break;
      }
    },
    close() {},
  };
}

// --------------------------------------------------------- WebP and APNG

interface DecodedFrame { image: VideoFrame }
interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; repetitionCount: number } | null };
  completed: Promise<void>;
  decode(options: { frameIndex: number }): Promise<DecodedFrame>;
  close(): void;
}

async function openAnimatedImage(file: File, kind: "webp" | "apng"): Promise<FrameSource> {
  const Decoder = (globalThis as unknown as { ImageDecoder?: new (init: { data: ArrayBuffer; type: string }) => ImageDecoderLike }).ImageDecoder;
  if (!Decoder) throw new Error(`This browser cannot read animated ${kind === "webp" ? "WebP" : "PNG"} files. Use Chrome or Edge, or convert the animation to GIF first.`);
  if (file.size > SPRITE_LIMITS.gifBytes) throw new Error("Choose an animation up to 32 MB.");
  const decoder = new Decoder({ data: await file.arrayBuffer(), type: kind === "webp" ? "image/webp" : "image/png" });
  try {
    await decoder.completed;
    await decoder.tracks.ready;
  } catch { decoder.close(); throw new Error("This animation could not be read. It may be damaged."); }
  const track = decoder.tracks.selectedTrack;
  const count = Math.min(track?.frameCount ?? 0, SPRITE_LIMITS.inputFrames);
  if (!count) { decoder.close(); throw new Error("This file has no frames to read."); }
  const first = await decoder.decode({ frameIndex: 0 });
  const width = first.image.displayWidth, height = first.image.displayHeight;
  first.image.close();
  if (width * height > SPRITE_LIMITS.gifPixels || width > SPRITE_LIMITS.canvasSide || height > SPRITE_LIMITS.canvasSide) { decoder.close(); throw new Error("Use an animation up to 4 megapixels."); }
  const repetitions = track?.repetitionCount ?? 0;
  return {
    kind, width, height, count, background: null, videoDuration: null, warnings: [],
    loop: repetitions === Infinity ? 0 : Math.round(repetitions) + 1,
    async frames(visit) {
      const [canvas, context] = makeCanvas(width, height);
      for (let index = 0; index < count; index++) {
        const { image } = await decoder.decode({ frameIndex: index });
        context.clearRect(0, 0, width, height);
        context.drawImage(image as unknown as CanvasImageSource, 0, 0);
        const duration = image.duration ? image.duration / 1000 : 100;
        image.close();
        if ((await visit(index, canvas, duration)) === false) break;
      }
    },
    close() { decoder.close(); },
  };
}

// ----------------------------------------------------------------- video

async function openVideo(file: File, options: VideoOptions): Promise<FrameSource> {
  const input = new Input({ formats: ALL_FORMATS.filter((format) => format !== HLS), source: new BlobSource(file, { maxCacheSize: 8 * 1024 ** 2 }) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("This file has no video track.");
    if (!(await track.canDecode())) throw new Error("This browser cannot decode this video. Try an MP4 (H.264) or WebM file.");
    const duration = await input.computeDuration();
    const scale = Math.min(1, options.size / Math.max(track.displayWidth, track.displayHeight));
    const width = Math.max(1, Math.round(track.displayWidth * scale)), height = Math.max(1, Math.round(track.displayHeight * scale));
    const first = await track.getFirstTimestamp();
    const start = Math.max(first, Math.min(options.start, duration));
    const end = Math.min(duration, options.end > start ? options.end : start + 4);
    const step = 1 / options.fps;
    const count = Math.max(1, Math.min(SPRITE_LIMITS.gifFrames, Math.floor((end - start) / step + 1e-6)));
    const warnings = Math.floor((end - start) / step + 1e-6) > SPRITE_LIMITS.gifFrames ? [`Only the first ${SPRITE_LIMITS.gifFrames} frames are used; shorten the range or lower the frame rate for the rest.`] : [];
    return {
      kind: "video", width, height, count, loop: null, background: null, videoDuration: duration, warnings,
      async frames(visit) {
        const sink = new CanvasSink(track, { width, height, fit: "fill", alpha: true, poolSize: 2 });
        const [canvas, context] = makeCanvas(width, height);
        const times = Array.from({ length: count }, (_, i) => start + i * step);
        let index = 0;
        for await (const wrapped of sink.canvasesAtTimestamps(times)) {
          context.clearRect(0, 0, width, height);
          if (wrapped) context.drawImage(wrapped.canvas as OffscreenCanvas, 0, 0);
          if ((await visit(index++, canvas, step * 1000)) === false) break;
        }
      },
      close() { input.dispose(); },
    };
  } catch (error) {
    input.dispose();
    throw error instanceof Error && error.message ? error : new Error("This video could not be read.");
  }
}

/** Opens any supported animation or video. */
export async function openSource(file: File, video: VideoOptions): Promise<FrameSource> {
  const kind = await sniff(file);
  if (kind === "gif") return openGif(file);
  if (kind === "webp" || kind === "apng") return openAnimatedImage(file, kind);
  if (kind === "video") return openVideo(file, video);
  if (kind === "png" || kind === "static-webp") throw new Error("This image has a single frame. To cut a sheet into frames, use the Sprite Sheet Splitter.");
  throw new Error("Choose a GIF, an animated WebP or PNG, or a short MP4, WebM or MOV video.");
}
