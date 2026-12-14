/**
 * A streaming tar reader. A .unitypackage is a gzipped tar, often larger
 * than memory, so chunks are pushed in as they are decompressed and each
 * entry's body is handed on in pieces rather than buffered.
 */

export interface TarHeader {
  /** The full path, with any GNU long name or pax path applied. */
  name: string;
  /** "file", "directory" or "other" (links, devices, FIFOs). */
  type: "file" | "directory" | "other";
  size: number;
}

export interface TarSink {
  /** A new entry starts. Return false to skip its body. */
  entry(header: TarHeader): boolean;
  /** Part of the current entry's body. The array is only valid during the call. */
  data(chunk: Uint8Array): void;
  /** The current entry's body is complete. */
  close(): void;
}

export class TarError extends Error {
  readonly code: "not-tar" | "damaged" | "truncated";
  constructor(code: "not-tar" | "damaged" | "truncated", message: string) {
    super(message);
    this.code = code;
  }
}

const BLOCK = 512;
/** pax and GNU long-name bodies are small; anything bigger is a damaged header. */
const META_LIMIT = 1024 * 1024;
const decoder = new TextDecoder();

function text(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  while (end < start + length && bytes[end] !== 0) end++;
  return decoder.decode(bytes.subarray(start, end));
}

/** Octal, or the base-256 form GNU tar uses for sizes over 8 GiB. */
function number(bytes: Uint8Array, start: number, length: number): number {
  if (bytes[start] & 0x80) {
    let value = bytes[start] & 0x7f;
    for (let index = start + 1; index < start + length; index++) value = value * 256 + bytes[index];
    return value;
  }
  const raw = text(bytes, start, length).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) return Number.NaN;
  return parseInt(raw, 8);
}

function checksumOk(block: Uint8Array): boolean {
  const stored = number(block, 148, 8);
  if (!Number.isFinite(stored)) return false;
  let unsigned = 0, signed = 0;
  for (let index = 0; index < BLOCK; index++) {
    const byte = index >= 148 && index < 156 ? 32 : block[index];
    unsigned += byte;
    signed += byte > 127 ? byte - 256 : byte;
  }
  return stored === unsigned || stored === signed;
}

/** "27 path=some/long/name\n" records, as written by pax and modern Python and Go tar writers. */
export function parsePax(bytes: Uint8Array): Record<string, string> {
  const fields: Record<string, string> = {};
  let offset = 0;
  while (offset < bytes.length) {
    let space = offset;
    while (space < bytes.length && bytes[space] !== 32) space++;
    const length = parseInt(decoder.decode(bytes.subarray(offset, space)), 10);
    if (!(length > 0) || offset + length > bytes.length) break;
    const record = decoder.decode(bytes.subarray(space + 1, offset + length - 1));
    const equals = record.indexOf("=");
    if (equals > 0) fields[record.slice(0, equals)] = record.slice(equals + 1);
    offset += length;
  }
  return fields;
}

type State = "header" | "body" | "meta" | "skip" | "padding" | "done";

export class TarReader {
  private readonly sink: TarSink;
  private state: State = "header";
  private readonly block = new Uint8Array(BLOCK);
  private filled = 0;
  private remaining = 0;
  private padding = 0;
  private entries = 0;
  private emptyBlocks = 0;
  private metaType = "";
  private metaParts: Uint8Array[] = [];
  private longName: string | null = null;
  private pax: Record<string, string> = {};
  /** Whether the sink has an entry open, to close once its body ends. */
  private open = false;
  /** Bytes consumed so far, for error messages and tests. */
  offset = 0;

  constructor(sink: TarSink) {
    this.sink = sink;
  }

  get finished() { return this.state === "done"; }

