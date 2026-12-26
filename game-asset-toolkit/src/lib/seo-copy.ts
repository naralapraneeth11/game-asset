import "server-only";
import type { ToolCategory, ToolId } from "./tools";

/**
 * Search copy for every page. Server-only: this text renders into HTML and
 * metadata but never ships in client JavaScript.
 *
 * Rules (checked by `npm run check:seo`):
 * - title: 45 characters or fewer; the root layout appends " | <brand>".
 * - description: 140–160 characters. Say what it does, how, and that nothing uploads.
 * - h1: the main search phrase, said naturally.
 * - Write every paragraph for this page only. Copying paragraphs across pages
 *   makes them compete with each other. Only the shared privacy note repeats.
 */

export interface Faq {
  q: string;
  a: string;
}

export interface ToolSeo {
  /** ≤ 45 chars; the layout template adds " | Brand". */
  title: string;
  /** 140–160 chars: what it does, how, and "no upload". */
  description: string;
  /** The main search phrase, said naturally. */
  h1: string;
  /** 1–2 sentences under the H1. */
  intro: string;
  /** 3–4 "how to" steps. */
  steps: readonly string[];
  /** 4–6 real questions. */
  faq: readonly Faq[];
  /** Replaces the shared privacy note when a tool keeps something, such as saved takes. */
  privacy?: string;
  /** Phrases this page targets. Internal planning only; never rendered. */
  searches: readonly string[];
}

export interface HubSeo {
  title: string;
  description: string;
  h1: string;
  intro: string;
  /** Short paragraphs under the tool list. */
  body: readonly string[];
  faq: readonly Faq[];
  searches: readonly string[];
}

/** The one paragraph that is allowed to repeat on every tool page. */
export const privacyNote =
  "Your files never leave this device. Everything runs in your browser with WebAssembly and web workers, so nothing is uploaded, logged or stored on a server, and closing the tab clears it.";

export const homeSeo = {
  title: "Rabbit – Free Game Asset & Developer Tools, No Uploads",
  description:
    "Rabbit is a warren of free tools for game devs: sprite sheets, WAV to OGG, pixel art, GIFs, video and image compression. Files never leave your device.",
} as const;

