# Sprite utilities

Two pages, plus shared image helpers other tools import (`canvas.ts`: `makeCanvas`, `png`, `readSheet`; `geometry.ts`: `splitGrid`, `baseName`).

## GIF to Sprite Sheet (`GifToSheet.tsx`, `sheet.worker.ts`)

- Sources (`sources.ts`, worker only): GIF decoded with gifuct-js and composed by `gifCompositor` (works in every browser), animated WebP and APNG through the browser's `ImageDecoder`, and MP4, WebM and MOV through mediabunny's `CanvasSink`, sampled at a chosen frame rate and size (alpha kept for WebM).
- Inspecting reads every frame once: timing, each frame's content box (for cropping) and small copies (up to 320 px, within a 24 MP budget) for the frame strip and the animated preview.
- Kept frames hold until the next kept one (`keptDurations`), so dropping frames keeps the length.
- Exports the sheet PNG, a TexturePacker JSON-array atlas with Aseprite durations and frame tags (Phaser `load.aseprite` and `createFromAseprite`, PixiJS `Spritesheet` with `animations`), a Godot 4 SpriteFrames `.tres`, and optionally each frame as a PNG.

## Sprite Sheet Splitter (`SheetSplitter.tsx`, `split.worker.ts`)

- Find mode (`detect.ts`): background is transparency, or for opaque sheets the corner color; touching pixels form sprites, parts within the gap join, specks under the pixel count are dropped, and sprites are ordered in rows.
- Grid mode uses `splitGrid`; the grid is guessed from lines of empty pixels (or square frames in a strip).
- Options: padding, one size for every sprite (bottom-center or centered), and making a solid background transparent.
- Exports each sprite as a PNG, a manifest, and an atlas JSON for the original sheet (pointing at a transparent copy when the background is removed).

`frames.ts` and `detect.ts` hold no canvas code, so `tests/sprites.test.mjs` runs them in Node.
