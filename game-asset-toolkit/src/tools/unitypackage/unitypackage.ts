/**
 * What a .unitypackage holds and how to present it. The package is a gzipped
 * tar with one folder per asset, named by the asset's GUID:
 *
 *   <guid>/asset        the file itself (absent for folders)
 *   <guid>/asset.meta   Unity's import settings, as YAML
 *   <guid>/pathname     where the asset goes, like "Assets/Art/Rock.fbx"
 *   <guid>/preview.png  Unity's thumbnail, when the exporter made one
 *
 * Text-serialized Unity files (materials, prefabs, scenes) name the assets
 * they use by GUID, which is how "what does this use" is answered.
 */

import { TarReader, type TarHeader, type TarSink } from "./tar";

export type AssetKind = "model" | "texture" | "audio" | "material" | "prefab" | "scene" | "animation" | "code" | "font" | "video" | "other";

export const KIND_LABELS: Record<AssetKind, { one: string; many: string }> = {
  model: { one: "3D model", many: "3D models" },
  texture: { one: "Texture", many: "Textures" },
  audio: { one: "Audio", many: "Audio" },
  material: { one: "Material", many: "Materials" },
  prefab: { one: "Prefab", many: "Prefabs" },
  scene: { one: "Scene", many: "Scenes" },
  animation: { one: "Animation", many: "Animation" },
  code: { one: "Code file", many: "Code" },
  font: { one: "Font", many: "Fonts" },
  video: { one: "Video", many: "Video" },
  other: { one: "Other file", many: "Other files" },
};

export const KIND_ORDER: readonly AssetKind[] = ["model", "texture", "material", "prefab", "audio", "animation", "scene", "code", "font", "video", "other"];

const EXTENSIONS: Record<AssetKind, readonly string[]> = {
  model: ["fbx", "obj", "dae", "blend", "3ds", "max", "ma", "mb", "c4d", "skp", "lxo", "gltf", "glb", "stl", "ply", "usd", "usda", "usdc", "usdz", "abc", "vrm"],
  texture: ["png", "jpg", "jpeg", "tga", "psd", "psb", "tif", "tiff", "bmp", "gif", "exr", "hdr", "dds", "webp", "iff", "pict", "pic", "ktx", "ktx2", "astc", "svg", "aseprite", "ase"],
  audio: ["wav", "mp3", "ogg", "aif", "aiff", "flac", "mod", "it", "s3m", "xm"],
  material: ["mat", "physicmaterial", "physicsmaterial", "physicsmaterial2d", "terrainlayer", "cubemap", "flare", "rendertexture", "spriteatlas", "spriteatlasv2"],
  prefab: ["prefab"],
  scene: ["unity", "scenetemplate", "lighting"],
  animation: ["anim", "controller", "overridecontroller", "mask", "playable", "signal"],
  code: ["cs", "js", "boo", "shader", "cginc", "hlsl", "hlslinc", "glslinc", "compute", "raytrace", "shadergraph", "shadersubgraph", "shadervariants", "asmdef", "asmref", "dll", "so", "dylib", "jslib", "jspre", "aar", "jar", "mm", "m", "h", "c", "cpp", "uss", "uxml", "tss", "rsp", "inputactions", "vfx", "vfxoperator", "vfxblock"],
  font: ["ttf", "otf", "fontsettings", "fnt", "ttc"],
  video: ["mp4", "mov", "webm", "avi", "ogv", "m4v", "mpg", "mpeg", "wmv", "asf", "dv"],
  other: [],
};

const KIND_BY_EXTENSION = new Map<string, AssetKind>(Object.entries(EXTENSIONS).flatMap(([kind, list]) => list.map((ext) => [ext, kind as AssetKind])));

export const extensionOf = (name: string) => /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
export const kindOf = (name: string): AssetKind => KIND_BY_EXTENSION.get(extensionOf(name)) ?? "other";

