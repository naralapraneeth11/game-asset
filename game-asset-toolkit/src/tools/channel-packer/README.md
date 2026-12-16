# Texture Channel Packer

Three pages share `ChannelPacker.tsx`. Each one starts on a different layout:

| Page | Starts on |
| --- | --- |
| `/texture-channel-packer` | HDRP mask map |
| `/unity-mask-map-generator` | HDRP mask map |
| `/orm-texture-packer` | ORM |

The page packs grayscale maps into the channels of one texture, repacks one packed layout into
another, or unpacks a packed texture into separate maps.

| Layout | R | G | B | A | Engines |
| --- | --- | --- | --- | --- | --- |
| HDRP mask map | metallic | occlusion | detail mask | smoothness | Unity HDRP Lit, LayeredLit, terrain |
| Metallic-smoothness | metallic | metallic | metallic | smoothness | Unity Standard, URP Lit (Metallic Alpha) |
| ORM | occlusion | roughness | metallic | 255 | Unreal, glTF, Godot ORMMaterial3D |
| Separate | one grayscale PNG per map | | | | anything |

## Pieces

- `channels.ts` is pure and has tests.
  - **Naming:** `guessKind` reads a map's kind and its set name from the file name, in the
    suffixes that Substance, Quixel, ambientCG, Poly Haven (`_arm`, `_nor_gl`), Unity
    (`_MaskMap`) and Unreal (`_ORM`, `_BC`, `_R`) use. Single letters count only as the last word.
  - **Grouping:** `groupSets` matches set names case-insensitively.
  - **Sources:** `sources` picks where each signal comes from, in this order:
    1. a direct map;
    2. its inverse (smoothness = 255 − roughness);
    3. a channel of a packed input.

    So a mask map repacks into ORM, and a lone gloss map fills roughness.
  - **Gray maps:** a gray map's value is the rounded mean of R, G and B.
  - **Fallbacks:** missing signals take a flat fallback the page lets you set. The defaults are
    occlusion 1, metallic 0, roughness and smoothness 0.5, detail mask 1.
  - **Resampling:** `resample` stretches a map to the set's largest width and height. It is
    bilinear with pixel centres aligned and works per channel, with no premultiplying, because
    alpha is data here. Maps only ever grow.
- `pack.worker.ts` decodes, packs and writes PNGs (`encodeRgbaPng`, RGB when every alpha is 255).
  - **Exact decoding:** browser formats go through `createImageBitmap` with no premultiplying or
    colour conversion, then `readPixels`. An ICC profile or gamma chunk can't shift a value.
  - **Other formats:** TGA uses the DDS tool's decoder and PSD the Unitypackage tool's. TIFF uses
    the Unitypackage tool's Rust engine (`/tools/unitypackage/tiff-engine.wasm`).
  - **Limit:** 8192 px a side.

## Checks

- **Unit tests:** `tests/channels.test.mjs` has 10 tests.
- **Browser test:** a production build, light and dark, 43 checks. The fixtures have known values,
  and each download is compared with Pillow:
  - an ICC-tagged roughness PNG;
  - a 16-bit metallic PNG;
  - a 32 px TGA stretched to 64 px;
  - a deflate TIFF ORM;
  - Pillow's `hopper.psd`.

  Channels match byte for byte. The 16-bit PNG matches within 1 of `v / 257`, and the PSD gray
  within 0 of Pillow's mean.
- **Phone:** 390 px, no sideways scroll.