export const toolSeo = {
  "tilemap-extractor": {
    "title": "Tilemap Extractor – Image to Tileset + Map",
    "description": "Turn a level image or mockup into a tileset and a Tiled map. It finds the grid, removes duplicate and flipped tiles, and checks the map rebuilds your image.",
    "h1": "Turn a level image into a tileset and map",
    "intro": "Drop a screenshot, a ripped map or a mockup painted on a grid. The extractor finds the tile size, keeps one copy of every tile and writes a map you can open in Tiled or load in your engine.",
    "steps": [
      "Drop a level image. The tile size and grid offset are detected for you.",
      "Check the grid over the level, and adjust the size, offset or matching if needed.",
      "Hover a tile to see everywhere it's used; the map is rebuilt and compared live.",
      "Download the tileset PNG, the Tiled map and tileset, a JSON map and a CSV."
    ],
    "faq": [
      {
        "q": "How does it find the tile size?",
        "a": "It tries every common tile size at every offset and keeps the grid that describes the image most cheaply: the fewest unique tile pixels plus a small cost per map cell. The real grid wins because its tiles repeat."
      },
      {
        "q": "Can it reuse flipped or rotated tiles?",
        "a": "Yes. Mirrored copies, and quarter turns of square tiles if you turn that on, become one tile stored with Tiled's flip flags, so the tileset stays small and the map still draws the same picture."
      },
      {
        "q": "What if my image is a JPEG or was scaled?",
        "a": "Copies of a tile then differ by a few levels. Raise the tolerance until duplicates merge; the page tells you how far the rebuilt map strays from the image."
      },
      {
        "q": "Which engines can use the result?",
        "a": "Anything that reads Tiled maps: Tiled itself, Godot with a Tiled importer, Unity with SuperTiled2Unity, Phaser, Defold and many more. There is also a plain CSV of tile indices."
      },
      {
        "q": "Is my image uploaded?",
        "a": "No. Detection, matching and packing run in your browser in a web worker. The image never leaves the page."
      }
    ],
    "searches": [
      "image to tilemap",
      "extract tiles from image",
      "tileset from screenshot",
      "png to tmx",
      "remove duplicate tiles",
      "tilemap generator from image"
    ]
  },
  "aseprite-converter": {
    "title": "Aseprite Converter – Open .ase Files",
    "description": "Open .aseprite and .ase files without Aseprite. Play tags, hide layers, then save sprite sheets with JSON, GIFs, frame PNGs or Godot SpriteFrames. No upload.",
    "h1": "Open and convert Aseprite files",
    "intro": "Got pixel art in .aseprite format but no Aseprite? Open it here, play each animation, show or hide layers, and save what your engine needs. Frames are blended exactly as Aseprite shows them.",
    "steps": [
      "Drop an .aseprite or .ase file.",
      "Play each tag and hide any layers you don't want, like sketches or backgrounds.",
      "Pick what to save: a sprite sheet with JSON, Godot SpriteFrames, GIFs or frame PNGs.",
      "Convert and download the files or a ZIP."
    ],
    "faq": [
      {
        "q": "Do I need Aseprite installed?",
        "a": "No. The file is read in your browser by a Rust parser compiled to WebAssembly, and frames are blended the way Aseprite blends them: every blend mode, group visibility, linked cels, indexed color and tilemaps."
      },
      {
        "q": "Which engines can use the output?",
        "a": "Phaser reads the sprite sheet and Aseprite JSON with createFromAseprite, PixiJS loads the same JSON with its animations, and Godot 4 gets a SpriteFrames file for AnimatedSprite2D."
      },
      {
        "q": "Are tags and timing kept?",
        "a": "Yes. Each tag becomes an animation, played forward, in reverse or ping-pong as set in Aseprite, and every frame keeps its own duration."
      },
      {
        "q": "Is my art uploaded?",
        "a": "No. Reading, blending and exporting all happen in your browser, so unreleased art stays on your computer."
      }
    ],
    "searches": [
      "open aseprite file online",
      "aseprite viewer",
      "ase file converter",
      "aseprite without aseprite",
      "aseprite file to png",
      "libresprite alternative export"
    ]
  },
  "aseprite-to-png": {
    "title": "Aseprite to PNG – Export Every Frame",
    "description": "Convert .aseprite and .ase files to PNG online: every frame, or a sprite sheet, with layers blended exactly like Aseprite and hidden layers left out. No upload.",
    "h1": "Convert Aseprite to PNG",
    "intro": "Save each frame of an .aseprite file as a PNG, at its own size or scaled up with crisp pixels. Turn off any layer first if you only want part of the drawing.",
    "steps": [
      "Drop your .aseprite or .ase file.",
      "Check the frames in the preview and hide layers you don't need.",
      "Choose a scale, and turn on the sprite sheet too if you want one image.",
      "Convert and download the PNGs as a ZIP."
    ],
    "faq": [
      {
        "q": "Will the PNGs look like they do in Aseprite?",
        "a": "Yes. Layers are blended with Aseprite's own rules for each blend mode and opacity, and the results match Aseprite's exports pixel for pixel in our tests."
      },
      {
        "q": "Can I export just one layer?",
        "a": "Hide the other layers in the Layers list and convert. Hidden layers are left out of every PNG."
      },
      {
        "q": "Can I scale the frames up?",
        "a": "Yes. Scale by 2, 3, 4, 6 or 8 with nearest-neighbor, so pixel art stays sharp for posts and store pages."
      },
      {
        "q": "Does it read indexed and grayscale sprites?",
        "a": "Yes. Indexed color with its palette and transparent index, grayscale, and RGBA files all convert to normal PNGs."
      }
    ],
    "searches": [
      "aseprite to png",
      "ase to png",
      "export aseprite frames",
      "aseprite png online",
      "convert aseprite to png",
      "aseprite layers to png"
    ]
  },
  "aseprite-to-gif": {
    "title": "Aseprite to GIF – Animated GIF Maker",
    "description": "Turn .aseprite animations into GIFs: one per tag, keeping each frame's timing, ping-pong and reverse, scaled up with crisp pixels for sharing. Free and private.",
    "h1": "Convert Aseprite to GIF",
    "intro": "Make shareable GIFs straight from an .aseprite file. Each tag becomes its own GIF that plays exactly like it does in Aseprite, scaled up so small sprites look sharp online.",
    "steps": [
      "Drop the .aseprite or .ase file with your animation.",
      "Play the tags in the preview to check them.",
      "Pick a GIF scale, or keep Auto for small sprites.",
      "Convert and download each GIF or a ZIP."
    ],
    "faq": [
      {
        "q": "Are frame durations kept?",
        "a": "Yes, to the nearest hundredth of a second, which is as precise as GIF gets. Very short frames are kept at 20 ms, the shortest that browsers play at full speed."
      },
      {
        "q": "What about transparency?",
        "a": "GIF has on/off transparency, so pixels more than half transparent become clear and the rest solid. Sprites with up to 255 colors keep every color exactly."
      },
      {
        "q": "Does ping-pong work?",
        "a": "Yes. Ping-pong tags play forward and back without repeating the end frames, and reverse tags play backwards, the same as Aseprite."
      },
      {
        "q": "Can I make one GIF of the whole file?",
        "a": "Files without tags give one GIF of every frame. With tags, you get one GIF per tag."
      }
    ],
    "searches": [
      "aseprite to gif",
      "ase to gif",
      "aseprite gif export",
      "pixel art gif maker",
      "aseprite animation to gif",
      "aseprite gif online"
    ]
  },
  "aseprite-to-sprite-sheet": {
    "title": "Aseprite to Sprite Sheet + JSON",
    "description": "Make packed sprite sheets from .aseprite files with Aseprite JSON for Phaser and PixiJS, or SpriteFrames for Godot 4. Trims frames and merges duplicates.",
    "h1": "Convert Aseprite to a sprite sheet",
    "intro": "Pack an .aseprite file's frames into one sprite sheet with the data file your engine reads. Empty space is trimmed, repeated frames are stored once, and tags become named animations.",
    "steps": [
      "Drop the .aseprite or .ase file for your character or prop.",
      "Hide any layers that shouldn't be in the game.",
      "Choose a layout, padding and scale; trimming and merging are on by default.",
      "Convert and download the PNG with its JSON or .tres file."
    ],
    "faq": [
      {
        "q": "Which JSON format is it?",
        "a": "Aseprite's own sprite sheet JSON, with frame tags, layers and slices, as a hash or an array. Phaser's createFromAseprite reads it, and it also includes animations for PixiJS."
      },
      {
        "q": "How do I use it in Godot?",
        "a": "Turn on Godot SpriteFrames. Put the PNG and the .tres file together in your project and pick the .tres as an AnimatedSprite2D's Sprite Frames; each tag is an animation."
      },
      {
        "q": "What does trimming change?",
        "a": "Each frame is cut to its visible pixels to save space. The JSON and .tres record where it sat, so sprites stay in place when they play."
      },
      {
        "q": "Which layout should I use?",
        "a": "Packed makes the smallest sheet. One row per tag is easiest to read by eye, and strips or grids suit engines that slice by a fixed cell size."
      }
    ],
    "searches": [
      "aseprite sprite sheet",
      "aseprite to spritesheet",
      "aseprite json phaser",
      "aseprite godot spriteframes",
      "aseprite pixijs",
      "export aseprite sprite sheet online"
    ]
  },
  "dds-converter": {
    "title": "DDS Converter – BC7, DXT & Mipmaps",
    "description": "Convert PNG, JPEG and TGA to DDS with BC7, BC1–BC5, mipmaps and DX9 or DX10 headers, or open DDS files and save PNG. Runs in your browser, nothing uploaded.",
    "h1": "Convert images to DDS and back",
    "intro": "Make DDS textures for games and mods, compressed with a Rust encoder that matches desktop tools, or open any DDS file to check its channels and mip levels and save it as PNG or TGA.",
    "steps": [
      "Drop images to make DDS files, or drop .dds files to view and convert them.",
      "Check each texture's type: color, normal map or data map. Auto picks BC7, BC5 or BC4 to match.",
      "Pick the quality, header style and size, then convert.",
      "Compare the result with the original and download the files or a ZIP."
    ],
    "faq": [
      {
        "q": "Which DDS format should I pick?",
        "a": "BC7 for color, with or without alpha. BC5 for normal maps. BC4 for single-channel maps like roughness. BC1 and BC3 (DXT1 and DXT5) for older games that can't read BC7. Auto picks these for you."
      },
      {
        "q": "What is the legacy header for?",
        "a": "Older games and tools only read DX9-style headers with codes like DXT1 and DXT5. Turn it on for those; leave it off for modern engines, which need DX10 headers for BC7 and sRGB."
      },
      {
        "q": "How good is the compression?",
        "a": "The Rust encoder scored the same as or better than Intel's ISPC compressor, a common reference, in our tests on BC1, BC3, BC4, BC5 and BC7. Every file is decoded again after writing and its PSNR is shown."
      },
      {
        "q": "Are mipmaps made properly?",
        "a": "Yes. Color is filtered in linear light so it doesn't darken, normal maps keep unit length at every level, and an option keeps alpha-tested leaves and fences from thinning out."
      },
      {
        "q": "Do my files leave my computer?",
        "a": "No. Decoding, mipmaps and compression all run in your browser in WebAssembly, split across several threads. Nothing leaves the page."
      }
    ],
    "searches": [
      "dds converter",
      "convert to dds",
      "bc7 dds",
      "dds mipmaps",
      "texconv online",
      "dxt5 converter"
    ]
  },
  "png-to-dds": {
    "title": "PNG to DDS Converter – BC7 & DXT5",
    "description": "Convert PNG to DDS online with BC7, BC1 (DXT1), BC3 (DXT5), BC5 for normal maps and full mipmaps. Batch convert, compare quality, no upload or signup.",
    "h1": "Convert PNG to DDS",
    "intro": "Turn PNG textures into DDS files for game engines and mods. Pick BC7 for quality, DXT1 or DXT5 for older games, or BC5 for normal maps, and get proper mipmaps made in linear light.",
    "steps": [
      "Drop one PNG or a batch of them.",
      "Leave the format on Auto, or pick BC7, BC1, BC3, BC4 or BC5.",
      "Turn on the legacy header if your game needs DXT1 or DXT5 codes.",
      "Convert and download the DDS files or a ZIP."
    ],
    "faq": [
      {
        "q": "Does it keep transparency?",
        "a": "Yes. BC7 and BC3 (DXT5) keep smooth alpha, and BC1 (DXT1) keeps on/off cutouts. The color under transparent pixels is kept too, so mipmaps don't grow dark halos."
      },
      {
        "q": "Which format do mods usually need?",
        "a": "Newer games read BC7. Older ones such as Skyrim LE or Fallout 3 want DXT1 for opaque textures and DXT5 for alpha, with the legacy header on. Check your game's modding guide."
      },
      {
        "q": "Why should the size be a multiple of 4?",
        "a": "DDS block formats store 4 × 4 pixel blocks, and Direct3D refuses block textures whose size isn't a multiple of 4. The converter rounds the size for you unless you turn that off."
      },
      {
        "q": "Can I convert many PNGs at once?",
        "a": "Yes, up to 64 at a time. Each gets the right format for its type, and they download together as a ZIP."
      }
    ],
    "searches": [
      "png to dds",
      "convert png to dds",
      "png to dds bc7",
      "png to dxt5",
      "png to dds online",
      "batch png to dds"
    ]
  },
  "tga-to-dds": {
    "title": "TGA to DDS Converter – for Mods",
    "description": "Convert TGA textures to DDS with BC7, DXT1, DXT5 or BC5 and mipmaps. Reads RLE and 16, 24 and 32-bit TGA, keeps alpha, and runs in your browser.",
    "h1": "Convert TGA to DDS",
    "intro": "Convert Targa textures straight to DDS for Skyrim, Fallout and other moddable games, or for your own engine. Alpha, normal maps and grayscale masks each get a fitting format.",
    "steps": [
      "Drop your TGA files, compressed or not.",
      "Check that each is marked as color, normal map or data map.",
      "Turn on the legacy header for games that need DXT1 or DXT5.",
      "Convert, compare and download the DDS files."
    ],
    "faq": [
      {
        "q": "Which TGA files can it read?",
        "a": "True-color, grayscale and color-mapped TGA at 8, 15, 16, 24 and 32 bits, plain or run-length encoded, from either corner."
      },
      {
        "q": "Will my normal maps look right?",
        "a": "Mark them as normal maps. They're saved as BC5, or as BC1 or BC3 with the legacy header, and their mipmaps keep the normals at full length."
      },
      {
        "q": "Can I turn DDS back into TGA?",
        "a": "Yes. DDS to PNG opens DDS files and saves PNG or TGA, keeping the color under transparent pixels exactly."
      },
      {
        "q": "Is anything uploaded?",
        "a": "No. The TGA files are read and compressed in your browser, so private mod files stay on your computer."
      }
    ],
    "searches": [
      "tga to dds",
      "convert tga to dds",
      "tga to dds skyrim",
      "targa to dds",
      "tga to dxt5",
      "tga to dds online"
    ]
  },
  "dds-to-png": {
    "title": "DDS to PNG Converter & DDS Viewer",
    "description": "Open DDS files in your browser: BC1–BC7, DXT, HDR, cube maps and arrays. View each channel and mip level, then save exact PNG or TGA images. No upload.",
    "h1": "Convert DDS to PNG and view DDS files",
    "intro": "Look inside any DDS texture: its format, header, mip levels and each channel. Then save it as PNG or TGA without losing the color under transparent pixels.",
    "steps": [
      "Drop one or more .dds files.",
      "Check the format, size and mip levels, and look at each channel, mip and face.",
      "Choose PNG or TGA, and whether to save every mip level.",
      "Convert and download the images or a ZIP."
    ],
    "faq": [
      {
        "q": "Which DDS formats can it open?",
        "a": "BC1 to BC7 (DXT1 to DXT5, ATI1 and ATI2), BC6H HDR, ASTC and over 30 uncompressed formats, with DX9 or DX10 headers. Cube maps, texture arrays and volumes open too."
      },
      {
        "q": "Why does my normal map look red and green?",
        "a": "BC5 and ATI2 store only the X and Y of each normal. Turn on Rebuild blue and the converter works out Z the way engines do, so the PNG looks like a normal map again."
      },
      {
        "q": "Does it keep the alpha channel exactly?",
        "a": "Yes. PNG and TGA are written directly, not through a canvas, so the color under fully transparent pixels survives. That matters for games that keep specular in a normal map's alpha."
      },
      {
        "q": "What happens to HDR textures?",
        "a": "BC6H and float formats are shown and saved clipped to the 0–1 range, since PNG and TGA hold 8 bits per channel."
      }
    ],
    "searches": [
      "dds to png",
      "dds viewer",
      "open dds file",
      "dds to tga",
      "dds to png online",
      "view dds texture"
    ]
  },
  "ktx2-converter": {
    "title": "KTX2 Converter – PNG & GLB to Basis",
    "description": "Convert PNG, JPEG and WebP textures, or every texture in a GLB, to KTX2 with Basis Universal. ETC1S or UASTC, mipmaps, sRGB or linear, with a live preview.",
    "h1": "Convert textures to KTX2 (Basis Universal)",
    "intro": "Compress textures into KTX2 files that stay compressed on the GPU, for three.js, Babylon.js and other web engines. Drop images or a GLB model; normal maps, color and data maps each get the right settings.",
    "steps": [
      "Drop PNG, JPEG or WebP textures, or one GLB model.",
      "Check each texture's type: color, normal map or data map. For a GLB it comes from the materials.",
      "Pick Balanced, Smallest or Best quality, and the largest side if you want them smaller.",
      "Compress, compare the result with the original, and download the KTX2 files or the new GLB."
    ],
    "faq": [
      {
        "q": "What is KTX2 with Basis Universal?",
        "a": "A texture file that the browser turns into whatever compressed format the GPU reads (BC7, ASTC, ETC). Unlike PNG or JPEG, it stays compressed in video memory, so it loads with less memory and less stutter."
      },
      {
        "q": "ETC1S or UASTC?",
        "a": "ETC1S makes small files and suits most color and data maps. UASTC keeps far more detail and is the better choice for normal maps, at several times the size. Balanced uses ETC1S with UASTC for normal maps."
      },
      {
        "q": "Why is my KTX2 file bigger than the JPEG?",
        "a": "JPEG is smaller to download but is unpacked to full size in memory. KTX2 stays compressed on the GPU: up to 8 bits per pixel instead of 32. The results show both numbers."
      },
      {
        "q": "What happens to the textures in a GLB?",
        "a": "Each PNG, JPEG or WebP texture is compressed with settings that match how the materials use it, and the file is marked with KHR_texture_basisu. Base color stays sRGB; normal, metal/roughness and occlusion stay linear."
      },
      {
        "q": "Are my textures uploaded?",
        "a": "No. The Basis Universal encoder runs in your browser as WebAssembly, and the preview decodes the files on your computer. Nothing leaves the page."
      }
    ],
    "searches": [
      "png to ktx2",
      "ktx2 converter",
      "basis universal encoder",
      "glb ktx2 compression",
      "etc1s vs uastc",
      "gpu texture compression online"
    ]
  },
  "skybox-converter": {
    "title": "Skybox Converter – Panorama to Cubemap",
    "description": "Convert 360° panoramas to cubemap faces, crosses and strips, or join six faces into a panorama. HDR in and out, a 3D preview, and layouts for Unity and Godot.",
    "h1": "Convert skyboxes between panoramas and cubemaps",
    "intro": "Turn an equirectangular panorama or HDRI into the cube layout your engine wants, or join six skybox faces into a panorama for Godot, Unreal or Blender. Look around the sky in 3D before you export.",
    "steps": [
      "Drop a 2:1 panorama, a cross or strip, or six face images. HDR files work too.",
      "Look around the 3D preview; for six faces, fix any face that doesn't line up.",
      "Pick your engine, or choose the layout, size and format yourself.",
      "Convert and download the files one by one or as a ZIP."
    ],
    "faq": [
      {
        "q": "Which layouts can it read and write?",
        "a": "2:1 equirectangular panoramas, horizontal (4:3) and vertical (3:4) crosses, 6 × 1 strips, 1 × 6 columns, 3 × 2 and 2 × 3 grids, and six separate face images. Any of them converts to any other."
      },
      {
        "q": "Does it keep HDR?",
        "a": "Yes. Radiance .hdr panoramas and faces are read in full range and can be saved as .hdr again. For PNG or JPEG, an exposure setting and a filmic curve turn the HDR into 8-bit without clipping bright skies."
      },
      {
        "q": "Which file should I use in my engine?",
        "a": "Unity imports a horizontal cross as a cubemap, Godot's PanoramaSkyMaterial and Blender's world use the panorama, Unreal turns a long-lat .hdr into its sky, and three.js loads six faces named px to nz."
      },
      {
        "q": "Why does my sky face the wrong way?",
        "a": "Engines disagree on which direction is forward and which way is right. The faces stay seamless either way; turn the sky with the yaw setting here or with your engine's sky rotation."
      },
      {
        "q": "Are my images uploaded?",
        "a": "No. Decoding, resampling and encoding all run in your browser, and the 3D preview runs on your graphics card. Nothing leaves the page."
      }
    ],
    "searches": [
      "panorama to cubemap",
      "equirectangular to cubemap",
      "cubemap to equirectangular",
      "skybox converter",
      "hdri to cubemap",
      "six faces to panorama"
    ]
  },
  "audio-sprite-maker": {
    "title": "Audio Sprite Maker – Howler, Phaser, PixiJS",
    "description": "Pack sound effects into one OGG and MP3 audio sprite with ready maps for Howler.js, Phaser 3 and PixiJS Sound. Trims silence, marks loops and checks timing.",
    "h1": "Make an audio sprite for your web game",
    "intro": "Drop a folder of sound effects and get one audio file with a map of where each sound starts. One download instead of dozens, ready for Howler.js, Phaser and PixiJS.",
    "steps": [
      "Drop the sound effects for one sprite and check each name.",
      "Mark the sounds that loop, and set the gap, channels and volume matching.",
      "Build the sprite as OGG and MP3 on this device.",
      "Play each sound from the sprite, then download the files and the code for your engine."
    ],
    "faq": [
      {
        "q": "What is an audio sprite?",
        "a": "One audio file holding many short sounds one after another, with a map of each sound's start and end. Web games load it once instead of dozens of files, and only one sound has to be unlocked on mobile browsers."
      },
      {
        "q": "Which engines can use the map?",
        "a": "Howler.js (a src and sprite object), Phaser 3 (load.audioSprite with resources and a spritemap) and PixiJS Sound (sprites with start and end). The page shows the code for each."
      },
      {
        "q": "Why OGG and MP3?",
        "a": "Most browsers play Ogg Vorbis, which is smaller at the same quality, and older Safari needs MP3. List both and each browser uses the first one it can play."
      },
      {
        "q": "Will each sound start at the right time?",
        "a": "Each sound starts on a whole millisecond. After building, the page decodes both files and finds where every sound really starts, so you can see the timing is right in your browser. A silent gap between sounds covers small differences between browsers."
      },
      {
        "q": "Are my sounds uploaded?",
        "a": "No. Sounds are decoded and laid out in your browser, and the OGG and MP3 encoding runs on this device. The audio engine downloads once; your audio never leaves the page."
      }
    ],
    "searches": [
      "audio sprite generator",
      "howler audio sprite",
      "phaser audio sprite",
      "sound sprite maker",
      "combine sound effects into one file",
      "audiosprite online"
    ]
  },
  "pbr-texture-generator": {
    "title": "PBR Texture Generator – Maps from One Photo",
    "description": "Turn one photo into a PBR material: normal, height, roughness, ambient occlusion and base color maps, with a live 3D preview and Unity, Unreal or Godot packing.",
    "h1": "Make a PBR material from one photo",
    "intro": "Drop a photo of stone, brick, wood or fabric and get the full set of texture maps a game engine needs. Tune them against a lit 3D preview, then export full-size PNGs packed for your engine.",
    "steps": [
      "Drop a photo of a surface. A seamless photo gives maps that tile.",
      "Tune height, normal strength, shadow detail and roughness while the 3D preview updates.",
      "Pick your engine so the normal map and packed texture match what it expects.",
      "Export the full-size maps and download them one by one or as a ZIP."
    ],
    "faq": [
      {
        "q": "Which maps does it make?",
        "a": "Base color with the photo's lighting taken out, height (16-bit PNG), a normal map, roughness and ambient occlusion. It adds an ORM map for Unreal, Godot and glTF, or a metallic-smoothness map for Unity, plus a ready material resource for Godot."
      },
      {
        "q": "How accurate are maps from a single photo?",
        "a": "They are estimates. One photo records colour, not depth or shininess, so height and roughness are read from brightness. That works well for stone, brick, bark, ground and fabric; painted patterns or strong colour changes can read as bumps. Tune by eye in the preview."
      },
      {
        "q": "Why are the grooves coming out raised?",
        "a": "Height is read from brightness, and some photos are lighter in the grooves, like pale mortar between dark bricks. Auto decides from the photo, but you can set Raised parts to Lighter or Darker yourself."
      },
      {
        "q": "Will the maps tile?",
        "a": "Yes, when the photo tiles. The tool checks the edges when you drop a photo, and if they match, every filter wraps around so the maps tile too. For a photo that doesn't tile, make it seamless first with the Seamless Texture Maker."
      },
      {
        "q": "Is my photo uploaded?",
        "a": "No. The maps are built in your browser with web workers, and the 3D preview runs on your graphics card. Photos up to 4096 pixels on a side are processed at full size; larger ones are scaled down to fit."
      }
    ],
    "searches": [
      "pbr texture generator",
      "normal map from photo",
      "roughness map generator",
      "ambient occlusion map from image",
      "photo to pbr material",
      "orm texture"
    ]
  },
  "texture-channel-packer": {
    "title": "Texture Channel Packer – Mask Map and ORM",
    "description": "Pack AO, roughness and metallic maps into one texture: Unity HDRP mask maps, metallic-smoothness, or ORM for Unreal and glTF. Unpack them too, in your browser.",
    "h1": "Pack texture maps into one image's channels",
    "intro": "Game engines save memory by storing several grayscale maps in the red, green, blue and alpha channels of one texture. Drop your maps, pick the layout your engine reads, and download the packed PNG, or split a packed texture back into separate maps.",
    "steps": [
      "Drop the maps for one or more materials. Names like Rock_AO.png and Rock_Roughness.png are matched into sets.",
      "Check what each file is. The guess comes from its name, and you can change it.",
      "Pick a layout: HDRP mask map, metallic-smoothness, ORM, or separate grayscale maps.",
      "Download the packed PNG for each set, or every set at once as a ZIP."
    ],
    "faq": [
      {
        "q": "Which channel layouts can it write?",
        "a": "Unity HDRP's mask map (metallic, occlusion, detail mask, smoothness), Unity's metallic-smoothness for the Built-in and URP Lit shaders, and ORM (occlusion, roughness, metallic) for Unreal, glTF and Godot. Separate maps writes one grayscale PNG per map."
      },
      {
        "q": "Does it convert between roughness and smoothness?",
        "a": "Yes. Smoothness is one minus roughness, so a roughness map is inverted when the layout wants smoothness, and the other way round. Gloss and glossiness maps count as smoothness."
      },
      {
        "q": "What happens when a map is missing?",
        "a": "Its channel is filled with a flat value you can set: full white for occlusion, no metal, and half rough unless you change it. Each result says which maps were filled in."
      },
      {
        "q": "My maps aren't all the same size. Is that a problem?",
        "a": "No. Every map in a set is stretched to the largest width and height with bilinear filtering, and the result names the maps that were resized."
      },
      {
        "q": "Are the values changed on the way through?",
        "a": "No. Files are read without color management or premultiplied alpha, so gray values land in their channel byte for byte. Import the packed texture with sRGB off, because it holds data rather than color."
      },
      {
        "q": "Which file types does it read?",
        "a": "PNG, JPEG, TGA, TIFF, PSD, WebP and BMP, up to 8192 pixels on a side. Nothing is uploaded: decoding and packing run in a web worker in your browser."
      }
    ],
    "searches": [
      "texture channel packer",
      "channel packing textures",
      "pack textures into rgba channels",
      "combine grayscale maps into one texture",
      "unpack orm texture",
      "roughness to smoothness converter"
    ]
  },
  "unity-mask-map-generator": {
    "title": "Unity Mask Map Generator for HDRP",
    "description": "Make an HDRP mask map from metallic, ambient occlusion, detail and roughness or smoothness maps. Roughness is inverted for you, and it all runs in your browser.",
    "h1": "Make a Unity HDRP mask map",
    "intro": "HDRP's Lit shader reads metallic, occlusion, a detail mask and smoothness from one Mask Map texture. Drop the separate maps from Substance, Quixel or a texture site and get a mask map that's ready to assign.",
    "steps": [
      "Drop the metallic, AO and roughness or smoothness maps, for one material or many.",
      "Check the map types it guessed from the file names.",
      "Set a value for anything missing, such as metallic on a surface that isn't metal.",
      "Download the _MaskMap PNG and assign it to the Lit material's Mask Map with sRGB unticked."
    ],
    "faq": [
      {
        "q": "What goes in each channel of an HDRP mask map?",
        "a": "Red holds metallic, green ambient occlusion, blue the detail mask and alpha smoothness. HDRP's Lit and LayeredLit shaders and its terrain layers read this layout."
      },
      {
        "q": "My texture set has roughness, not smoothness. What do I do?",
        "a": "Drop it as it is. Smoothness is one minus roughness, so the generator inverts the roughness map into the alpha channel. Glossiness maps go in unchanged."
      },
      {
        "q": "Should the mask map be sRGB?",
        "a": "No. Untick sRGB (Color Texture) in the texture's import settings, or Unity reads the metallic and smoothness values wrongly and the material looks too shiny or too dull."
      },
      {
        "q": "What does the detail mask channel do?",
        "a": "It says where the material's detail map shows: white shows it and black hides it. Without a detail map the channel is unused, so the default of white is fine."
      },
      {
        "q": "Can it make the URP and Built-in metallic map instead?",
        "a": "Yes. Choose Unity metallic-smoothness under Pack into to get metallic in RGB and smoothness in alpha, for the Standard and URP Lit shaders with Smoothness source set to Metallic Alpha."
      }
    ],
    "searches": [
      "unity mask map generator",
      "hdrp mask map",
      "how to make a mask map in unity",
      "metallic smoothness map unity",
      "roughness to smoothness unity",
      "hdrp mask map from substance"
    ]
  },
  "orm-texture-packer": {
    "title": "ORM Texture Packer for Unreal, glTF and Godot",
    "description": "Pack ambient occlusion, roughness and metallic maps into one ORM texture for Unreal Engine, glTF and Godot, or unpack an ORM back into maps, in your browser.",
    "h1": "Pack an ORM texture",
    "intro": "ORM keeps occlusion in red, roughness in green and metallic in blue, so a material gets all three from one texture. Drop the maps from any texture set, or an ARM map from Poly Haven, and download the packed PNG.",
    "steps": [
      "Drop AO, roughness and metallic maps. Several materials at once are grouped by name.",
      "Check the map types and change any guess that's wrong.",
      "Set flat values for missing maps, like metallic at zero for wood or stone.",
      "Download each ORM PNG, or a ZIP with all of them."
    ],
    "faq": [
      {
        "q": "Which engines use ORM textures?",
        "a": "Unreal Engine materials commonly read one, glTF keeps occlusion, roughness and metallic in the red, green and blue of a single image, and Godot's ORMMaterial3D takes it directly. Blender's glTF exporter writes the same layout."
      },
      {
        "q": "Is ARM the same as ORM?",
        "a": "Yes. Poly Haven calls it ARM, for ambient occlusion, roughness and metallic in the same order. Files named _arm are recognised as ORM."
      },
      {
        "q": "My maps have smoothness or gloss instead of roughness. Will that work?",
        "a": "Yes. Smoothness and gloss are inverted into roughness on the way in, so maps made for Unity pack into ORM correctly."
      },
      {
        "q": "How do I set up the ORM texture in Unreal?",
        "a": "Set the texture's Compression Settings to Masks (no sRGB), then connect R to Ambient Occlusion, G to Roughness and B to Metallic in the material."
      },
      {
        "q": "Can it split an ORM back into separate maps?",
        "a": "Yes. Mark the file as Packed ORM and choose Separate grayscale maps to get _AO, _Roughness and _Metallic PNGs."
      }
    ],
    "searches": [
      "orm texture packer",
      "orm texture unreal",
      "pack ao roughness metallic",
      "arm texture poly haven",
      "gltf occlusion roughness metallic",
      "godot orm material"
    ]
  },
  "pixel-art-rotator": {
    "title": "Rotate Pixel Art Without Blur – RotSprite",
    "description": "Rotate pixel art sprites by any angle with RotSprite: clean edges, no blur and no new colors. Quarter turns stay exact, up to 8× scale. Free, in your browser.",
    "h1": "Rotate pixel art without blur",
    "intro": "Ordinary image rotation smears pixel art into new colors, and nearest-neighbor rotation leaves it ragged. RotSprite, made by Xenowhirl for rotating Sonic sprites and offered in Aseprite, keeps outlines clean and uses only the sprite's own palette. Drop a sprite, pick an angle and download the PNG.",
    "steps": [
      "Drop a PNG, GIF, WebP or BMP sprite up to 512 × 512 pixels.",
      "Drag the angle, type an exact one, or pick a common angle like 22.5° or 45°.",
      "Choose a scale if you want it bigger, and compare RotSprite with plain nearest neighbor.",
      "Download the rotated PNG."
    ],
    "faq": [
      {
        "q": "What is RotSprite?",
        "a": "A pixel-art rotation method by Xenowhirl. The sprite is enlarged 8× with Scale2x, which rounds off stair-step edges, then rotated and sampled back down with nearest neighbor. Edges stay clean and every pixel keeps a color from the original."
      },
      {
        "q": "Why not rotate the sprite in an image editor?",
        "a": "Most editors blend neighboring pixels when they rotate, which blurs pixel art and adds colors outside your palette. Rotating without blending, nearest neighbor, keeps the palette but leaves jagged, broken outlines."
      },
      {
        "q": "Does rotating add colors to my palette?",
        "a": "No. Every output pixel is copied from the sprite, and the summary under the preview counts the colors to confirm it, so indexed and palette-swapped sprites keep working."
      },
      {
        "q": "Are 90° and 180° turns exact?",
        "a": "Yes. Quarter turns are done pixel for pixel, without the 8× step, so nothing moves or changes."
      },
      {
        "q": "Why do some thin lines break up?",
        "a": "A one-pixel diagonal line is thinner than a pixel once it's smoothed, so at some angles it falls between samples. Try a degree either side, keep Restore lost single pixels on, or touch the line up by hand."
      },
      {
        "q": "How big can the sprite be?",
        "a": "Up to 512 × 512 pixels, enlarged up to 8× on the way out, with results up to 4096 × 4096. A WebAssembly engine does the work in your browser, so the sprite is never uploaded."
      }
    ],
    "searches": [
      "rotate pixel art",
      "rotsprite online",
      "rotate pixel art without blur",
      "pixel art rotation tool",
      "rotate sprite without losing quality",
      "rotsprite algorithm"
    ]
  },
  "8-direction-sprite-generator": {
    "title": "8 Direction Sprite Generator – RotSprite",
    "description": "Turn one top-down sprite into 8, 16 or 64 directions with RotSprite pixel-art rotation. Get a sprite sheet, frame JSON and separate PNGs, free in your browser.",
    "h1": "Make every direction of a top-down sprite",
    "intro": "Cars, ships, tanks and turrets in top-down games need a frame for each direction they face. Drop one sprite and get all of them rotated with RotSprite, laid out in a sheet with the frame positions in JSON, ready for Godot, Unity, Phaser or GameMaker.",
    "steps": [
      "Drop a sprite drawn facing the way the first frame should face.",
      "Pick how many directions you need and which way the frames turn.",
      "Watch the spinning preview and adjust the method, scale or color tolerance.",
      "Download the sheet with its JSON and the separate frames as a ZIP."
    ],
    "faq": [
      {
        "q": "How are the frames laid out?",
        "a": "Up to 8 per row in order of angle, each in a cell big enough for the sprite at any angle, with the sprite centered. The JSON lists every frame's angle and rectangle, and the frames come as separate PNGs too."
      },
      {
        "q": "Which way do the frames turn?",
        "a": "Counter-clockwise by default, like math angles, so with 8 directions the third frame is the sprite turned 90° to the left. Switch to clockwise if your engine counts that way, and set a first-frame angle if the sprite isn't drawn facing the first direction."
      },
      {
        "q": "Why does the sprite shift slightly between frames?",
        "a": "RotSprite picks the sampling offset that keeps each frame's edges cleanest, which can move it by up to half a pixel. Turn off Avoid color boundaries for steadier positions with slightly rougher edges."
      },
      {
        "q": "How many directions should I make?",
        "a": "Eight is the classic set for simple vehicles. Sixteen or 32 look smoother for cars and ships that turn freely, and 64 suits slow-turning turrets. More frames make a bigger sheet, and the tool stops at 4096 × 4096 pixels."
      },
      {
        "q": "Does it work for characters?",
        "a": "Rotation suits things seen from straight above, like vehicles, ships and turrets. A character drawn at an angle needs each direction drawn by hand, because rotating it would tip it over rather than turn it around."
      }
    ],
    "searches": [
      "8 direction sprite generator",
      "16 direction sprite",
      "top down car sprite rotation",
      "rotate sprite all directions",
      "sprite rotation sheet",
      "rotsprite sprite sheet"
    ]
  },
  "mocap-studio": {
    "title": "Free Motion Capture from Webcam or Video",
    "description": "Free browser motion capture: film yourself with a webcam or open a video and get a 3D animation with hands. Export FBX, GLB or BVH. Nothing is uploaded.",
    "h1": "Motion capture from your webcam",
    "intro": "Stand in front of a camera, or open a video, and record a 3D animation of your whole body and fingers. Preview it on your own character, fix it on the timeline, and export FBX, GLB or BVH.",
    "steps": [
      "Turn on the camera, type your height, and stand 8 to 9 feet back so your whole body is in view.",
      "Press Start take and match the outline in a T-pose for about 3 seconds. That measures your body and the camera.",
      "Perform after the countdown. Press Stop or Space, or hold a T-pose for a second, to finish.",
      "Trim the take, bridge any stretch the camera couldn't see, load your character if you have one, and export."
    ],
    "faq": [
      {
        "q": "Do I need a suit, markers or special hardware?",
        "a": "No. One ordinary webcam or a video file is enough, and it runs in Chrome or Edge. A computer with a graphics card tracks more frames per second, which gives cleaner motion. Good light and a plain background help more than an expensive camera."
      },
      {
        "q": "How accurate is motion capture from one camera?",
        "a": "Good enough for game animation, previs and blocking, not for biomechanics. One camera can't measure depth well, so movements toward or away from it, limbs hidden behind the body and fast spins are the weak spots. The timeline marks stretches the camera couldn't see in red so you know where to look."
      },
      {
        "q": "Can I put the motion on my own character?",
        "a": "Yes. Load a GLB, glTF, VRM or FBX character with a humanoid skeleton, such as one from Mixamo, VRoid or a Blender rig. The studio matches the bones by name, corrects the starting pose, scales the steps to its legs and keeps the feet on the ground."
      },
      {
        "q": "Which export format should I pick?",
        "a": "FBX for Unity, Unreal, Maya and Blender. GLB for Godot, three.js and the web, with the mesh included. BVH for tools that want a plain skeleton. The skeleton uses Mixamo's bone names, so most retargeting tools recognise it."
      },
      {
        "q": "Can I use a video instead of the camera?",
        "a": "Yes. Open a video with one person fully in view, filmed by a camera that doesn't move. It's tracked frame by frame with the most accurate model. A T-pose anywhere in the clip improves the measurements. Without one, body proportions are estimated."
      },
      {
        "q": "Why is the first start slow?",
        "a": "The tracking models download once, about 31 MB for live capture and another 31 MB for the most accurate model. After that your browser keeps them, so the next visit starts quickly."
      }
    ],
    "privacy": "Your camera picture and videos never leave this device. Tracking, solving and export all run in your browser, and this page blocks every connection to other servers, including the usage statistics Google's tracking library tries to send. Takes, with their video, are saved in this browser until you delete them or clear the site's data.",
    "searches": [
      "webcam motion capture",
      "free motion capture software",
      "video to animation ai free",
      "markerless motion capture online",
      "ai mocap free",
      "video to fbx animation",
      "video to bvh",
      "vrm motion capture webcam"
    ]
  },
  "wav-to-ogg": {
    "title": "WAV to OGG Converter with Volume Matching",
    "description": "Convert WAV sound effects to small OGG Vorbis files at one matched loudness. Measures LUFS and true peak, limits only the peaks, and runs in your browser.",
    "h1": "Convert WAV to OGG at matching volume",
    "intro": "Turn a folder of WAV sound effects or music into small OGG Vorbis files that play at the same loudness. Each sound is measured, matched to your target and checked again after encoding.",
    "steps": [
      "Drop your WAV files. Each one shows its loudness and peak as soon as it lands.",
      "Keep Match volume on, choose Sound effects or Music & ambience, and set a target.",
      "Pick an OGG quality and convert the whole batch on this device.",
      "Play each result to compare, then download the files one by one or as a ZIP."
    ],
    "faq": [
      {
        "q": "What does Match volume do?",
        "a": "It measures each sound's loudness in LUFS, the way broadcast meters do (ITU-R BS.1770), and turns it up or down so every file reads your target. Peaks that would pass the ceiling are limited, or the sound is turned down instead if you prefer."
      },
      {
        "q": "Why measure sound effects by their loudest moment?",
        "a": "Integrated loudness was designed for whole programmes and needs at least 400 ms of audio, so short hits barely register. The loudest 400 ms window reads clicks and long whooshes alike, so a batch of effects lines up by ear."
      },
      {
        "q": "Why can a short click end up under the target?",
        "a": "A very short sound is nearly all peak. Past a point, more gain only lets the limiter squash it, so the tool stops at the loudest clean level and says how far under the target that sound landed."
      },
      {
        "q": "Is WAV to OGG lossless?",
        "a": "No. Vorbis uses lossy compression to reduce size. Higher quality generally retains more audible detail and uses more space. Keep the original WAV as your editing master."
      },
      {
        "q": "Will my sound loop without a gap?",
        "a": "The converter does not create loop points or guarantee gapless playback. Start with matching loop boundaries and confirm the exported file in your game engine. Embedded loop metadata is not retained."
      },
      {
        "q": "Do my audio files leave the device?",
        "a": "No. The browser downloads the audio engine once, then measures and encodes your sounds locally. Each source is limited to 256 MiB and each output to 128 MiB; smaller limits may be practical on low-memory devices."
      }
    ],
    "searches": [
      "wav to ogg",
      "wav to ogg normalize volume",
      "match loudness sound effects",
      "lufs normalize batch",
      "convert wav to ogg no upload",
      "wav sound effects to ogg"
    ]
  },
  "mp3-to-ogg": {
    "title": "MP3 to OGG Converter – No Upload",
    "description": "Convert MP3 files to OGG Vorbis on your device. Set quality, even out volume across a batch, trim and pick channels, then play and download. Nothing uploads.",
    "h1": "Convert MP3 files to OGG Vorbis",
    "intro": "Make OGG versions of MP3 music and audio for workflows that require Vorbis. Set the output options and listen before you download, with no audio uploads.",
    "steps": [
      "Drop MP3 files into the converter.",
      "Choose a quality preset, and turn on Match volume to even out a batch.",
      "Convert the queued files to OGG Vorbis on this device.",
      "Play the converted audio and download the files separately or as a ZIP."
    ],
    "faq": [
      {
        "q": "Will converting MP3 to OGG improve quality?",
        "a": "No. MP3 has already lost some audio information, and encoding it again as Vorbis can introduce further loss. Use a WAV or FLAC master instead when one is available."
      },
      {
        "q": "Is the output Opus or Vorbis?",
        "a": "This converter exports Vorbis audio inside Ogg files. Ogg can contain several codecs, so a filename ending in .ogg does not identify the codec by itself."
      },
      {
        "q": "Can it even out the volume of my tracks?",
        "a": "Yes. Turn on Match volume and choose Music & ambience: every track is measured over its whole length and brought to one loudness target, with peaks kept under the ceiling you set."
      },
      {
        "q": "Can I trim several songs with the same settings?",
        "a": "Yes. The chosen start time, end time and audio options apply to every queued source. An end time of zero means each file's natural end. An invalid range produces a clear error for that file."
      },
      {
        "q": "Why can I download a result but not play its preview?",
        "a": "Browser audio playback support varies. A browser without Ogg Vorbis playback can still run the local encoder. Download the result and listen in a compatible player or your target game engine."
      }
    ],
    "searches": [
      "mp3 to ogg",
      "mp3 to vorbis",
      "convert mp3 to ogg no upload",
      "game music ogg converter"
    ]
  },
  "pixel-art-scaler": {
    "title": "Pixel Art Scaler – Resize Without Blur",
    "description": "Scale pixel art by whole-number factors with nearest-neighbor resizing. Keep transparent edges, preview enlarged pixels and download PNGs locally. No upload.",
    "h1": "Scale pixel art without blur",
    "intro": "Enlarge sprites and pixel artwork into clear, even blocks. Choose a whole-number scale, inspect the pixels and export transparent PNGs without smoothing.",
    "steps": [
      "Choose static PNG, JPEG or WebP artwork.",
      "Pick a whole-number scale from 1× to 16× within the output limits.",
      "Scale the files and inspect the original and result at a larger preview zoom.",
      "Download the PNG outputs individually or as a ZIP with a size manifest."
    ],
    "faq": [
      {
        "q": "Why does nearest-neighbor scaling keep pixels sharp?",
        "a": "It repeats each source pixel into a uniform block instead of blending neighboring colors. A 4× enlargement makes each source pixel four pixels wide and four pixels tall."
      },
      {
        "q": "Does this invent new detail or use AI?",
        "a": "No. It preserves the existing pixel pattern at a larger size. It cannot recover detail that was blurred or compressed before the image reached the tool."
      },
      {
        "q": "Can I keep a transparent background?",
        "a": "Yes. Output is PNG and retains the image's alpha channel. An opaque source remains opaque; scaling does not remove backgrounds or recreate transparency that was lost earlier."
      },
      {
        "q": "Are animation and very large enlargements supported?",
        "a": "This tool handles still PNG, JPEG and WebP images, not animated GIF, APNG or animated WebP. Source and output pixel limits are shown in the tool, and a factor that would exceed them is rejected."
      }
    ],
    "searches": [
      "pixel art scaler",
      "scale pixel art without blur",
      "pixel art upscaler",
      "nearest neighbor image resize",
      "resize sprites"
    ]
  },
  "gif-to-sprite-sheet": {
    "title": "GIF to Sprite Sheet for Godot, Phaser, PixiJS",
    "description": "Turn a GIF, animated WebP or short video into a sprite sheet. Pick frames, crop and scale, then get the PNG with Godot SpriteFrames and Phaser JSON. No upload.",
    "h1": "Convert a GIF to a sprite sheet",
    "intro": "Drop a GIF, an animated WebP or PNG, or a short video clip. Pick the frames you want while the animation plays, then download one sheet with the files Godot, Phaser and PixiJS read, timing included.",
    "steps": [
      "Drop a GIF, animated WebP or PNG, or an MP4 or WebM clip.",
      "Click frames to keep or leave out while the animation plays.",
      "Set the scale, columns and padding, and crop away empty space.",
      "Download the PNG with its Godot .tres and Phaser and PixiJS JSON."
    ],
    "faq": [
      {
        "q": "Which engines can use the sheet?",
        "a": "Godot 4 reads the .tres as SpriteFrames for an AnimatedSprite2D. Phaser and PixiJS read the JSON atlas, including each frame's timing. In Unity, slice the PNG with Grid By Cell Size using the cell size shown."
      },
      {
        "q": "Does it keep the GIF's timing?",
        "a": "Yes. Each frame keeps its delay, and when you leave frames out the ones you keep hold longer, so the animation runs the same length. Frames with no delay set play for 100 ms, as browsers show them."
      },
      {
        "q": "Can I use a video?",
        "a": "Yes. MP4, WebM and MOV clips are sampled at the frame rate you choose, from 6 to 30 frames per second, and scaled to the frame size you pick. WebM files with transparency keep it."
      },
      {
        "q": "Why do some GIF frames come out half drawn elsewhere?",
        "a": "Many GIFs store only the part of each frame that changed. This tool rebuilds every frame the way a browser plays it, so each sprite on the sheet is complete."
      },
      {
        "q": "How big can the sheet be?",
        "a": "Up to 512 frames and 8192 pixels per side, the most browsers can save. If a sheet would be larger, lower the scale, keep every 2nd frame or crop away the empty space."
      }
    ],
    "searches": [
      "gif to sprite sheet",
      "gif to spritesheet",
      "video to sprite sheet",
      "animated webp to sprite sheet",
      "gif to godot spriteframes",
      "gif frames to png sheet"
    ]
  },
  "sprite-sheet-splitter": {
    "title": "Sprite Sheet Splitter: Find and Cut Sprites",
    "description": "Cut a sprite sheet into separate PNGs. Sprites are found on their own, even on a solid background, or cut on a grid, with an atlas JSON for it. No upload.",
    "h1": "Split a sprite sheet into PNG sprites",
    "intro": "Drop a sheet and every sprite is found and outlined, whatever the layout, or switch to a grid for equal cells. Download each sprite as a PNG, plus an atlas JSON for the original sheet.",
    "steps": [
      "Drop a PNG, JPEG or WebP sprite sheet.",
      "Check the outlined sprites, or switch to a grid of rows and columns.",
      "Choose padding, one size for every sprite and background removal.",
      "Cut the sprites and download the PNGs with their JSON."
    ],
    "faq": [
      {
        "q": "How are sprites found?",
        "a": "Pixels that touch belong to one sprite, and parts within the gap you set join it, such as a sword or a shadow. Specks smaller than the size you set are ignored, and the preview outlines each sprite before you cut."
      },
      {
        "q": "Does it work on sheets without transparency?",
        "a": "Yes. When a sheet has no transparent pixels, the color in its corners is taken as the background, such as magenta or green, and it can be made transparent in every sprite."
      },
      {
        "q": "Can the sprites all be the same size?",
        "a": "Turn on Same size for every sprite to put each one on a canvas as big as the largest, lined up at the bottom center or the middle, so animation frames do not jump."
      },
      {
        "q": "What is the atlas JSON for?",
        "a": "It lists where every sprite sits on the original sheet, in the format Phaser and PixiJS read, so you can use the sheet as it is without packing it again."
      },
      {
        "q": "How does grid mode pick the grid?",
        "a": "It looks for empty lines that divide the sheet into equal cells and suggests that grid. You can also set rows and columns or a cell size by hand, with margins and gaps."
      }
    ],
    "searches": [
      "sprite sheet splitter",
      "split sprite sheet",
      "sprite sheet cutter",
      "extract sprites from sprite sheet",
      "sprite sheet to png frames",
      "auto slice sprite sheet"
    ]
  },
  "png-to-webp": {
    "title": "PNG to WebP Converter – No Upload",
    "description": "Convert PNG images to WebP in your browser, keeping transparent backgrounds. Adjust quality, compare results and download a batch as ZIP. Nothing uploads.",
    "h1": "Convert PNG to WebP without uploading",
    "intro": "Create WebP versions of your PNG artwork for places that support it. WebP is selected when you arrive, and you can compare the result before saving.",
    "steps": [
      "Drop PNG files or choose them from your device.",
      "Keep WebP output and choose a quality preset.",
      "Open a finished result to compare it with the source.",
      "Download a WebP image or the whole batch as a ZIP."
    ],
    "faq": [
      {
        "q": "Will my transparent background be kept?",
        "a": "Yes. WebP supports transparency, so transparent areas do not need a white background. Inspect delicate edges in the comparison preview before using the result."
      },
      {
        "q": "Is PNG to WebP conversion lossless?",
        "a": "The WebP quality presets use lossy color compression. Keep the source PNG for pixel-critical sprites, masks and normal maps, or when your pipeline requires exact source pixels."
      },
      {
        "q": "Will the WebP always be smaller?",
        "a": "No. The result depends on the artwork and chosen quality. Small or already optimized PNGs may not shrink, and the result list shows the actual size instead of promising a reduction."
      },
      {
        "q": "Can I convert animated PNGs?",
        "a": "This page is for still images. It does not convert an animation into an animated WebP. Export still frames or use a tool designed for animation when timing and multiple frames need to be preserved."
      }
    ],
    "searches": [
      "png to webp",
      "convert png to webp",
      "png to webp transparent",
      "batch png to webp"
    ]
  },
  "jpg-to-png": {
    "title": "JPG to PNG Converter – Private & Free",
    "description": "Convert JPG and JPEG images to PNG locally in your browser. Keep original dimensions, compare each result and download single images or a ZIP. No upload.",
    "h1": "Convert JPG images to PNG",
    "intro": "Make PNG copies for editors, asset pipelines and importers that need them. Conversion runs locally, with PNG output already selected for you.",
    "steps": [
      "Choose your JPG or JPEG images.",
      "Keep PNG selected and leave resizing off to retain the original dimensions.",
      "Review the completed images and their output sizes.",
      "Download one PNG or every result in a ZIP."
    ],
    "faq": [
      {
        "q": "Does converting to PNG improve JPEG quality?",
        "a": "No. PNG preserves the decoded image without another lossy encoding step, but it cannot restore detail already removed by JPEG compression."
      },
      {
        "q": "Will the image background become transparent?",
        "a": "No. JPEG has no alpha channel, and converting the format does not remove backgrounds. The original opaque pixels remain in the PNG."
      },
      {
        "q": "Why is the PNG larger than my JPG?",
        "a": "PNG uses lossless compression, which is often less compact for photographs than JPEG. Use PNG when the receiving workflow needs it, rather than expecting this conversion to reduce file size."
      },
      {
        "q": "Are the images uploaded to make the conversion?",
        "a": "No. Your browser reads the files and creates the PNG outputs locally. Codec code may download on first use, but your images are not sent to the server."
      }
    ],
    "searches": [
      "jpg to png",
      "jpeg to png",
      "convert jpg to png",
      "batch jpeg to png no upload"
    ]
  },
  "webp-to-png": {
    "title": "WebP to PNG Converter – No Upload",
    "description": "Convert still WebP images to PNG in your browser while keeping transparency. Preserve dimensions, compare the result and download a batch. Nothing uploads.",
    "h1": "Convert WebP images to PNG",
    "intro": "Open downloaded WebP artwork in workflows that expect PNG. Transparent areas remain transparent, and your files stay on this device throughout conversion.",
    "steps": [
      "Drop still WebP images into the page.",
      "Keep PNG output and check that resizing is off if original dimensions matter.",
      "Inspect a completed PNG in the comparison view.",
      "Download the PNG files individually or in a ZIP."
    ],
    "faq": [
      {
        "q": "Does WebP to PNG keep transparency?",
        "a": "Yes. PNG can store the source alpha channel, so transparent regions remain transparent. No background color is added unless you choose a format or setting that requires one."
      },
      {
        "q": "Does PNG recover detail missing from WebP?",
        "a": "No. If the WebP was encoded with lossy compression, those losses are already part of the decoded image. PNG avoids adding another lossy encode but cannot reconstruct missing detail."
      },
      {
        "q": "Can I convert an animated WebP?",
        "a": "This image converter handles still images, not animation sequences. An animated WebP needs a dedicated frame or animation workflow if you want to retain every frame and its timing."
      },
      {
        "q": "Why does my PNG download use more space?",
        "a": "WebP often compresses photographs and web artwork more efficiently. PNG is useful for compatibility and lossless editing, but it is not guaranteed to make a smaller file."
      }
    ],
    "searches": [
      "webp to png",
      "convert webp to png",
      "webp to png transparent",
      "webp converter no upload"
    ]
  },
  "compress-png": {
    "title": "Compress PNG – Lossless & No Upload",
    "description": "Compress PNG files locally with lossless optimization. Keep original size and transparency, compare file sizes and download a batch as ZIP. Nothing uploads.",
    "h1": "Compress PNG files without losing pixels",
    "intro": "Optimize still PNGs without a lossy quality slider. This page starts with PNG output and no automatic resizing, so original-size artwork keeps its pixels.",
    "steps": [
      "Drop the PNG files you want to optimize.",
      "Keep PNG output and original dimensions for lossless optimization.",
      "Compare original and optimized file sizes when processing finishes.",
      "Download the optimized files or the full batch as a ZIP."
    ],
    "faq": [
      {
        "q": "Is PNG compression truly lossless here?",
        "a": "Original-size PNG optimization preserves image pixels while changing how they are compressed. Resizing is a separate operation that changes the pixels, so leave resizing off for exact-size assets."
      },
      {
        "q": "Why did some PNGs barely shrink?",
        "a": "They may already have efficient compression. Different PNGs contain different amounts of redundancy, so a lossless optimizer cannot promise a fixed percentage reduction."
      },
      {
        "q": "Can I force a PNG under a specific size?",
        "a": "Not with lossless optimization alone. If the optimized file is still too large, reducing dimensions or switching to a lossy format can help, but either choice changes what you are preserving."
      },
      {
        "q": "Are transparency and metadata kept?",
        "a": "Transparency is retained. Metadata is a separate option and can contain private information; keep original-size output and enable metadata preservation only when your workflow needs it."
      }
    ],
    "searches": [
      "compress png",
      "png compressor",
      "lossless png optimizer",
      "reduce png size",
      "compress png no upload"
    ]
  },
  "mp4-to-mp3": {
    "title": "MP4 to MP3 – Extract Audio Privately",
    "description": "Extract audio from MP4 videos as MP3, WAV or AAC in your browser. Convert a batch, then download your soundtracks. No upload, no account and no watermark.",
    "h1": "Extract MP3 audio from MP4 video",
    "intro": "Keep the soundtrack and leave the video behind. MP3 is selected for you, and the original video stays untouched on your device.",
    "steps": [
      "Choose an MP4 or another supported video file from your device.",
      "Keep MP3 output, or choose WAV or AAC with the audio format buttons.",
      "Press Extract MP3 and keep the page open while the soundtrack is extracted.",
      "Download each audio file or save the completed batch as a ZIP."
    ],
    "faq": [
      {
        "q": "Can I extract audio without uploading the video?",
        "a": "Yes. The browser reads the video and encodes the soundtrack on your device. The first use may download the site's codec software, but your video is not sent with that download."
      },
      {
        "q": "What happens if my video has no sound?",
        "a": "The tool checks for an audio track and explains when one is missing. It cannot recover sound from a silent source or create a soundtrack that was never recorded."
      },
      {
        "q": "Does MP3 preserve the original audio exactly?",
        "a": "No. MP3 export re-encodes the soundtrack using lossy compression. WAV avoids another lossy encode, although it cannot restore detail already missing from the source."
      },
      {
        "q": "Can I process a large video or several files?",
        "a": "You can queue up to 20 files. Audio extraction uses the local compatibility engine, with a 256 MiB source limit and a 128 MiB output limit per file. Your device may impose lower practical limits."
      }
    ],
    "searches": [
      "mp4 to mp3",
      "extract audio from video",
      "video to mp3 without uploading",
      "mp4 to wav",
      "private audio extractor"
    ]
  },
  "mov-to-mp4": {
    "title": "MOV to MP4 Converter – No Upload",
    "description": "Convert MOV videos to H.264 MP4 in your browser. Adjust resolution and quality, process a batch and download locally. No upload, account or added watermark.",
    "h1": "Convert MOV to MP4 without uploading",
    "intro": "Make MOV footage easier to share and import by exporting an H.264 MP4. Choose a quality and size that suit your destination, with all processing on this device.",
    "steps": [
      "Drop your MOV files into the converter.",
      "Keep MP4 selected and adjust quality or resolution if needed.",
      "Press Convert and keep the tab open until encoding finishes.",
      "Download an MP4 or save all completed files in a ZIP."
    ],
    "faq": [
      {
        "q": "Does this convert MOV files from an iPhone?",
        "a": "It can convert supported, unencrypted MOV recordings, including many H.264 and HEVC sources. Codec support depends on the browser and bundled conversion engine. HDR footage may need an SDR export first."
      },
      {
        "q": "Is changing .mov to .mp4 enough?",
        "a": "No. Renaming a file does not change its container or codecs. This tool decodes supported media and exports a real MP4 with the selected encoding settings."
      },
      {
        "q": "Will the result look identical?",
        "a": "Video export re-encodes the frames, so some detail can change. A higher quality setting generally preserves more detail while increasing size. Check the downloaded result before replacing your original."
      },
      {
        "q": "Why does the first conversion download something?",
        "a": "The page may need its local codec software before it can process your MOV. Only application code is downloaded. Your video stays on your device, and conversion speed depends on its available encoders and memory."
      }
    ],
    "searches": [
      "mov to mp4",
      "convert iphone mov to mp4",
      "quicktime to mp4",
      "mov to mp4 no upload"
    ]
  },
  "mp4-to-gif": {
    "title": "MP4 to GIF Converter – Private & Free",
    "description": "Turn an MP4 clip into a looping GIF locally. Choose a segment up to 30 seconds, set its width and frame rate, then download. No upload or added watermark.",
    "h1": "Turn MP4 video into a looping GIF",
    "intro": "Choose a short moment, set the output width and make a GIF for a message, devlog or project page. Your source video stays on this device.",
    "steps": [
      "Choose the MP4 you want to turn into an animation.",
      "Set the start and end of a clip lasting up to 30 seconds.",
      "Choose a GIF width and, if needed, adjust the frame rate.",
      "Press Make GIF and download the completed loop."
    ],
    "faq": [
      {
        "q": "How much of the video can become a GIF?",
        "a": "Export a selected segment up to 30 seconds long. Shorter loops usually work better for sharing because GIF files grow quickly as you add frames."
      },
      {
        "q": "Will the GIF include the video's sound?",
        "a": "No. GIF cannot carry an audio track. Use MP4 or WebM if the sound is part of the clip, or extract the soundtrack separately with MP4 to MP3."
      },
      {
        "q": "How do I reduce the GIF file size?",
        "a": "Choose a shorter segment, a narrower width or a lower frame rate. The maximum width is 640 pixels and the maximum frame rate is 15 fps. Small changes can make a substantial difference."
      },
      {
        "q": "Why are some GIF colors different?",
        "a": "GIF uses a limited palette. The converter builds a palette from the clip and applies dithering, but smooth gradients and complex colors can still change. Keep a video format when precise color matters."
      }
    ],
    "searches": [
      "mp4 to gif",
      "make gif from mp4",
      "video clip to gif",
      "mp4 to gif without watermark"
    ]
  },
  "webm-to-mp4": {
    "title": "WebM to MP4 Converter – No Upload",
    "description": "Convert WebM recordings to H.264 MP4 on your device. Choose resolution and quality, convert multiple files and download a ZIP. No upload or added watermark.",
    "h1": "Convert WebM to MP4 on your device",
    "intro": "Turn supported WebM recordings into MP4 files for editors, players and sharing workflows that prefer H.264. Your recordings never need to leave the browser.",
    "steps": [
      "Choose one or more WebM recordings.",
      "Keep MP4 output and select the resolution and quality you need.",
      "Press Convert while leaving the page open.",
      "Download the finished MP4 files individually or as a ZIP."
    ],
    "faq": [
      {
        "q": "Why convert a WebM recording to MP4?",
        "a": "Some editing, messaging and import workflows expect an MP4 container with H.264 video. Conversion produces that combination instead of only changing the file's name."
      },
      {
        "q": "Will transparency survive the conversion?",
        "a": "No. The H.264 MP4 output used here does not retain an alpha channel. Keep the original WebM when transparent video is part of your workflow."
      },
      {
        "q": "Does the converter keep the audio?",
        "a": "Supported audio tracks are included unless you choose settings that remove sound. If the source codec cannot be decoded, the converter reports the problem instead of inventing a replacement track."
      },
      {
        "q": "Can every WebM file be converted?",
        "a": "No codec is guaranteed on every device. Support depends on the source's video and audio codecs, browser capabilities and local fallback engine. Damaged or encrypted recordings are not supported."
      }
    ],
    "searches": [
      "webm to mp4",
      "convert webm screen recording",
      "vp9 to h264",
      "webm to mp4 no upload"
    ]
  },
  "image-compressor": {
    title: "Image Compressor: Compress JPG, PNG, WebP",
    description:
      "Compress JPG, PNG, WebP and AVIF images in your browser. Batch folders, set a target size, compare before and after, download a ZIP. No upload, no sign-up.",
    h1: "Compress images without uploading them",
    intro:
      "Drop a few images or a whole folder and get smaller files in seconds. Compression starts right away with a balanced preset, and each image keeps its original format unless you pick another.",
    steps: [
      "Drop images or a folder onto the page, paste from your clipboard, or choose files.",
      "Pick Smaller file, Balanced or Higher quality. Compression runs as soon as files arrive.",
      "Open any result to compare it with the original using the slider.",
      "Download one image, or everything as a ZIP that keeps your folder structure.",
    ],
    faq: [
      {
        q: "Which formats can I compress?",
        a: "JPEG, PNG, WebP and AVIF, in and out. By default each file keeps its own format. You can also convert everything to WebP, JPEG, AVIF or PNG, and JPEG XL is available as an experimental option in Advanced.",
      },
      {
        q: "Will my PNG sprites lose quality?",
        a: "Not when you keep PNG output at the original size. PNGs are optimized losslessly with OxiPNG, so every pixel stays the same. For normal maps, masks and pixel art, keep the output as PNG and turn off automatic resizing in Advanced.",
      },
      {
        q: "Can I hit an exact file size?",
        a: "Set a target in Advanced, in kilobytes, and the compressor searches for the highest quality that fits in up to eight attempts. Lossy formats only. If no setting reaches the target, the row says so and keeps the smallest result.",
      },
      {
        q: "How many images can I do at once?",
        a: "Up to 100 images per session, 20 MB each and 200 MB in total. Images are processed one at a time in a background worker, so the page stays responsive and memory stays bounded even on phones.",
      },
      {
        q: "Does it work offline?",
        a: "Yes. Open Advanced and choose Prepare for offline. The compressor caches its code and codecs, never your images, and after that the page works with no connection. You can remove the offline data at any time.",
      },
    ],
    searches: ["image compressor", "compress image", "compress png", "compress jpeg", "reduce image size", "tinypng alternative"],
  },

  "svg-to-png": {
    title: "SVG to PNG Converter – Any Size, Transparent",
    description:
      "Convert SVG to PNG up to 4096 px, with transparent or solid backgrounds, trimming and padding. Batch up to 20 files. Runs in your browser, no upload.",
    h1: "Convert SVG to PNG at any size",
    intro:
      "Render vector art to sharp PNGs at exactly the sizes you need. The SVG is redrawn at every size, so a 1024 px export is as crisp as a 16 px one.",
    steps: [
      "Drop one or more SVG files, or paste SVG code.",
      "Choose Custom and list the sizes you want, such as 64, 128, 512.",
      "Set a transparent or solid background, padding and auto-trim, and check the live preview.",
      "Download a single PNG or every size as a ZIP.",
    ],
    faq: [
      {
        q: "Is the background transparent?",
        a: "Yes, by default. Switch to Solid color to fill the background instead, for example for platforms that reject transparency. The setting never changes your artwork itself.",
      },
      {
        q: "Why does my SVG look different from the browser?",
        a: "SVGs that depend on a website's CSS or web fonts render without them. Include styles inside the SVG and outline text when exact typography matters. Scripts and foreignObject content are removed for safety, and the tool lists anything it removed.",
      },
      {
        q: "What is auto-trim?",
        a: "Auto-trim finds the visible edges of the artwork and removes empty transparent space before centering it in each output. Padding then adds a consistent margin, so icons from different sources line up.",
      },
      {
        q: "What are the limits?",
        a: "Up to 20 SVGs per batch, 5 MB each and 50 MB in total, with outputs up to 4096 pixels per side and ZIPs up to 128 MB. Heavy files are queued one at a time so the tab stays responsive.",
      },
      {
        q: "Can it make favicons and app icons?",
        a: "Yes. The same engine powers the Favicon Generator and App Icon Generator, which pick the right sizes and write the extra files, such as favicon.ico, the web manifest and Xcode asset catalogs.",
      },
    ],
    searches: ["svg to png", "convert svg to png", "svg to png transparent", "svg to png high resolution", "svg rasterizer"],
  },

  "favicon-generator": {
    title: "Favicon Generator: ICO, PNG & Manifest",
    description:
      "Make a favicon.ico, PNG favicons, Apple touch icon, maskable PWA icon and web manifest from one SVG. Copy the HTML snippet. Runs locally, nothing is uploaded.",
    h1: "Favicon generator from SVG",
    intro:
      "Turn one SVG logo into every icon a modern website needs, plus the HTML to link them. You get a multi-size favicon.ico, PNG icons, an Apple touch icon, a maskable icon and a site.webmanifest.",
    steps: [
      "Drop your logo as an SVG, or paste the SVG code.",
      "Check the preview at each size and adjust padding or trim.",
      "Pick a background color for the touch and maskable icons.",
      "Download the ZIP, copy web/ into your public folder and paste head-snippet.html into your page.",
    ],
    faq: [
      {
        q: "What files are included?",
        a: "Seven PNGs, a favicon.ico containing 16, 32 and 48 pixel images, a site.webmanifest and head-snippet.html with the link tags. The manifest is a starter: edit the name, colors and start URL for your app.",
      },
      {
        q: "Do I still need favicon.ico?",
        a: "Most browsers use the PNG or SVG icon from your link tags, but some tools and older clients still request /favicon.ico directly. Shipping both costs a few kilobytes and avoids 404s in your logs.",
      },
      {
        q: "What is a maskable icon?",
        a: "Android can crop app icons into circles, squircles or other shapes. A maskable icon keeps your artwork inside a central safe zone so nothing important is cut off when the launcher applies its mask.",
      },
      {
        q: "Why start from SVG instead of PNG?",
        a: "A vector redraws cleanly at 16 and at 512 pixels. Scaling one PNG up or down blurs edges or loses detail, which is most visible at favicon sizes.",
      },
      {
        q: "Can I use an SVG favicon as well?",
        a: "Yes. Modern browsers accept an SVG icon through a link tag with type image/svg+xml, and it stays sharp at every zoom level. Keep favicon.ico and the PNGs alongside it for browsers and tools that do not read SVG icons.",
      },
    ],
    searches: ["favicon generator", "favicon from svg", "favicon.ico generator", "pwa icon generator", "apple touch icon generator"],
  },

  "app-icon-generator": {
    title: "App Icon Generator for iOS and Android",
    description:
      "Create iOS, iPadOS, macOS and Android app icons from one SVG, with Xcode asset catalogs, adaptive icon layers and a Play Store icon. Runs locally, no upload.",
    h1: "App icon generator for iOS and Android",
    intro:
      "Export a complete app icon set from a single SVG. Apple sets come with Contents.json for Xcode, and Android sets include legacy icons, adaptive layers and the 512 px Play Store icon.",
    steps: [
      "Drop your icon artwork as an SVG.",
      "Choose Apple or Android. Apple is selected by default on this page.",
      "Set a background color and padding, and check the safe-zone preview.",
      "Download the ZIP and merge it into your Xcode asset catalog or Android res folder.",
    ],
    faq: [
      {
        q: "What does the Apple set contain?",
        a: "Twenty-three PNGs in two AppIcon.appiconset folders, one for iPhone and iPad and one for macOS, each with Contents.json. Apple requires opaque icons, so every image is flattened onto your background color.",
      },
      {
        q: "What does the Android set contain?",
        a: "Legacy launcher icons in five densities from mdpi to xxxhdpi, transparent adaptive foregrounds for Android 8 and later, the XML that ties them together, a background color resource and the 512 px Play Store icon.",
      },
      {
        q: "Does it create layered Icon Composer icons?",
        a: "No. The Apple output is the traditional raster catalog that every current Xcode version accepts. Layered appearances and themed monochrome Android icons need separately designed artwork.",
      },
      {
        q: "How do I install the Android icons?",
        a: "Merge the android/res folder into app/src/main/res, resolve any name conflicts, and set android:icon to @mipmap/ic_launcher in AndroidManifest.xml. The included README walks through each step.",
      },
      {
        q: "Why are my Apple icons not transparent?",
        a: "The App Store rejects app icons that contain transparency. The generator flattens every Apple size onto the background color you choose, so pick one that suits your artwork before you export.",
      },
    ],
    searches: ["app icon generator", "ios app icon generator", "android adaptive icon generator", "appiconset generator", "xcode app icon"],
  },

  "video-compressor": {
    title: "Video Compressor – Reduce MP4 & MOV Size",
    description:
      "Compress MP4, MOV and WebM videos in your browser. Pick Smaller, Balanced or Best quality, or a target size in MB. Files never upload, no watermark, no sign-up.",
    h1: "Compress video without uploading it",
    intro:
      "Make a video small enough to send, share or post, without handing it to a server. Pick how small, press Compress, and download the result.",
    steps: [
      "Drop one or more videos, or choose files. MP4, MOV, WebM, MKV and more work.",
      "Pick Smaller, Balanced or Best quality, or set a target size such as 10 or 25 MB.",
      "Press Compress and keep the tab open while it works.",
      "Download each video, or all of them as a ZIP.",
    ],
    faq: [
      {
        q: "How do I get a video under 10 MB or 25 MB?",
        a: "Choose the 10, 25 or 50 MB chip, or type your own target. The compressor works out the bitrate for your clip's length. The final size is an estimate that is usually close; trimming the clip or removing audio helps very long videos fit.",
      },
      {
        q: "Will the quality drop?",
        a: "Balanced keeps up to 1080p at a quality that is hard to tell from the original on a phone. Smaller drops to 720p for big savings, and Best quality keeps the original resolution with a higher bitrate.",
      },
      {
        q: "Is there a file size limit?",
        a: "Browsers with hardware video encoding can handle sources up to 8 GB. When the compressor has to fall back to its built-in FFmpeg engine, the limit is 256 MB per file, and the page tells you if a file is too large for it.",
      },
      {
        q: "Why is it faster on some computers?",
        a: "Most modern browsers expose the graphics chip's video encoder, which is many times faster than software. When it is not available, the compressor uses FFmpeg compiled to WebAssembly, which is slower but works almost everywhere.",
      },
      {
        q: "Is there a watermark?",
        a: "No. There is no watermark, no account and no daily limit. The only limits are your device's memory and the size caps above.",
      },
    ],
    searches: ["video compressor", "compress video", "reduce video size", "compress mp4", "compress video to 25mb", "compress video for discord"],
  },

  "video-converter": {
    title: "Video Converter: MP4, WebM, MOV, GIF, MP3",
    description:
      "Convert videos to MP4, WebM, MOV, GIF or MP3 in your browser. H.264, HEVC, VP9 and AV1 where supported. Batch up to 20 files. Private: nothing is uploaded.",
    h1: "Convert video to MP4, WebM, MOV, GIF or MP3",
    intro:
      "Change a video's format in one click. Choose what you need, press Convert, and download the new file. Your original is never modified.",
    steps: [
      "Drop your video files or choose them from your device.",
      "Pick the output: MP4, WebM, MOV, GIF or MP3.",
      "Press Convert. Codec, resolution and frame rate are set sensibly for you, and you can change them in Advanced.",
      "Download each file, or all of them as a ZIP.",
    ],
    faq: [
      {
        q: "Which format should I pick?",
        a: "MP4 with H.264 plays almost everywhere, so it is the safe choice. WebM suits websites, MOV suits Apple editing apps, GIF is for short silent loops, and MP3 keeps only the audio.",
      },
      {
        q: "Can I convert MOV from an iPhone to MP4?",
        a: "Yes. Drop the MOV and choose MP4. iPhone videos recorded in HEVC are re-encoded to H.264 by default so they play on Windows, Android and older devices.",
      },
      {
        q: "Can I extract the audio as MP3?",
        a: "Choose MP3 and the converter keeps only the soundtrack at 128 kbps or better. WAV and AAC are available in Advanced. If a file has no audio track, the tool tells you before converting.",
      },
      {
        q: "What input formats work?",
        a: "Anything your browser can read plus what the built-in FFmpeg engine understands, including MP4, MOV, WebM, MKV, AVI, M4V and MPEG transport streams.",
      },
      {
        q: "Does converting reduce quality?",
        a: "Converting re-encodes the video, which always changes it slightly. The default quality is high enough that most people cannot see the difference; raise it in Advanced if you need a closer match.",
      },
    ],
    searches: ["video converter", "convert mov to mp4", "mp4 to webm", "convert video to mp3", "online video converter no upload"],
  },

  "video-to-gif": {
    title: "Video to GIF Converter – MP4 to GIF",
    description:
      "Turn a video clip into a looping GIF in your browser. Pick the start and end, choose 320, 480 or 640 px wide and download. No upload and no watermark.",
    h1: "Convert video to GIF",
    intro:
      "Cut a short moment from any video and turn it into a GIF that loops everywhere, from chat apps to README files. Pick the part you want, choose a width, and make it.",
    steps: [
      "Drop an MP4, MOV, WebM or other video.",
      "Set the start and end of the clip, up to 30 seconds.",
      "Choose a width of 320, 480 or 640 pixels.",
      "Press Make GIF, then download it.",
    ],
    faq: [
      {
        q: "How long can the GIF be?",
        a: "Up to 30 seconds. GIF stores every frame as a full image, so longer clips get very large. For anything longer, a short MP4 or WebM loop looks better at a fraction of the size.",
      },
      {
        q: "How do I make the GIF smaller?",
        a: "Use a narrower width, a shorter clip or a lower frame rate in Advanced. Halving the width cuts the file to roughly a quarter of the size.",
      },
      {
        q: "Why do colors look slightly different?",
        a: "A GIF can hold only 256 colors per frame. The converter builds a custom palette from your clip and applies dithering, which keeps gradients smooth but can shift some tones slightly.",
      },
      {
        q: "Does the GIF have sound?",
        a: "No, the GIF format cannot store audio. If you need sound, use the Video Converter to make a short MP4 instead.",
      },
      {
        q: "What frame rate does the GIF use?",
        a: "Up to 15 frames per second, which looks smooth for most clips while keeping the file small. Lower it in Advanced for an even smaller file; screen recordings and pixel art often look fine at 10 fps.",
      },
    ],
    searches: ["video to gif", "mp4 to gif", "convert video to gif", "make a gif from a video", "mov to gif"],
  },

  "video-editor": {
    title: "Online Video Editor – Trim, Crop, Rotate",
    description:
      "Trim, crop, rotate and speed up video, adjust color, add text and a watermark, then export MP4, WebM or GIF. A private video editor that runs in your browser.",
    h1: "Edit video in your browser",
    intro:
      "Make quick edits without installing anything. Trim the ends, crop to 9:16 or 1:1, fix the color, add a caption or logo, and export, all on your own device.",
    steps: [
      "Drop one or more videos to start. The first one opens in the preview.",
      "Trim with the In and Out handles, then crop, rotate or change the speed in Edit.",
      "Add color, text, a watermark or audio changes in the other tabs.",
      "Export the selected video or the whole batch, then save the results.",
    ],
    faq: [
      {
        q: "Can I crop a video for TikTok, Reels or Shorts?",
        a: "Yes. Choose the 9:16 crop preset and drag the frame to the part you want. There are also presets for 16:9, 1:1 and 4:5, or you can drag the corners freely.",
      },
      {
        q: "Do edits apply to every file in a batch?",
        a: "Yes. Settings apply to the whole batch, which is handy for adding the same watermark or trim to many clips. The trim range is bounded by each file's own length.",
      },
      {
        q: "Can I save a single frame as an image?",
        a: "Pause on the frame you want and choose PNG or JPEG under the preview. The saved frame includes your crop, color changes and overlays.",
      },
      {
        q: "Can I change the speed without chipmunk audio?",
        a: "Yes. Preserve audio pitch is on by default, so voices stay natural anywhere from 0.25× to 4× speed.",
      },
      {
        q: "Where do my exports go?",
        a: "Exports stay in this tab until you save them. Large files are held in your browser's private storage instead of memory. Save your files before closing the page; Clear removes the temporary copies.",
      },
    ],
    searches: ["online video editor", "trim video", "crop video", "rotate video", "add text to video", "video editor no watermark"],
  },

  "sprite-sheet-packer": {
    title: "Sprite Sheet Packer – Texture Atlas Maker",
    description:
      "Pack sprites into a texture atlas with MaxRects, alpha trimming, padding and extrusion. Exports PNG plus TexturePacker JSON for Phaser and PixiJS. No upload.",
    h1: "Sprite sheet packer and texture atlas maker",
    intro:
      "Drop a folder of sprites and get a tightly packed atlas plus the JSON your engine needs. Transparent edges are trimmed automatically and frames can rotate to fit.",
    steps: [
      "Drop your sprite images: PNG, JPEG, WebP, GIF or BMP.",
      "Press Pack. The default settings suit most 2D games.",
      "Check the atlas preview, page count and fill percentage.",
      "Download the PNG and JSON, and load them in Phaser, PixiJS or your engine.",
    ],
    faq: [
      {
        q: "Which JSON format does it export?",
        a: "The TexturePacker JSON Hash format, with frame, rotated, trimmed, spriteSourceSize, sourceSize and pivot for every sprite. Phaser and PixiJS load it directly, and most 2D engines and frameworks have a loader for it.",
      },
      {
        q: "What are padding and extrusion for?",
        a: "Padding leaves empty pixels between sprites so they do not bleed into each other when textures are filtered. Extrusion repeats each sprite's edge pixels into that gap, which removes the thin seams you can see between tiles.",
      },
      {
        q: "What happens when sprites do not fit on one sheet?",
        a: "The packer starts another page automatically and writes one PNG and one JSON per page. Raise the maximum atlas size in Advanced to use fewer pages.",
      },
      {
        q: "Should I force power-of-two sizes?",
        a: "Only if you target old hardware or a texture compression format that requires it, such as PVRTC on older iPhones. Modern WebGL and game engines handle any size.",
      },
      {
        q: "Which packing algorithm is used?",
        a: "MaxRects with the best short side fit heuristic by default, which is what TexturePacker and most tools use. Best area fit and contact point are available in Advanced.",
      },
    ],
    searches: ["sprite sheet packer", "texture packer online", "sprite atlas generator", "sprite sheet maker", "texturepacker alternative"],
  },

  "1x-2x-3x-image-generator": {
    "title": "1x 2x 3x Image Generator – PNG Sets",
    "description": "Generate 1x, 2x and 3x PNG assets from a declared source density. Choose crisp or smooth resizing, check dimensions and download sets locally. Nothing uploads.",
    "h1": "Generate 1×, 2× and 3× image assets",
    "intro": "Tell the generator which density your source already represents, and export a correctly sized PNG set. Clear dimensions and filenames keep the set easy to import.",
    "steps": [
      "Choose one or more static images and declare their source density: 1×, 2× or 3×.",
      "Choose nearest-neighbor for pixel art or smoothing for other artwork.",
      "Generate the set and check the actual output dimensions.",
      "Download the PNGs and manifest as a ZIP, or save individual outputs."
    ],
    "faq": [
      {
        "q": "How are the three output sizes calculated?",
        "a": "The source width and height are divided by the declared source density to find the 1× size. That size is multiplied by two and three. A 96 × 96 source at 3× produces 32 × 32, 64 × 64 and 96 × 96 outputs."
      },
      {
        "q": "Why must the source dimensions divide evenly?",
        "a": "Each density needs whole pixel dimensions. If a declared 3× source cannot divide evenly by three, the tool asks you to correct its dimensions or density instead of rounding and creating an inconsistent set."
      },
      {
        "q": "Should I start with the largest available artwork?",
        "a": "Usually. A true 3× source can provide all three sizes without inventing extra detail. Starting from a 1× image and enlarging it creates larger pixels, not additional source detail."
      },
      {
        "q": "Does 2× mean changing DPI metadata?",
        "a": "No. These outputs have different actual pixel dimensions. The density labels and manifest describe those dimensions; changing a print-resolution tag alone would not create the required assets."
      }
    ],
    "searches": [
      "1x 2x 3x image generator",
      "retina image generator",
      "generate image density assets",
      "2x 3x png export"
    ]
  },

  "3d-model-converter": {
    "title": "GLB Viewer, 3D Model Converter & Optimizer",
    "description": "View GLB, glTF, FBX, OBJ, STL and PLY models, convert them to GLB, and shrink them with mesh simplification, smaller textures and meshopt. No upload.",
    "h1": "View, convert and optimize 3D models",
    "intro": "Open a model in a 3D preview, check its triangles, textures and animations, then export a clean GLB for your engine. Simplify meshes and shrink textures without uploading anything.",
    "steps": [
      "Drop a GLB, glTF, FBX, OBJ, STL or PLY file, along with its textures, .bin or .mtl files.",
      "Orbit the preview, play animations and check triangle, texture and material counts.",
      "Pick Lossless, Game-ready or Smallest, or fine-tune simplification and textures.",
      "Export the GLB and compare before and after, or save STL, OBJ or USDZ copies."
    ],
    "faq": [
      {
        "q": "Which engines can open the GLB?",
        "a": "Lossless and Game-ready files use only core glTF, which Godot, Unity (with glTFast), Unreal, Blender and web engines import. Smallest adds WebP textures and meshopt compression, which suit three.js, Babylon.js and PlayCanvas."
      },
      {
        "q": "How do I convert FBX to GLB?",
        "a": "Drop the FBX together with its textures and export with Lossless. Materials become standard PBR materials, and skeletons and animations come along. FBX files are often in centimeters, so you may need a 0.01 scale in your engine."
      },
      {
        "q": "How does simplification work?",
        "a": "meshoptimizer collapses the edges where the shape changes least, and stops before the surface moves by more than 1 % of the model's size. The triangle count you end up with is shown beside the original."
      },
      {
        "q": "Why are my textures missing?",
        "a": "glTF, OBJ and FBX files often keep textures as separate images. Drop the images together with the model, or add them afterwards, and they are matched by file name."
      },
      {
        "q": "Can it open USDZ or Blender files?",
        "a": "Not yet. Export GLB or FBX from Blender first. The converter can save USDZ for iPhone AR Quick Look, but it cannot read USDZ."
      }
    ],
    "searches": [
      "glb viewer",
      "gltf viewer",
      "fbx to glb",
      "obj to glb",
      "glb optimizer",
      "compress glb",
      "3d model converter",
      "stl to glb"
    ]
  },

  "json-formatter": {
    title: "JSON Formatter & Beautifier",
    description:
      "Format, beautify and minify JSON, sort keys, explore it as a tree and convert to YAML, CSV or XML. Handles files up to 10 MB in a worker. Private, no upload.",
    h1: "JSON formatter and beautifier",
    intro:
      "Paste messy JSON and get clean, indented output as you type. Large files are parsed in a background worker, so the page never freezes.",
    steps: [
      "Paste JSON, or drop a .json file up to 10 MB.",
      "Pick 2 spaces, 4 spaces, tabs or Minify, and optionally sort keys.",
      "Switch to Tree to explore nested data and copy the JSONPath of any value.",
      "Copy the result or download it as JSON, YAML, CSV or XML.",
    ],
    faq: [
      {
        q: "Does formatting change my numbers?",
        a: "No. Numbers keep their exact source text, so large IDs and long decimals are not rounded the way JSON.parse would round them in JavaScript.",
      },
      {
        q: "What happens to duplicate keys?",
        a: "They are kept and flagged. Many JSON parsers keep only the last value for a repeated key, so the warning tells you your data may be read differently elsewhere.",
      },
      {
        q: "Can I convert JSON to CSV?",
        a: "Yes. Choose CSV as the output format. Arrays of objects become rows and columns, and cells that look like spreadsheet formulas are escaped by default so opening the file in Excel is safe.",
      },
      {
        q: "How do I minify JSON?",
        a: "Choose Minify under Whitespace. All optional spaces and line breaks are removed, which is the smallest valid form for sending over a network or storing in a config.",
      },
      {
        q: "Are there keyboard shortcuts?",
        a: "Ctrl or Cmd + Enter reformats immediately and Escape clears the editor. Tab moves focus as usual, so the page stays fully keyboard accessible.",
      },
    ],
    searches: ["json formatter", "json beautifier", "format json online", "json pretty print", "json minify", "json to yaml"],
  },

  "json-validator": {
    title: "JSON Validator – Find JSON Errors Fast",
    description:
      "Validate JSON instantly and see exactly which line and column is wrong, with a plain-language explanation. Warns about duplicate keys. Runs locally, no upload.",
    h1: "JSON validator",
    intro:
      "Paste JSON and see immediately whether it is valid. If it is not, you get the line, the column and what went wrong, so you can fix it in seconds.",
    steps: [
      "Paste JSON or drop a .json file.",
      "Read the Valid or Invalid banner at the top of the results.",
      "If it is invalid, jump to the reported line and column and fix the error.",
      "Optionally copy the cleanly formatted version once it passes.",
    ],
    faq: [
      {
        q: "What are the most common JSON errors?",
        a: "Trailing commas after the last item, single quotes instead of double quotes, unquoted keys and comments. All of these are valid in JavaScript but not in strict JSON, which is why copied code often fails.",
      },
      {
        q: "Does it validate against a JSON Schema?",
        a: "No, it checks that the text is well-formed JSON according to the standard (RFC 8259). Schema validation checks the shape of the data and is a separate step.",
      },
      {
        q: "Why is my JSON valid here but rejected elsewhere?",
        a: "Duplicate keys and very large numbers are allowed by the standard but handled differently by different parsers. The validator warns about both so you can spot the difference.",
      },
      {
        q: "How big a file can I check?",
        a: "Up to 10 MB. Parsing runs in a background worker with a time limit, so a huge or unusual file cannot lock up the page.",
      },
      {
        q: "Can it fix my JSON automatically?",
        a: "No. Guessing at a fix can silently change your data, so the validator points to the exact problem instead. Most errors are a one-character fix once you know where to look.",
      },
    ],
    searches: ["json validator", "validate json", "json lint", "json checker", "check json online"],
  },

  "base64-encode-decode": {
    title: "Base64 Encode & Decode – Text and Files",
    description:
      "Encode and decode Base64 for text, files and images. UTF-8 safe, URL-safe alphabet, optional padding, data URIs and image preview. All local, no upload.",
    h1: "Base64 encoder and decoder",
    intro:
      "Convert text or files to Base64 and back. Text is handled as UTF-8, so emoji and accented characters survive the round trip.",
    steps: [
      "Choose Encode or Decode.",
      "Type or paste text, or drop a file or image.",
      "Pick standard or URL-safe Base64 and whether to keep the = padding.",
      "Copy the result, download the decoded file, or copy a ready-made data URI.",
    ],
    faq: [
      {
        q: "What is URL-safe Base64?",
        a: "It replaces + and / with - and _ so the output can go in URLs, file names and JWTs without escaping. Padding is often dropped as well. The decoder accepts both alphabets.",
      },
      {
        q: "How do I turn an image into a data URI?",
        a: "Switch to Encode, drop the image, and copy the data URI. You can paste it straight into CSS or an img tag. Keep it for small images, since Base64 makes files about a third larger.",
      },
      {
        q: "Why does my decoded text look garbled?",
        a: "The original was probably binary data, such as an image or a compressed file, rather than text. Download the decoded bytes as a file instead of reading them as text.",
      },
      {
        q: "Is Base64 encryption?",
        a: "No. Base64 only changes how bytes are written so they survive text-only channels. Anyone can decode it, so never use it to hide passwords or secrets.",
      },
      {
        q: "Why is Base64 output longer than the input?",
        a: "Base64 writes every 3 bytes as 4 characters, so encoded data is about a third larger, plus up to two = padding characters. That overhead is the price of sending binary data through text-only channels such as JSON and email.",
      },
    ],
    searches: ["base64 encode", "base64 decode", "base64 to image", "image to base64", "base64 converter"],
  },

  "url-encode-decode": {
    title: "URL Encode & Decode Online",
    description:
      "Percent-encode and decode URLs, query strings and form data. Choose component, full URI or form encoding, and see clear errors for malformed input. No upload.",
    h1: "URL encoder and decoder",
    intro:
      "Make text safe to put in a URL, or turn a percent-encoded link back into something readable. Pick the encoding that matches where the text is going.",
    steps: [
      "Select whether to encode or decode.",
      "Paste the text, URL or query string.",
      "Pick component, full URI or form encoding.",
      "Copy the result.",
    ],
    faq: [
      {
        q: "What is the difference between component and full URI encoding?",
        a: "Component encoding (encodeURIComponent) escapes every reserved character, including / ? & and =, which is right for a single query value. Full URI encoding leaves those alone so an entire address stays a working link.",
      },
      {
        q: "Should spaces be %20 or +?",
        a: "In URL paths and most APIs a space is %20. HTML form submissions (application/x-www-form-urlencoded) use + instead. Pick Form encoding when you are building or reading form data.",
      },
      {
        q: "Why does decoding fail?",
        a: "A percent sign must be followed by two hexadecimal digits, and the bytes must form valid UTF-8. The tool shows where the input breaks one of those rules instead of silently guessing.",
      },
      {
        q: "Does it handle emoji and non-English text?",
        a: "Yes. Text is encoded as UTF-8 first, which is what every modern browser and server expects.",
      },
      {
        q: "Which characters are never encoded?",
        a: "Letters, digits and the symbols - _ . ~ always stay as they are. Component encoding also leaves ! ' ( ) and * alone for historical reasons. Everything else, including spaces, is written as one or more %XX bytes.",
      },
    ],
    searches: ["url encode", "url decode", "percent encoding", "encodeuricomponent online", "url encoder"],
  },

  "jwt-decoder": {
    title: "JWT Decoder – Decode and Verify Tokens",
    description:
      "Decode a JSON Web Token to read its header and claims, check expiry, and verify HS256, RS256, PS256 or ES256 signatures. Your token never leaves the browser.",
    h1: "JWT decoder and verifier",
    intro:
      "Paste a token to see its header, payload and claims in plain language. Add a secret or public key to check the signature, all without sending the token anywhere.",
    steps: [
      "Paste a JWT. It is decoded as you type.",
      "Read the header, payload and registered claims such as exp, iat and iss.",
      "Check the expiry status against your device clock.",
      "Optionally paste the secret or public key to verify the signature.",
    ],
    faq: [
      {
        q: "Is it safe to paste a production token here?",
        a: "Decoding and verification run entirely in your browser, and the token is never sent or saved. Even so, treat live tokens like passwords: prefer expired or test tokens when you can.",
      },
      {
        q: "Which algorithms can it verify?",
        a: "HS256, HS384 and HS512 with a shared secret; RS256, RS384 and RS512 and PS256 with an RSA public key; and ES256 with an EC public key. Keys can be pasted as PEM or JWK.",
      },
      {
        q: "Does decoding a JWT prove it is valid?",
        a: "No. Anyone can decode a JWT because the header and payload are only Base64URL-encoded. Only a signature check with the right key proves the token was issued by who it claims.",
      },
      {
        q: "Why does it say my token has expired?",
        a: "The exp claim is compared with your device's clock. If your clock is off, or the token uses milliseconds instead of seconds, the result can be wrong, and the tool shows the exact times it compared.",
      },
      {
        q: "What do iat, nbf and exp mean?",
        a: "iat is when the token was issued, nbf is the earliest time it may be used, and exp is when it stops being valid. All three are Unix timestamps in seconds, and the decoder shows each one as a readable date.",
      },
    ],
    searches: ["jwt decoder", "decode jwt", "jwt verify", "jwt.io alternative", "jwt parser"],
  },

  "hash-generator": {
    title: "Hash Generator: MD5, SHA-1, SHA-256",
    description:
      "Generate MD5, SHA-1, SHA-256, SHA-384 and SHA-512 hashes for text or files, and compare with an expected checksum. Uses Web Crypto; files are never uploaded.",
    h1: "Hash generator (MD5, SHA-256)",
    intro:
      "Get the checksum of any text or file, or confirm a download matches the hash its publisher listed. Every common algorithm is computed at once.",
    steps: [
      "Type or paste text, or drop a file.",
      "Read the MD5, SHA-1, SHA-256, SHA-384 and SHA-512 values.",
      "Paste an expected hash to compare automatically.",
      "Copy the hash you need.",
    ],
    faq: [
      {
        q: "How do I verify a downloaded file?",
        a: "Drop the file, paste the checksum from the download page into the compare box, and look for the match. A match means the file is byte-for-byte what the publisher hashed.",
      },
      {
        q: "Which algorithm should I use?",
        a: "Use SHA-256 for new work. MD5 and SHA-1 are broken for security purposes because collisions can be manufactured, but they are still fine for spotting accidental corruption.",
      },
      {
        q: "Can I hash a password with this?",
        a: "You can, but plain hashes are not safe for storing passwords. Password storage needs a slow, salted algorithm such as Argon2, scrypt or bcrypt.",
      },
      {
        q: "Does it handle large files?",
        a: "Yes. Files are read in chunks in a background worker, and you can cancel a long hash at any time. Nothing is uploaded.",
      },
      {
        q: "Why does the same text give a different hash elsewhere?",
        a: "A hash changes with every byte, so invisible differences matter: a trailing newline, Windows line endings or a different text encoding. This tool hashes your text as UTF-8, exactly as typed.",
      },
    ],
    searches: ["hash generator", "sha256 generator", "md5 generator", "checksum calculator", "file hash"],
  },

  "password-generator": {
    title: "Strong Password Generator",
    description:
      "Generate strong random passwords with your browser's secure random generator. Choose length and character sets, make many at once. Nothing is sent or stored.",
    h1: "Strong password generator",
    intro:
      "Create passwords that are genuinely random, using the same cryptographic generator your browser uses for HTTPS. Nothing is sent or saved.",
    steps: [
      "Choose a length. 16 characters or more is a good default.",
      "Pick which character sets to include: upper case, lower case, digits and symbols.",
      "Generate one password or a batch.",
      "Reveal and copy the one you want, then store it in a password manager.",
    ],
    faq: [
      {
        q: "How long should a password be?",
        a: "At least 16 random characters for accounts that matter. Length adds far more strength than symbols do, and a password manager means you never have to type it.",
      },
      {
        q: "Is the randomness really secure?",
        a: "Yes. Characters come from crypto.getRandomValues, and each position is sampled without the modulo bias that makes some generators favor certain characters.",
      },
      {
        q: "Are my passwords saved anywhere?",
        a: "No. They exist only in this tab's memory and are hidden until you choose to reveal them. Closing the tab discards them.",
      },
      {
        q: "Will every password include each character set I picked?",
        a: "Some sites reject passwords that are missing a digit or a symbol. The generator discards any candidate that lacks one of your selected sets, which keeps the result uniformly random among passwords that meet every rule.",
      },
      {
        q: "What does excluding ambiguous characters do?",
        a: "It removes characters that are easy to confuse when reading or typing, such as I, l, 1, O, 0 and o. Use it for passwords you must read aloud or copy by hand; it slightly reduces the number of possible passwords.",
      },
    ],
    searches: ["password generator", "strong password generator", "random password generator", "secure password"],
  },

  "uuid-generator": {
    title: "UUID Generator – Bulk UUID v4",
    description:
      "Generate random UUID v4 values, one or up to 1,000 at a time, and copy them as a list, JSON or CSV. Uses your browser's secure randomness. Nothing is uploaded.",
    h1: "UUID v4 generator",
    intro:
      "Create one UUID or a thousand in a click. Every value is a version 4 UUID built from cryptographically secure random numbers.",
    steps: [
      "Choose how many UUIDs you need, from 1 to 1,000.",
      "Pick plain text, JSON or CSV output, and upper or lower case.",
      "Generate.",
      "Copy the list or download it.",
    ],
    faq: [
      {
        q: "What is a UUID v4?",
        a: "A 128-bit identifier where 122 bits are random, written as 32 hexadecimal digits in five groups. Version 4 needs no central server or clock, so it is the most common type for database keys and request IDs.",
      },
      {
        q: "Can two UUIDs ever be the same?",
        a: "In theory, but you would need to generate billions per second for many years before a collision became likely. For practical purposes every value is unique.",
      },
      {
        q: "Is a GUID the same as a UUID?",
        a: "Yes. GUID is Microsoft's name for the same 128-bit format. Some Windows tools print GUIDs in upper case or inside braces, but the value is identical.",
      },
      {
        q: "Should I use UUID v4 or v7?",
        a: "Version 7 starts with a timestamp, so it sorts by creation time and can index better in databases. Version 4 is fully random and is what this tool generates.",
      },
      {
        q: "Can I generate UUIDs in upper case?",
        a: "Yes. Switch the case option and every value is printed in upper case. UUIDs are case-insensitive, so both forms name the same identifier, but many databases and APIs store them in lower case.",
      },
    ],
    searches: ["uuid generator", "guid generator", "uuid v4", "bulk uuid generator", "random uuid"],
  },

  "unix-timestamp-converter": {
    title: "Unix Timestamp Converter – Epoch to Date",
    description:
      "Convert Unix epoch timestamps in seconds or milliseconds to readable dates in UTC or any time zone, and dates back to timestamps. Runs locally in your browser.",
    h1: "Unix timestamp converter",
    intro:
      "Turn an epoch number into a date you can read, or a date into the timestamp your code needs. Seconds and milliseconds are handled explicitly, so there is no guessing.",
    steps: [
      "Paste a timestamp or type a date.",
      "Choose seconds or milliseconds.",
      "Pick UTC, your local time or any IANA time zone for display.",
      "Copy the format you need, such as ISO 8601.",
    ],
    faq: [
      {
        q: "What is a Unix timestamp?",
        a: "The number of seconds since 00:00:00 UTC on 1 January 1970, not counting leap seconds. It is the same everywhere in the world at a given moment, which makes it ideal for storing times.",
      },
      {
        q: "How do I tell seconds from milliseconds?",
        a: "Current timestamps in seconds have 10 digits and in milliseconds have 13. JavaScript's Date.now() returns milliseconds, while most Unix tools and many APIs use seconds.",
      },
      {
        q: "Why is my converted date off by a few hours?",
        a: "The timestamp is almost certainly right and being shown in a different time zone. Switch the display zone to UTC to see the underlying moment.",
      },
      {
        q: "What is the year 2038 problem?",
        a: "Systems that store timestamps as signed 32-bit integers overflow on 19 January 2038. Modern languages and 64-bit systems are not affected.",
      },
      {
        q: "How do I get the current Unix timestamp in code?",
        a: "In JavaScript use Math.floor(Date.now() / 1000), in Python int(time.time()), and in a Unix shell date +%s. This page can also fill in the current time with one click.",
      },
    ],
    searches: ["unix timestamp converter", "epoch converter", "timestamp to date", "date to timestamp", "epoch time"],
  },

  "regex-tester": {
    title: "Regex Tester for JavaScript",
    description:
      "Test JavaScript regex with live highlighting, capture and named groups, flags and replace, plus a pattern library. Runs locally in your browser, no upload.",
    h1: "JavaScript regex tester",
    intro:
      "Write a pattern and watch it match as you type. Every match, capture group and replacement is shown instantly, using the same engine your JavaScript code runs on.",
    steps: [
      "Enter a regular expression and choose flags such as g, i, m, s, u or y.",
      "Paste the text you want to test.",
      "Inspect highlighted matches and numbered or named capture groups.",
      "Try a replacement with $1 or $<name> tokens and copy the result.",
    ],
    faq: [
      {
        q: "Which regex flavor does this use?",
        a: "Your browser's JavaScript engine, so results match what your code does in Node.js and the browser. Syntax such as possessive quantifiers from PCRE or Python is not supported.",
      },
      {
        q: "What do the flags do?",
        a: "g finds every match, i ignores case, m makes ^ and $ match at line breaks, s lets the dot match new lines, u enables full Unicode, and y matches only from the last position.",
      },
      {
        q: "Why does my pattern freeze other testers?",
        a: "Some patterns backtrack exponentially on certain input. Here matching runs in a worker with a time limit, so a runaway pattern stops with a message instead of hanging the page.",
      },
      {
        q: "How do I use a named group in the replacement?",
        a: "Write (?<name>...) in the pattern and $<name> in the replacement. Numbered groups use $1, $2 and so on, and $& inserts the whole match.",
      },
      {
        q: "How do I match across multiple lines?",
        a: "Turn on the s flag so the dot also matches line breaks, or use [\\s\\S] in the pattern. The m flag is different: it makes ^ and $ match at the start and end of every line.",
      },
    ],
    searches: ["regex tester", "regex online", "javascript regex tester", "regexp tester", "regular expression tester"],
  },

  "color-converter": {
    title: "Color Converter: HEX, RGB, HSL, OKLCH",
    description:
      "Convert colors between HEX, RGB, HSL and OKLCH, with alpha, a live swatch and a color picker. Copy any format in one click. Runs in your browser, no upload.",
    h1: "Color converter (HEX, RGB, HSL)",
    intro:
      "Type a color in any common format and get all the others instantly. The live swatch shows exactly what you are working with.",
    steps: [
      "Type or paste a color, such as #FF6B00 or rgb(255 107 0), or use the picker.",
      "Adjust the opacity if you need transparency.",
      "Read the HEX, RGB, HSL and OKLCH values.",
      "Copy the format your code needs.",
    ],
    faq: [
      {
        q: "What is OKLCH and why use it?",
        a: "OKLCH describes color by lightness, chroma and hue in a way that matches how people see. Changing lightness keeps the hue steady, which makes it great for building palettes and design tokens in modern CSS.",
      },
      {
        q: "Why does my OKLCH color change when converted to HEX?",
        a: "OKLCH can describe colors outside the sRGB range that HEX and RGB can store. The converter maps them to the nearest color that screens using sRGB can show and tells you when it does.",
      },
      {
        q: "How do I write a transparent color in HEX?",
        a: "Add two more digits for alpha: #FF6B0080 is the same orange at about 50% opacity. RGB and HSL use a slash, as in rgb(255 107 0 / 50%).",
      },
      {
        q: "Is HSL the same as HSB or HSV?",
        a: "No. HSL's lightness runs from black through the pure color to white, while HSB's brightness runs from black to the pure color. Design tools often use HSB; CSS uses HSL.",
      },
      {
        q: "How do I convert HEX to RGB by hand?",
        a: "Split the six digits into three pairs and read each pair as a hexadecimal number: #FF6B00 becomes FF = 255, 6B = 107 and 00 = 0, which is rgb(255 107 0). Three-digit HEX doubles each digit first, so #F60 means #FF6600.",
      },
    ],
    searches: ["color converter", "hex to rgb", "rgb to hex", "hex to hsl", "oklch converter"],
  },
  "sprite-sheet-to-gif": {
    "title": "Sprite Sheet to GIF – Animation Previewer",
    "description": "Preview a sprite sheet animation in your browser, set frame rate, ping-pong and scale, then export a looping GIF with transparency. No upload or watermark.",
    "h1": "Turn a sprite sheet into an animated GIF",
    "intro": "Watch your frames play the moment you drop a sheet. Tune the frame rate, step through frames with onion skin, then export a pixel-perfect GIF for devlogs, itch.io pages and social posts.",
    "steps": [
      "Choose a PNG, WebP or JPEG sprite sheet; strips of square frames are detected automatically.",
      "Check the grid, then set the frame rate, ping-pong, loop count and scale while the preview plays.",
      "Choose a transparent or solid background and press Export GIF.",
      "Watch the finished GIF on the page, then download it."
    ],
    "faq": [
      {
        "q": "Will my pixel art stay sharp?",
        "a": "Yes. Frames are scaled by whole numbers with nearest-neighbor sampling, and when the sheet uses 255 colors or fewer every color is kept exactly. Larger palettes are reduced to the 256 colors GIF allows."
      },
      {
        "q": "Why is the frame rate capped at 50 fps?",
        "a": "GIF stores delays in hundredths of a second, and browsers slow any delay under 20 ms down to 100 ms. The exporter also spreads rounding across frames, so 12 fps really averages 12 fps."
      },
      {
        "q": "Does the GIF keep transparency?",
        "a": "GIF transparency is all or nothing per pixel. Pixels below the cut-off opacity become transparent and the rest stay solid, so soft shadows and anti-aliased edges look best on a solid background color."
      },
      {
        "q": "What does ping-pong do?",
        "a": "It plays the frames forward and then backward without repeating the end frames, which turns a short idle, breathing or bobbing cycle into a smooth loop."
      },
      {
        "q": "Do my sprites leave my computer?",
        "a": "No. The live preview and the GIF encoder both run in this browser tab, and the sheet is never sent anywhere. Encoding happens in a background worker, so the page stays responsive."
      }
    ],
    "searches": [
      "sprite sheet to gif",
      "spritesheet to gif",
      "sprite sheet animation preview",
      "sprite animation viewer online",
      "make gif from sprite sheet"
    ]
  },
  "tileset-extruder": {
    "title": "Tileset Extruder – Fix Tile Bleeding",
    "description": "Fix thin lines between tiles by extruding tile edges. Get a new PNG, a Tiled .tsx file and margin and spacing for Godot, Unity, LDtk and Phaser. No upload.",
    "h1": "Extrude a tileset to fix tile seams",
    "intro": "Thin lines between tiles appear when the camera lands between pixels and the GPU samples a neighboring tile. Extruding repeats each tile's edge pixels outward, so those samples match the tile itself.",
    "steps": [
      "Choose your tileset PNG; common tile sizes and 1 px gaps are detected for you.",
      "Check that the dashed grid sits on your tiles, and correct the tile size, margin or spacing if needed.",
      "Pick the extrusion, usually 1 px, and press Extrude tileset.",
      "Download the PNG and Tiled file, then enter the new margin and spacing shown for your engine."
    ],
    "faq": [
      {
        "q": "Why do lines appear between my tiles?",
        "a": "Texture filtering and sub-pixel camera positions make the GPU blend a tile's edge with whatever sits next to it on the tileset. When that is another tile or empty space, a seam flickers as the camera moves."
      },
      {
        "q": "Will my existing maps break?",
        "a": "No. Every tile keeps its row and column, so tile IDs stay the same. Point the tileset at the new image and change its margin and spacing to the values shown after export."
      },
      {
        "q": "How much extrusion do I need?",
        "a": "One pixel fixes seams caused by camera movement at normal zoom. Use two to four pixels when the map is drawn smaller than its native size or the texture uses mipmaps."
      },
      {
        "q": "Doesn't my engine handle this already?",
        "a": "Godot 4 TileSets have a Use Texture Padding option that does something similar at runtime, and Unity sprite atlases can add padding. An extruded image works everywhere, including Tiled, Phaser and custom renderers."
      },
      {
        "q": "Where does the processing happen?",
        "a": "Entirely in your browser. The tileset is copied pixel by pixel in a background worker, so colors and alpha stay exact and the image never leaves your device."
      }
    ],
    "searches": [
      "tileset extruder",
      "tile extruder",
      "fix tile bleeding",
      "lines between tiles",
      "tilemap seams fix",
      "extrude tileset online"
    ]
  },
  "sprite-trimmer": {
    "title": "Sprite Trimmer – Crop, Outline & Pad PNGs",
    "description": "Trim transparent space from sprites, add pixel-art outlines and padding, and size to square or power of two. Batch PNGs with an offsets file. No upload.",
    "h1": "Trim, outline and pad sprites in a batch",
    "intro": "Clean up exported sprites in one pass. Crop away empty space, keep animation frames aligned with a shared trim box, add an outline, and size every image for your engine.",
    "steps": [
      "Choose one sprite or a whole batch of PNG or WebP files.",
      "Turn on trimming, padding or an outline, and pick a canvas size rule.",
      "Press Clean up and review the results on the transparency grid.",
      "Download the ZIP, which includes trim-manifest.json with every crop and placement."
    ],
    "faq": [
      {
        "q": "Will trimming make my animation jitter?",
        "a": "Not when the frames share one box. If all sprites are the same size, the tool trims them with the same rectangle, so a character stays in place from frame to frame."
      },
      {
        "q": "What is trim-manifest.json for?",
        "a": "It records each sprite's original size, the area that was kept and its placement. Engines and atlas packers can use the placement to draw a trimmed sprite exactly where the untrimmed one was."
      },
      {
        "q": "How is the outline drawn?",
        "a": "It grows outward from the silhouette one pixel per step, so it never covers the art. The pixel-art style skips diagonal corners and round corners add them. Soft edge pixels are blended over the outline color."
      },
      {
        "q": "When should I pad to a power of two?",
        "a": "Older GPUs and some compressed texture formats need sides such as 32, 64 or 128 pixels. Multiples of 4 suit block-compressed formats like DXT and ETC. Most modern engines accept any size."
      },
      {
        "q": "Do I need an account or an upload?",
        "a": "No. Sprites are processed in a background worker in this tab and stay on your device. Up to 500 sprites can be cleaned at once."
      }
    ],
    "searches": [
      "trim transparent pixels",
      "crop sprite transparent space",
      "add outline to sprite",
      "sprite outline generator",
      "pad image to power of two",
      "auto crop png"
    ]
  },
  "sound-effect-generator": {
    "title": "Retro Sound Effect Generator – 8-bit SFX",
    "description": "Make retro 8-bit sound effects for games: coins, lasers, jumps and explosions. Tweak every knob and download WAV or OGG for free. Runs in your browser.",
    "h1": "Make retro sound effects for your game",
    "intro": "Click a preset to hear a new coin, laser, jump or explosion, then shape it with the classic sfxr knobs. Download single sounds or a whole pack as WAV or OGG, free and without an account.",
    "steps": [
      "Click a preset such as Coin, Laser or Jump; every click makes a fresh variation.",
      "Shape it with the envelope, pitch, vibrato and filter knobs, or press Mutate for a close cousin.",
      "Name the sound and choose normalized loudness, sample rate and bit depth.",
      "Download it as WAV or OGG, or save every sound from the session as a ZIP pack."
    ],
    "faq": [
      {
        "q": "Can I use these sounds in a commercial game?",
        "a": "Yes. The sounds are generated on your device from your own settings, and Rabbit claims no rights over them, so no credit or license is needed."
      },
      {
        "q": "Is OGG export really free?",
        "a": "Yes. WAV and OGG Vorbis downloads, for single sounds and whole packs, cost nothing. OGG encoding uses the same local engine as the WAV to OGG converter, which loads once on first use."
      },
      {
        "q": "How does this relate to sfxr and jsfxr?",
        "a": "The synthesizer follows DrPetter's classic sfxr model, the sound of countless game jams, with the same presets and knobs. It adds loudness normalization, sound packs, shareable links and OGG export."
      },
      {
        "q": "What does Normalize loudness do?",
        "a": "Classic sfxr output peaks far below full scale. Normalizing raises each sound so its loudest point sits at -1 dB, which keeps a pack consistent and leaves a little headroom for mixing."
      },
      {
        "q": "Can I share a sound with my team?",
        "a": "Copy link puts the sound's settings in the page address. Anyone who opens that link gets the same sound and can tweak it or download it."
      }
    ],
    "searches": [
      "sound effect generator",
      "8 bit sound effect generator",
      "sfxr online",
      "retro sfx generator",
      "jsfxr alternative",
      "game sound effects maker"
    ]
  },
  "audio-trimmer": {
    "title": "Audio Trimmer & Seamless Loop Maker",
    "description": "Trim audio, fade in and out, normalize and make seamless loops for game music and ambience. Export WAV with loop points or OGG. Runs in your browser.",
    "h1": "Trim audio and make seamless loops",
    "intro": "Cut clips to the sample, remove silence, add fades and set levels. For music and ambience, crossfade the end into the start so the loop never clicks, and export loop points your engine can read.",
    "steps": [
      "Choose a WAV, MP3, OGG, FLAC or M4A file; it decodes at its own sample rate.",
      "Drag the selection on the waveform or type exact times, then trim silence or snap to zero crossings.",
      "Add fades and set the level, or turn on Make a seamless loop and choose a crossfade.",
      "Play the result, then export WAV or OGG Vorbis and download it."
    ],
    "faq": [
      {
        "q": "How does the seamless loop work?",
        "a": "The last part of the selection, the crossfade, is blended into the beginning with an equal-power curve, and the clip gets that much shorter. Its final sample is followed by exactly the audio it restarts with, so there is no click or dip."
      },
      {
        "q": "Will Godot or Unity loop the file automatically?",
        "a": "WAV exports carry loop points in a standard smpl chunk, which Godot uses when the import loop mode is Detect From WAV. In Unity, and for OGG files, turn on looping in the import settings or on the audio source."
      },
      {
        "q": "Why snap to zero crossings?",
        "a": "Cutting where the waveform is far from zero makes an audible click. Snapping moves each cut point up to 5 ms to the nearest place where the wave crosses zero."
      },
      {
        "q": "Does trimming lower the quality?",
        "a": "WAV export keeps your audio's sample rate and writes 16-bit PCM, so cutting loses nothing beyond 16-bit precision. OGG Vorbis is lossy; pick a higher quality setting for music."
      },
      {
        "q": "Where is the audio processed?",
        "a": "In this tab. Your browser decodes the file, a background worker applies the edits and, for OGG, a local engine encodes it. Nothing is sent to a server."
      }
    ],
    "searches": [
      "trim audio online",
      "audio cutter",
      "cut mp3 online",
      "seamless loop maker",
      "make audio loop seamlessly",
      "loop music for games"
    ]
  },
  "bitmap-font-generator": {
    "title": "Bitmap Font Generator – TTF to .fnt & PNG",
    "description": "Turn a TTF or OTF font into a bitmap font atlas with BMFont .fnt, XML or JSON for Godot, Phaser and PixiJS. Kerning, outlines, pixel mode. No upload.",
    "h1": "Make a bitmap font for your game",
    "intro": "Drop a font file and get a packed PNG atlas plus the font data engines read. Kerning comes along automatically, and the preview is drawn from the atlas itself, so what you see is what your game will show.",
    "steps": [
      "Upload a TTF, OTF, WOFF or WOFF2 file, or type the name of an installed font.",
      "Pick the size and character set, and switch on pixel mode for pixel fonts.",
      "Add an outline, drop shadow or letter spacing, and choose .fnt, XML or JSON.",
      "Check the preview text, then download the PNG and font file together as a ZIP."
    ],
    "faq": [
      {
        "q": "Which engines can use the font?",
        "a": "BMFont text (.fnt) imports into Godot 4, libGDX and PixiJS. Phaser's load.bitmapFont reads the XML version, which PixiJS also supports. JSON suits custom loaders. Unity needs a BMFont importer or TextMesh Pro instead."
      },
      {
        "q": "Is kerning included?",
        "a": "Yes, for sets of up to 256 characters. Each pair is measured with the font's own kerning, so combinations like AV and To sit as tightly as they do in the original font."
      },
      {
        "q": "How do I make a crisp pixel font?",
        "a": "Turn on Pixel font, which removes anti-aliasing so every pixel is fully on or off, and use the size the font was designed for or a whole multiple of it."
      },
      {
        "q": "Can I use any font?",
        "a": "Technically yes, but check that the font's license allows embedding it in a game. Many free fonts, such as those under the SIL Open Font License, do."
      },
      {
        "q": "What happens to characters the font lacks?",
        "a": "They are left out rather than drawn with a fallback font, and the download list names them, so nothing unexpected lands in your atlas."
      }
    ],
    "searches": [
      "bitmap font generator",
      "ttf to bitmap font",
      "bmfont online",
      "fnt font generator",
      "godot bitmap font",
      "phaser bitmap font"
    ]
  },
  "seamless-texture-maker": {
    "title": "Seamless Texture Maker – Make Images Tile",
    "description": "Make any photo or texture tile seamlessly. Blend or mirror the edges, even out lighting, crop to a square power of two and preview it tiled 3 × 3. No upload.",
    "h1": "Make a texture tile seamlessly",
    "intro": "Turn a photo of grass, stone or bark into a texture that repeats without visible seams. The tiled preview updates as you adjust, so you see the repeat before you download.",
    "steps": [
      "Choose a photo or texture in PNG, JPEG or WebP.",
      "Pick Blend edges for natural results or Mirror for perfect symmetry, and set the blend width.",
      "Turn on Even out lighting if one side is darker, and choose the square output size.",
      "Compare the 3 × 3 preview with the original, then download the PNG."
    ],
    "faq": [
      {
        "q": "How does Blend edges work?",
        "a": "The image is blended with a copy shifted by half its size, first across and then down. The edges come from the shifted copy, which already continues across the wrap, while the original covers the middle, so no seam is left anywhere."
      },
      {
        "q": "Why does my tiled texture show a pattern?",
        "a": "Usually uneven lighting: a darker corner or vignette repeats in every tile. Even out lighting divides out the large-scale brightness so that only the detail repeats."
      },
      {
        "q": "Should I blend or mirror?",
        "a": "Blending keeps the texture natural but can show soft ghosting in the blend band. Mirroring tiles perfectly and doubles the size, but the reflection is visible, so it suits abstract or noisy surfaces."
      },
      {
        "q": "What do the edge contrast numbers mean?",
        "a": "They compare the color jump across the tile's edges with the jumps between neighboring pixels inside it. A value near 1.0 means the edges are no more visible than the rest of the texture."
      },
      {
        "q": "Does the image leave my device?",
        "a": "No. Cropping, blending and lighting run in a background worker in this tab, and the PNG is created on your device."
      }
    ],
    "searches": [
      "seamless texture maker",
      "make texture seamless",
      "tileable texture generator",
      "seamless texture online",
      "make image tileable",
      "repeating texture maker"
    ]
  },
  "normal-map-generator": {
    "title": "Normal Map Generator for 2D Sprites",
    "description": "Generate normal maps from sprites and textures with rounded edge bevels, OpenGL or DirectX output and a live lighting preview. Batch export, no upload.",
    "h1": "Generate normal maps for 2D lighting",
    "intro": "Give flat sprites depth under dynamic lights. Height comes from brightness, from a bevel that rounds the sprite's edges, or both, and a live light shows the result before you export.",
    "steps": [
      "Add one or more sprites or textures; transparent PNGs keep their shape.",
      "Choose where height comes from and adjust strength, bevel width and smoothing.",
      "Move the pointer over the preview to light the sprite, and pick OpenGL or DirectX.",
      "Export the normal maps, optionally with height maps, and download them as a ZIP."
    ],
    "faq": [
      {
        "q": "OpenGL or DirectX?",
        "a": "They differ only in the green channel. Godot, Unity and Blender use OpenGL, where green points up; Unreal uses DirectX. With the wrong one, light from above looks as if it comes from below."
      },
      {
        "q": "What does the edge bevel do?",
        "a": "Brightness alone makes flat-colored sprites look flat. The bevel raises each sprite from its transparent outline toward the middle, so edges round off and catch the light like a pillow."
      },
      {
        "q": "How do I use it in Godot or Unity?",
        "a": "In Godot 4, give the sprite a CanvasTexture with the original as Diffuse and this map as Normal Map, then add a PointLight2D. In Unity's 2D renderer, add it as a secondary texture named _NormalMap in the Sprite Editor."
      },
      {
        "q": "Can I make tileable normal maps?",
        "a": "Yes. Turn on Tileable under More options and the slopes wrap around the edges, so a normal map made from a seamless texture tiles as well."
      },
      {
        "q": "Does it work on sprite sheets?",
        "a": "Yes. Transparent gaps between frames count as edges, so every frame gets its own bevel and a whole sheet can be processed in one go."
      }
    ],
    "searches": [
      "normal map generator",
      "2d normal map generator",
      "sprite normal map",
      "normal map from image",
      "godot 2d normal map",
      "pixel art normal map"
    ]
  },
  "reduce-image-colors": {
    "title": "Reduce Image Colors to a Pixel Art Palette",
    "description": "Reduce an image to 2–256 colors or map it to PICO-8, Game Boy and Lospec palettes, with pattern or smooth dithering. Saves indexed PNGs. No upload.",
    "h1": "Reduce image colors to a game palette",
    "intro": "Cut an image down to a handful of colors, or snap it to a classic palette like PICO-8 or Game Boy. A Rust engine compares colors the way eyes see them and saves true indexed PNGs.",
    "steps": [
      "Add images: a sprite, a tileset, or a photo you want to turn into pixel art.",
      "Let it pick the best colors, choose a classic palette, or load one from Lospec.",
      "Choose no dithering, a pixel-art pattern or smooth diffusion, and pixelate if you like.",
      "Compare before and after, then download indexed PNGs and the palette file."
    ],
    "faq": [
      {
        "q": "What is an indexed PNG?",
        "a": "A PNG that stores a palette of up to 256 colors and one palette index per pixel. Files are much smaller, and Aseprite, Godot and other tools read the palette directly, so colors stay exact."
      },
      {
        "q": "Which dithering should I use?",
        "a": "None keeps flat areas clean, which suits pixel art. Pattern uses an ordered grid that stays still between animation frames. Smooth (Floyd–Steinberg) gives the best gradients in photos, but its noise shimmers when animated."
      },
      {
        "q": "How do I use a Lospec palette?",
        "a": "Open the palette on lospec.com and download it as HEX, GPL, PAL or PNG. Then choose Your palette and load the file, or paste hex codes copied from anywhere."
      },
      {
        "q": "Will it change art that already fits?",
        "a": "No. If an image already uses no more colors than you ask for, those exact colors are kept, so clean pixel art passes through untouched."
      },
      {
        "q": "Can several sprites share one palette?",
        "a": "Yes. Add them together and keep One palette for all images switched on. Every sprite is mapped to the same colors, which keeps tilesets consistent and makes palette swaps easy."
      }
    ],
    "searches": [
      "reduce image colors",
      "color palette reducer",
      "image to pico-8 palette",
      "game boy palette converter",
      "lospec palette converter",
      "indexed png converter",
      "pixel art palette converter"
    ]
  },
  "image-to-pixel-art": {
    "title": "Image to Pixel Art Converter – No Upload",
    "description": "Turn photos and drawings into pixel art. Pick a width, a palette such as PICO-8 or Game Boy, and dithering, then download crisp PNGs. Runs in your browser.",
    "h1": "Turn any image into pixel art",
    "intro": "Shrink a photo, drawing or render to a few dozen pixels across, snap it to a handful of colors and get crisp pixel art, small for your game and enlarged with hard edges for sharing.",
    "steps": [
      "Drop a photo, drawing or render, or try the sample landscape.",
      "Pick a style, or set the width in pixels and the palette yourself.",
      "Tune dithering, saturation and contrast, and add an outline for sprites.",
      "Download the small PNG for your game and the enlarged one for sharing."
    ],
    "faq": [
      {
        "q": "What width should my pixel art be?",
        "a": "Around 32 to 64 pixels suits icons and characters, and 128 to 160 suits whole scenes. PICO-8 games are 128 pixels across and the Game Boy screen is 160, which is why those styles use them."
      },
      {
        "q": "How are the colors picked?",
        "a": "The Rust color engine compares colors the way eyes see them and keeps the best few for your image, or snaps every pixel to a classic palette such as PICO-8, Sweetie 16 or Game Boy. You can also load any palette from Lospec."
      },
      {
        "q": "Should I use dithering?",
        "a": "None gives flat, clean areas, which suits cartoons and logos. Pattern adds a retro checkerboard that stays still in animation. Smooth blends gradients like skies and skin best."
      },
      {
        "q": "Which file do I use in a game?",
        "a": "The small PNG is the actual pixel art, one pixel per pixel, saved as an indexed PNG that editors like Aseprite read as a palette. Scale it up in the engine with nearest-neighbor filtering. The large PNG is for posting."
      },
      {
        "q": "Why do photos come out muddy?",
        "a": "Photos have soft, low-contrast color. Raise saturation and contrast a little, try fewer colors, or pick a palette, and the result reads much more like hand-made pixel art."
      }
    ],
    "searches": [
      "image to pixel art",
      "photo to pixel art",
      "pixel art converter",
      "pixelate image",
      "picture to pixel art",
      "8 bit image converter",
      "pixel art maker from image"
    ]
  },
  "fbx-to-glb": {
    "title": "FBX to GLB Converter – No Upload",
    "description": "Convert FBX to GLB in your browser, with textures, skeletons and animations. Centimeter files are scaled to meters for Godot, Unity and three.js.",
    "h1": "Convert FBX to GLB",
    "intro": "Turn FBX models, including rigged and animated characters, into a single GLB file. Textures are packed in, materials become PBR, and centimeter-based files are scaled to meters.",
    "steps": [
      "Drop the FBX together with its texture images, or drop the folder it came in.",
      "Check the preview and play the animations to make sure everything came across.",
      "Keep the suggested units, then export with Lossless or Game-ready settings.",
      "Download the GLB and import it into your engine or put it on the web."
    ],
    "faq": [
      {
        "q": "Do animations and skeletons survive?",
        "a": "Yes. Skinned meshes, bones and every animation clip in the FBX are written to the GLB, so a Mixamo character keeps its walk, run and idle cycles."
      },
      {
        "q": "Why is my model 100 times too big?",
        "a": "FBX usually stores centimeters, while glTF uses meters. The converter reads the unit from the file and scales the model to match, and the Units setting changes it if the source used another scale."
      },
      {
        "q": "Where did my textures go?",
        "a": "Most FBX files point to image files instead of storing them. Drop the images with the FBX, or the whole folder, and they are matched by file name, even when the FBX remembers a path on another computer."
      },
      {
        "q": "Which FBX files work?",
        "a": "Binary and ASCII FBX from version 7 onward, which covers recent exports from Maya, 3ds Max, Blender and Mixamo. Older FBX 6 files need to be exported again from a newer program."
      },
      {
        "q": "How are materials converted?",
        "a": "FBX Phong and Lambert materials become glTF PBR materials: color and textures carry over, and shininess becomes roughness. Metal and glass parts may need touching up afterwards."
      }
    ],
    "searches": [
      "fbx to glb",
      "convert fbx to glb",
      "fbx to gltf",
      "mixamo to glb",
      "fbx to glb online",
      "fbx converter"
    ]
  },
  "obj-to-glb": {
    "title": "OBJ to GLB Converter with Materials",
    "description": "Convert OBJ to GLB with its MTL materials and textures packed into one file. Preview it in 3D, set the units and slim it down if you like. No upload.",
    "h1": "Convert OBJ to GLB",
    "intro": "An OBJ keeps geometry, materials and textures in separate files. Drop them together to get one GLB, with MTL colors and textures turned into PBR materials.",
    "steps": [
      "Drop the .obj with its .mtl file and texture images, or the folder that holds them.",
      "Look over the preview and the list of any textures that are still missing.",
      "Pick the units the model was made in and how much to optimize it.",
      "Export and download the GLB, ready for game engines and web viewers."
    ],
    "faq": [
      {
        "q": "Do I need the MTL file?",
        "a": "Without it the model still converts but comes out gray, because the MTL is where an OBJ keeps its colors and texture names. Drop it with the OBJ to keep the materials."
      },
      {
        "q": "What units does an OBJ use?",
        "a": "OBJ files do not record their units, so the size is left alone. If the model was made in centimeters or millimeters, pick that under Units so it arrives at the right scale."
      },
      {
        "q": "Can it handle large scanned models?",
        "a": "Yes, within your device's memory. Game-ready simplification can then cut the triangle count of photogrammetry scans while keeping their shape."
      },
      {
        "q": "Are normals and vertex colors kept?",
        "a": "Normals and texture coordinates are kept, and so are vertex colors written after the positions, as some scanning apps do."
      },
      {
        "q": "Why choose GLB over OBJ?",
        "a": "A GLB is one file with geometry, materials and textures inside. It loads faster, and Godot, Unity, Blender and three.js import it directly."
      }
    ],
    "searches": [
      "obj to glb",
      "convert obj to glb",
      "obj to gltf",
      "obj mtl to glb",
      "obj converter online"
    ]
  },
  "gltf-to-glb": {
    "title": "glTF to GLB Converter – Pack One File",
    "description": "Pack a .gltf, its .bin buffers and texture images into one self-contained GLB. Drop the whole folder, check it in 3D and download. Runs in your browser.",
    "h1": "Convert glTF to GLB",
    "intro": "A .gltf file points to separate buffers and images. The GLB holds all of them in one binary file that loads faster and cannot break when files are moved around.",
    "steps": [
      "Drop the .gltf with its .bin and texture files, or drop the folder from your exporter.",
      "Check the preview; any file the glTF names that did not arrive is listed.",
      "Export with Lossless to pack it as it is, or slim it down on the way.",
      "Download the GLB and share or import that single file."
    ],
    "faq": [
      {
        "q": "Is anything lost in the conversion?",
        "a": "No. GLB is the binary form of glTF, so meshes, materials, animations and extensions stay as they are. With Lossless, the only changes are clean-ups such as merging duplicate data."
      },
      {
        "q": "Why is the GLB smaller than my folder?",
        "a": "Text glTF can store data as base64, which is a third larger than binary, and the clean-up removes duplicated and unused data. Textures are only recompressed if you choose to."
      },
      {
        "q": "It says a file is missing. What now?",
        "a": "The .gltf names every buffer and image it needs. Drop those files too, or the whole folder; files are matched by name, so their subfolders do not matter."
      },
      {
        "q": "Which programs make glTF files?",
        "a": "Blender, Maya, 3ds Max, SketchUp, Substance and most scanning apps can export glTF. Pick glTF Separate or Embedded there, or export GLB directly if it is offered."
      },
      {
        "q": "Will my textures be compressed?",
        "a": "Only if you choose. Lossless keeps every image exactly as it was, Game-ready caps them at 2048 pixels, and Smallest also switches them to WebP."
      }
    ],
    "searches": [
      "gltf to glb",
      "convert gltf to glb",
      "gltf to glb online",
      "pack gltf",
      "embed gltf textures"
    ]
  },
  "glb-to-usdz": {
    "title": "GLB to USDZ Converter for AR Quick Look",
    "description": "Convert GLB or glTF to USDZ for AR Quick Look on iPhone and iPad. Choose floor or wall placement, cap textures and keep an animation. No upload.",
    "h1": "Convert GLB to USDZ for iPhone AR",
    "intro": "Apple's AR Quick Look opens USDZ files. Turn a GLB into one, choose whether it sits on the floor or hangs on a wall, and share it so people can place it around them.",
    "steps": [
      "Drop a GLB or glTF; FBX and OBJ models work too.",
      "Choose floor or wall placement and the largest texture size.",
      "Check that the size reads in meters, since AR shows models at real scale.",
      "Convert, download the USDZ and open it on an iPhone or iPad."
    ],
    "faq": [
      {
        "q": "How do people open a USDZ?",
        "a": "On an iPhone or iPad, tap the file in Safari, Files, Mail or Messages and it opens in AR. On a website, link to the .usdz with rel=\"ar\" so Safari shows the AR badge."
      },
      {
        "q": "Do animations work in USDZ?",
        "a": "Animations that move, turn or scale whole parts are kept, and Quick Look plays the first one in a loop. Skinned character animation is not converted yet."
      },
      {
        "q": "Why does my model look huge or tiny?",
        "a": "AR uses real-world size in meters. If the source was modeled in centimeters, pick Centimeters to meters under Units; FBX files are detected automatically."
      },
      {
        "q": "What happens to materials?",
        "a": "Colors, textures, normal maps, roughness and metalness carry over as USD preview materials. Textures are resized to the cap you pick, since large images slow Quick Look down."
      },
      {
        "q": "Can I use the USDZ in Xcode or Reality Composer?",
        "a": "Yes. It is a standard USDZ package, so Reality Composer, Xcode and Preview on a Mac can open it as well."
      }
    ],
    "searches": [
      "glb to usdz",
      "gltf to usdz",
      "convert glb to usdz",
      "usdz converter",
      "ar quick look converter",
      "3d model to usdz"
    ]
  },
  "stl-to-glb": {
    "title": "STL to GLB Converter with Color and Units",
    "description": "Convert STL to GLB in your browser. Pick a color, smooth curved surfaces, scale millimeters to meters and shrink the file for the web. Nothing is uploaded.",
    "h1": "Convert STL to GLB",
    "intro": "STL files hold bare triangles in millimeters, with no color. Turn one into a GLB that web viewers, AR and game engines open at the right size, in a color and shading you choose.",
    "steps": [
      "Drop a binary or ASCII STL file.",
      "Pick a color and turn smooth shading on or off.",
      "Check the units: the STL is read as millimeters and scaled to meters.",
      "Export the GLB, or optimize it for games or the web first."
    ],
    "faq": [
      {
        "q": "Why does the converter assume millimeters?",
        "a": "STL does not record a unit, and nearly every STL from CAD tools and printing sites is in millimeters. glTF uses meters, so the model is scaled by 0.001. If yours was made in inches or meters, pick that under Units."
      },
      {
        "q": "What does smooth shading do?",
        "a": "STL stores one flat normal per triangle, so curves look faceted. Smooth shading averages normals where faces meet at less than 40°, so cylinders look round and sharp edges stay crisp. The shape itself does not change."
      },
      {
        "q": "Are colors in my STL kept?",
        "a": "Binary STL files that carry face colors in the Materialise Magics style keep them. Plain STL files have none, so the color you pick becomes the model's material."
      },
      {
        "q": "Which apps open the GLB?",
        "a": "Blender and Godot open it directly, Unity and Unreal through their glTF importers, and web viewers such as three.js and model-viewer load it as is. For web pages, the Smallest setting cuts the file down further."
      },
      {
        "q": "How large can the STL be?",
        "a": "Up to 512 MB. Everything runs in your browser, so very large scans are limited by your device's memory rather than an upload limit."
      }
    ],
    "searches": [
      "stl to glb",
      "convert stl to glb",
      "stl to gltf",
      "stl to glb online",
      "stl to glb with color",
      "stl viewer and converter"
    ]
  },
  "glb-to-stl": {
    "title": "GLB to STL Converter for 3D Printing",
    "description": "Convert GLB or glTF models to binary STL for 3D printing. Scaled from meters to millimeters for slicers, with the printed size shown. Runs in your browser.",
    "h1": "Convert GLB to STL for 3D printing",
    "intro": "Slicers read STL in millimeters, while glTF models are in meters, so a straight conversion prints at a thousandth of the size. This converter scales the model for you and shows the printed size before you download.",
    "steps": [
      "Drop the model to print: GLB or glTF, or FBX and OBJ.",
      "Check the printed size and change the units if it is wrong.",
      "Convert to STL and download the file.",
      "Open it in Cura, PrusaSlicer, Bambu Studio or another slicer."
    ],
    "faq": [
      {
        "q": "Why is my model scaled by 1000?",
        "a": "glTF stores sizes in meters and slicers read STL numbers as millimeters. A 20 cm figure is 0.2 in the GLB, which a slicer would print 0.2 mm tall, so it is multiplied by 1000. Pick Keep the size if it was built in millimeters."
      },
      {
        "q": "Is the STL ready to print?",
        "a": "It holds the same triangles as the model. Game and web models are not always watertight or thick enough to print, so check the slicer's warnings and repair the mesh there if it reports holes or thin walls."
      },
      {
        "q": "What happens to colors and textures?",
        "a": "STL stores only triangles, so colors, textures and materials are left out. For color printing, try the OBJ export instead, which some slicers can import together with its colors."
      },
      {
        "q": "What about animated or rigged models?",
        "a": "The STL is saved in the pose the model was built in, not the frame the preview happens to be playing, so characters come out in their rest pose."
      },
      {
        "q": "Is the STL binary or ASCII?",
        "a": "Binary. It is about five times smaller than ASCII STL and every slicer and CAD tool opens it."
      }
    ],
    "searches": [
      "glb to stl",
      "gltf to stl",
      "convert glb to stl",
      "glb to stl for 3d printing",
      "glb to stl online",
      "3d model to stl"
    ]
  },
  "animation-retargeter": {
    "title": "Retarget Mixamo Animations to Any Character",
    "description": "Put Mixamo, BVH and other animations on characters rigged any way: Unreal, Blender, VRoid or custom. Bones match by skeleton shape. Runs in your browser.",
    "h1": "Retarget animations to any character",
    "intro": "Animations only play on the skeleton they were made for. This tool moves them onto your character's skeleton, whatever its bone names, axes or rest pose, so a Mixamo walk or a motion capture take plays on your own rig.",
    "steps": [
      "Drop your character, rigged in any tool, as FBX or GLB.",
      "Add animations from other skeletons: FBX, GLB or BVH motion capture.",
      "Check the bone matching and the preview, and fix any match by hand.",
      "Trim, loop and name the animations, then export one GLB."
    ],
    "faq": [
      {
        "q": "Which skeletons work?",
        "a": "Humanoid skeletons from Mixamo, Unreal, Blender and Rigify, 3ds Max Biped, VRoid and VRM, Ready Player Me, and BVH motion capture. Bones are matched by the shape of the skeleton, so unusual names work too; the matching panel shows anything it missed."
      },
      {
        "q": "What if my character stands in an A-pose?",
        "a": "That works. Each bone's rest pose is lined up with the animation's before the motion is applied, so an A-pose character takes a T-pose animation without its arms ending up raised or lowered."
      },
      {
        "q": "How is this different from the Animation Combiner?",
        "a": "The combiner copies animations between skeletons that share Mixamo bone names. The retargeter rebuilds the motion bone by bone in world space, so it works between skeletons whose names, bone axes and proportions differ."
      },
      {
        "q": "Do fingers move?",
        "a": "When both skeletons have finger bones named as fingers, they are matched and move. Otherwise fingers keep their rest pose, and you can match them by hand in the Fingers section. Hair and cloth bones keep their rest pose too; physics such as VRM spring bones is not simulated."
      },
      {
        "q": "Can I use motion capture files?",
        "a": "Yes. BVH files, such as those in public motion capture libraries, load as animations. Their movement is scaled to your character's leg length, and their starting spot is moved under your character."
      },
      {
        "q": "Is anything sent to a server?",
        "a": "No. Characters and animations are read, retargeted and written in your browser, and the exported GLB is made on your device."
      }
    ],
    "searches": [
      "animation retargeting",
      "retarget mixamo animation",
      "retarget animation online",
      "bvh retarget",
      "mixamo to vrm",
      "retarget animation to custom rig"
    ]
  },
  "animation-combiner": {
    "title": "Combine Mixamo Animations into One GLB",
    "description": "Merge Mixamo FBX animations and your character into one GLB. Rename, trim, loop and make clips in place, then export for Godot, Unity or three.js. No upload.",
    "h1": "Combine animations into one GLB",
    "intro": "Mixamo and most animation packs give you one file per animation. Drop your character and all of them here to get a single GLB with every animation inside, trimmed, named and ready for your engine.",
    "steps": [
      "Drop your rigged character, FBX or GLB, with its textures.",
      "Add the animation files; Mixamo's Without Skin downloads are smallest.",
      "Rename, trim, loop or make clips in place while each one plays.",
      "Export one GLB and import it into Godot, Unity, Unreal or three.js."
    ],
    "faq": [
      {
        "q": "Which files work?",
        "a": "Characters and animations in FBX, GLB or glTF that use the same bone names, such as anything rigged by Mixamo. Bones named mixamorig:Hips, mixamorig1:Hips or plain Hips all match. Skeletons named another way, such as 3ds Max Biped, need retargeting first."
      },
      {
        "q": "What does fitting an animation to the character do?",
        "a": "An animation made on another character carries that character's bone lengths and height. Fitting uses only its rotations and scales the hips' movement to your character's height, so your character keeps its own proportions."
      },
      {
        "q": "How do loops work in my engine?",
        "a": "glTF has no loop setting. Godot loops animations whose names end in loop, so looping ones get -loop added. In Unity, tick Loop Time in the animation import settings; in three.js and Babylon.js, set the loop when you play the clip."
      },
      {
        "q": "What does in place mean?",
        "a": "Walks and runs from Mixamo move forward. In place takes out that travel while keeping the side-to-side sway, for games where code moves the character. Leave it off to keep the root motion."
      },
      {
        "q": "Can I split a long recording into several animations?",
        "a": "Yes. Make copies of the animation, trim each to a different part, such as an idle, a walk and a turn, and name them before exporting."
      },
      {
        "q": "Are my files uploaded?",
        "a": "No. The character and every animation are read, previewed and written in your browser, and nothing is sent anywhere."
      }
    ],
    "searches": [
      "combine mixamo animations",
      "merge mixamo animations",
      "mixamo animations into one glb",
      "combine fbx animations",
      "mixamo to godot",
      "multiple animations in one glb"
    ]
  },
  "glb-to-obj": {
    "title": "GLB to OBJ Converter with MTL and Textures",
    "description": "Convert GLB or glTF to OBJ with its MTL materials and textures in one ZIP. Colors, roughness, normal maps and texture coordinates carry over. No upload.",
    "h1": "Convert GLB to OBJ with materials",
    "intro": "Many converters write OBJ geometry alone. This one also writes the MTL file and every texture as a PNG, so the model opens in Blender, Maya, 3ds Max or a game engine looking the way it did in the GLB.",
    "steps": [
      "Drop a GLB or glTF; FBX models work too.",
      "Check the units; glTF is already in meters.",
      "Convert to OBJ and download the ZIP.",
      "Unzip it and import the .obj; the .mtl and textures load with it."
    ],
    "faq": [
      {
        "q": "What is in the ZIP?",
        "a": "The .obj with the geometry, normals and texture coordinates, the .mtl with each material, and a textures folder holding the color, normal and emission maps as PNG files."
      },
      {
        "q": "Why are textures upside down after other converters?",
        "a": "glTF measures texture coordinates from the top of an image and OBJ from the bottom. This converter flips them on the way out, so textures line up in Blender and other OBJ importers."
      },
      {
        "q": "Which material values carry over?",
        "a": "Base color, opacity, emission, roughness and metalness, written as Kd, d, Ke, Pr and Pm. Older tools ignore Pr and Pm and read the Ns shininess value instead, which is set to match the roughness."
      },
      {
        "q": "What about animation and rigs?",
        "a": "OBJ stores still meshes only, so animation, skins and morph targets are left out, and the model is saved in the pose it was built in."
      },
      {
        "q": "Are textures kept at full size?",
        "a": "Yes. Each texture is written at its original resolution as a lossless PNG, so JPEG textures can come out larger than they were inside the GLB."
      }
    ],
    "searches": [
      "glb to obj",
      "gltf to obj",
      "convert glb to obj",
      "glb to obj with textures",
      "glb to obj and mtl",
      "glb to obj online"
    ]
  },
  "autotile-generator": {
    "title": "47-Tile Autotile Generator for Godot & Tiled",
    "description": "Turn an RPG Maker A2 or 3 × 3 template into all 47 autotiles, with a Godot 4 TileSet, a Tiled terrain set and a JSON lookup. Paint to test. No upload.",
    "h1": "Generate autotiles from a small template",
    "intro": "Draw a few tiles and get the whole set. Every one of the 47 blob tiles is built from quarters of your template, with terrain files that let Godot 4 and Tiled paint them for you.",
    "steps": [
      "Drop an RPG Maker A2 block or sheet, or a 3 × 3 island with a 2 × 2 inner-corner block.",
      "Check the tile size and the colored guide, which shows the part each tile is built from.",
      "Paint on the test map and watch edges, corners and paths connect.",
      "Download the PNG with a Godot TileSet, a Tiled tileset or JSON, or everything as a ZIP."
    ],
    "faq": [
      {
        "q": "How do I use it in Godot 4?",
        "a": "Put the PNG and the .tres file in the same folder of your project and use the .tres as a TileMapLayer's tile set. The terrain is already set up, so pick it in the Terrains tab and paint. For pixel art, set the texture filter to Nearest."
      },
      {
        "q": "What is the difference between 47 and 16 tiles?",
        "a": "The 47-tile set also checks diagonal neighbors, so it draws inner corners where ground wraps around a gap. The 16-tile set only looks at the four sides, which is simpler but cannot show inner corners."
      },
      {
        "q": "Can it convert RPG Maker autotiles?",
        "a": "Yes. Drop an RPG Maker MV or MZ A2 sheet and every autotile on it becomes its own terrain, with empty slots skipped. It also turns the simple template into an A2 block for RPG Maker."
      },
      {
        "q": "How should I draw the simple template?",
        "a": "Draw a 3 × 3 island with its corners and edges, and beside it a 2 × 2 block of ground with a small hole where the four tiles meet. Keep borders the same distance from every tile edge, and try the sample to see one."
      },
      {
        "q": "Why must the tile size be even?",
        "a": "Each tile is assembled from four quarter tiles, so it has to split evenly in half. 16, 24, 32 and 48 px all work."
      }
    ],
    "searches": [
      "autotile generator",
      "47 tile tileset generator",
      "blob tileset generator",
      "godot autotile",
      "godot terrain tileset",
      "rpg maker autotile to godot",
      "tiled terrain set",
      "wang tiles generator"
    ]
  },
  "unitypackage-extractor": {
    "title": "Unitypackage Extractor – Open Without Unity",
    "description": "Open .unitypackage files without Unity. Browse the folders, preview models, textures, audio and scripts, then save the files you pick as a ZIP. No upload.",
    "h1": "Extract a .unitypackage without Unity",
    "intro": "Got a .unitypackage from the Asset Store or itch.io but no Unity install, or only need a few files from it? Open it here, look through every folder with previews, and save just what you need.",
    "steps": [
      "Drop a .unitypackage file, even one that's several gigabytes.",
      "Browse its folders, filter by type, and click a file to preview it.",
      "Tick the files you want. A prefab or material can bring along everything it uses.",
      "Download them as a ZIP, or save them straight into a folder."
    ],
    "faq": [
      {
        "q": "Do I need Unity installed?",
        "a": "No. A .unitypackage is a gzipped tar archive with one folder per asset. This page reads it as it streams off your disk, rebuilds the original folders and file names, and saves the files exactly as they are."
      },
      {
        "q": "Where does Unity keep downloaded Asset Store packages?",
        "a": "By default in the Asset Store cache: %APPDATA%\\Unity\\Asset Store-5.x on Windows, ~/Library/Unity/Asset Store-5.x on macOS and ~/.local/share/unity3d/Asset Store-5.x on Linux, in a folder per publisher."
      },
      {
        "q": "What does “Select it with what it uses” do?",
        "a": "Prefabs, materials, scenes and animator controllers saved as text name the assets they use by GUID. Picking one selects those too, so a prefab comes with its meshes, materials and textures."
      },
      {
        "q": "Should I include the .meta files?",
        "a": "Only if the files are going back into a Unity project by hand. A .meta file carries its asset's GUID and import settings, which keep the links between assets. For Blender, Godot or an image editor, leave them out."
      },
      {
        "q": "Does my package get uploaded?",
        "a": "No. It is read and unpacked by your browser, so paid assets and unreleased work never leave your computer."
      }
    ],
    "searches": [
      "unitypackage extractor",
      "open unitypackage without unity",
      "unitypackage viewer",
      "extract unitypackage online",
      "unitypackage file opener",
      "extract asset store package"
    ]
  },
  "unitypackage-to-zip": {
    "title": "Unitypackage to ZIP Converter",
    "description": "Convert a .unitypackage to a ZIP with the original Assets folders and file names instead of GUID folders. Pick files, keep .meta files if you like. No upload.",
    "h1": "Convert a .unitypackage to ZIP",
    "intro": "Opening a .unitypackage with 7-Zip gives you folders named like 8e97f52f… holding files called asset. This rebuilds the real paths and names, so the ZIP looks like the project it came from.",
    "steps": [
      "Drop the .unitypackage.",
      "Leave everything selected, or untick folders and files you don't need.",
      "Turn on .meta files if the ZIP is going back into a Unity project, then download it."
    ],
    "faq": [
      {
        "q": "Why not just open it with 7-Zip?",
        "a": "7-Zip opens the tar inside, but every file is called asset and sits in a folder named by a GUID. The real path is in a separate pathname file beside each one. This reads those and puts every file where it belongs."
      },
      {
        "q": "Is there a size limit?",
        "a": "One ZIP holds up to 65,000 files and 4 GB. For bigger packages, use Save to a folder in Chrome or Edge, which writes the files straight to disk with no limit."
      },
      {
        "q": "Are the files changed?",
        "a": "No. Every file is byte for byte what the package holds. Scripts and Unity YAML files are deflated inside the ZIP to save space; images, audio and models are stored as they are."
      },
      {
        "q": "Will the ZIP go back into Unity?",
        "a": "Yes, if you include the .meta files: unzip it into your project's folder and Unity keeps every asset's original GUID. To bring in a whole package, Unity's own Import Package menu is simpler."
      }
    ],
    "searches": [
      "unitypackage to zip",
      "convert unitypackage to zip",
      "unitypackage to folder",
      "unpack unitypackage",
      "unitypackage 7zip"
    ]
  },
  "unitypackage-to-glb": {
    "title": "Unitypackage to GLB with Materials",
    "description": "Convert the models, prefabs and scenes in a .unitypackage to GLB with their Unity materials and textures, for Godot, Blender and three.js. No Unity needed.",
    "h1": "Convert a .unitypackage to GLB",
    "intro": "Asset Store and itch.io packs come as .unitypackage files, and their materials only make sense to Unity. Drop the package here to get each model, prefab or scene as a GLB with the materials Unity shows: colors, textures, normal maps, metal and smoothness.",
    "steps": [
      "Drop the .unitypackage file.",
      "Pick a prefab or model to see it with its Unity materials, and download that one GLB.",
      "Or select several and convert them all to GLB files in one ZIP, keeping their folders."
    ],
    "faq": [
      {
        "q": "What carries over from Unity?",
        "a": "Each prefab's hierarchy, positions, built-in shapes like cubes and capsules, nested prefabs and models with their overrides, and the materials of Unity's Standard, URP and HDRP shaders: color, texture, normal map, metallic, smoothness, occlusion, emission, transparency and tiling. Scripts, lights, particles and terrain stay behind."
      },
      {
        "q": "How are Unity's materials converted?",
        "a": "Unity keeps smoothness in a texture's alpha and occlusion in green, while glTF wants roughness and metallic packed together and occlusion in red. The page repacks those channels, so the GLB looks the way the material looks in Unity."
      },
      {
        "q": "Which texture formats work?",
        "a": "PNG, JPEG, TGA, PSD and TIFF, the formats Asset Store packs use most. Textures are resized to the max size Unity's import settings give them."
      },
      {
        "q": "Will the GLB work in Godot?",
        "a": "Yes. GLB is Godot's preferred 3D format: drop the file into the project and it imports as a scene with its materials. Units are meters with Y up, as Godot expects."
      },
      {
        "q": "Is the package uploaded?",
        "a": "No. The package is unpacked and converted in your browser, so paid assets stay on your computer."
      }
    ],
    "searches": [
      "unitypackage to glb",
      "unitypackage to godot",
      "convert unity prefab to glb",
      "unity asset store to godot",
      "unitypackage to gltf",
      "unitypackage to blender with materials"
    ]
  },
  "unitypackage-to-fbx": {
    "title": "Unitypackage to FBX – Extract 3D Models",
    "description": "Get the FBX and OBJ models out of a .unitypackage for Blender, Godot or Unreal. Preview each model in 3D, keep its textures, then save them as a ZIP. No upload.",
    "h1": "Extract FBX models from a .unitypackage",
    "intro": "Asset packs often ship only as .unitypackage files. Pull out the 3D models and their textures without installing Unity, and check each model in 3D before you save it.",
    "steps": [
      "Drop the .unitypackage with the models in it.",
      "Models and textures start selected. Click a model to turn it around in 3D.",
      "Untick what you don't want, or pick a prefab to bring its materials and textures.",
      "Download the models and textures as a ZIP."
    ],
    "faq": [
      {
        "q": "Does it turn prefabs into FBX?",
        "a": "No. It saves the model files the package contains, usually FBX or OBJ, exactly as the artist exported them. A prefab is Unity's arrangement of those models, so take the models it uses instead."
      },
      {
        "q": "Will the textures show up in Blender?",
        "a": "Blender looks for each texture at the path the FBX recorded. Keep the textures beside the models, or use File > External Data > Find Missing Files and point it at the textures folder. Unity's materials don't carry over."
      },
      {
        "q": "What about PSD textures?",
        "a": "Many asset packs use Photoshop files as textures. The preview reads their flattened image and the files are saved untouched. GIMP and Krita open them if you need PNGs."
      },
      {
        "q": "Can I use the models in another engine?",
        "a": "That's down to the package's license, not the file format. Check the license that came with the asset before using it outside Unity."
      }
    ],
    "searches": [
      "unitypackage to fbx",
      "extract models from unitypackage",
      "unitypackage to blender",
      "unitypackage to godot",
      "unity asset to fbx",
      "unitypackage to obj"
    ]
  },
  "collision-shape-generator": {
    "title": "Collision Shape Generator for Sprites",
    "description": "Trace sprite outlines into collision polygons for Phaser, Godot, Unity and Box2D. Edit points, split into convex parts and test the physics live. No upload.",
    "h1": "Make collision shapes from sprites",
    "intro": "Drop your sprites and get collision polygons that hug their outlines, split into convex parts every physics engine accepts. Drag points to adjust, then drop the sprites in a live physics box before you export.",
    "steps": [
      "Drop one or more PNG sprites with transparency.",
      "Choose a traced outline, convex hull, box or circle, and set how closely it follows the edge.",
      "Drag, add or remove points, and drop the sprites in the test box to see how they collide.",
      "Pick your engine and download the shapes."
    ],
    "faq": [
      {
        "q": "Is this a PhysicsEditor alternative?",
        "a": "For tracing and exporting collision shapes, yes. It writes PhysicsEditor's own Phaser (Matter.js) JSON format, so code that loads PhysicsEditor shapes loads these too, and it adds Godot scenes, Unity colliders and engine-neutral JSON."
      },
      {
        "q": "Why split the outline into convex parts?",
        "a": "Physics engines collide convex shapes quickly and reliably, so concave outlines are split into convex parts of at most 8 points, the limit in Box2D and LÖVE. Godot and Unity take the outline as it is and split it themselves."
      },
      {
        "q": "How do I keep the point count low?",
        "a": "Raise Detail to simplify the outline, use a convex hull for objects that don't need dents, or switch nearly round or rectangular sprites to a circle or box. The page suggests that when it fits."
      },
      {
        "q": "Which engines are supported?",
        "a": "Phaser 3 with Matter.js, Godot 4, Unity, and Box2D, Planck.js, LÖVE or anything else that reads JSON polygons. For Phaser's Arcade physics you get a fitted box and circle."
      },
      {
        "q": "Are my sprites uploaded?",
        "a": "No. Tracing, editing and the physics test all run in your browser, so your art stays on your computer."
      }
    ],
    "searches": [
      "collision shape generator",
      "sprite to collision polygon",
      "physicseditor alternative",
      "physics shape editor",
      "collision polygon from image",
      "png to polygon collider"
    ]
  },
  "godot-collision-polygon": {
    "title": "Godot Collision Polygon from Sprite",
    "description": "Make Godot 4 CollisionPolygon2D shapes from many sprites at once, edit their points, test them falling, and save ready scenes with a Sprite2D. No upload.",
    "h1": "Make Godot collision polygons from sprites",
    "intro": "Drop a folder of sprites and get a Godot 4 scene for each: the body you choose, a Sprite2D, and a collision polygon that follows the art. Check every shape, and test it, before it goes in your project.",
    "steps": [
      "Drop the sprites that need collision.",
      "Choose an outline, hull, box or circle for each, and tidy any points.",
      "Pick RigidBody2D, StaticBody2D, CharacterBody2D or Area2D.",
      "Download the .tscn scenes and put them in your project beside the images."
    ],
    "faq": [
      {
        "q": "Doesn't Godot already do this?",
        "a": "For one sprite at a time, through the Sprite2D menu's Create CollisionPolygon2D Sibling. This page does many sprites at once, lets you move points, offers hulls, boxes and circles, and shows the shapes falling before you save."
      },
      {
        "q": "Where do the images need to be?",
        "a": "Each scene points at its image in the folder you type, res:// by default. Put the PNGs there, or change the folder to match your project, before opening the scenes."
      },
      {
        "q": "Does Godot accept concave polygons?",
        "a": "Yes. A CollisionPolygon2D in Solids mode splits a concave outline into convex pieces itself, so each island of the sprite stays one polygon in the scene."
      },
      {
        "q": "Are circles and boxes real Godot shapes?",
        "a": "Yes. A circle becomes a CircleShape2D and a box a RectangleShape2D on a CollisionShape2D, which cost the physics engine less than polygons."
      }
    ],
    "searches": [
      "godot collision polygon from sprite",
      "godot 4 collisionpolygon2d generator",
      "godot auto collision shape",
      "godot sprite to polygon",
      "godot collision shape editor"
    ]
  },
  "phaser-matter-physics-shapes": {
    "title": "Phaser Matter.js Physics Shape Editor",
    "description": "Make Matter.js physics shapes for Phaser 3 from sprites, in PhysicsEditor's JSON format. Trace, edit, watch them fall, then load them in one line. No upload.",
    "h1": "Make Phaser Matter.js shapes from sprites",
    "intro": "Phaser's Matter physics can use any shape, but typing vertices by hand is slow. Trace them from your sprites, adjust them, and load the JSON with this.matter.add.sprite.",
    "steps": [
      "Drop your sprites.",
      "Adjust the detail and points until each shape fits.",
      "Drop them in the test box, which builds bodies the way Phaser does.",
      "Download shapes.json and load it with this.load.json."
    ],
    "faq": [
      {
        "q": "Is the JSON the same as PhysicsEditor's?",
        "a": "Yes. It's PhysicsEditor's Phaser 3 (Matter.js) format, with type fromPhysicsEditor, so Phaser's own parser reads it and existing loading code keeps working."
      },
      {
        "q": "Why does each shape have several parts?",
        "a": "Matter.js only collides convex shapes. Concave outlines are split into convex parts before export, as PhysicsEditor does, so Phaser never has to guess how to split them."
      },
      {
        "q": "What about Arcade Physics?",
        "a": "Arcade bodies can only be boxes or circles. The page gives you setSize and setOffset, or setCircle, fitted to each sprite's pixels."
      },
      {
        "q": "Do the shapes line up with the sprite?",
        "a": "Yes. Points are in the sprite's own pixels, and Phaser sets the sprite's origin from the body's center of mass, so the art and the body stay together as it moves and turns."
      }
    ],
    "searches": [
      "phaser matter physics shape editor",
      "phaser 3 physicseditor",
      "matter.js polygon from image",
      "phaser collision shape",
      "phaser matter custom shape",
      "matter js fromvertices sprite"
    ]
  },
  "msdf-font-generator": {
    "title": "MSDF Font Generator – TTF to MSDF Atlas",
    "description": "Turn TTF and OTF fonts into MSDF atlases that stay sharp at any size, with BMFont and msdf-atlas-gen files for PixiJS and three.js. No upload.",
    "h1": "Make MSDF fonts from TTF and OTF",
    "intro": "Bitmap fonts blur when you scale them. A multi-channel signed distance field font stores the shape of every letter, so one small atlas draws crisp text at any size in WebGL.",
    "steps": [
      "Drop a TTF or OTF font file.",
      "Choose the characters, the glyph size and the distance range.",
      "Check the live preview at any size, rendered with an MSDF shader.",
      "Download the PNG atlas and the font file for your engine."
    ],
    "faq": [
      {
        "q": "What's the difference between MSDF and SDF?",
        "a": "An SDF stores one distance per pixel, so corners round off when text is enlarged. An MSDF splits the distance across red, green and blue, which keeps corners sharp. MTSDF adds a true distance in alpha for outlines and glows."
      },
      {
        "q": "Which engines can use these fonts?",
        "a": "PixiJS loads the .fnt or .xml file directly and switches to its MSDF shader. three.js and A-Frame setups built on msdf-bmfont read the BMFont JSON, and renderers based on msdfgen read the msdf-atlas-gen JSON."
      },
      {
        "q": "How are the distance fields made?",
        "a": "The font's outlines are read with ttf-parser and turned into distance fields by fdsm, a Rust version of msdfgen with its error correction. Both run as WebAssembly in your browser."
      },
      {
        "q": "What glyph size and range should I use?",
        "a": "42 px per em with a range of 4 suits most text. Use a bigger size for fonts with thin strokes, and a wider range if your shader adds outlines or glows."
      },
      {
        "q": "Does the MSDF font keep its kerning?",
        "a": "Yes. Kerning comes from the font's GPOS kern feature, or its older kern table, so pairs like AV and To sit the way the type designer intended."
      },
      {
        "q": "Is my font uploaded?",
        "a": "No. Reading the font, drawing the distance fields and packing the atlas all happen on your computer."
      }
    ],
    "searches": [
      "msdf font generator",
      "msdf atlas generator online",
      "ttf to msdf",
      "msdf bmfont",
      "pixijs msdf font",
      "signed distance field font generator"
    ]
  },
  "convex-hull-generator": {
    "title": "Convex Hull Collision Generator (V-HACD)",
    "description": "Split 3D models into convex collision hulls with V-HACD for Godot, Unity, Rapier and cannon-es. See how well they fit, cap the points, export. No upload.",
    "h1": "Make convex collision hulls from 3D models",
    "intro": "Physics engines collide convex shapes fastest, so a chair, a car or a mug needs its mesh split into convex pieces. Drop a model and get hulls that follow its shape, see how closely they fit, and save them for your engine.",
    "steps": [
      "Drop a GLB, glTF, FBX, OBJ, STL or PLY model.",
      "Choose several hulls or one, the hull limit and the points per hull, and check the fit in the preview.",
      "Pick Godot, Unity, Rapier and cannon-es, or OBJ, and download the file."
    ],
    "faq": [
      {
        "q": "What is convex decomposition?",
        "a": "Splitting a concave shape into convex pieces that together follow it. This page runs V-HACD, as implemented in the Rust physics library Parry, on a voxel copy of your model, merges the parts down to your hull limit and trims each to the points you allow."
      },
      {
        "q": "How good are the hulls?",
        "a": "The page measures them: how much of the surface lies inside a hull or within 1% of the model's size from one, and how much hull volume sits outside the model. On nine Khronos glTF sample models, with 16 hulls of 32 points, they covered as much of the surface as the V-HACD 4 library or more, with less extra volume on eight of the nine."
      },
      {
        "q": "How many points should a hull have?",
        "a": "Fewer points collide faster, and 32 suits most props. Unity's convex Mesh Collider takes up to 255 triangles, which 128 points always fit. Trimming keeps each hull inside its full shape, so objects never float above the surface."
      },
      {
        "q": "Which engines can use the hulls?",
        "a": "Godot 4 gets a scene with a ConvexPolygonShape3D per hull, Unity a component that adds convex Mesh Colliders, and Rapier, cannon-es and other web engines a JSON file of points and triangles. The OBJ file opens in Blender and most editors."
      },
      {
        "q": "Is my model uploaded?",
        "a": "No. Opening the model, the decomposition and the export all run in your browser; the hull engine is WebAssembly compiled from Rust."
      }
    ],
    "searches": [
      "convex decomposition online",
      "v-hacd online",
      "convex hull generator 3d",
      "collision mesh generator",
      "convex collider generator",
      "vhacd glb"
    ]
  },
  "unity-convex-mesh-collider": {
    "title": "Unity Convex Mesh Collider Generator",
    "description": "Turn concave models into several convex Mesh Colliders for Unity, so a Rigidbody collides with its real shape, each within the 255-triangle limit. No upload.",
    "h1": "Make convex Mesh Colliders for Unity",
    "intro": "A Rigidbody in Unity can only use convex Mesh Colliders, and one convex collider wraps the model like shrink wrap, filling cups, arches and handles. Split the model into convex hulls here and get a component that adds one convex collider per hull.",
    "steps": [
      "Drop the model you use in Unity: FBX, GLB, OBJ or another format.",
      "Set the hull limit and points per hull until the preview follows the shape.",
      "Download the C# component, add it to the GameObject with the model, and press Play."
    ],
    "faq": [
      {
        "q": "Why not just tick Convex on the Mesh Collider?",
        "a": "Convex wraps the whole mesh in one hull, so a mug's hollow and the gap under a table fill in. Several hulls keep them open, and each stays within the 255 triangles Unity allows."
      },
      {
        "q": "Where do the colliders go?",
        "a": "When the game starts, the component adds a child named Convex Hulls with one convex Mesh Collider per hull. With a Rigidbody on the GameObject they move as one compound body. Select the GameObject to see the hulls as gizmos in the Scene view."
      },
      {
        "q": "Do the colliders line up with my model?",
        "a": "Coordinates are the model's own with X mirrored, the change Unity makes to reach its left-handed axes. FBX files in centimeters are scaled by 0.01, as Unity's Convert Units import setting does; change Scale if you imported the model at another scale."
      },
      {
        "q": "Does it work in prefabs?",
        "a": "Yes. The meshes are built when the game starts rather than saved as assets, so prefabs and their copies need nothing extra, and every copy shares the same meshes."
      },
      {
        "q": "Does my model leave my computer?",
        "a": "No. The decomposition runs in your browser as WebAssembly, and the component is written there too."
      }
    ],
    "searches": [
      "unity convex mesh collider",
      "unity concave mesh collider rigidbody",
      "unity mesh collider 255 triangles",
      "unity compound collider generator",
      "unity convex decomposition"
    ]
  },
  "godot-convex-collision-shape": {
    "title": "Godot Convex Collision Shape Generator",
    "description": "Make Godot 4 scenes with a ConvexPolygonShape3D per hull from any 3D model. Preview the fit, cap the points, pick RigidBody3D or StaticBody3D. No upload.",
    "h1": "Make Godot convex collision shapes from 3D models",
    "intro": "Godot's physics is fastest with convex shapes. Split your model into convex hulls, check how closely they follow it, and download a scene with the body and one CollisionShape3D per hull, ready to take the model as a child.",
    "steps": [
      "Drop a GLB, glTF, FBX, OBJ, STL or PLY file.",
      "Adjust the hull limit, detail and points per hull while watching the preview.",
      "Choose RigidBody3D, StaticBody3D, CharacterBody3D or Area3D and download the .tscn scene.",
      "Open the scene in Godot, add your model under its root and save."
    ],
    "faq": [
      {
        "q": "Can't Godot make these shapes itself?",
        "a": "Yes: a MeshInstance3D's Mesh menu can create multiple convex shapes. This page shows the hulls and how well they fit before you save, caps the points in each, and works on files that aren't in a project yet."
      },
      {
        "q": "Why does the scene hold only the shapes?",
        "a": "So one scene serves every copy of the model, and the shapes stay put when you swap or re-import the mesh. Add the model as a child of the root, with its transform left at zero."
      },
      {
        "q": "How many points should each shape have?",
        "a": "Every point costs time in each collision check, so fewer is faster. 32 per hull suits most props; raise it for large, detailed pieces."
      },
      {
        "q": "Do the shapes line up with my model?",
        "a": "glTF and GLB files use Godot's own axes and units, so the shapes line up as they are. FBX files in centimeters start at a scale of 0.01, which matches Godot importing them in meters; for other files, check Scale against your import settings."
      },
      {
        "q": "Is the model sent to a server?",
        "a": "No. The model is read and split in your browser tab, and the scene is written there as well."
      }
    ],
    "searches": [
      "godot convex collision shape",
      "godot convexpolygonshape3d generator",
      "godot 4 multiple convex collision",
      "godot rigidbody3d collision shape",
      "godot convex decomposition"
    ]
  },
} as const satisfies Record<ToolId, ToolSeo>;

