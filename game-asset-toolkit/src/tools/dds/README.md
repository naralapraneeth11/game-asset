# DDS Converter

There are four pages: `/dds-converter`, `/png-to-dds`, `/tga-to-dds` and
`/dds-to-png`. All four use one component, `DdsConverter`, in the `auto`,
`to-dds` or `from-dds` mode.

- **Images to DDS:** PNG, JPEG, WebP, BMP or TGA become DDS files compressed
  as BC1–BC5 or BC7, or left uncompressed (BGRA8 or RGBA8). Mipmaps are made
  in linear light. The header is DX10, or DX9 with a FourCC for older games.
- **DDS to images:** a viewer shows the format, header, mip levels, faces and
  each channel. It saves PNG or TGA, every surface and optionally every mip
  level.

## The engine (Rust)

`rust/dds-engine` wraps the pure-Rust [`dds`](https://crates.io/crates/dds)
crate from image-rs. It is built for `wasm32-unknown-unknown` without
bindings, like the palette engine. It exports plain C functions over the heap.
`engine.ts` is the TypeScript side; workers and Node tests share it.

- **`dds_encode`** block-compresses one surface, or a strip of whole block
  rows.
- **`dds_mipmaps`** makes every mip level from a Mitchell filter, each level
  from the one before.
  - **Color** is filtered in linear light, so mipmaps don't darken. A black
    and white checkerboard averages to sRGB 188, not 128.
  - **Straight alpha** is premultiplied while filtering, so clear pixels don't
    bleed color.
  - **Normal maps** are filtered as vectors and renormalized.
  - **Data maps** are filtered as stored.
  - **Cutout alpha** (optional) scales each level's alpha so the share of
    pixels above 0.5 matches the full-size image. This keeps leaves and fences
    from thinning out.
  - **Tiling** (optional) wraps the filter around the edges.
- **`dds_header`** writes DX10 headers, with an sRGB flag where the format has
  one. It also writes DX9 headers with the FourCC older games read (DXT1, DXT3,
  DXT5, ATI1 or BC4U, ATI2 or BC5U).
- **`dds_info`** and **`dds_decode`** read any format the crate decodes: BCn,
  BC6H, ASTC and 30+ uncompressed formats. They handle DX9 and DX10 headers,
  cube maps, arrays and volumes.

Rebuild with `npm run build:dds-rust`. It runs `cargo test`, builds the
release WASM and copies it to `public/tools/dds/dds-engine.wasm`, which is
committed. Ordinary builds don't need Rust. A WASM SIMD build gave the same
output and was only about 10% faster on BC7, so the plain build is shipped for
older browsers. Speed comes from parallel workers instead.

## Quality

Before building the page, I compared the crate with Intel's ISPC texture
compressor, a common reference. Both ran single-threaded on the same
textures, and the output was decoded independently with `bcdec_rs`.

| Texture | Format | `dds` (Normal) | `dds` (High) | ISPC |
| --- | --- | --- | --- | --- |
| Brick photo, 1024² | BC7 | 41.3 dB | 42.2 dB | 42.0 dB (slow) |
| Hardwood, 1024² | BC7 | 48.6 dB | 49.3 dB | 49.2 dB (slow) |
| Brick photo, 1024² | BC1 | 31.0 dB | 31.2 dB | 30.6 dB |
| Leaf cutout | BC3 | 39.9 dB | 40.1 dB | 39.4 dB |
| Normal map, 512² | BC5 | 33.9 dB | 34.2 dB | 32.4 dB |
| Roughness, 512² | BC4 | 44.6 dB | 44.8 dB | 43.1 dB |

## Speed

BC blocks are independent, so `planStrips` splits every mip level into strips
of whole block rows. `useDdsEncoder` runs them on a pool of up to 8 workers.
The strips join into exactly what one pass writes; a unit test checks this.
On a 4-core machine:

- five 512–1024 px textures take about 3 s;
- a 4096 × 2048 BC7 texture with 13 mip levels takes about 7 s.

## Pixels in and out

- Images are read through a WebGL 2 texture (`game-kit/pixels.ts`, shared
  with the KTX2 converter). A canvas would premultiply alpha and lose the
  color under clear pixels.
- TGA is read by `decodeTga`: true-color, grayscale or color-mapped, plain or
  run-length encoded.
- PNG and TGA are written directly (`encodeRgbaPng`, `encodeTga`), not
  through a canvas. This matters for games that keep specular in a normal
  map's alpha.
- BC5 and ATI2 files can have their blue channel rebuilt from red and green,
  as engines do.

## Tests

- **Rust (`cargo test`, 9 tests):** round trips, legacy FourCCs, block
  rounding, strips joining, linear-light color mips, unit normals, no bleed,
  and alpha coverage.
- **Node (`tests/dds.test.mjs`, 11 tests, the shipped WASM):**
  - format choice, strip planning, every format's quality and headers;
  - cube maps, mipmaps and error messages;
  - every TGA flavor, exact PNG output and the viewer helpers.
- **Browser:** each DDS is decoded independently with Pillow, and legacy
  DXT1 and DXT5 with FFmpeg as well. The tests compare those decodes with the
  sources and with the page's PSNR. They also cover:
  - alpha coverage at mip 5;
  - the 4K worker-pool run;
  - opening DDS files made by other tools (BC7 sRGB, DXT5, BC5, a DXT1 cube
    map, BC6H);
  - checking the exported PNGs against Pillow's own decode;
  - keeping the color under clear pixels through DDS → PNG.
