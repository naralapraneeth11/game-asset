/**
 * Unity's YAML: the subset Unity writes for scenes, prefabs, materials and
 * `.meta` files. Scalars stay strings, because file IDs are 64-bit and
 * would lose digits as JavaScript numbers; `num` converts where needed.
 */

export type YamlValue = string | YamlValue[] | { [key: string]: YamlValue };
export type YamlMap = { [key: string]: YamlValue };

/** One `--- !u!<class> &<fileID>` document of a Unity asset file. */
export interface UnityDocument {
  classId: number;
  fileId: string;
  /** A stripped object stands for one inside a nested prefab. */
  stripped: boolean;
  /** The class name, such as GameObject or Transform. */
  type: string;
  data: YamlMap;
}

/** A `{fileID, guid, type}` reference. `guid` is empty for references inside the same file. */
export interface UnityRef { fileId: string; guid: string }

interface Line { indent: number; text: string }

function unquote(text: string): string {
  if (text.length >= 2 && text[0] === "'" && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  if (text.length >= 2 && text[0] === '"' && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g, (_, code: string) => {
      if (code[0] === "x" || code[0] === "u") return String.fromCharCode(parseInt(code.slice(1), 16));
      return ({ n: "\n", t: "\t", r: "\r", "0": "\0", " ": " ", "/": "/", "\\": "\\", '"': '"' } as Record<string, string>)[code] ?? code;
    });
  }
  return text;
}

/** Splits a flow collection's body at top-level commas. */
function splitFlow(body: string): string[] {
  const parts: string[] = [];
  let depth = 0, quote = "", start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) { parts.push(body.slice(start, i)); start = i + 1; }
  }
  if (body.slice(start).trim()) parts.push(body.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** A key: value split at the first `: ` (or a trailing `:`) outside quotes and brackets. */
function splitKey(text: string): [string, string] | null {
  let depth = 0, quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if ((c === "'" || c === '"') && i === 0) { quote = c; continue; }
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === ":" && depth === 0 && (i === text.length - 1 || text[i + 1] === " ")) return [unquote(text.slice(0, i).trim()), text.slice(i + 1).trim()];
  }
  return null;
}

function scalar(text: string): YamlValue {
  const value = text.trim();
  if (value.startsWith("{") && value.endsWith("}")) {
    const map: YamlMap = {};
    for (const part of splitFlow(value.slice(1, -1))) {
      const pair = splitKey(part);
      if (pair) map[pair[0]] = scalar(pair[1]);
    }
    return map;
  }
  if (value.startsWith("[") && value.endsWith("]")) return splitFlow(value.slice(1, -1)).map(scalar);
  return unquote(value);
}

/** Parses the block starting at `lines[start]` with the given indent; returns the value and the next line index. */
function block(lines: Line[], start: number, indent: number): [YamlValue, number] {
  if (start >= lines.length) return ["", start];
  if (lines[start].text.startsWith("- ") || lines[start].text === "-") {
    const list: YamlValue[] = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && (lines[i].text.startsWith("- ") || lines[i].text === "-")) {
      const rest = lines[i].text === "-" ? "" : lines[i].text.slice(2);
      const itemIndent = indent + 2;
      if (!rest) {
        const [value, next] = i + 1 < lines.length && lines[i + 1].indent > indent ? block(lines, i + 1, lines[i + 1].indent) : ["", i + 1];
        list.push(value); i = next; continue;
      }
      const pair = rest.startsWith("{") || rest.startsWith("[") || rest.startsWith("'") || rest.startsWith('"') ? null : splitKey(rest);
      if (!pair) { list.push(scalar(rest)); i++; continue; }
      // A mapping item: its first key is on the dash line, the rest follow at the item's indent.
      const virtual: Line[] = [{ indent: itemIndent, text: rest }];
      let j = i + 1;
      while (j < lines.length && lines[j].indent > indent) virtual.push(lines[j++]);
      const [value] = mapping(virtual, 0, itemIndent);
      list.push(value);
      i = j;
    }
    return [list, i];
  }
  return mapping(lines, start, indent);
}