  push(chunk: Uint8Array): void {
    let at = 0;
    while (at < chunk.length && this.state !== "done") {
      if (this.state === "header") {
        const take = Math.min(BLOCK - this.filled, chunk.length - at);
        this.block.set(chunk.subarray(at, at + take), this.filled);
        this.filled += take; at += take; this.offset += take;
        if (this.filled === BLOCK) { this.filled = 0; this.header(); }
      } else if (this.state === "padding") {
        const take = Math.min(this.padding, chunk.length - at);
        this.padding -= take; at += take; this.offset += take;
        if (!this.padding) this.state = "header";
      } else {
        const take = Math.min(this.remaining, chunk.length - at);
        const part = chunk.subarray(at, at + take);
        if (this.state === "body") this.sink.data(part);
        else if (this.state === "meta") this.metaParts.push(part.slice());
        this.remaining -= take; at += take; this.offset += take;
        if (!this.remaining) this.endBody();
      }
    }
  }

  /** Call after the last chunk. Throws when the archive stops partway through an entry. */
  end(): void {
    if (this.state === "done") return;
    // Lenient about a missing end marker or last padding: every byte of every file arrived.
    const between = (this.state === "header" && this.filled === 0) || this.state === "padding";
    if (between && this.entries > 0) { this.state = "done"; return; }
    if (between) throw new TarError("not-tar", "The archive is empty.");
    throw new TarError("truncated", "The archive stops partway through.");
  }

  private header(): void {
    const block = this.block;
    if (block.every((byte) => byte === 0)) {
      // Two empty blocks end the archive; some writers leave just one.
      if (++this.emptyBlocks >= 2) this.state = "done";
      return;
    }
    this.emptyBlocks = 0;
    if (!checksumOk(block)) {
      throw this.entries === 0 ? new TarError("not-tar", "This is not a tar archive.") : new TarError("damaged", "A file header in the archive is damaged.");
    }
    const flag = String.fromCharCode(block[156] || 48);
    let size = number(block, 124, 12);
    if (!Number.isFinite(size) || size < 0) throw new TarError("damaged", "A file size in the archive is damaged.");
    if (flag === "L" || flag === "x" || flag === "g" || flag === "K") {
      if (size > META_LIMIT) throw new TarError("damaged", "A file header in the archive is damaged.");
      this.metaType = flag; this.metaParts = [];
      this.begin(size, "meta");
      return;
    }
    let name = text(block, 0, 100);
    const magic = text(block, 257, 6);
    if (magic.startsWith("ustar")) {
      const prefix = text(block, 345, magic === "ustar " ? 0 : 155);
      if (prefix) name = `${prefix}/${name}`;
    }
    if (this.longName !== null) name = this.longName;
    if (this.pax.path !== undefined) name = this.pax.path;
    if (this.pax.size !== undefined && /^\d+$/.test(this.pax.size)) size = Number(this.pax.size);
    this.longName = null; this.pax = {};
    this.entries++;
    const type: TarHeader["type"] = flag === "0" || flag === "7" ? "file" : flag === "5" ? "directory" : "other";
    // Hard and symbolic links, devices and FIFOs carry no body of their own.
    const bodySize = flag === "1" || flag === "2" || flag === "3" || flag === "4" || flag === "6" ? 0 : size;
    const wanted = this.sink.entry({ name, type, size: bodySize });
    this.begin(bodySize, wanted && type === "file" ? "body" : "skip", wanted && type === "file");
  }

  private begin(size: number, state: "body" | "meta" | "skip", open = false): void {
    this.remaining = size;
    this.padding = (BLOCK - (size % BLOCK)) % BLOCK;
    this.state = state;
    this.open = open;
    if (!size) this.endBody();
  }

  private endBody(): void {
    if (this.state === "meta") {
      const total = this.metaParts.reduce((sum, part) => sum + part.length, 0);
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const part of this.metaParts) { bytes.set(part, offset); offset += part.length; }
      this.metaParts = [];
      if (this.metaType === "L") this.longName = text(bytes, 0, bytes.length);
      else if (this.metaType === "x") this.pax = parsePax(bytes);
    }
    if (this.open) { this.open = false; this.sink.close(); }
    this.state = this.padding ? "padding" : "header";
  }
}