export const hubSeo = {
  image: {
    title: "Free Online Image and Icon Tools",
    description:
      "Free image tools that run in your browser: compress JPG, PNG and WebP, convert SVG to PNG, and generate favicons and app icons. No uploads and no sign-up.",
    h1: "Image and icon tools",
    intro: "Compress images, render SVG to PNG, and generate favicons and app icon sets. Everything runs on your device.",
    body: [
      "These tools are built for the jobs that come up while shipping a game or a website: getting screenshots and textures small enough to load fast, turning a vector logo into every icon a platform asks for, and exporting artwork at exact sizes.",
      "Nothing is uploaded. Codecs such as MozJPEG, libwebp, libavif and OxiPNG are compiled to WebAssembly and run in your browser, so even large batches stay private.",
    ],
    faq: [
      {
        q: "Which tool should I use for a logo?",
        a: "Start from an SVG. Use the Favicon Generator for a website, the App Icon Generator for iOS or Android, and SVG to PNG for any other sizes.",
      },
      {
        q: "Are there limits on how many images I can process?",
        a: "Only your device's memory. The compressor handles up to 100 images per session and the SVG tools up to 20 files per batch.",
      },
    ],
    searches: ["image tools online", "free image tools", "icon generator", "image converter online"],
  },
  video: {
    title: "Free Online Video Tools – No Upload",
    description:
      "Compress, convert, trim and edit video, or turn clips into GIFs, right in your browser. Hardware encoding where available. Nothing uploads, no watermark.",
    h1: "Video tools",
    intro: "Compress, convert and edit video, or make a GIF, without uploading anything. Pick the job and drop your file.",
    body: [
      "All four tools share one engine. It uses your browser's hardware video encoder through WebCodecs when available, and falls back to FFmpeg compiled to WebAssembly when it is not, so they work on almost any modern desktop or laptop.",
      "Because your video never leaves the device, there is no upload wait, no queue and no watermark. Big files are held in the browser's private storage instead of memory, and exports stay until you save them.",
    ],
    faq: [
      {
        q: "Which browser works best?",
        a: "A current version of Chrome, Edge or Safari on a desktop or laptop. They expose hardware video encoders, which are many times faster than the software fallback.",
      },
      {
        q: "Can I use these on my phone?",
        a: "Yes, for short clips. Phones have less memory, so long or 4K videos are better handled on a computer.",
      },
    ],
    searches: ["video tools online", "free video tools", "online video tools no upload", "video tools no watermark"],
  },
  "game-dev": {
    title: "Free Game Dev Tools – Sprite Sheets & More",
    description:
      "Free browser tools for game developers: pack sprites into texture atlases with Phaser and PixiJS JSON, and more on the way. No install, no upload.",
    h1: "Game dev tools",
    intro: "Browser tools for 2D game asset pipelines, built by a game developer. No install and no upload.",
    body: [
      "The Sprite Sheet Packer turns a folder of frames into a tightly packed atlas with TexturePacker-compatible JSON, ready for Phaser, PixiJS and most 2D engines.",
      "A retina 1x/2x/3x generator and a 3D model converter are in development. They will appear here once they work end to end; nothing on this site pretends to work before it does.",
    ],
    faq: [
      {
        q: "Which engines can use the sprite sheets?",
        a: "Anything that reads TexturePacker JSON Hash, including Phaser and PixiJS out of the box, and many other engines through a small loader.",
      },
      {
        q: "How do I request a tool?",
        a: "Open an issue on GitHub from the Feedback link in the footer. Requests help decide which engine gets built next.",
      },
    ],
    searches: ["game dev tools", "game developer tools online", "sprite tools", "texture atlas tools"],
  },
  developer: {
    title: "Free Online Developer Tools",
    description:
      "Private developer tools: JSON formatter and validator, JWT decoder, Base64, URL encoding, hashes, UUIDs, passwords, timestamps, regex and colors. No upload.",
    h1: "Developer tools",
    intro: "Everyday utilities for working with data, tokens and text. Results update as you type, and nothing leaves your browser.",
    body: [
      "Paste an API response, a token or a config file without worrying about where it goes. Every tool runs locally, heavier work happens in background workers with time limits, and nothing you enter is stored.",
      "The tools share keyboard shortcuts: Ctrl or Cmd + Enter runs, and Escape clears. Each one documents its limits, such as the 10 MB cap on JSON input, instead of failing silently.",
    ],
    faq: [
      {
        q: "Is it safe to paste secrets and tokens here?",
        a: "Nothing you enter is sent or saved; it stays in this tab's memory. Still, prefer test tokens, and rotate any secret you have pasted somewhere you do not control.",
      },
      {
        q: "Do these tools use analytics?",
        a: "The developer tools send nothing you type anywhere. If page-view analytics are ever added to the site, they will be cookie-free and will never include your input.",
      },
    ],
    searches: ["developer tools online", "online dev tools", "json jwt base64 tools", "web developer utilities"],
  },
} as const satisfies Record<ToolCategory, HubSeo>;

