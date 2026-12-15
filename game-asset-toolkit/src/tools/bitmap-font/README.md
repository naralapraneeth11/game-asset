# Bitmap Font Generator and MSDF Font Generator

`/bitmap-font-generator` and `/msdf-font-generator` share one component,
`BitmapFont`. A **Kind of font** switch picks:

- **Bitmap font** (`render.ts`). The browser draws every glyph at one size,
  with color, outline and shadow. Ink is measured from the pixels, and
  kerning is measured from pair widths. The output is a PNG atlas plus BMFont
  text, XML or JSON. Installed fonts work too.
- **MSDF font** (`MsdfFont.tsx`, `msdf.ts`, `msdf.worker.ts`). The distance
  field of every glyph's outline goes into one atlas, so text stays sharp at
  any size. This needs a TTF or OTF file, because it reads the outlines.

The MSDF page starts on MSDF; the bitmap page starts on bitmap.

## The MSDF engine (Rust)

`rust/msdf-engine` is a plain `wasm32-unknown-unknown` library with a C ABI,
like the other engines (238 KB, 94 KB gzipped, no imports). Rebuild it with
`npm run build:msdf-rust`, which runs the Rust tests first.

- Outlines come from `ttf-parser` (TrueType `glyf` and CFF). Distance fields
  come from `fdsm` 0.8, a Rust implementation of Chlumský's msdfgen, with
  `fdsm-ttf-parser` connecting the two.
- Each glyph's shape is moved into pixel space with y flipped. Its bitmap is
  sized to whole pixels, with half the distance range as margin on every
  side, so BMFont offsets stay integers and the glyph sits exactly where its
  metrics say.
- For MSDF and MTSDF, edges get fdsm's simple coloring. Then msdfgen-style
  error correction runs, and finally sign correction (non-zero fill).
- **MSDF**: alpha is always opaque.
- **SDF**: one value, stored in red, green and blue with opaque alpha.
  PixiJS premultiplies alpha on upload, which would scale a distance kept in
  alpha by itself.
- **MTSDF**: MSDF plus a true distance in alpha. PixiJS can't use it, and the
  page says so.
- Kerning comes from the GPOS `kern` feature's pair adjustments, in both
  formats (glyph pairs and class pairs). A font without GPOS kerning falls
  back to the `kern` table. This is what browsers use too.
- Limitation: fdsm doesn't handle overlapping contours, unlike msdfgen. Most
  shipped fonts have their overlaps removed. Static instances exported from a
  variable font sometimes don't, and may show small artifacts where contours
  overlap.

Exports: `font_open`, `font_metrics`, `font_name`, `glyph_render` and
`font_kerning`.

## Atlas and files (`msdf.ts`)

`buildMsdfAtlas` renders each code point at `size / unitsPerEm` pixels per
unit and packs the glyphs with the bitmap generator's shelf packer. It
reports characters the font doesn't have. BMFont metrics:

- `base` is `round(ascender × scale)` and `lineHeight` is
  `round((ascender − descender + lineGap) × scale)`;
- `yoffset` is `base − top`;
- advances and kerning are rounded to atlas pixels.

The files:

- **BMFont XML**, the default and the one PixiJS needs:
  `<distanceField fieldType="msdf" distanceRange="4"/>` after `<common>`.
  PixiJS's `.fnt` text parser matches lines with `^[a-z]+\s`, so it never
  sees the camel-case `distanceField` line and would draw the atlas as a
  plain bitmap.
- **BMFont JSON**, in msdf-bmfont-xml's layout (three.js, A-Frame).
- **msdf-atlas-gen JSON**: metrics and plane bounds in ems, atlas bounds in
  pixels with `yOrigin: "top"`, and kerning in ems.
- **BMFont text**, for other loaders.

The preview renders the atlas with msdfgen's standard shader (median of RGB,
screen-pixel range from `fwidth`). It lays text out exactly as a BMFont engine
does.

## How good it is

- **Edges.** Across stems of Carlito's q, d and b, where the field crosses 0.5
  is within 0.1 atlas pixel of the true outline (measured against fontTools'
  outline).
- **Shapes.** Glyphs drawn 5–7× larger than the atlas are compared with the
  browser's own rendering of the same font (IoU of the coverage at 50%):

  | Atlas | Mean IoU | Enlarged bitmap atlas |
  |---|---|---|
  | Source Sans 3, MSDF, 42 px | 0.991 | 0.945 |
  | Carlito, MSDF, 42 px | 0.989 | 0.944 |
  | Carlito, MSDF, 32 px | 0.986 | 0.816 |

  The lowest single glyph, Carlito's q at 0.95, comes from the browser's
  hinting widening the thin stem in the reference.
- **PixiJS 8.** The downloaded XML and PNG load with `type: "msdf"`. Each
  glyph at 200 px matches the real font (IoU 0.978–1.000), and kerning is
  applied: AV is 215 px wide against the browser's own 218 px.

## Tests

- `tests/msdf.test.mjs` covers:
  - opening TrueType and CFF fonts, and refusing other files;
  - a glyph's inside and outside across an O;
  - spaces and missing characters;
  - SDF storage;
  - GPOS kerning in both fonts;
  - the atlas without overlaps, with metrics matching the boxes;
  - the distance field in all three BMFont writers;
  - msdf-atlas-gen JSON.
- The test fonts are ASCII subsets of Carlito and Source Sans 3, renamed as
  the OFL requires; see `tests/data/README.md`.
- The browser test (24 checks per theme) builds fonts on the page and checks
  that the preview stays crisp at 240 px. The downloaded XML and PNG then go
  through a real PixiJS 8 check.