/** Unity files that are YAML when the project uses text serialization, its default since 2019. */
const UNITY_YAML = new Set(["mat", "prefab", "unity", "anim", "controller", "overridecontroller", "mask", "asset", "physicmaterial", "physicsmaterial", "physicsmaterial2d", "playable", "signal", "terrainlayer", "cubemap", "flare", "rendertexture", "spriteatlas", "spriteatlasv2", "lighting", "guiskin", "fontsettings", "mixer", "preset", "brush", "giparams", "scenetemplate"]);
const TEXT = new Set(["cs", "js", "boo", "shader", "cginc", "hlsl", "hlslinc", "glslinc", "compute", "raytrace", "txt", "json", "xml", "md", "yaml", "yml", "csv", "tsv", "uss", "uxml", "tss", "asmdef", "asmref", "rsp", "shadergraph", "shadersubgraph", "inputactions", "jslib", "jspre", "mm", "m", "h", "c", "cpp", "html", "htm", "css", "ini", "cfg", "obj", "mtl", "gltf", "dae", "svg", "vfx", "vfxoperator", "vfxblock", "plist", "gradle", "pro", "properties", "lua", "py", "sh", "bat", "license", "log"]);

export type PreviewKind = "image" | "decoded-image" | "audio" | "video" | "model" | "font" | "text" | "none";

/** How the browser can show a file. */
export function previewKind(name: string): PreviewKind {
  const ext = extensionOf(name);
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"].includes(ext)) return "image";
  if (["tga", "psd", "psb", "tif", "tiff"].includes(ext)) return "decoded-image";
  if (["wav", "mp3", "ogg", "flac", "aif", "aiff"].includes(ext)) return "audio";
  if (["mp4", "webm", "mov", "m4v", "ogv"].includes(ext)) return "video";
  if (["fbx", "obj", "gltf", "glb", "stl", "ply", "vrm"].includes(ext)) return "model";
  if (["ttf", "otf"].includes(ext)) return "font";
  if (TEXT.has(ext) || UNITY_YAML.has(ext) || !ext) return "text";
  return "none";
}

/** Compressible text, deflated in ZIPs; everything else is stored as is. */
export function compressible(name: string): boolean {
  const ext = extensionOf(name);
  return TEXT.has(ext) || UNITY_YAML.has(ext) || ext === "meta";
}

export interface PackageAsset {
  /** The GUID, lowercase. */
  id: string;
  /** Where the asset goes, cleaned: "Assets/Art/Rock.fbx". Unique in the package. */
  path: string;
  name: string;
  folder: boolean;
  kind: AssetKind;
  /** Bytes of the file itself; 0 for folders. */
  size: number;
  data: Blob | null;
  /** Unity's import settings. */
  meta: Blob | null;
  /** Unity's thumbnail. */
  thumbnail: Blob | null;
  /** GUIDs this asset uses that are in the package. */
  uses: string[];
  /** How many GUIDs it uses that are not in the package (built-in or from elsewhere). */
  outside: number;
  /** A Unity file saved in Unity's binary format rather than YAML. */
  binary: boolean;
}

export interface UnityPackage {
  name: string;
  /** Bytes of the .unitypackage itself. */
  size: number;
  assets: PackageAsset[];
  /** The Asset Store's package icon, when present. */
  icon: Blob | null;
  /** Notes about oddities that were worked around. */
  notes: string[];
}

/** The parts of a package entry, by name inside its GUID folder. */
type Part = "asset" | "meta" | "pathname" | "thumbnail";
const PARTS: Record<string, Part> = { "asset": "asset", "asset.meta": "meta", "pathname": "pathname", "preview.png": "thumbnail" };

interface Gathered {
  id: string;
  pathname?: string;
  data?: Blob;
  size: number;
  meta?: Blob;
  thumbnail?: Blob;
  refs: Set<string>;
  yaml: boolean | null;
}

/** Collects a body into Blobs in slices, so a large asset never sits whole in worker memory. */
class BlobCollector {
  private parts: BlobPart[] = [];
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  size = 0;
  push(chunk: Uint8Array) {
    this.pending.push(chunk.slice());
    this.pendingBytes += chunk.length; this.size += chunk.length;
    if (this.pendingBytes >= 8 * 1024 * 1024) this.flush();
  }
  private flush() {
    if (!this.pending.length) return;
    this.parts.push(new Blob(this.pending as BlobPart[]));
    this.pending = []; this.pendingBytes = 0;
  }
  blob(type = ""): Blob { this.flush(); return new Blob(this.parts, { type }); }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.pendingBytes);
    let at = 0;
    for (const part of this.pending) { out.set(part, at); at += part.length; }
    return out;
  }
}

const GUID_KEY = [103, 117, 105, 100, 58, 32]; // "guid: "
const HEX = new Uint8Array(256);
for (const char of "0123456789abcdefABCDEF") HEX[char.charCodeAt(0)] = 1;

