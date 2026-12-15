"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Type } from "lucide-react";
import { AdvancedPanel } from "@/components/tool/AdvancedPanel";
import { DropZone } from "@/components/tool/DropZone";
import { PresetPicker } from "@/components/tool/PresetPicker";
import { ResultList } from "@/components/tool/ResultList";
import { formatBytes } from "@/lib/format";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ColorField, ErrorNote, FileBar, NumberField, Panel, SelectField, SwitchField, inputClass } from "@/tools/game-kit/ui";
import { CHARSETS, FONT_LIMITS, FORMATS, charset, type CharsetPreset, type FntFormat } from "./font";
import { drawAtlasText, loadFontFile, renderFont, type RenderedFont } from "./render";
import { MsdfBuilder } from "./MsdfFont";

const INSTALLED = ["Arial", "Georgia", "Verdana", "Trebuchet MS", "Courier New", "Times New Roman", "Impact", "sans-serif", "serif", "monospace"];
const SAMPLE = "The quick brown fox jumps over the lazy dog.\nSCORE 0123456789 · AVATAR Wave";

interface Settings {
  size: number;
  preset: CharsetPreset;
  custom: string;
  pixel: boolean;
  color: string;
  outline: boolean; outlineWidth: number; outlineColor: string;
  shadow: boolean; shadowX: number; shadowY: number; shadowColor: string;
  tracking: number;
  padding: number;
  spacing: number;
  powerOfTwo: boolean;
  maxSize: number;
  format: FntFormat;
}

const DEFAULTS: Settings = {
  size: 32, preset: "ascii", custom: "", pixel: false, color: "#ffffff",
  outline: false, outlineWidth: 2, outlineColor: "#16120e",
  shadow: false, shadowX: 2, shadowY: 2, shadowColor: "#16120e",
  tracking: 0, padding: 1, spacing: 1, powerOfTwo: true, maxSize: 2048, format: "text",
};

interface Built { font: RenderedFont; png: Blob; data: Blob; base: string; dataName: string }