function mapping(lines: Line[], start: number, indent: number): [YamlMap, number] {
  const map: YamlMap = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith("- ")) {
    const pair = splitKey(lines[i].text);
    if (!pair) { i++; continue; }
    const [key, rest] = pair;
    i++;
    if (rest) {
      let text = rest;
      // Long plain or quoted scalars continue on deeper-indented lines.
      while (i < lines.length && lines[i].indent > indent && !(text.startsWith("{") && text.endsWith("}")) && !(text.startsWith("[") && text.endsWith("]"))) text += `${text.endsWith(BREAK) ? "" : " "}${lines[i++].text}`;
      map[key] = scalar(text.replace(/\u0000/g, "\n"));
    } else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && lines[i].text.startsWith("- ")))) {
      const [value, next] = block(lines, i, lines[i].indent);
      map[key] = value;
      i = next;
    } else map[key] = "";
  }
  return [map, i];
}

/** A blank line inside a quoted scalar, which YAML folds into a line break. */
const BREAK = "\u0000";

/** Whether `text` leaves a quoted scalar open at its end. */
function opensQuote(text: string, open: string): string {
  let quote = open;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === '"' && c === "\\") { i++; continue; }
    if (quote) { if (c === quote) { if (quote === "'" && text[i + 1] === "'") { i++; continue; } quote = ""; } continue; }
    if ((c === '"' || c === "'") && (i === 0 || /[\s:,[{-]/.test(text[i - 1]))) quote = c;
  }
  return quote;
}

function toLines(text: string): Line[] {
  const lines: Line[] = [];
  let quote = "";
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!raw.trim()) { if (quote && lines.length) lines[lines.length - 1].text += BREAK; continue; }
    if (!quote && (raw.startsWith("%") || raw.trimStart().startsWith("#"))) continue;
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, text: raw.trim() });
    quote = opensQuote(raw.trim(), quote);
  }
  return lines;
}

/** Parses one YAML mapping, such as a `.meta` file. */
export function parseYaml(text: string): YamlMap {
  const lines = toLines(text.replace(/^---.*$/m, ""));
  return lines.length ? mapping(lines, 0, lines[0].indent)[0] : {};
}

const HEADER = /^--- !u!(-?\d+) &(-?\d+)( stripped)?\s*$/gm;

/** Splits a Unity text asset (scene, prefab, material…) into its documents. */
export function parseUnityYaml(text: string): UnityDocument[] {
  const documents: UnityDocument[] = [];
  const headers = [...text.matchAll(HEADER)];
  headers.forEach((header, index) => {
    const body = text.slice(header.index! + header[0].length, index + 1 < headers.length ? headers[index + 1].index : text.length);
    const map = parseYaml(body);
    const type = Object.keys(map)[0] ?? "";
    const data = map[type];
    documents.push({ classId: Number(header[1]), fileId: header[2], stripped: !!header[3], type, data: data && typeof data === "object" && !Array.isArray(data) ? data : {} });
  });
  return documents;
}

/* ---------------------------------------------------------------- access */

/** The map at `key`, or an empty one. */
export function map(value: YamlValue | undefined): YamlMap {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** The list at `key`, or an empty one. */
export function list(value: YamlValue | undefined): YamlValue[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: YamlValue | undefined): string {
  return typeof value === "string" ? value : "";
}

export function num(value: YamlValue | undefined, fallback = 0): number {
  const n = typeof value === "string" && value !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** A `{fileID, guid}` reference, or null for `{fileID: 0}`. */
export function ref(value: YamlValue | undefined): UnityRef | null {
  const m = map(value);
  const fileId = str(m.fileID);
  if (!fileId || fileId === "0") return null;
  return { fileId, guid: str(m.guid) };
}

export function vec3(value: YamlValue | undefined, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const m = map(value);
  return [num(m.x, fallback[0]), num(m.y, fallback[1]), num(m.z, fallback[2])];
}

export function quat(value: YamlValue | undefined): [number, number, number, number] {
  const m = map(value);
  return [num(m.x), num(m.y), num(m.z), num(m.w, 1)];
}

/**
 * A material's serialized property list (`m_TexEnvs`, `m_Floats`,
 * `m_Colors`) as a map. Unity writes them as one-key mappings in a list
 * (and, in very old files, as `- first: {name: _X} second: …`).
 */
export function properties(value: YamlValue | undefined): YamlMap {
  const out: YamlMap = {};
  for (const item of list(value)) {
    const entry = map(item);
    if ("first" in entry && "second" in entry) {
      const name = str(map(entry.first).name) || str(entry.first);
      if (name) out[name] = entry.second;
      continue;
    }
    for (const [key, val] of Object.entries(entry)) out[key] = val;
  }
  // Newer files may already store a plain map.
  return Object.keys(out).length ? out : map(value);
}
