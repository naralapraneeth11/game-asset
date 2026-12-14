/**
 * Reads the flattened image Photoshop saves at the end of every PSD and PSB,
 * which is what Unity imports. Layers are not composited here: the merged
 * copy already is, as long as the file was saved with Maximize Compatibility.
 */

export interface PsdImage {
  width: number;
  height: number;
  /** Straight RGBA, 8 bits per channel. */
  data: Uint8ClampedArray;
  /** False when Photoshop says the merged image is only a placeholder. */
  merged: boolean;
}

export class PsdError extends Error {}

const MAX_SIDE = 30000;
const MAX_PIXELS = 1 << 28;

/** Decodes one PackBits row into `out` at `at`, returning the bytes read. */
function packBits(source: Uint8Array, start: number, end: number, out: Uint8Array, at: number, length: number): void {
  let read = start, written = 0;
  while (written < length) {
    if (read >= end) throw new PsdError("The PSD image data is damaged.");
    const header = source[read++];
    if (header < 128) {
      const count = header + 1;
      if (read + count > end || written + count > length) throw new PsdError("The PSD image data is damaged.");
      out.set(source.subarray(read, read + count), at + written);
      read += count; written += count;
    } else if (header > 128) {
      const count = 257 - header;
      if (read >= end || written + count > length) throw new PsdError("The PSD image data is damaged.");
      out.fill(source[read++], at + written, at + written + count);
      written += count;
    }
  }
}

/** Keys whose length is 64-bit in a PSB. */
const LONG_KEYS = new Set(["LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD"]);

/**
 * The layer count, negative when the merged image's first extra channel is
 * its transparency (and so matted against white) rather than a saved alpha
 * channel. 16- and 32-bit documents keep their layers in an Lr16/Lr32 block.
 */
function layerCount(view: DataView, start: number, end: number, big: boolean): number {
  const width = big ? 8 : 4;
  const length = (at: number, long: boolean) => long ? Number(view.getBigUint64(at)) : view.getUint32(at);
  if (start + width + 2 > end) return 0;
  const infoLength = length(start, big);
  let count = infoLength >= 2 ? view.getInt16(start + width) : 0;
  let at = start + width + infoLength;
  if (at + 4 > end) return count;
  at += 4 + view.getUint32(at);
  while (count === 0 && at + 12 <= end) {
    const signature = view.getUint32(at);
    if (signature !== 0x3842494d && signature !== 0x38423634) break;
    const key = String.fromCharCode(view.getUint8(at + 4), view.getUint8(at + 5), view.getUint8(at + 6), view.getUint8(at + 7));
    const long = big && LONG_KEYS.has(key);
    const size = length(at + 8, long);
    const data = at + 8 + (long ? 8 : 4);
    if ((key === "Lr16" || key === "Lr32") && size >= 2 && data + 2 <= end) count = view.getInt16(data);
    at = data + size;
  }
  return count;
}

export function isPsd(bytes: Uint8Array): boolean {
  return bytes.length >= 26 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53;
}

