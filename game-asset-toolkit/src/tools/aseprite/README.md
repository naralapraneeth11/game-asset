# Aseprite Converter

There are four pages: `/aseprite-converter`, `/aseprite-to-png`,
`/aseprite-to-gif` and `/aseprite-to-sprite-sheet`. All four use one
component, `AsepriteConverter`; the mode sets which outputs start switched on.

It opens `.aseprite` and `.ase` files without Aseprite. You can play each tag,
show or hide layers, and save:

- a sprite sheet with Aseprite-format JSON (hash or array), which Phaser's
  `createFromAseprite` and PixiJS read. It also has a root `animations` map
  for PixiJS's `AnimatedSprite`;
- a Godot 4 `SpriteFrames` resource, with an animation per tag, for
  `AnimatedSprite2D`;
- an animated GIF per tag;
- every frame as a PNG.

## The engine (Rust)

`rust/ase-engine` wraps the [`asefile`](https://crates.io/crates/asefile)
crate and is built for `wasm32-unknown-unknown` without bindings, like the
palette and DDS engines. Its renders match Aseprite's own exports pixel for
pixel. That covers every blend mode, opacity, group visibility, linked cels,
indexed and grayscale color, and tilemaps.

`asefile` composites using each layer's visible flag in the file. To show or
hide layers, `ase_set_visible` flips that bit in the file's layer chunks (type
0x2004, the first word) and reads the file again. Hidden layers are therefore
left out exactly as Aseprite leaves them out, groups included.

Exports: `ase_open`, `ase_info` (JSON: size, color mode, frame durations,
layers with parents, tags, slices), `ase_set_visible`, `ase_render`,
`ase_render_layer` and `ase_error`. Rebuild with `npm run build:aseprite-rust`.
The `.wasm` in `public/tools/aseprite/` is committed (161 KB, 61 KB
gzipped).

## The rest (TypeScript)

`aseprite.ts` is pure and has tests.

- **`tagOrder`** gives play order: reverse runs backwards, and ping-pong goes
  there and back without repeating the end frames.
- **`planSheet`** and **`drawSheet`** lay out and draw the sheet.
  - Layouts: packed (shelves, tallest first), grid, one row per tag,
    horizontal or vertical.
  - Trimming cuts each frame to its pixels; merging stores identical frames
    once.
  - Padding goes between frames and around the edge; scaling is whole-pixel
    nearest neighbor.
- **`asepriteJson`** writes Aseprite's JSON: frames, sourceSize and
  spriteSourceSize for trimmed frames, durations, frameTags, layers and
  slices.
- **`godotSpriteFrames`** writes one `AtlasTexture` per sheet spot, with
  margins that put trimmed frames back in place.
  - Speed comes from the greatest common divisor of the frame durations; each
    frame's duration is a multiple of it.
  - Identical spots share a texture.

`aseprite.worker.ts` renders frames with the engine. PNGs are written
exactly (`encodeRgbaPng`). GIFs reuse the Sprite Sheet to GIF tool's palette
planner and gifenc: a single global palette, exact for sprites with up to 255
colors, with delays rounded to GIF's 10 ms steps.

## Tests

`tests/data` holds a few files from asefile's test suite (MIT, see
`tests/data/README.md`), with reference PNGs exported by Aseprite.

- **Rust (`cargo test`, 3 tests):** layer chunks found, the visibility patch,
  and the JSON description.
- **Node (`tests/aseprite.test.mjs`, 9 tests, the shipped WASM):**
  - frames match Aseprite's exports for layers and groups, linked cels,
    transparency, indexed, grayscale, tilemaps and backgrounds;
  - layer hiding, error messages and play order;
  - sheets that never overlap, drawn sheets, both JSON forms and the Godot
    file.
- **Blend modes:** all 20 of asefile's blend-mode files also match Aseprite's
  exports exactly. They're checked from asefile's repository; at 0.5 MB each
  they aren't committed.
- **Browser:** independent checks with Pillow decoding.
  - Frame PNGs, frames rebuilt from the sheet and JSON, and frames rebuilt
    from the Godot regions and margins all match Aseprite's exports.
  - GIFs have the right size, frame count, delays and loop, and their first
    frame matches.
  - Hiding a layer removes it, and showing it again restores the frame
    exactly.
  - Indexed, tilemap, linked-cel and overlay-blend files match.
  - Each page starts with the right outputs, and wrong files get clear
    messages.
