/**
 * Grayscale PNG writer, 8 or 16 bits per pixel. Canvas can only write 8-bit
 * RGBA, which bands a height map used for displacement; 16 bits gives 65 536
 * levels. Each row uses the Sub filter. Pure, so the tests run it in Node.
 */

import { zlibSync } from "fflate";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Values 0–1, one per pixel, row by row. */
export function encodeGrayPng(values: Float32Array, width: number, height: number, depth: 8 | 16): Uint8Array {
  if (values.length !== width * height) throw new Error("The pixel count doesn't match the size.");
  const bytesPerPixel = depth / 8, stride = width * bytesPerPixel;
  const raw = new Uint8Array((stride + 1) * height);
  const max = depth === 16 ? 65535 : 255;
  const row = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = Math.round(Math.max(0, Math.min(1, values[y * width + x])) * max);
      if (depth === 16) { row[x * 2] = value >> 8; row[x * 2 + 1] = value & 255; } else row[x] = value;
    }
    const at = y * (stride + 1);
    raw[at] = 1; // Sub: each byte minus the same byte of the pixel to its left.
    for (let i = 0; i < stride; i++) raw[at + 1 + i] = (row[i] - (i >= bytesPerPixel ? row[i - bytesPerPixel] : 0)) & 255;
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  header[8] = depth; header[9] = 0; header[10] = 0; header[11] = 0; header[12] = 0;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", header), chunk("IDAT", zlibSync(raw, { level: 6 })), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
