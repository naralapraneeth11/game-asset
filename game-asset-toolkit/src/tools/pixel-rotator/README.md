# Pixel Art Rotator and 8 Direction Sprite Generator

Two pages share `PixelRotator.tsx`:

- `/pixel-art-rotator` (`mode="single"`) makes one rotation by any angle.
- `/8-direction-sprite-generator` (`mode="sheet"`) makes a sheet of 4 to 64 directions, with
  frame JSON and each frame as a separate PNG.

Either page can switch to the other's output.

## RotSprite engine (`rust/rotsprite-engine`)

This is our own implementation of RotSprite, written from Xenowhirl's published description. The
`rotsprite` crate on crates.io is AGPL-3.0, so it is not used. The engine has no dependencies.

1. **Prepare** (`rot_prepare`):
   - Fully transparent pixels become one color.
   - The sprite is enlarged 8× with Scale2x three times. Colors within `tolerance` on every
     channel count as equal, which is the "modified Scale2x" for anti-aliased sprites.
   - The engine marks which big pixels touch a different color.
2. **Rotate** (`rot_rotate`):
   - Each output pixel center is mapped back into the sprite and sampled from the 8× image with
     nearest neighbor, so rotating and shrinking back happen in one pass.
   - With `FLAG_BEST_OFFSET`, all 64 sampling shifts within one sprite pixel are scored by how
     many samples land on a boundary, and the lowest wins. Ties go to the smallest shift. Above
     512 × 512 output pixels, only every other shift is tried.
   - Quarter turns skip all of this and copy pixels exactly.
3. **Restore** (`FLAG_RESTORE`): a pixel that differs from at least three of its neighbors is
   painted back where its center lands, but only when:
   - that spot is flat (three of its four neighbors match it);
   - the pixel's color is nowhere within one output pixel of it.

**Output size:** the result fits the rotated rectangle. Each side keeps the parity of the source
side it mostly lies along, so pixel centers stay on pixel centers. Sheets use one cell for every
frame: the diagonal, with the parity of the sprite's width and height, and the sprite centered.

**Limits:** sprites up to 512 × 512 (the 8× image is 64 MiB), scale 1 to 8, output up to
4096 × 4096.

**Build:** `npm run build:rotsprite-rust` runs the Rust tests, then builds
`public/tools/pixel-rotator/rotsprite-engine.wasm` (49 KB, 20 KB gzipped).

## TypeScript

- `rotsprite.ts`:
  - the engine wrapper;
  - `planSheet` (cells, columns of up to 8, angles in either direction);
  - `composeSheet`, `sheetJson`;
  - color counting.
- `rotate.worker.ts` rotates and writes PNGs off the main thread.
- The page decodes the sprite exactly with `decodeExact`: no premultiplying or color conversion.

## Checks

**Rust:** 9 tests.
- 0° gives the sprite back, and quarter turns are exact.
- No new colors at any angle.
- A one-pixel window survives every 5° step.
- A square keeps its area.
- Also covered: Scale2x corners, tolerance, limits.

**Node:** 5 tests on the built WASM.
- Exact 90° turns at 2×.
- No new colors, and a one-pixel highlight kept, at 7 angles and 2 scales.
- Readable errors.
- Sheet cells, angles, layout and JSON.

**Browser:** a production build, light and dark, 37 checks. Each download is compared with Pillow:
- the fitted 28 × 22 size at 22.5°;
- 90° equal to Pillow's transpose;
- no new colors with RotSprite, nearest neighbor and 4× scale, and area kept within 12%;
- the 8-direction sheet's frame 0 unchanged and frame 2 an exact counter-clockwise quarter turn;
- 16 directions wrapping to two rows, with JSON;
- errors for non-images and sprites over 512 × 512.

**Phone:** 390 px on both pages, with no sideways scroll and nothing overflowing inside the panels.

**Known limit:** a one-pixel diagonal line is thinner than a pixel once Scale2x smooths it, so at
shallow angles it can break into dashes. The pages say so.