export default function BitmapFont({ mode = "bitmap" }: { mode?: "bitmap" | "msdf" }) {
  const [kind, setKind] = useState<"bitmap" | "msdf">(mode);
  const [source, setSource] = useState<"upload" | "installed">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [installed, setInstalled] = useState("Georgia");
  const [settings, setSettingsState] = useState<Settings>(DEFAULTS);
  const [built, setBuilt] = useState<Built | null>(null);
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [zipping, setZipping] = useState(false);
  const generation = useRef(0);
  const pngUrl = useObjectUrl(built?.png);
  const set = (patch: Partial<Settings>) => setSettingsState((current) => ({ ...current, ...patch }));

  useEffect(() => {
    if (!file) { setUploaded(null); return; }
    let cancelled = false;
    setError("");
    loadFontFile(file).then((family) => { if (!cancelled) setUploaded(family); }).catch((problem: unknown) => { if (!cancelled) setError(problem instanceof Error ? problem.message : "This font could not be loaded."); });
    return () => { cancelled = true; };
  }, [file]);

  const family = source === "upload" ? uploaded : installed.trim();
  const face = source === "upload" ? (file?.name.replace(/\.[^.]+$/, "") ?? "font") : installed.trim();
  const points = useMemo(() => { try { return { list: charset(settings.preset, settings.custom), error: "" }; } catch (problem) { return { list: [], error: problem instanceof Error ? problem.message : "Check the characters." }; } }, [settings.preset, settings.custom]);

  // Rebuild shortly after any change, so the atlas and preview stay live.
  useEffect(() => {
    if (kind !== "bitmap" || !family || !points.list.length) { setBuilt(null); return; }
    const id = ++generation.current;
    const timer = setTimeout(async () => {
      setWorking("Drawing glyphs"); setError("");
      try {
        if (!Number.isInteger(settings.size) || settings.size < 4 || settings.size > FONT_LIMITS.size) throw new Error(`Choose a font size from 4 to ${FONT_LIMITS.size} px.`);
        const font = await renderFont(points.list, {
          family, size: settings.size, pixel: settings.pixel, color: settings.color,
          outline: settings.outline ? { width: settings.outlineWidth, color: settings.outlineColor } : null,
          shadow: settings.shadow ? { x: settings.shadowX, y: settings.shadowY, color: settings.shadowColor } : null,
          tracking: settings.tracking, padding: settings.padding, spacing: settings.spacing, powerOfTwo: settings.powerOfTwo, maxSize: settings.maxSize,
        }, (done, total) => { if (id === generation.current) setWorking(`Drawing glyph ${done + 1} of ${total}`); });
        if (id !== generation.current) return;
        const base = `${face.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "font"}-${settings.size}`;
        const format = FORMATS[settings.format];
        const png = await new Promise<Blob>((resolve, reject) => font.atlas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The atlas could not be encoded."))), "image/png"));
        const text = format.write({ face, size: settings.size, lineHeight: font.lineHeight, base: font.base, padding: settings.padding, spacing: settings.spacing, smooth: !settings.pixel, outline: settings.outline ? settings.outlineWidth : 0, pageFile: `${base}.png`, width: font.atlas.width, height: font.atlas.height }, font.glyphs, font.kernings);
        if (id !== generation.current) return;
        setBuilt({ font, png, data: new Blob([text], { type: settings.format === "xml" ? "application/xml" : settings.format === "json" ? "application/json" : "text/plain" }), base, dataName: `${base}.${format.extension}` });
      } catch (problem) {
        if (id === generation.current) { setBuilt(null); setError(problem instanceof Error ? problem.message : "The font could not be built."); }
      } finally { if (id === generation.current) setWorking(""); }
    }, 250);
    return () => clearTimeout(timer);
  }, [kind, family, face, points, settings]);

  const downloadAll = async () => {
    if (!built) return;
    setZipping(true);
    try { downloadBlob(await createZip([{ name: `${built.base}.png`, blob: built.png }, { name: built.dataName, blob: built.data }]), `${built.base}.zip`); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The ZIP could not be created."); }
    finally { setZipping(false); }
  };

  const kindPicker = <PresetPicker label="Kind of font" value={kind} onChange={(value) => value && setKind(value)} options={[{ value: "bitmap", label: "Bitmap font", hint: "Pixels drawn at one size, with color, outline and shadow" }, { value: "msdf", label: "MSDF font", hint: "Sharp at any size, for WebGL engines like PixiJS and three.js" }]} className="sm:!grid-cols-2" />;

  if (kind === "msdf") {
    const unsupported = file && !/\.(ttf|otf)$/i.test(file.name);
    return (
      <div className="grid gap-4">
        {kindPicker}
        <DropZone accept=".ttf,.otf,font/ttf,font/otf" multiple={false} compact={!!file} onFiles={(files) => setFile(files[0] ?? null)} title="Drop a font to make an MSDF font" hint={file ? "Drop another font to replace this one" : "TTF or OTF · up to 20 MB"} icon={<Type aria-hidden />} buttonLabel="Choose a font" footer={<span className="text-muted-foreground">Use a font whose license allows embedding in games.</span>} />
        {file && <FileBar name={file.name} detail={formatBytes(file.size)} onRemove={() => setFile(null)} />}
        {unsupported ? <ErrorNote>MSDF fonts need the font&apos;s outlines, so use a TTF or OTF file. WOFF and WOFF2 web fonts are compressed; download the TTF instead (Google Fonts gives TTF files).</ErrorNote>
          : file && file.size > FONT_LIMITS.fontBytes ? <ErrorNote>Choose a font file up to 20 MB.</ErrorNote>
            : file && <MsdfBuilder key={`${file.name}:${file.size}:${file.lastModified}`} file={file} />}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      {kindPicker}
      <PresetPicker label="Font source" value={source} onChange={(value) => value && setSource(value)} options={[{ value: "upload", label: "Upload a font file", hint: "TTF, OTF, WOFF or WOFF2" }, { value: "installed", label: "Use an installed font", hint: "Fonts on this computer" }]} className="sm:!grid-cols-2" />

      {source === "upload" ? (
        <>
          <DropZone accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" multiple={false} compact={!!file} onFiles={(files) => setFile(files[0] ?? null)} title="Drop a font to make a bitmap font" hint={file ? "Drop another font to replace this one" : "TTF, OTF, WOFF or WOFF2 · up to 20 MB"} icon={<Type aria-hidden />} buttonLabel="Choose a font" footer={<span className="text-muted-foreground">Use a font whose license allows embedding in games.</span>} />
          {file && <FileBar name={file.name} detail={`${formatBytes(file.size)}${uploaded ? " · loaded" : error ? "" : " · loading…"}`} busy={!uploaded && !error} onRemove={() => { setFile(null); setBuilt(null); }} />}
        </>
      ) : (
        <Panel title="Installed font">
          <div className="grid gap-2">
            <label htmlFor="installed-font" className="text-[13px] font-medium text-foreground/85">Font name</label>
            <input id="installed-font" list="installed-fonts" className={inputClass} value={installed} onChange={(event) => setInstalled(event.target.value)} spellCheck={false} />
            <datalist id="installed-fonts">{INSTALLED.map((name) => <option key={name} value={name} />)}</datalist>
            <p className="text-xs text-muted-foreground">Type any font installed on this computer, for example “Arial”.</p>
          </div>
        </Panel>
      )}

      {family && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,1.15fr)]">
          <div className="grid gap-4">
            <Panel title="Characters">
              <div className="grid gap-4">
                <div className="grid gap-1.5">
                  <NumberField label="Size" suffix="px" value={settings.size} min={4} max={FONT_LIMITS.size} onChange={(size) => set({ size })} />
                  <PresetPicker size="sm" label="Common sizes" value={settings.size} onChange={(size) => size && set({ size })} options={[8, 12, 16, 24, 32, 48, 64].map((size) => ({ value: size, label: `${size}` }))} />
                </div>
                <div className="grid gap-1.5">
                  <PresetPicker size="sm" label="Character set" value={settings.preset} onChange={(preset) => preset && set({ preset })} options={CHARSETS.map((item) => ({ value: item.value, label: item.label }))} />
                  <p className="text-xs text-muted-foreground">{CHARSETS.find((item) => item.value === settings.preset)?.hint}</p>
                </div>
                {settings.preset === "custom" && (
                  <div className="grid gap-1.5">
                    <label htmlFor="custom-chars" className="text-[13px] font-medium text-foreground/85">Characters to include</label>
                    <textarea id="custom-chars" rows={3} className={cn(inputClass, "h-auto py-2 font-mono")} value={settings.custom} onChange={(event) => set({ custom: event.target.value })} placeholder="Paste every character your game uses" />
                  </div>
                )}
                {points.error ? <p role="status" className="text-xs text-danger">{points.error}</p> : <p className="text-xs text-muted-foreground">{points.list.length} characters including the space</p>}
                <SwitchField label="Pixel font" hint="Hard edges with no anti-aliasing. Use the font's native size or a multiple of it." checked={settings.pixel} onChange={(pixel) => set({ pixel })} />
              </div>
            </Panel>

            <Panel title="Style">
              <div className="grid gap-4">
                <ColorField label="Color" value={settings.color} onChange={(color) => set({ color })} />
                <p className="-mt-2 text-xs text-muted-foreground">White lets the engine tint the text any color.</p>
                <SwitchField label="Outline" checked={settings.outline} onChange={(outline) => set({ outline })} />
                {settings.outline && <div className="grid grid-cols-2 gap-3"><NumberField label="Width" suffix="px" value={settings.outlineWidth} min={1} max={16} onChange={(outlineWidth) => set({ outlineWidth })} /><ColorField label="Outline color" value={settings.outlineColor} onChange={(outlineColor) => set({ outlineColor })} /></div>}
                <SwitchField label="Drop shadow" checked={settings.shadow} onChange={(shadow) => set({ shadow })} />
                {settings.shadow && <div className="grid grid-cols-3 gap-3"><NumberField label="X" suffix="px" value={settings.shadowX} min={-16} max={16} onChange={(shadowX) => set({ shadowX })} /><NumberField label="Y" suffix="px" value={settings.shadowY} min={-16} max={16} onChange={(shadowY) => set({ shadowY })} /><ColorField label="Shadow" value={settings.shadowColor} onChange={(shadowColor) => set({ shadowColor })} /></div>}
                <NumberField label="Letter spacing" suffix="px" value={settings.tracking} min={-16} max={64} onChange={(tracking) => set({ tracking })} hint="Added to every character's advance." />
              </div>
            </Panel>

            <Panel title="Atlas & file">
              <div className="grid gap-4">
                <SelectField<FntFormat> label="Font file format" value={settings.format} onChange={(format) => set({ format })} options={(Object.keys(FORMATS) as FntFormat[]).map((key) => ({ value: key, label: `${FORMATS[key].label} · ${FORMATS[key].engines}` }))} />
                <AdvancedPanel title="Packing" summary={`${settings.padding}px padding · ${settings.spacing}px spacing · ${settings.powerOfTwo ? "power of two" : "tight"}`}>
                  <div className="grid gap-4">
                    <div className="grid grid-cols-2 gap-3">
                      <NumberField label="Padding" suffix="px" value={settings.padding} max={16} onChange={(padding) => set({ padding })} hint="Space kept around each glyph" />
                      <NumberField label="Spacing" suffix="px" value={settings.spacing} max={16} onChange={(spacing) => set({ spacing })} hint="Gap between glyphs" />
                    </div>
                    <SwitchField label="Power-of-two atlas" checked={settings.powerOfTwo} onChange={(powerOfTwo) => set({ powerOfTwo })} />
                    <SelectField label="Largest atlas" value={settings.maxSize} onChange={(maxSize) => set({ maxSize })} options={[1024, 2048, 4096].map((size) => ({ value: size, label: `${size} × ${size}` }))} />
                  </div>
                </AdvancedPanel>
              </div>
            </Panel>
          </div>

          <div className="grid gap-4 lg:sticky lg:top-24">
            {built ? <Preview built={built} /> : <Panel title="Preview"><p className="text-sm text-muted-foreground">{working || "Waiting for the font…"}</p></Panel>}
            {built && pngUrl && (
              <Panel title="Atlas" actions={<span className="text-xs tabular-nums text-muted-foreground">{built.font.atlas.width} × {built.font.atlas.height} · {formatBytes(built.png.size)}</span>}>
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                <img src={pngUrl} alt={`Font atlas with ${built.font.glyphs.length} glyphs`} className="mx-auto block max-h-80 w-auto max-w-full rounded-xl border-2 border-border bg-[#2a2433] [image-rendering:pixelated]" />
              </Panel>
            )}
          </div>
        </div>
      )}

      {working && built && <p role="status" className="text-xs text-muted-foreground">{working}…</p>}
      {error && <ErrorNote>{error}</ErrorNote>}

      {built && (
        <ResultList
          title="Bitmap font ready"
          compare={false}
          onDownloadAll={() => void downloadAll()}
          downloadAllBusy={zipping}
          items={[
            { id: "png", name: `${built.base}.png`, before: 0, after: built.png.size, detail: `${built.font.atlas.width} × ${built.font.atlas.height} atlas · ${built.font.glyphs.length} glyphs`, warnings: built.font.missing.length ? [`${built.font.missing.length} characters are not in this font and were left out: ${built.font.missing.slice(0, 12).map((point) => String.fromCodePoint(point)).join(" ")}${built.font.missing.length > 12 ? " …" : ""}`] : [], onDownload: () => downloadBlob(built.png, `${built.base}.png`) },
            { id: "data", name: built.dataName, before: 0, after: built.data.size, detail: `${FORMATS[settings.format].label} · line height ${built.font.lineHeight}px · ${built.font.kernings.length} kerning pairs`, onDownload: () => downloadBlob(built.data, built.dataName) },
          ]}
        />
      )}
    </div>
  );
}