/**
 * Finds `guid: <32 hex digits>` in a byte stream fed in pieces, carrying the
 * tail of each piece over so a reference split between pieces is still found.
 */
export class GuidScanner {
  readonly found = new Set<string>();
  private tail = new Uint8Array(0);
  push(chunk: Uint8Array) {
    const bytes = this.tail.length ? concat(this.tail, chunk) : chunk;
    const last = bytes.length - (GUID_KEY.length + 32);
    let index = 0;
    for (; index <= last; index++) {
      if (bytes[index] !== 103) continue;
      let match = true;
      for (let k = 1; k < GUID_KEY.length; k++) if (bytes[index + k] !== GUID_KEY[k]) { match = false; break; }
      if (!match) continue;
      const start = index + GUID_KEY.length;
      let hex = true;
      for (let k = 0; k < 32; k++) if (!HEX[bytes[start + k]]) { hex = false; break; }
      if (hex && !HEX[bytes[start + 32] ?? 0]) {
        let id = "";
        for (let k = 0; k < 32; k++) id += String.fromCharCode(bytes[start + k]);
        this.found.add(id.toLowerCase());
      }
      index = hex ? start + 31 : start - 1;
    }
    this.tail = bytes.slice(Math.max(index, 0));
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a); out.set(b, a.length);
  return out;
}

const YAML_MAGIC = [37, 89, 65, 77, 76]; // "%YAML"
/** Unity YAML larger than this is still listed, but not searched for references. */
const SCAN_LIMIT = 64 * 1024 * 1024;

/**
 * Turns tar entries into package records. Push decompressed bytes in with
 * `push`, then call `finish` once the stream ends.
 */
export class PackageReader implements TarSink {
  private readonly tar = new TarReader(this);
  private readonly records = new Map<string, Gathered>();
  private current: { record: Gathered | null; part: Part | "icon"; collector: BlobCollector; scanner: GuidScanner | null; head: number[] } | null = null;
  private icon: Blob | null = null;
  private ignored = 0;

  push(chunk: Uint8Array) { this.tar.push(chunk); }
  get offset() { return this.tar.offset; }
  /** The archive's end marker has been read; anything after it is padding. */
  get ended() { return this.tar.finished; }

  entry(header: TarHeader): boolean {
    const name = header.name.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "");
    if (header.type !== "file") return false;
    if (/^\.icon\.png$/i.test(name)) {
      this.current = { record: null, part: "icon", collector: new BlobCollector(), scanner: null, head: [] };
      return true;
    }
    const match = /^([^/]+)\/([^/]+)$/.exec(name);
    const part = match ? PARTS[match[2].toLowerCase()] : undefined;
    if (!match || !part) { this.ignored++; return false; }
    const id = match[1].toLowerCase();
    let record = this.records.get(id);
    if (!record) { record = { id, size: 0, refs: new Set(), yaml: null }; this.records.set(id, record); }
    const scan = part === "meta" || part === "asset" && header.size <= SCAN_LIMIT;
    this.current = { record, part, collector: new BlobCollector(), scanner: scan ? new GuidScanner() : null, head: [] };
    return true;
  }

  data(chunk: Uint8Array) {
    const current = this.current;
    if (!current) return;
    current.collector.push(chunk);
    if (current.part === "asset" && current.head.length < YAML_MAGIC.length) {
      for (let index = 0; index < chunk.length && current.head.length < YAML_MAGIC.length; index++) current.head.push(chunk[index]);
    }
    current.scanner?.push(chunk);
  }

  close() {
    const current = this.current;
    this.current = null;
    if (!current) return;
    const { record, part, collector, scanner } = current;
    if (part === "icon") { this.icon = collector.blob("image/png"); return; }
    if (!record) return;
    if (part === "pathname") {
      record.pathname = new TextDecoder().decode(collector.bytes());
    } else if (part === "asset") {
      record.data = collector.blob();
      record.size = collector.size;
      const yaml = current.head.length === YAML_MAGIC.length && YAML_MAGIC.every((byte, index) => current.head[index] === byte);
      record.yaml = yaml;
      if (yaml && scanner) scanner.found.forEach((id) => record.refs.add(id));
    } else if (part === "meta") {
      record.meta = collector.blob("text/plain");
      scanner?.found.forEach((id) => record.refs.add(id));
    } else {
      record.thumbnail = collector.blob("image/png");
    }
  }

  finish(name: string, size: number): UnityPackage {
    this.tar.end();
    return assemble(name, size, [...this.records.values()], this.icon, this.ignored);
  }
}