export function decodePsd(bytes: Uint8Array): PsdImage {
  if (!isPsd(bytes)) throw new PsdError("This is not a Photoshop file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4);
  if (version !== 1 && version !== 2) throw new PsdError("This Photoshop file version is not supported.");
  const big = version === 2;
  const channels = view.getUint16(12), height = view.getUint32(14), width = view.getUint32(18);
  const depth = view.getUint16(22), mode = view.getUint16(24);
  if (!channels || channels > 56 || !width || !height) throw new PsdError("The PSD header is damaged.");
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new PsdError("This PSD is too large to preview.");
  if (![1, 8, 16, 32].includes(depth)) throw new PsdError("The PSD header is damaged.");
  if (mode === 9) throw new PsdError("Lab color PSDs can't be previewed.");
  if (![0, 1, 2, 3, 4, 7, 8].includes(mode)) throw new PsdError("This PSD color mode can't be previewed.");

  let offset = 26;
  const need = (count: number) => { if (offset + count > bytes.length) throw new PsdError("The PSD is cut short."); };
  need(4);
  const paletteLength = view.getUint32(offset); offset += 4;
  need(paletteLength);
  const palette = mode === 2 && paletteLength >= 768 ? bytes.subarray(offset, offset + 768) : null;
  offset += paletteLength;

  need(4);
  const resourcesLength = view.getUint32(offset); offset += 4;
  need(resourcesLength);
  let merged = true;
  // Resource 1057 (version info) says whether the merged image is real.
  for (let at = offset; at + 12 <= offset + resourcesLength;) {
    if (view.getUint32(at) !== 0x3842494d) break;
    const id = view.getUint16(at + 4);
    const nameLength = bytes[at + 6];
    let cursor = at + 6 + ((nameLength + 2) & ~1);
    if (cursor + 4 > offset + resourcesLength) break;
    const size = view.getUint32(cursor); cursor += 4;
    if (id === 1057 && size >= 5) merged = bytes[cursor + 4] !== 0;
    at = cursor + size + (size & 1);
  }
  offset += resourcesLength;

  need(big ? 8 : 4);
  const layersLength = big ? Number(view.getBigUint64(offset)) : view.getUint32(offset);
  offset += big ? 8 : 4;
  need(layersLength);
  const transparent = layerCount(view, offset, offset + layersLength, big) < 0;
  offset += layersLength;

  need(2);
  const compression = view.getUint16(offset); offset += 2;
  const rowBytes = depth === 1 ? Math.ceil(width / 8) : width * (depth / 8);
  const planeBytes = rowBytes * height;
  // Only the channels needed for color and alpha are decoded.
  const used = Math.min(channels, mode === 4 ? 5 : mode === 3 ? 4 : 2);
  const planes: Uint8Array[] = [];
  if (compression === 0) {
    need(planeBytes * used);
    for (let channel = 0; channel < used; channel++) planes.push(bytes.subarray(offset + channel * planeBytes, offset + (channel + 1) * planeBytes));
  } else if (compression === 1) {
    const countSize = big ? 4 : 2;
    const rows = channels * height;
    need(rows * countSize);
    let data = offset + rows * countSize;
    for (let channel = 0; channel < used; channel++) {
      const plane = new Uint8Array(planeBytes);
      for (let row = 0; row < height; row++) {
        const index = offset + (channel * height + row) * countSize;
        const length = big ? view.getUint32(index) : view.getUint16(index);
        if (data + length > bytes.length) throw new PsdError("The PSD is cut short.");
        packBits(bytes, data, data + length, plane, row * rowBytes, rowBytes);
        data += length;
      }
      planes.push(plane);
    }
  } else {
    throw new PsdError("This PSD's merged image uses ZIP compression, which can't be previewed.");
  }

  const count = width * height;
  const sample = (plane: Uint8Array, index: number): number => {
    if (depth === 8) return plane[index];
    if (depth === 16) return plane[index * 2];
    if (depth === 32) {
      const value = new DataView(plane.buffer, plane.byteOffset + index * 4, 4).getFloat32(0);
      // 32-bit documents are linear light.
      return Math.round(255 * Math.pow(Math.min(1, Math.max(0, value)), 1 / 2.2));
    }
    const x = index % width, y = (index - x) / width;
    return plane[y * rowBytes + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255;
  };

  const out = new Uint8ClampedArray(count * 4);
  const gray = mode === 0 || mode === 1 || mode === 7 || mode === 8;
  const alphaPlane = gray ? planes[1] : mode === 2 ? undefined : mode === 4 ? planes[4] : planes[3];
  for (let index = 0; index < count; index++) {
    let r: number, g: number, b: number;
    if (gray) {
      r = g = b = sample(planes[0], index);
    } else if (mode === 2) {
      const entry = sample(planes[0], index);
      r = palette ? palette[entry] : entry; g = palette ? palette[256 + entry] : entry; b = palette ? palette[512 + entry] : entry;
    } else if (mode === 4) {
      // Photoshop stores ink inverted: 255 means no ink.
      const k = planes[3] ? sample(planes[3], index) : 255;
      r = (sample(planes[0], index) * k) / 255; g = (sample(planes[1], index) * k) / 255; b = (sample(planes[2], index) * k) / 255;
    } else {
      r = sample(planes[0], index); g = planes[1] ? sample(planes[1], index) : r; b = planes[2] ? sample(planes[2], index) : r;
    }
    const a = alphaPlane ? sample(alphaPlane, index) : 255;
    if (transparent && a > 0 && a < 255) {
      // The merged image is matted against white; take the white back out.
      const unmatte = (value: number) => (value - 255 + a) * (255 / a);
      r = unmatte(r); g = unmatte(g); b = unmatte(b);
    }
    const at = index * 4;
    out[at] = r; out[at + 1] = g; out[at + 2] = b; out[at + 3] = a;
  }
  return { width, height, data: out, merged };
}