/** Text drawn from the atlas with the exported metrics, as an engine would draw it. */
function Preview({ built }: { built: Built }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState(SAMPLE);
  const [scale, setScale] = useState(1);
  const [backdrop, setBackdrop] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const byId = new Map(built.font.glyphs.map((glyph) => [glyph.id, glyph]));
    const lines = text.split("\n");
    const width = Math.max(1, ...lines.map((line) => [...line].reduce((sum, char) => sum + (byId.get(char.codePointAt(0)!)?.xadvance ?? 0), 0))) + 16;
    const height = lines.length * built.font.lineHeight + 16;
    element.width = Math.min(4096, Math.ceil(width * scale)); element.height = Math.min(4096, Math.ceil(height * scale));
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawAtlasText(ctx, built.font, text, 8, 8);
  }, [built, text, scale]);
  return (
    <Panel title="Live preview" actions={<span className="text-xs text-muted-foreground">Drawn from the atlas</span>}>
      <textarea aria-label="Preview text" rows={2} className={cn(inputClass, "h-auto py-2")} value={text} onChange={(event) => setText(event.target.value)} />
      <div className={cn("mt-3 overflow-auto rounded-xl border-2 border-border p-2", backdrop === "dark" ? "bg-[#1d1726]" : "bg-[#f4efe6]")}>
        <canvas ref={canvas} className="block max-w-none [image-rendering:pixelated]" aria-label={`Preview of “${text}” drawn with the bitmap font`} role="img" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <PresetPicker size="sm" label="Preview zoom" value={scale} onChange={(value) => value && setScale(value)} options={[1, 2, 3].map((value) => ({ value, label: `${value}×` }))} />
        <PresetPicker size="sm" label="Preview background" value={backdrop} onChange={(value) => value && setBackdrop(value)} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />
      </div>
    </Panel>
  );
}