/** Cleans a pathname file: first line only, forward slashes, no empty, "." or ".." parts. */
export function cleanPath(raw: string): string {
  const line = raw.split("\n")[0].replace(/\r/g, "").trim();
  return line.replace(/\\/g, "/").split("/").map((part) => part.trim()).filter((part) => part && part !== "." && part !== "..").join("/");
}

/** "Rock.png" → "Rock (2).png". */
function numbered(path: string, n: number): string {
  const slash = path.lastIndexOf("/"), dot = path.lastIndexOf(".");
  return dot > slash + 1 ? `${path.slice(0, dot)} (${n})${path.slice(dot)}` : `${path} (${n})`;
}

function assemble(name: string, size: number, records: Gathered[], icon: Blob | null, ignored: number): UnityPackage {
  const notes: string[] = [];
  const ids = new Set(records.map((record) => record.id));
  let unnamed = 0, renamed = 0;
  // Files first, so a folder never takes a name a file needs.
  const ordered = [...records].sort((a, b) => Number(!a.data) - Number(!b.data) || (a.pathname ?? "").localeCompare(b.pathname ?? "") || a.id.localeCompare(b.id));
  const taken = new Set<string>();
  const folders = new Set<string>();
  for (const record of ordered) {
    if (!record.data) continue;
    const parts = cleanPath(record.pathname ?? "").split("/");
    for (let index = 1; index < parts.length; index++) folders.add(parts.slice(0, index).join("/").toLowerCase());
  }
  const assets: PackageAsset[] = [];
  for (const record of ordered) {
    if (!record.data && !record.meta && !record.pathname) continue;
    let path = cleanPath(record.pathname ?? "");
    if (!path) {
      if (!record.data) continue;
      path = `Unnamed/${record.id}`; unnamed++;
    }
    const folder = !record.data;
    if (folder) {
      const key = path.toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key); folders.add(key);
    } else {
      let unique = path, n = 2;
      while (taken.has(unique.toLowerCase()) || folders.has(unique.toLowerCase())) unique = numbered(path, n++);
      if (unique !== path) renamed++;
      path = unique;
      taken.add(path.toLowerCase());
    }
    const fileName = path.slice(path.lastIndexOf("/") + 1);
    const refs = [...record.refs].filter((ref) => ref !== record.id);
    const uses = refs.filter((ref) => ids.has(ref));
    const ext = extensionOf(fileName);
    assets.push({
      id: record.id, path, name: fileName, folder,
      kind: folder ? "other" : kindOf(fileName),
      size: record.size, data: record.data ?? null, meta: record.meta ?? null, thumbnail: record.thumbnail ?? null,
      uses, outside: refs.length - uses.length,
      binary: !folder && UNITY_YAML.has(ext) && record.yaml === false && record.size > 0,
    });
  }
  if (unnamed) notes.push(`${unnamed} ${unnamed === 1 ? "file has" : "files have"} no path in the package and ${unnamed === 1 ? "is" : "are"} listed under Unnamed.`);
  if (renamed) notes.push(`${renamed} ${renamed === 1 ? "file shares its" : "files share their"} path with another and ${renamed === 1 ? "was" : "were"} numbered.`);
  if (ignored) notes.push(`${ignored} unexpected ${ignored === 1 ? "entry was" : "entries were"} skipped.`);
  return { name, size, assets, icon, notes };
}

