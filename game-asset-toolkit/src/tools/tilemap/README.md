# Tilemap Extractor

`/tilemap-extractor` turns a level image into a tileset and a map. The image
can be a screenshot, a ripped map or a mockup painted on a grid. It finds the
grid, keeps one copy of each tile and writes:

- a tileset PNG;
- a Tiled tileset (`.tsx`) and map (`.tmx`, CSV layer);
- a Tiled JSON map (`.tmj`) with the tileset embedded;
- a plain CSV of tile indices.

## How it works

`tilemap.ts` is pure and has tests.

- **`detectGrid`** scores every offset of every common size (8, 12, 16, 24,
  32, 48, 64) over the whole image.
  - Rolling row and column hashes give every tile position's hash for a size
    in one pass.
  - The score is like a compressor's: unique-tile pixels plus 48 pixels' worth
    per map cell. The real grid stores the image most cheaply.
  - Near-ties go to offset 0, 0. If most cells are unique, it reports that no
    grid was found.
- **`extract`** hashes each cell and checks candidates pixel for pixel.
  - Fully transparent cells, or cells of a chosen backdrop colour, are left
    empty.
  - Mirrored copies (and quarter turns of square tiles, if enabled) reuse a
    stored tile with Tiled's flip flags: diagonal flip, then horizontal, then
    vertical, in the top three bits of the gid. The first orientation seen is
    the stored one.
  - With a tolerance, near-identical tiles merge. This is a mean difference
    per channel, searched within buckets of similar average colour.
- **`rebuild`** draws the map back from the tiles, so the page can say whether
  it matches the image pixel for pixel.
- **`tilesetImage`, `tsx`, `tmx`, `tmj` and `csv`** write the files.
- **`tilemap.worker.ts`** decodes, detects and extracts. The page extracts
  live as settings change, and hovering a cell highlights every use of its
  tile.

## Quality checks

The browser tests use Tiled's own desert example, rendered to an image:

- They find 32 px tiles, at 13, 20 on a bordered copy, and the true 40 tiles.
- The downloaded tileset and TMX redraw the level exactly.
- A level of flipped and turned copies redraws exactly from 8 tiles and the
  flip flags.
- On a JPEG copy, tolerance 2–3 merges compression noise back to about the
  true tile count. Higher values start merging tiles that really differ, so
  the slider stops at 12 and says so.

## Limits

Images up to 8192 px a side; up to 4096 unique tiles and 262,144 cells.
