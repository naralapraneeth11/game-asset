"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Play, Shapes, Trash2, Undo2, X } from "lucide-react";
import { DropZone } from "@/components/tool/DropZone";
import { buttonClass } from "@/components/tool/buttons";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { createZip, downloadBlob } from "@/tools/local-files/download";
import { ErrorNote, JobProgressBar, Panel, SelectField, SwitchField, inputClass } from "@/tools/game-kit/ui";
import { useWorkerJob } from "@/tools/game-kit/useWorkerJob";
import { Slider } from "@/tools/palette-reducer/views";
import { isSimple, keyedAlpha, type Point, type Polygon } from "./geometry";
import { EXPORT_DEFAULTS, arcadeSnippet, genericJson, godotName, godotScene, phaserJson, phaserSnippet, unityClassName, unityScript, type BodyType, type ExportSettings, type SpriteShape, type Target } from "./exports";
import { MAX_PART_VERTICES, TRACE_DEFAULTS, partsOf, vertexCount, type Body, type ShapeKind, type TraceSettings, type Traced } from "./shapes";
import type { TraceRequest, TraceResult } from "./collision.worker";

/** Which page this is, which picks the export target to start with. */
export type CollisionMode = "auto" | "godot" | "phaser";

const ACCEPT = ".png,.webp,.gif,.bmp,image/png,image/webp,image/gif";
const workerFactory = () => new Worker(new URL("./collision.worker.ts", import.meta.url), { type: "module" });
const MAX_SPRITES = 200;
const SHAPES: { value: ShapeKind; label: string }[] = [{ value: "outline", label: "Traced outline" }, { value: "hull", label: "Convex hull" }, { value: "box", label: "Box" }, { value: "circle", label: "Circle" }];
const TARGETS: { value: Target; label: string }[] = [{ value: "phaser", label: "Phaser 3 · Matter.js (JSON)" }, { value: "godot", label: "Godot 4 (scene)" }, { value: "unity", label: "Unity (C# script)" }, { value: "json", label: "Box2D · Planck.js · LÖVE (JSON)" }];
const PART_HUES = [24, 200, 140, 280, 50, 330, 180, 100];

interface Sprite {
  id: string;
  file: File;
  name: string;
  bitmap: ImageBitmap | null;
  width: number;
  height: number;
  shape: ShapeKind;
  traced: Traced | null;
  body: Body | null;
  edited: boolean;
  error: string;
}

const stemOf = (name: string) => name.replace(/\.[^.]+$/, "") || "sprite";

/** The sprite with its keyed background color made transparent, for display. */
async function keyedBitmap(bitmap: ImageBitmap, key: readonly [number, number, number]): Promise<ImageBitmap> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const alpha = keyedAlpha(image.data, key);
  for (let index = 0; index < alpha.length; index++) image.data[index * 4 + 3] = alpha[index];
  context.putImageData(image, 0, 0);
  return createImageBitmap(canvas);
}

/** Convex parts per body, cached by body, with whether every outline is a simple polygon. */
const partsCache = new WeakMap<Body, { parts: Polygon[][]; valid: boolean }>();
function partsFor(body: Body): { parts: Polygon[][]; valid: boolean } {
  let entry = partsCache.get(body);
  if (!entry) {
    const valid = body.polygons.every((polygon) => polygon.length >= 3 && isSimple(polygon));
    entry = { parts: valid ? partsOf(body) : [], valid };
    partsCache.set(body, entry);
  }
  return entry;
}

/* --------------------------------------------------------------- editor */

type Handle = { kind: "vertex"; polygon: number; index: number } | { kind: "center" } | { kind: "radius" };