export interface TreeNode {
  /** Lowercase full path; "" for the root. */
  key: string;
  path: string;
  name: string;
  asset: PackageAsset | null;
  folder: boolean;
  children: TreeNode[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The folder tree, folders first, each level in natural order. Folders without a record are implied by paths. */
export function buildTree(assets: readonly PackageAsset[]): TreeNode {
  const root: TreeNode = { key: "", path: "", name: "", asset: null, folder: true, children: [] };
  const nodes = new Map<string, TreeNode>([["", root]]);
  const folderNode = (path: string): TreeNode => {
    const key = path.toLowerCase();
    const existing = nodes.get(key);
    if (existing) return existing;
    const slash = path.lastIndexOf("/");
    const parent = folderNode(slash < 0 ? "" : path.slice(0, slash));
    const node: TreeNode = { key, path, name: path.slice(slash + 1), asset: null, folder: true, children: [] };
    nodes.set(key, node); parent.children.push(node);
    return node;
  };
  for (const asset of assets) {
    if (asset.folder) { folderNode(asset.path).asset = asset; continue; }
    const slash = asset.path.lastIndexOf("/");
    const parent = folderNode(slash < 0 ? "" : asset.path.slice(0, slash));
    parent.children.push({ key: asset.path.toLowerCase(), path: asset.path, name: asset.name, asset, folder: false, children: [] });
  }
  const sort = (node: TreeNode) => {
    node.children.sort((a, b) => Number(b.folder) - Number(a.folder) || collator.compare(a.name, b.name));
    node.children.forEach(sort);
  };
  sort(root);
  return root;
}

/** Folders to open at first: down the chain of single folders from the top, so the content shows. */
export function initialOpen(root: TreeNode): Set<string> {
  const open = new Set<string>();
  let node = root;
  while (true) {
    const folders = node.children.filter((child) => child.folder);
    if (node !== root) open.add(node.key);
    if (folders.length !== 1 || node.children.length !== 1) {
      if (node === root) folders.slice(0, 1).forEach((folder) => open.add(folder.key));
      break;
    }
    node = folders[0];
  }
  return open;
}

/** The asset and everything it uses, directly or through other assets. */
export function withDependencies(ids: Iterable<string>, byId: ReadonlyMap<string, PackageAsset>): Set<string> {
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    const asset = byId.get(id);
    if (!asset) continue;
    out.add(id);
    stack.push(...asset.uses);
  }
  return out;
}

/** Which assets use each asset. */
export function usedBy(assets: readonly PackageAsset[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const asset of assets) for (const id of asset.uses) {
    const list = map.get(id);
    if (list) list.push(asset.id); else map.set(id, [asset.id]);
  }
  return map;
}

export function countKinds(assets: readonly PackageAsset[]): Map<AssetKind, number> {
  const counts = new Map<AssetKind, number>();
  for (const asset of assets) if (!asset.folder) counts.set(asset.kind, (counts.get(asset.kind) ?? 0) + 1);
  return counts;
}

/** The files a mode starts with selected. */
export function initialSelection(assets: readonly PackageAsset[], mode: "all" | "models"): Set<string> {
  return new Set(assets.filter((asset) => !asset.folder && (mode === "all" || asset.kind === "model" || asset.kind === "texture")).map((asset) => asset.id));
}

/** One file to write out: a path in the archive or folder, and its bytes. */
export interface OutputFile { path: string; blob: Blob; deflate: boolean }

/**
 * The files to save for a selection, with their .meta files (and their
 * folders' .meta files) when asked, so Unity keeps every GUID on import.
 */
export function outputFiles(assets: readonly PackageAsset[], selected: ReadonlySet<string>, metas: boolean): OutputFile[] {
  const files: OutputFile[] = [];
  const folders = new Map(assets.filter((asset) => asset.folder).map((asset) => [asset.path.toLowerCase(), asset]));
  const metaFolders = new Set<string>();
  for (const asset of assets) {
    if (asset.folder || !asset.data || !selected.has(asset.id)) continue;
    files.push({ path: asset.path, blob: asset.data, deflate: compressible(asset.name) });
    if (!metas) continue;
    if (asset.meta) files.push({ path: `${asset.path}.meta`, blob: asset.meta, deflate: true });
    const parts = asset.path.split("/");
    for (let index = 1; index < parts.length; index++) metaFolders.add(parts.slice(0, index).join("/").toLowerCase());
  }
  for (const key of metaFolders) {
    const folder = folders.get(key);
    if (folder?.meta) files.push({ path: `${folder.path}.meta`, blob: folder.meta, deflate: true });
  }
  return files;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** A path safe on Windows, macOS and Linux: no reserved names or characters, no trailing dots or spaces. */
export function safePath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter((part) => part && part !== "." && part !== "..").map((part) => {
    let safe = part.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "").slice(0, 200);
    if (!safe) safe = "_";
    if (RESERVED.test(safe)) safe = `_${safe}`;
    return safe;
  });
  return parts.join("/") || "file";
}

export const packageStem = (name: string) => name.replace(/\.unitypackage$/i, "").replace(/\.(tar\.gz|tgz|gz|tar)$/i, "") || "package";

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
