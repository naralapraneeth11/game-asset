"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, JobProgressBar, NumberField, Panel, SelectField, SwitchField, inputClass } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { CHARSETS, charset, fntJson, fntText, fntXml, type CharsetPreset, type Glyph } from "./font";
import { MSDF_DEFAULTS, atlasGenJson, msdfFontInfo, type FieldType, type MsdfAtlas, type MsdfSettings } from "./msdf";
import type { MsdfRequest, MsdfResult } from "./msdf.worker";

const workerFactory = () => new Worker(new URL("./msdf.worker.ts", import.meta.url), { type: "module" });
const SAMPLE = "Sharp at any size.\nSCORE 0123456789 · AVATAR Wave";

type MsdfFormat = "text" | "xml" | "json" | "atlas";
// PixiJS reads the distance field from XML only: its text parser skips the camel-case
// "distanceField" line, and the font would draw as a plain bitmap.
const FORMATS: Record<MsdfFormat, { label: string; extension: string; mime: string }> = {
  xml: { label: "BMFont XML (.xml) · PixiJS", extension: "xml", mime: "application/xml" },
  json: { label: "BMFont JSON · three.js, A-Frame", extension: "json", mime: "application/json" },
  atlas: { label: "msdf-atlas-gen JSON · custom renderers", extension: "json", mime: "application/json" },
  text: { label: "BMFont text (.fnt) · other loaders", extension: "fnt", mime: "text/plain" },
};
const TYPES: { value: FieldType; label: string; hint: string }[] = [
  { value: "msdf", label: "MSDF", hint: "Three channels keep corners sharp. What PixiJS and most MSDF shaders expect." },
  { value: "sdf", label: "SDF", hint: "One channel (stored in red, green and blue). Corners round off when enlarged a lot." },
  { value: "mtsdf", label: "MTSDF", hint: "MSDF plus a true distance in alpha, for outlines and glows. PixiJS can't use it: it premultiplies alpha." },
];

interface Settings extends MsdfSettings { preset: CharsetPreset; custom: string; format: MsdfFormat }

/** The data file for the chosen format. */
function dataFile(result: MsdfResult, format: MsdfFormat, pageFile: string): string {
  const atlas = { ...result, rgba: new Uint8Array(0), advances: new Map(result.advances) } as MsdfAtlas;
  if (format === "atlas") return atlasGenJson(atlas);
  const info = msdfFontInfo(atlas, pageFile);
  return format === "xml" ? fntXml(info, result.glyphs, result.kernings) : format === "json" ? fntJson(info, result.glyphs, result.kernings) : fntText(info, result.glyphs, result.kernings);
}