function ShapeEditor({ sprite, body, parts, showParts, onChange, onUndo, dark }: { sprite: Sprite; body: Body; parts: Polygon[][] | null; showParts: boolean; onChange: (body: Body, commit: boolean) => void; onUndo: () => void; dark: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const [selected, setSelected] = useState<Handle | null>(null);
  const drag = useRef<{ handle: Handle; body: Body } | null>(null);
  const [cursor, setCursor] = useState("default");

  useEffect(() => {
    const element = wrap.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setSelected(null), [sprite.id]);

  const pad = 28;
  const fit = Math.min((width - pad * 2) / sprite.width, 520 / sprite.height, 8);
  const scale = fit >= 2 ? Math.floor(fit) : fit;
  const height = Math.round(sprite.height * scale + pad * 2);
  const left = (width - sprite.width * scale) / 2, top = pad;
  const toScreen = useCallback(([x, y]: Point): Point => [left + x * scale, top + y * scale], [left, top, scale]);
  const toImage = useCallback((x: number, y: number): Point => [Math.round(((x - left) / scale) * 10) / 10, Math.round(((y - top) / scale) * 10) / 10], [left, top, scale]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    element.width = Math.round(width * ratio); element.height = Math.round(height * ratio);
    const context = element.getContext("2d")!;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const cell = 10;
    for (let y = 0; y < height; y += cell) for (let x = 0; x < width; x += cell) {
      context.fillStyle = ((x + y) / cell) % 2 ? (dark ? "#2a2533" : "#efe9e0") : (dark ? "#231f2b" : "#f8f4ee");
      context.fillRect(x, y, cell, cell);
    }
    if (sprite.bitmap) {
      context.imageSmoothingEnabled = scale < 2;
      context.drawImage(sprite.bitmap, left, top, sprite.width * scale, sprite.height * scale);
    }
    context.strokeStyle = dark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.15)";
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    context.strokeRect(left - 0.5, top - 0.5, sprite.width * scale + 1, sprite.height * scale + 1);
    context.setLineDash([]);
    const path = (polygon: readonly Point[]) => { context.beginPath(); polygon.forEach((point, index) => { const [x, y] = toScreen(point); if (index) context.lineTo(x, y); else context.moveTo(x, y); }); context.closePath(); };
    if (showParts && parts) {
      let hue = 0;
      for (const set of parts) for (const part of set) {
        path(part);
        context.fillStyle = `hsla(${PART_HUES[hue++ % PART_HUES.length]}, 85%, 55%, 0.28)`;
        context.fill();
        context.strokeStyle = `hsla(${PART_HUES[(hue - 1) % PART_HUES.length]}, 85%, 45%, 0.7)`;
        context.lineWidth = 1;
        context.stroke();
      }
    }
    const accent = "#ff6b2c";
    context.lineWidth = 2;
    context.strokeStyle = accent;
    for (const polygon of body.polygons) { path(polygon); context.stroke(); }
    const handle = (point: Point, active: boolean) => {
      const [x, y] = toScreen(point);
      context.beginPath(); context.arc(x, y, active ? 6 : 4.5, 0, Math.PI * 2);
      context.fillStyle = active ? accent : "#ffffff"; context.fill();
      context.lineWidth = 1.5; context.strokeStyle = "#1c1a22"; context.stroke();
    };
    body.polygons.forEach((polygon, p) => polygon.forEach((point, index) => handle(point, selected?.kind === "vertex" && selected.polygon === p && selected.index === index)));
    if (body.circle) {
      const [cx, cy] = toScreen([body.circle.x, body.circle.y]);
      context.beginPath(); context.arc(cx, cy, body.circle.radius * scale, 0, Math.PI * 2);
      if (showParts) { context.fillStyle = "hsla(24, 85%, 55%, 0.22)"; context.fill(); }
      context.lineWidth = 2; context.strokeStyle = accent; context.stroke();
      handle([body.circle.x, body.circle.y], selected?.kind === "center");
      handle([body.circle.x + body.circle.radius, body.circle.y], selected?.kind === "radius");
    }
  }, [body, parts, showParts, sprite, width, height, scale, left, top, toScreen, selected, dark]);

  const hit = (x: number, y: number): Handle | null => {
    let best: Handle | null = null, distance = 10;
    body.polygons.forEach((polygon, p) => polygon.forEach((point, index) => {
      const [sx, sy] = toScreen(point); const d = Math.hypot(sx - x, sy - y);
      if (d < distance) { distance = d; best = { kind: "vertex", polygon: p, index }; }
    }));
    if (body.circle) {
      const [cx, cy] = toScreen([body.circle.x, body.circle.y]);
      const [rx, ry] = toScreen([body.circle.x + body.circle.radius, body.circle.y]);
      if (Math.hypot(rx - x, ry - y) < distance) { distance = Math.hypot(rx - x, ry - y); best = { kind: "radius" }; }
      if (Math.hypot(cx - x, cy - y) < distance) best = { kind: "center" };
    }
    return best;
  };
  const local = (event: React.PointerEvent | React.MouseEvent) => { const rect = canvas.current!.getBoundingClientRect(); return [event.clientX - rect.left, event.clientY - rect.top] as const; };
  const moved = (current: Body, handle: Handle, to: Point): Body => {
    if (handle.kind === "vertex") return { ...current, polygons: current.polygons.map((polygon, p) => (p === handle.polygon ? polygon.map((point, index) => (index === handle.index ? to : point)) : polygon)) };
    if (!current.circle) return current;
    if (handle.kind === "center") return { ...current, circle: { ...current.circle, x: to[0], y: to[1] } };
    return { ...current, circle: { ...current.circle, radius: Math.max(1, Math.round(Math.hypot(to[0] - current.circle.x, to[1] - current.circle.y) * 10) / 10) } };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = local(event);
    const handle = hit(x, y);
    setSelected(handle);
    if (handle) { drag.current = { handle, body }; event.currentTarget.setPointerCapture(event.pointerId); setCursor("grabbing"); }
  };
  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = local(event);
    if (!drag.current) { setCursor(hit(x, y) ? "grab" : "crosshair"); return; }
    const next = moved(drag.current.body, drag.current.handle, toImage(x, y));
    drag.current.body = next;
    onChange(next, false);
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    const final = drag.current.body;
    drag.current = null; setCursor("grab");
    onChange(final, true);
  };
  const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const [x, y] = local(event);
    let best: { polygon: number; index: number; point: Point } | null = null, distance = 10;
    body.polygons.forEach((polygon, p) => polygon.forEach((a, index) => {
      const b = polygon[(index + 1) % polygon.length];
      const [ax, ay] = toScreen(a), [bx, by] = toScreen(b);
      const length = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
      const d = Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y);
      if (d < distance && t > 0.02 && t < 0.98) { distance = d; best = { polygon: p, index, point: toImage(ax + t * (bx - ax), ay + t * (by - ay)) }; }
    }));
    if (!best) return;
    const { polygon: target, index, point } = best;
    onChange({ ...body, polygons: body.polygons.map((polygon, p) => (p === target ? [...polygon.slice(0, index + 1), point, ...polygon.slice(index + 1)] : polygon)) }, true);
    setSelected({ kind: "vertex", polygon: target, index: index + 1 });
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); onUndo(); return; }
    const vertices = body.polygons.flatMap((polygon, p) => polygon.map((_, index) => ({ kind: "vertex" as const, polygon: p, index })));
    if (event.key === "]" || event.key === "[") {
      if (!vertices.length) return;
      event.preventDefault();
      const at = selected?.kind === "vertex" ? vertices.findIndex((v) => v.polygon === selected.polygon && v.index === selected.index) : -1;
      setSelected(vertices[(at + (event.key === "]" ? 1 : -1) + vertices.length) % vertices.length]);
      return;
    }
    if (!selected) return;
    if ((event.key === "Delete" || event.key === "Backspace") && selected.kind === "vertex") {
      event.preventDefault();
      if (body.polygons[selected.polygon].length <= 3) return;
      onChange({ ...body, polygons: body.polygons.map((polygon, p) => (p === selected.polygon ? polygon.filter((_, index) => index !== selected.index) : polygon)) }, true);
      setSelected(null);
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const delta: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (delta[event.key]) {
      event.preventDefault();
      let point: Point;
      if (selected.kind === "vertex") point = body.polygons[selected.polygon][selected.index];
      else if (body.circle && selected.kind === "center") point = [body.circle.x, body.circle.y];
      else if (body.circle) point = [body.circle.x + body.circle.radius, body.circle.y];
      else return;
      onChange(moved(body, selected, [point[0] + delta[event.key][0], point[1] + delta[event.key][1]]), true);
    }
  };

  const points = vertexCount(body);
  return (
    <div ref={wrap} className="grid min-w-0 gap-2">
      <canvas
        ref={canvas}
        tabIndex={0}
        role="application"
        aria-label={`Collision shape of ${sprite.file.name}: ${body.circle ? "a circle" : `${body.polygons.length} ${body.polygons.length === 1 ? "polygon" : "polygons"} with ${points} points`}`}
        aria-describedby="collision-editor-help"
        className="block touch-none rounded-xl border-2 border-border outline-none focus-visible:border-line"
        style={{ width, height, cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
      />
      <p id="collision-editor-help" className="text-xs leading-relaxed text-muted-foreground">
        {body.circle ? "Drag the middle point to move the circle and the edge point to resize it." : "Drag points to move them. Double-click an edge to add a point; select one and press Delete to remove it."} Arrow keys nudge the selected point ([ and ] pick the next one); Ctrl+Z undoes.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------- test box */

type MatterModule = typeof import("matter-js");

/** Drops the sprites into a Matter.js world built the way Phaser reads the exported JSON. */
function TestBox({ sprites, dark }: { sprites: { sprite: Sprite; body: Body; parts: Polygon[][] }[]; dark: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<{ Matter: MatterModule; engine: import("matter-js").Engine; items: { body: import("matter-js").Body; bitmap: ImageBitmap | null; offset: Point; scale: number; width: number; height: number; outline: Polygon[] }[]; width: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [outlines, setOutlines] = useState(true);
  const outlinesRef = useRef(outlines);
  outlinesRef.current = outlines;
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const height = 360;

  useEffect(() => {
    let frame = 0, live = true;
    let grab: { constraint: import("matter-js").Constraint } | null = null;
    const element = canvas.current!, container = wrap.current!;
    const cleanups: (() => void)[] = [];
    void import("matter-js").then((imported) => {
      if (!live) return;
      const Matter = ((imported as unknown as { default?: MatterModule }).default ?? imported) as MatterModule;
      const width = Math.max(280, container.clientWidth);
      const engine = Matter.Engine.create();
      const wall = { isStatic: true, friction: 0.6 };
      Matter.Composite.add(engine.world, [
        Matter.Bodies.rectangle(width / 2, height + 25, width + 200, 50, wall),
        Matter.Bodies.rectangle(-25, height / 2, 50, height * 3, wall),
        Matter.Bodies.rectangle(width + 25, height / 2, 50, height * 3, wall),
        Matter.Bodies.rectangle(width * 0.3, height * 0.62, width * 0.34, 14, { ...wall, angle: 0.22 }),
      ]);
      world.current = { Matter, engine, items: [], width };
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.round(width * ratio); element.height = Math.round(height * ratio);
      element.style.width = `${width}px`;
      const context = element.getContext("2d")!;
      const draw = () => {
        if (!live) return;
        Matter.Engine.update(engine, 1000 / 60);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.fillStyle = darkRef.current ? "#1f1b27" : "#fbf8f3";
        context.fillRect(0, 0, width, height);
        context.fillStyle = darkRef.current ? "#4a4458" : "#d8cfc2";
        for (const body of Matter.Composite.allBodies(engine.world)) {
          if (!body.isStatic) continue;
          context.beginPath(); body.vertices.forEach((v, i) => (i ? context.lineTo(v.x, v.y) : context.moveTo(v.x, v.y))); context.closePath(); context.fill();
        }
        for (const item of world.current!.items) {
          context.save();
          context.translate(item.body.position.x, item.body.position.y);
          context.rotate(item.body.angle);
          if (item.bitmap) context.drawImage(item.bitmap, -item.offset[0] * item.scale, -item.offset[1] * item.scale, item.width * item.scale, item.height * item.scale);
          context.restore();
          if (outlinesRef.current) {
            context.strokeStyle = "rgba(255,107,44,0.9)"; context.lineWidth = 1.25;
            const parts = item.body.parts.length > 1 ? item.body.parts.slice(1) : [item.body];
            for (const part of parts) { context.beginPath(); part.vertices.forEach((v, i) => (i ? context.lineTo(v.x, v.y) : context.moveTo(v.x, v.y))); context.closePath(); context.stroke(); }
          }
        }
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
      const point = (event: PointerEvent) => { const rect = element.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
      const down = (event: PointerEvent) => {
        const at = point(event);
        const found = Matter.Query.point(world.current!.items.map((item) => item.body), at)[0];
        if (!found) return;
        element.setPointerCapture(event.pointerId);
        const local = Matter.Vector.rotate(Matter.Vector.sub(at, found.position), -found.angle);
        const constraint = Matter.Constraint.create({ pointA: at, bodyB: found, pointB: local, stiffness: 0.15, damping: 0.1, length: 0 });
        Matter.Composite.add(engine.world, constraint);
        grab = { constraint };
      };
      const move = (event: PointerEvent) => { if (grab) grab.constraint.pointA = point(event); };
      const up = () => { if (grab) { Matter.Composite.remove(engine.world, grab.constraint); grab = null; } };
      element.addEventListener("pointerdown", down); element.addEventListener("pointermove", move); element.addEventListener("pointerup", up); element.addEventListener("pointercancel", up);
      cleanups.push(() => { element.removeEventListener("pointerdown", down); element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", up); element.removeEventListener("pointercancel", up); Matter.Engine.clear(engine); });
      setReady(true);
    });
    return () => { live = false; cancelAnimationFrame(frame); cleanups.forEach((cleanup) => cleanup()); world.current = null; };
  }, []);

  const drop = () => {
    const state = world.current;
    if (!state) return;
    const { Matter, engine } = state;
    for (const { sprite, body, parts } of sprites) {
      const scale = Math.min(1, 110 / Math.max(sprite.width, sprite.height));
      let created: import("matter-js").Body;
      // The same steps as Phaser's PhysicsEditorParser: one body per convex part, joined into one.
      if (body.circle) created = Matter.Bodies.circle(body.circle.x, body.circle.y, body.circle.radius, { restitution: 0.1, friction: 0.1 });
      else {
        const pieces = parts.flat().map((part) => {
          const vertices = part.map(([x, y]) => ({ x, y }));
          Matter.Vertices.clockwiseSort(vertices);
          return Matter.Body.create({ position: Matter.Vertices.centre(vertices), vertices });
        });
        if (!pieces.length) continue;
        created = Matter.Body.create({ parts: pieces, restitution: 0.1, friction: 0.1 });
      }
      const offset: Point = [created.position.x, created.position.y];
      Matter.Body.scale(created, scale, scale);
      Matter.Body.setPosition(created, { x: 40 + Math.random() * (state.width - 80), y: -60 });
      Matter.Body.setAngle(created, (Math.random() - 0.5) * 1.2);
      Matter.Composite.add(engine.world, created);
      state.items.push({ body: created, bitmap: sprite.bitmap, offset, scale, width: sprite.width, height: sprite.height, outline: body.polygons });
    }
    while (state.items.length > 40) Matter.Composite.remove(engine.world, state.items.shift()!.body);
  };
  const clear = () => {
    const state = world.current;
    if (!state) return;
    for (const item of state.items) state.Matter.Composite.remove(state.engine.world, item.body);
    state.items = [];
  };

  return (
    <div className="grid min-w-0 gap-3">
      <div ref={wrap} className="min-w-0 overflow-hidden rounded-xl border-2 border-border">
        <canvas ref={canvas} className="block touch-none" style={{ height }} aria-label="Physics test box: the sprites fall and collide using their collision shapes" role="img" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass("primary", "md")} disabled={!ready || !sprites.length} onClick={drop}><Play className="h-4 w-4" aria-hidden />Drop {sprites.length === 1 ? "it" : "them"}</button>
        <button type="button" className={buttonClass("secondary", "md")} disabled={!ready} onClick={clear}>Clear</button>
        <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={outlines} onChange={(event) => setOutlines(event.target.checked)} />Show shapes</label>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">Bodies are built from the exported parts exactly as Phaser builds them, so what collides here collides in your game. Drag bodies to throw them.</p>
    </div>
  );
}

/* ----------------------------------------------------------------- page */

export default function CollisionShapes({ mode = "auto" }: { mode?: CollisionMode }) {
  const [sprites, setSprites] = useState<Sprite[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [settings, setSettings] = useState<Omit<TraceSettings, "shape">>(() => ({ threshold: TRACE_DEFAULTS.threshold, tolerance: TRACE_DEFAULTS.tolerance, offset: TRACE_DEFAULTS.offset, minSpeck: TRACE_DEFAULTS.minSpeck }));
  const [newShape, setNewShape] = useState<ShapeKind>("outline");
  const [target, setTarget] = useState<Target>(mode === "godot" ? "godot" : "phaser");
  const [exportSettings, setExportSettings] = useState<ExportSettings>(EXPORT_DEFAULTS);
  const [showParts, setShowParts] = useState(true);
  const [live, setLive] = useState<{ id: string; body: Body } | null>(null);
  const [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState(false);
  const history = useRef(new Map<string, Body[]>());
  const tracer = useWorkerJob<TraceRequest, TraceResult>(workerFactory, "The shapes couldn’t be traced. Reload the page and retry.");
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const pending = useRef(new Map<string, Sprite>());
  const keyedSprites = useRef(new Set<string>());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const spritesRef = useRef(sprites);
  spritesRef.current = sprites;
  const { run: runJob, cancel: cancelJob } = tracer;

  /**
   * Traces every queued sprite in one job. A newer call supersedes a running
   * one and takes over its queue, so nothing is dropped.
   */
  const flush = useCallback(async () => {
    const batch = [...pending.current.values()];
    if (!batch.length) return;
    const result = await runJob({ sprites: batch.map((sprite) => ({ id: sprite.id, file: sprite.file, shape: sprite.shape })), settings: settingsRef.current }, "Tracing");
    if (!result) return;
    const requested = new Map(batch.map((sprite) => [sprite.id, sprite]));
    for (const sprite of batch) if (pending.current.get(sprite.id) === sprite) pending.current.delete(sprite.id);
    const byId = new Map(result.map((entry) => [entry.id, entry]));
    // Opaque sprites with a keyed background are shown without it.
    const keyedImages = new Map<string, ImageBitmap>();
    for (const sprite of batch) {
      const key = byId.get(sprite.id)?.traced?.keyed;
      if (key && sprite.bitmap && !keyedSprites.current.has(sprite.id)) {
        try { keyedImages.set(sprite.id, await keyedBitmap(sprite.bitmap, key)); } catch { /* keep the original */ }
      }
    }
    keyedImages.forEach((_, id) => keyedSprites.current.add(id));
    setSprites((current) => current.map((sprite) => {
      const entry = byId.get(sprite.id), asked = requested.get(sprite.id);
      if (!entry || !asked || asked.shape !== sprite.shape || sprite.edited) return sprite;
      if (entry.error || !entry.traced) return { ...sprite, error: entry.error ?? "This image couldn’t be traced.", traced: null, body: null };
      history.current.delete(sprite.id);
      const shown = keyedImages.get(sprite.id);
      if (shown) sprite.bitmap?.close();
      return { ...sprite, bitmap: shown ?? sprite.bitmap, error: "", traced: entry.traced, body: entry.traced.body, width: entry.traced.width, height: entry.traced.height };
    }));
  }, [runJob]);
  const queue = useCallback((list: Sprite[]) => {
    for (const sprite of list) pending.current.set(sprite.id, sprite);
    void flush();
  }, [flush]);
  const cancelTracing = () => {
    cancelJob();
    const ids = new Set(pending.current.keys());
    pending.current.clear();
    setSprites((current) => current.map((sprite) => (ids.has(sprite.id) && !sprite.body ? { ...sprite, error: "Tracing was cancelled. Use Re-trace to try again." } : sprite)));
  };

  // Re-trace unedited sprites when settings change (edited ones keep their edits).
  const settingsKey = JSON.stringify(settings);
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    const timer = setTimeout(() => queue(spritesRef.current.filter((sprite) => !sprite.edited)), 220);
    return () => clearTimeout(timer);
  }, [settingsKey, queue]);

  const add = async (files: File[]) => {
    const images = files.filter((file) => /\.(png|webp|gif|bmp)$/i.test(file.name) || /^image\/(png|webp|gif|bmp)$/.test(file.type));
    const skipped = files.length - images.length;
    const room = MAX_SPRITES - sprites.length;
    const taken = images.slice(0, Math.max(0, room));
    setNotice([skipped ? `${skipped} file${skipped === 1 ? " isn't a PNG, WebP or GIF" : "s aren't PNG, WebP or GIF"} and ${skipped === 1 ? "was" : "were"} skipped.` : "", images.length > taken.length ? `Only ${MAX_SPRITES} sprites at a time.` : ""].filter(Boolean).join(" "));
    if (!taken.length) return;
    const used = new Set(sprites.map((sprite) => sprite.name));
    const added: Sprite[] = [];
    for (const file of taken) {
      let bitmap: ImageBitmap | null = null;
      try { bitmap = await createImageBitmap(file); } catch { /* reported by the tracer */ }
      let name = stemOf(file.name), n = 2;
      while (used.has(name)) name = `${stemOf(file.name)}_${n++}`;
      used.add(name);
      added.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, name, bitmap, width: bitmap?.width ?? 0, height: bitmap?.height ?? 0, shape: newShape, traced: null, body: null, edited: false, error: "" });
    }
    setSprites((current) => [...current, ...added]);
    setSelectedId((current) => current ?? added[0].id);
    queue(added);
  };

  const remove = (id: string) => {
    setSprites((current) => {
      const gone = current.find((sprite) => sprite.id === id);
      gone?.bitmap?.close();
      const rest = current.filter((sprite) => sprite.id !== id);
      if (selectedId === id) setSelectedId(rest[0]?.id ?? null);
      return rest;
    });
    history.current.delete(id);
    pending.current.delete(id);
  };
  const clearAll = () => { cancelJob(); pending.current.clear(); sprites.forEach((sprite) => sprite.bitmap?.close()); setSprites([]); setSelectedId(null); history.current.clear(); setNotice(""); };

  const selected = sprites.find((sprite) => sprite.id === selectedId) ?? null;
  const edit = (body: Body, commit: boolean) => {
    if (!selected) return;
    if (!commit) { setLive({ id: selected.id, body }); return; }
    setLive(null);
    const stack = history.current.get(selected.id) ?? [];
    if (selected.body) stack.push(selected.body);
    if (stack.length > 60) stack.shift();
    history.current.set(selected.id, stack);
    setSprites((current) => current.map((sprite) => (sprite.id === selected.id ? { ...sprite, body, edited: true } : sprite)));
  };
  const undo = () => {
    if (!selected) return;
    const stack = history.current.get(selected.id);
    const previous = stack?.pop();
    if (!previous) return;
    setSprites((current) => current.map((sprite) => (sprite.id === selected.id ? { ...sprite, body: previous, edited: stack!.length > 0 || sprite.traced?.body !== previous } : sprite)));
  };
  const setShape = (shape: ShapeKind, all = false) => {
    setNewShape(shape);
    const targets = sprites.filter((sprite) => all || sprite.id === selectedId);
    const ids = new Set(targets.map((sprite) => sprite.id));
    const next = sprites.map((sprite) => (ids.has(sprite.id) ? { ...sprite, shape, edited: false, error: "" } : sprite));
    setSprites(next);
    queue(next.filter((sprite) => ids.has(sprite.id)));
  };
  const retrace = () => {
    if (!selected) return;
    const next = { ...selected, edited: false, error: "" };
    setSprites((current) => current.map((sprite) => (sprite.id === selected.id ? next : sprite)));
    queue([next]);
  };

  const ready = sprites.filter((sprite) => sprite.body && (sprite.body.circle || sprite.body.polygons.length));
  const shapes: SpriteShape[] = useMemo(() => ready.map((sprite) => ({ name: sprite.name, fileName: sprite.file.name, width: sprite.width, height: sprite.height, body: sprite.body!, parts: partsFor(sprite.body!).parts })), [ready]);
  const invalid = ready.filter((sprite) => !partsFor(sprite.body!).valid);
  const empty = sprites.filter((sprite) => sprite.traced && !sprite.body?.circle && !sprite.body?.polygons.length);

  const bodyChoices = (kind: Target): BodyType[] => (kind === "unity" ? ["dynamic", "sensor"] : kind === "godot" ? ["dynamic", "static", "kinematic", "sensor"] : ["dynamic", "static", "sensor"]);
  const exportWith: ExportSettings = { ...exportSettings, body: bodyChoices(target).includes(exportSettings.body) ? exportSettings.body : "dynamic" };
  const download = async () => {
    if (!shapes.length || invalid.length) return;
    setDownloading(true);
    try {
      if (target === "phaser") downloadBlob(new Blob([phaserJson(shapes, exportWith)], { type: "application/json" }), "shapes.json");
      else if (target === "json") downloadBlob(new Blob([genericJson(shapes, exportWith)], { type: "application/json" }), "shapes.json");
      else {
        const files = shapes.map((shape) => target === "godot"
          ? { name: `${godotName(shape.name)}.tscn`, blob: new Blob([godotScene(shape, exportWith)], { type: "text/plain" }) }
          : { name: `${unityClassName(shape.name)}.cs`, blob: new Blob([unityScript(shape, exportWith)], { type: "text/plain" }) });
        if (files.length === 1) downloadBlob(files[0].blob, files[0].name);
        else downloadBlob(await createZip(files), target === "godot" ? "collision-scenes.zip" : "collision-scripts.zip");
      }
    } finally { setDownloading(false); }
  };

  const current = selected?.body ? (live?.id === selected.id ? live.body : selected.body) : null;
  const currentParts = current && live?.id !== selected?.id ? partsFor(current) : null;
  const partCount = currentParts?.parts.reduce((sum, set) => sum + set.length, 0) ?? 0;
  const set = <K extends keyof ExportSettings>(key: K, value: ExportSettings[K]) => setExportSettings((current) => ({ ...current, [key]: value }));
  const bodyTypes: { value: BodyType; label: string }[] = target === "godot"
    ? [{ value: "dynamic", label: "RigidBody2D (falls and bounces)" }, { value: "static", label: "StaticBody2D (walls, ground)" }, { value: "kinematic", label: "CharacterBody2D (moved by code)" }, { value: "sensor", label: "Area2D (detects overlaps)" }]
    : target === "unity" ? [{ value: "dynamic", label: "Solid collider" }, { value: "sensor", label: "Trigger (isTrigger)" }]
      : [{ value: "dynamic", label: "Dynamic" }, { value: "static", label: "Static (isStatic)" }, { value: "sensor", label: "Sensor (static, isSensor)" }];
  const bodyValue = exportWith.body;
  const snippet = !shapes.length ? "" : target === "phaser"
    ? `${phaserSnippet(shapes)}\n\n${arcadeSnippet(shapes.find((shape) => shape.name === selected?.name) ?? shapes[0])}`
    : target === "godot" ? `# Put ${shapes.length === 1 ? shapes[0].fileName : "the images"} in ${exportSettings.godotFolder || "res://"} and the .tscn file${shapes.length === 1 ? "" : "s"} anywhere in the project,\n# then instance the scene, or open it and save it as part of yours.\n# Godot splits concave CollisionPolygon2D shapes into convex pieces itself.`
      : target === "unity" ? `// Unity: drop the script${shapes.length === 1 ? "" : "s"} into Assets, then add ${unityClassName(shapes[0].name)}\n// to the GameObject with the ${shapes[0].fileName} sprite. The collider is filled in at once.\n// Use the sprite's own Pixels Per Unit (${exportSettings.unityPixelsPerUnit}) and pivot (${exportSettings.pivot === "bottom" ? "bottom center" : "center"}).`
        : `// Planck.js\nfor (const part of data.bodies[${JSON.stringify(shapes[0].name)}].convexParts)\n  body.createFixture(new planck.Polygon(part.map(([x, y]) => planck.Vec2(x, y))), { density: 1 });\n\n-- LÖVE (with a JSON library)\nfor _, part in ipairs(data.bodies[${JSON.stringify(shapes[0].name)}].convexParts) do\n  local points = {}\n  for _, p in ipairs(part) do table.insert(points, p[1]); table.insert(points, p[2]) end\n  love.physics.newFixture(body, love.physics.newPolygonShape(points))\nend`;

  const title = mode === "godot" ? "Drop sprites to make Godot collision polygons" : mode === "phaser" ? "Drop sprites to make Phaser Matter.js shapes" : "Drop sprites to trace collision shapes";
  const hint = selected?.traced && selected.shape === "outline" && !selected.edited
    ? selected.traced.roundness > 0.9 ? "circle" : selected.traced.boxiness > 0.97 ? "box" : null
    : null;

  return (
    <div className="space-y-5">
      {!sprites.length ? (
        <DropZone accept={ACCEPT} multiple title={title} hint="PNG, WebP or GIF with transparency. Many at once is fine. Nothing is uploaded." icon={<Shapes className="h-6 w-6" aria-hidden />} buttonLabel="Choose sprites" onFiles={(files) => void add(files)} />
      ) : (
        <DropZone compact accept={ACCEPT} multiple title="Add more sprites" hint="PNG, WebP or GIF" icon={<Shapes className="h-5 w-5" aria-hidden />} buttonLabel="Add sprites" onFiles={(files) => void add(files)} />
      )}
      {notice && <p className="rounded-2xl border-2 border-border bg-surface-elevated px-4 py-3 text-sm text-muted-foreground" role="status">{notice}</p>}
      {tracer.busy && <JobProgressBar progress={tracer.progress} onCancel={cancelTracing} />}
      {tracer.error && <ErrorNote>{tracer.error}</ErrorNote>}

      {sprites.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2" role="list" aria-label="Sprites">
            {sprites.map((sprite) => {
              const info = sprite.body ? partsFor(sprite.body) : null;
              return (
                <div key={sprite.id} role="listitem" className={cn("flex items-center gap-1 rounded-xl border-2 pr-1 text-sm", sprite.id === selectedId ? "border-line bg-accent/15" : "border-border bg-surface-elevated")}>
                  <button type="button" className="flex items-center gap-2 py-1.5 pl-2.5 pr-1 text-left" aria-pressed={sprite.id === selectedId} onClick={() => setSelectedId(sprite.id)}>
                    <span className="max-w-[10rem] truncate font-medium">{sprite.file.name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {sprite.error ? "error" : !sprite.body ? "…" : sprite.body.circle ? "circle" : info && !info.valid ? "crossed edges" : (() => { const count = info?.parts.reduce((sum, set) => sum + set.length, 0) ?? 0; return `${count} ${count === 1 ? "part" : "parts"}`; })()}
                      {sprite.edited ? " · edited" : ""}
                    </span>
                  </button>
                  <button type="button" className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground" aria-label={`Remove ${sprite.file.name}`} onClick={() => remove(sprite.id)}><X className="h-3.5 w-3.5" aria-hidden /></button>
                </div>
              );
            })}
            {sprites.length > 1 && <button type="button" className={buttonClass("ghost", "sm")} onClick={clearAll}><Trash2 className="h-3.5 w-3.5" aria-hidden />Remove all</button>}
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="grid min-w-0 gap-5">
              <Panel title={selected ? selected.file.name : "Shape"} actions={selected?.body && (
                <div className="flex items-center gap-1">
                  <button type="button" className={buttonClass("ghost", "sm")} onClick={undo} disabled={!(history.current.get(selected.id)?.length)}><Undo2 className="h-3.5 w-3.5" aria-hidden />Undo</button>
                  {selected.edited && <button type="button" className={buttonClass("ghost", "sm")} onClick={retrace}>Re-trace</button>}
                </div>
              )}>
                {selected?.error ? (
                  <div className="grid min-w-0 gap-3"><ErrorNote>{selected.error}</ErrorNote>{/cancelled/.test(selected.error) && <button type="button" className={buttonClass("secondary", "md", "w-fit")} onClick={retrace}>Re-trace</button>}</div>
                ) : selected && current ? (
                  <div className="grid min-w-0 gap-3">
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <SelectField<ShapeKind> label="Shape" value={selected.shape} onChange={(shape) => setShape(shape)} options={SHAPES} />
                      {sprites.length > 1 && <button type="button" className={buttonClass("secondary", "md")} onClick={() => setShape(selected.shape, true)}>Use for all sprites</button>}
                    </div>
                    {hint && <p className="rounded-xl bg-muted px-3 py-2 text-sm" role="note">This sprite is nearly {hint === "circle" ? "round" : "rectangular"}. A {hint} is cheaper for the physics engine{hint === "circle" ? " and rolls smoothly" : ""}. <button type="button" className="font-medium text-accent-text underline underline-offset-2" onClick={() => setShape(hint)}>Use a {hint}</button></p>}
                    <ShapeEditor sprite={selected} body={current} parts={currentParts?.parts ?? null} showParts={showParts} onChange={edit} onUndo={undo} dark={dark} />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span className="tabular-nums">{current.circle ? `Circle · radius ${current.circle.radius.toFixed(1)} px` : `${current.polygons.length} ${current.polygons.length === 1 ? "outline" : "outlines"} · ${vertexCount(current)} points · ${!currentParts ? "…" : !currentParts.valid ? "edges cross" : `${partCount} convex ${partCount === 1 ? "part" : "parts"} (≤ ${MAX_PART_VERTICES} points each)`}`}</span>
                      {selected.traced?.keyed && <span className="text-muted-foreground">No transparency, so the corner color was treated as background.</span>}
                      <label className="ml-auto flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={showParts} onChange={(event) => setShowParts(event.target.checked)} />Show convex parts</label>
                    </div>
                    {currentParts && !currentParts.valid && <ErrorNote>Two edges of the outline cross. Drag the points apart, or undo, before exporting.</ErrorNote>}
                    {selected.traced && !current.circle && !current.polygons.length && <ErrorNote>Nothing solid was found. Lower the alpha threshold or the speck size.</ErrorNote>}
                  </div>
                ) : <p className="text-sm text-muted-foreground">Tracing…</p>}
              </Panel>
              {shapes.length > 0 && (
                <Panel title="Test it">
                  <TestBox sprites={ready.filter((sprite) => partsFor(sprite.body!).valid).map((sprite) => ({ sprite, body: sprite.body!, parts: partsFor(sprite.body!).parts }))} dark={dark} />
                </Panel>
              )}
            </div>

            <div className="grid min-w-0 gap-5">
              <Panel title="Tracing">
                <div className="grid gap-4">
                  <Slider id="collision-tolerance" label="Detail" value={settings.tolerance} min={0.5} max={8} step={0.5} format={(value) => `${value} px tolerance`} onChange={(tolerance) => setSettings((current) => ({ ...current, tolerance }))} hint="Lower follows the edge more closely with more points; higher is simpler and faster." />
                  <Slider id="collision-offset" label="Grow or shrink" value={settings.offset} min={-8} max={8} step={0.5} format={(value) => (value === 0 ? "None" : `${value > 0 ? "+" : ""}${value} px`)} onChange={(offset) => setSettings((current) => ({ ...current, offset }))} hint="Shrink a little so sprites look like they touch; grow to be generous." />
                  <Slider id="collision-threshold" label="Alpha threshold" value={settings.threshold} min={1} max={254} step={1} format={(value) => `${Math.round((value / 255) * 100)}%`} onChange={(threshold) => setSettings((current) => ({ ...current, threshold }))} hint="How opaque a pixel must be to count. Soft shadows and glows fall below it." />
                  <SelectField label="Ignore specks smaller than" value={settings.minSpeck} onChange={(minSpeck) => setSettings((current) => ({ ...current, minSpeck }))} options={[1, 4, 16, 64, 256].map((value) => ({ value, label: value === 1 ? "Keep everything" : `${value} pixels` }))} />
                  {sprites.some((sprite) => sprite.edited) && <p className="text-xs text-muted-foreground">Sprites you edited keep their edits; use Re-trace on one to apply these settings to it.</p>}
                </div>
              </Panel>
              <Panel title="Export">
                <div className="grid gap-4">
                  <SelectField<Target> label="Engine" value={target} onChange={setTarget} options={TARGETS} />
                  <SelectField<BodyType> label="Body" value={bodyValue} onChange={(value) => set("body", value)} options={bodyTypes} />
                  {target === "godot" && (
                    <div className="grid gap-1.5">
                      <label htmlFor="collision-godot-folder" className="text-[13px] font-medium text-foreground/85">Image folder in your project</label>
                      <input id="collision-godot-folder" className={cn(inputClass, "font-mono")} value={exportSettings.godotFolder} onChange={(event) => set("godotFolder", event.target.value.startsWith("res://") ? event.target.value : `res://${event.target.value.replace(/^\/+/, "")}`)} />
                    </div>
                  )}
                  {target === "unity" && (
                    <>
                      <SelectField label="Pixels Per Unit" value={exportSettings.unityPixelsPerUnit} onChange={(value) => set("unityPixelsPerUnit", value)} options={[16, 32, 64, 100, 128, 256].map((value) => ({ value, label: value === 100 ? "100 (Unity's default)" : String(value) }))} />
                      <SelectField label="Sprite pivot" value={exportSettings.pivot} onChange={(value) => set("pivot", value)} options={[{ value: "center", label: "Center (Unity's default)" }, { value: "bottom", label: "Bottom center" }]} />
                    </>
                  )}
                  {target === "json" && (
                    <>
                      <SelectField label="Origin" value={exportSettings.jsonOrigin} onChange={(value) => set("jsonOrigin", value)} options={[{ value: "top-left", label: "Top-left corner" }, { value: "center", label: "Center of the image" }]} />
                      <SwitchField label="Y points up" hint="Box2D and Planck.js usually have y up; LÖVE has y down." checked={exportSettings.jsonYUp} onChange={(value) => set("jsonYUp", value)} />
                      <SelectField label="Pixels per unit" value={exportSettings.jsonPixelsPerUnit} onChange={(value) => set("jsonPixelsPerUnit", value)} options={[1, 16, 30, 32, 50, 64, 100].map((value) => ({ value, label: value === 1 ? "1 (pixels)" : `${value} (meters for Box2D)` }))} />
                    </>
                  )}
                  <div>
                    <button type="button" className={buttonClass("primary", "lg", "w-full")} disabled={!shapes.length || invalid.length > 0 || downloading || tracer.busy} onClick={() => void download()}>
                      <Download className="h-4 w-4" aria-hidden />
                      {target === "phaser" || target === "json" ? "Download shapes.json" : shapes.length > 1 ? `Download ${shapes.length} ${target === "godot" ? "scenes" : "scripts"} (ZIP)` : `Download ${target === "godot" ? `${godotName(shapes[0]?.name ?? "sprite")}.tscn` : `${unityClassName(shapes[0]?.name ?? "sprite")}.cs`}`}
                    </button>
                    {invalid.length > 0 && <p className="mt-2 text-xs text-danger">Fix the crossed edges on {invalid.map((sprite) => sprite.file.name).join(", ")} first.</p>}
                    {empty.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{empty.map((sprite) => sprite.file.name).join(", ")} {empty.length === 1 ? "has" : "have"} nothing solid and {empty.length === 1 ? "is" : "are"} left out.</p>}
                  </div>
                  {snippet && <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-[12px] leading-relaxed" aria-label="How to use it"><code>{snippet}</code></pre>}
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