const VERTEX = `#version 300 es
in vec2 position; in vec2 uv; uniform vec2 viewport; out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position / viewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0); }`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D atlas; uniform float pxRange; uniform vec3 color; uniform int single;
in vec2 vUv; out vec4 outColor;
float median(float r, float g, float b) { return max(min(r, g), min(max(r, g), b)); }
void main() {
  vec4 s = texture(atlas, vUv);
  float d = single == 1 ? s.r : median(s.r, s.g, s.b);
  vec2 unitRange = vec2(pxRange) / vec2(textureSize(atlas, 0));
  vec2 screenTexSize = vec2(1.0) / fwidth(vUv);
  float screenPxRange = max(0.5 * dot(unitRange, screenTexSize), 1.0);
  float alpha = clamp(screenPxRange * (d - 0.5) + 0.5, 0.0, 1.0);
  outColor = vec4(color * alpha, alpha);
}`;

/** Quads for text laid out the way BMFont engines do: pen, offsets, advances and kerning, scaled. */
export function layoutQuads(result: Pick<MsdfResult, "glyphs" | "kernings" | "lineHeight" | "width" | "height">, text: string, scale: number, origin: [number, number]) {
  const byId = new Map<number, Glyph>(result.glyphs.map((glyph) => [glyph.id, glyph]));
  const kern = new Map(result.kernings.map((pair) => [`${pair.first},${pair.second}`, pair.amount]));
  const data: number[] = [];
  let width = 0;
  text.split("\n").forEach((line, row) => {
    let pen = origin[0], previous = 0;
    const top = origin[1] + row * result.lineHeight * scale;
    for (const char of line) {
      const id = char.codePointAt(0)!;
      const glyph = byId.get(id);
      if (!glyph) continue;
      pen += (kern.get(`${previous},${id}`) ?? 0) * scale;
      if (glyph.width && glyph.height) {
        const x0 = pen + glyph.xoffset * scale, y0 = top + glyph.yoffset * scale, x1 = x0 + glyph.width * scale, y1 = y0 + glyph.height * scale;
        const u0 = glyph.x / result.width, v0 = glyph.y / result.height, u1 = (glyph.x + glyph.width) / result.width, v1 = (glyph.y + glyph.height) / result.height;
        data.push(x0, y0, u0, v0, x1, y0, u1, v0, x0, y1, u0, v1, x1, y0, u1, v0, x1, y1, u1, v1, x0, y1, u0, v1);
      }
      pen += glyph.xadvance * scale;
      previous = id;
    }
    width = Math.max(width, pen - origin[0]);
  });
  return { data: new Float32Array(data), width, height: text.split("\n").length * result.lineHeight * scale };
}

function MsdfPreview({ result }: { result: MsdfResult }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState(SAMPLE);
  const [size, setSize] = useState(64);
  const [backdrop, setBackdrop] = useState<"dark" | "light">("dark");
  const [failed, setFailed] = useState(false);
  const [image, setImage] = useState<ImageBitmap | null>(null);
  useEffect(() => {
    let live = true, bitmap: ImageBitmap | null = null;
    void createImageBitmap(result.png, { premultiplyAlpha: "none", colorSpaceConversion: "none" }).then((made) => { if (live) { bitmap = made; setImage(made); } else made.close(); });
    return () => { live = false; bitmap?.close(); };
  }, [result.png]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !image) return;
    const gl = element.getContext("webgl2", { premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) { setFailed(true); return; }
    const scale = size / result.settings.size;
    const layout = layoutQuads(result, text, scale, [12, 12]);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = Math.min(4096 / ratio, Math.ceil(layout.width + 24)), cssHeight = Math.min(4096 / ratio, Math.ceil(layout.height + 24));
    element.width = Math.round(cssWidth * ratio); element.height = Math.round(cssHeight * ratio);
    element.style.width = `${cssWidth}px`; element.style.height = `${cssHeight}px`;
    const compile = (type: number, source: string) => { const shader = gl.createShader(type)!; gl.shaderSource(shader, source); gl.compileShader(shader); return shader; };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { setFailed(true); return; }
    gl.useProgram(program);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, layout.data, gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position"), uv = gl.getAttribLocation(program, "uv");
    gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);
    gl.uniform2f(gl.getUniformLocation(program, "viewport"), cssWidth, cssHeight);
    gl.uniform1f(gl.getUniformLocation(program, "pxRange"), result.settings.range);
    gl.uniform1i(gl.getUniformLocation(program, "single"), result.settings.type === "sdf" ? 1 : 0);
    const dark = backdrop === "dark";
    gl.uniform3f(gl.getUniformLocation(program, "color"), dark ? 1 : 0.11, dark ? 1 : 0.09, dark ? 1 : 0.14);
    gl.viewport(0, 0, element.width, element.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, layout.data.length / 4);
    return () => { gl.deleteBuffer(buffer); gl.deleteTexture(texture); gl.deleteProgram(program); };
  }, [image, result, text, size, backdrop]);

  return (
    <Panel title="Live preview" actions={<span className="text-xs text-muted-foreground">Rendered with an MSDF shader</span>}>
      <textarea aria-label="Preview text" rows={2} className={cn(inputClass, "h-auto py-2")} value={text} onChange={(event) => setText(event.target.value)} />
      <div className="mt-3 grid gap-1">
        <div className="flex justify-between text-xs"><label htmlFor="msdf-preview-size" className="font-medium text-foreground/85">Text size</label><span className="tabular-nums text-muted-foreground">{size} px · {(size / result.settings.size).toFixed(1)}× the atlas</span></div>
        <input id="msdf-preview-size" type="range" min={8} max={320} step={1} value={size} onChange={(event) => setSize(Number(event.target.value))} />
      </div>
      <div className={cn("mt-3 max-h-[420px] overflow-auto rounded-xl border-2 border-border p-2", backdrop === "dark" ? "bg-[#1d1726]" : "bg-[#f4efe6]")}>
        {failed ? <p className="p-2 text-sm text-muted-foreground">This browser can’t show the preview (it needs WebGL 2). The files are fine.</p> : <canvas ref={canvas} className="block max-w-none" role="img" aria-label={`Preview of “${text}” rendered from the MSDF atlas at ${size} px`} />}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <PresetPicker size="sm" label="Preview background" value={backdrop} onChange={(value) => value && setBackdrop(value)} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
      </div>
    </Panel>
  );
}

export function MsdfBuilder({ file }: { file: File }) {
  const [settings, setSettingsState] = useState<Settings>({ ...MSDF_DEFAULTS, preset: "ascii", custom: "", format: "xml" });
  const set = (patch: Partial<Settings>) => setSettingsState((current) => ({ ...current, ...patch }));
  const job = useWorkerJob<MsdfRequest, MsdfResult>(workerFactory, "The MSDF font couldn’t be built. Reload the page and retry.");
  const [result, setResult] = useState<MsdfResult | null>(null);
  const [zipping, setZipping] = useState(false);
  const pngUrl = useObjectUrl(result?.png);
  const points = useMemo(() => { try { return { list: charset(settings.preset, settings.custom), error: "" }; } catch (problem) { return { list: [], error: problem instanceof Error ? problem.message : "Check the characters." }; } }, [settings.preset, settings.custom]);
  const { run } = job;
  const { type, size, range, spacing, powerOfTwo, maxSize } = settings;

  useEffect(() => {
    if (!points.list.length) return;
    const timer = setTimeout(() => {
      void run({ font: file, points: points.list, settings: { type, size, range, spacing, powerOfTwo, maxSize } }, "Starting").then((next) => { if (next) setResult(next); });
    }, 250);
    return () => clearTimeout(timer);
  }, [file, points, type, size, range, spacing, powerOfTwo, maxSize, run]);

  const face = result?.name || file.name.replace(/\.[^.]+$/, "");
  const base = result ? `${face.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "font"}-${result.settings.type}-${result.settings.size}` : "";
  const format = FORMATS[settings.format];
  const data = result ? new Blob([dataFile(result, settings.format, `${base}.png`)], { type: format.mime }) : null;
  const dataName = result ? `${base}${settings.format === "atlas" ? ".atlas" : ""}.${format.extension}` : "";
  const downloadAll = async () => {
    if (!result || !data) return;
    setZipping(true);
    try { downloadBlob(await createZip([{ name: `${base}.png`, blob: result.png }, { name: dataName, blob: data }]), `${base}.zip`); }
    finally { setZipping(false); }
  };

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,1.15fr)]">
        <div className="grid min-w-0 gap-4">
          <Panel title="Characters">
            <div className="grid gap-4">
              <div className="grid gap-1.5">
                <PresetPicker size="sm" label="Character set" value={settings.preset} onChange={(preset) => preset && set({ preset })} options={CHARSETS.map((item) => ({ value: item.value, label: item.label }))} />
                <p className="text-xs text-muted-foreground">{CHARSETS.find((item) => item.value === settings.preset)?.hint}</p>
              </div>
              {settings.preset === "custom" && (
                <div className="grid gap-1.5">
                  <label htmlFor="msdf-custom-chars" className="text-[13px] font-medium text-foreground/85">Characters to include</label>
                  <textarea id="msdf-custom-chars" rows={3} className={cn(inputClass, "h-auto py-2 font-mono")} value={settings.custom} onChange={(event) => set({ custom: event.target.value })} placeholder="Paste every character your game uses" />
                </div>
              )}
              {points.error ? <p role="status" className="text-xs text-danger">{points.error}</p> : <p className="text-xs text-muted-foreground">{points.list.length} characters including the space</p>}
            </div>
          </Panel>
          <Panel title="Distance field">
            <div className="grid gap-4">
              <SelectField<FieldType> label="Field type" value={settings.type} onChange={(value) => set({ type: value })} options={TYPES} hint={TYPES.find((item) => item.value === settings.type)?.hint} />
              <SelectField label="Glyph size in the atlas" value={settings.size} onChange={(value) => set({ size: value })} options={[24, 32, 42, 48, 64, 96].map((value) => ({ value, label: `${value} px per em${value === 42 ? " (a good default)" : ""}` }))} hint="Text still scales to any size; a bigger atlas keeps thin strokes and small details." />
              <SelectField label="Distance range" value={settings.range} onChange={(value) => set({ range: value })} options={[2, 4, 6, 8, 12, 16].map((value) => ({ value, label: `${value} px${value === 4 ? " (most text)" : ""}` }))} hint="Wider leaves room for outlines and glows, and keeps edges smooth when text is drawn small." />
            </div>
          </Panel>
          <Panel title="Atlas & file">
            <div className="grid gap-4">
              <SelectField<MsdfFormat> label="Font file format" value={settings.format} onChange={(value) => set({ format: value })} options={(Object.keys(FORMATS) as MsdfFormat[]).map((key) => ({ value: key, label: FORMATS[key].label }))} />
              <AdvancedPanel title="Packing" summary={`${settings.spacing}px spacing · ${settings.powerOfTwo ? "power of two" : "tight"}`}>
                <div className="grid gap-4">
                  <NumberField label="Spacing" suffix="px" value={settings.spacing} max={16} onChange={(value) => set({ spacing: value })} hint="Gap between glyphs, on top of each glyph's distance margin" />
                  <SwitchField label="Power-of-two atlas" checked={settings.powerOfTwo} onChange={(value) => set({ powerOfTwo: value })} />
                  <SelectField label="Largest atlas" value={settings.maxSize} onChange={(value) => set({ maxSize: value })} options={[1024, 2048, 4096].map((value) => ({ value, label: `${value} × ${value}` }))} />
                </div>
              </AdvancedPanel>
            </div>
          </Panel>
        </div>

        <div className="grid min-w-0 gap-4 lg:sticky lg:top-24">
          {job.busy && <JobProgressBar progress={job.progress} onCancel={job.cancel} />}
          {result ? <MsdfPreview result={result} /> : !job.error && <Panel title="Live preview"><p className="text-sm text-muted-foreground">Building the atlas…</p></Panel>}
          {result && pngUrl && (
            <Panel title="Atlas" actions={<span className="text-xs tabular-nums text-muted-foreground">{result.width} × {result.height} · {formatBytes(result.png.size)}</span>}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img src={pngUrl} alt={`MSDF atlas with ${result.glyphs.length} glyphs`} className="mx-auto block max-h-80 w-auto max-w-full rounded-xl border-2 border-border" />
            </Panel>
          )}
        </div>
      </div>
      {job.error && <ErrorNote>{job.error}</ErrorNote>}
      {result && data && (
        <>
          <ResultList
            title="MSDF font ready"
            compare={false}
            onDownloadAll={() => void downloadAll()}
            downloadAllBusy={zipping}
            items={[
              { id: "png", name: `${base}.png`, before: 0, after: result.png.size, detail: `${result.width} × ${result.height} ${result.settings.type.toUpperCase()} atlas · ${result.glyphs.length} glyphs · range ${result.settings.range} px`, warnings: result.missing.length ? [`${result.missing.length} characters are not in this font and were left out: ${result.missing.slice(0, 12).map((point) => String.fromCodePoint(point)).join(" ")}${result.missing.length > 12 ? " …" : ""}`] : [], onDownload: () => downloadBlob(result.png, `${base}.png`) },
              { id: "data", name: dataName, before: 0, after: data.size, detail: `${format.label} · line height ${result.lineHeight}px · ${result.kernings.length} kerning pairs`, onDownload: () => downloadBlob(data, dataName) },
            ]}
          />
          {settings.format === "xml" && (
            <Panel title="Use it in PixiJS">
              <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-[12px] leading-relaxed"><code>{`import { Assets, BitmapText } from "pixi.js";\n\n// Keep ${base}.png next to the font file.\nawait Assets.load("${dataName}");\nconst label = new BitmapText({\n  text: "Hello",\n  style: { fontFamily: ${JSON.stringify(face)}, fontSize: 96 },\n});`}</code></pre>
              <p className="mt-2 text-xs text-muted-foreground">PixiJS reads the distance field from the XML and switches to its MSDF shader, so the text stays sharp at any size. Use the XML file: PixiJS skips the distance field in the .fnt text format and would draw the atlas as a plain bitmap.</p>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
