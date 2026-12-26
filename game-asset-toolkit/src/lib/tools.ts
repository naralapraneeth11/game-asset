import {
  Blend,
  Compass,
  RotateCw,
  Layers2,
  CaseSensitive,
  Gem,
  Pyramid,
  Diamond,
  Atom,
  Hexagon,
  Shapes,
  FileArchive,
  PackageOpen,
  AppWindow,
  Brush,
  Images,
  LayoutGrid,
  ImageUp,
  Cpu,
  Binary,
  Blocks,
  Box,
  Boxes,
  Cuboid,
  Braces,
  AudioWaveform,
  CirclePlay,
  Clapperboard,
  Crop,
  Expand,
  Clock3,
  Code2,
  Fingerprint,
  Film,
  Gamepad2,
  Grid2x2,
  Globe,
  Grid3X3,
  ImageDown,
  ImageIcon,
  ImagePlay,
  Joystick,
  KeyRound,
  Link2,
  LockKeyhole,
  Minimize2,
  Globe2,
  Grid3x3,
  Layers,
  Mountain,
  Package,
  Palette,
  SwatchBook,
  Regex,
  Scissors,
  Repeat,
  Scaling,
  ShieldCheck,
  Smartphone,
  Shuffle,
  Type,
  FileImage,
  Cylinder,
  Printer,
  FileBox,
  PersonStanding,
  Footprints,
  type LucideIcon,
} from "lucide-react";

/**
 * The tool registry. Navigation, search, the home page, hub pages, related
 * tools, metadata, structured data and the sitemap are all generated from it.
 *
 * Adding a tool: add an entry here, add its copy to `src/lib/seo-copy.ts`
 * (TypeScript refuses to build until you do), then create
 * `src/app/<id>/page.tsx`. The id is the URL slug, so use the phrase people
 * search for. Renaming a live id needs a 301 in `src/lib/redirects.ts`.
 *
 * This file is imported by client components, so keep long copy out of it.
 */

export type ToolCategory = "image" | "video" | "game-dev" | "developer";
export type ToolStatus = "live" | "hidden";
export type DeveloperGroup = "Formatters" | "Encoding" | "Security & Tokens" | "Generators" | "Utilities";
export const developerGroups: readonly DeveloperGroup[] = ["Formatters", "Encoding", "Security & Tokens", "Generators", "Utilities"];

export interface Category {
  id: ToolCategory;
  /** Short label for breadcrumbs, menus and section headings. */
  label: string;
  /** Hub page path. The slug is the search phrase ("video tools online"). */
  href: string;
  /** One line under the section heading. */
  description: string;
  icon: LucideIcon;
}

export const categories: readonly Category[] = [
  { id: "image", label: "Image & Icons", href: "/image-tools", description: "Compress images, render SVG, make favicons and app icons", icon: ImageIcon },
  { id: "video", label: "Video", href: "/video-tools", description: "Compress, convert, trim and turn clips into GIFs", icon: Film },
  { id: "game-dev", label: "Game Dev", href: "/game-dev-tools", description: "Sprite sheets and asset pipelines", icon: Gamepad2 },
  { id: "developer", label: "Developer", href: "/developer-tools", description: "JSON, JWT, Base64, hashes, regex and more", icon: Code2 },
];

interface ToolDefinition {
  /** URL slug and stable identifier. */
  id: string;
  name: string;
  /** Compact name for menus and chips. */
  shortName: string;
  /** One line naming the job, shown on cards ("Shrink MP4, MOV and WebM without uploading"). */
  tagline: string;
  icon: LucideIcon;
  category: ToolCategory;
  group?: DeveloperGroup;
  /** Extra words for on-site search only. Search engines ignore meta keywords. */
  keywords: readonly string[];
  /** `hidden` tools are off navigation, search and the sitemap, and 404 in production. */
  status: ToolStatus;
  /** Works after the first visit with no connection. Only claim what the tool really supports. */
  offline?: boolean;
  /**
   * Needs cross-origin isolation (COOP/COEP) for multi-threaded FFmpeg. Links
   * to these pages use a full page load so the server can send the headers;
   * see `VIDEO_ROUTES` in src/lib/routes.ts.
   */
  isolated?: boolean;
  /**
   * Needs response headers of its own (Mocap Studio's Content-Security-Policy), so links
   * to it use a full page load too.
   */
  ownDocument?: boolean;
  /**
   * The headline tool. It has its own button in the top bar instead of a line in the Tools
   * menu, a band on the home page and the top spot on its hub. One tool at a time.
   */
  flagship?: boolean;
}

const definitions = [
  // The flagship, first so it leads search and its category.
  {
    id: "mocap-studio",
    name: "Mocap Studio",
    shortName: "Mocap Studio",
    tagline: "Webcam or video to 3D animation with hands, exported as FBX, GLB or BVH",
    icon: PersonStanding,
    category: "game-dev",
    keywords: ["mocap", "motion capture", "markerless", "webcam", "video to animation", "ai motion capture", "pose tracking", "fbx", "bvh", "glb", "vrm", "vtuber", "retarget", "mixamo", "blender", "unity", "unreal", "godot", "hand tracking", "face tracking"],
    status: "live",
    ownDocument: true,
    flagship: true,
  },
  // Image & Icons
  {
    id: "image-compressor",
    name: "Image Compressor",
    shortName: "Image Compressor",
    tagline: "Shrink JPEG, PNG, WebP and AVIF images in batches",
    icon: ImageDown,
    category: "image",
    keywords: ["compress", "optimize", "reduce", "jpeg", "jpg", "png", "webp", "avif", "size", "tinypng"],
    status: "live",
    offline: true,
  },
  {
    id: "svg-to-png",
    name: "SVG to PNG Converter",
    shortName: "SVG to PNG",
    tagline: "Render SVG to crisp PNGs at any size",
    icon: FileImage,
    category: "image",
    keywords: ["svg", "png", "convert", "rasterize", "vector", "export"],
    status: "live",
  },
  {
    id: "favicon-generator",
    name: "Favicon Generator",
    shortName: "Favicon Generator",
    tagline: "favicon.ico, touch icons and a web manifest from one SVG",
    icon: Globe,
    category: "image",
    keywords: ["favicon", "ico", "pwa", "manifest", "apple touch icon", "web icon"],
    status: "live",
  },
  {
    id: "app-icon-generator",
    name: "App Icon Generator",
    shortName: "App Icon Generator",
    tagline: "iOS, macOS and Android icon sets from one SVG",
    icon: AppWindow,
    category: "image",
    keywords: ["app icon", "ios", "android", "appiconset", "mipmap", "adaptive icon", "xcode"],
    status: "live",
  },

  // Video
  {
    id: "video-compressor",
    name: "Video Compressor",
    shortName: "Video Compressor",
    tagline: "Shrink MP4, MOV and WebM without uploading",
    icon: Minimize2,
    category: "video",
    keywords: ["compress", "reduce", "shrink", "smaller", "mp4", "mov", "webm", "size", "discord", "email"],
    status: "live",
    isolated: true,
  },
  {
    id: "video-converter",
    name: "Video Converter",
    shortName: "Video Converter",
    tagline: "Convert between MP4, WebM, MOV, GIF and MP3",
    icon: Repeat,
    category: "video",
    keywords: ["convert", "mp4", "webm", "mov", "gif", "mp3", "format", "mkv"],
    status: "live",
    isolated: true,
  },
  {
    id: "video-to-gif",
    name: "Video to GIF",
    shortName: "Video to GIF",
    tagline: "Turn a short clip into a looping GIF",
    icon: ImagePlay,
    category: "video",
    keywords: ["gif", "animated", "mp4 to gif", "loop", "clip"],
    status: "live",
    isolated: true,
  },
  {
    id: "video-editor",
    name: "Video Editor",
    shortName: "Video Editor",
    tagline: "Trim, crop, rotate, color and caption video",
    icon: Clapperboard,
    category: "video",
    keywords: ["edit", "trim", "cut", "crop", "rotate", "watermark", "text", "audio", "speed"],
    status: "live",
    isolated: true,
  },

  // Game Dev
  {
    id: "sprite-sheet-packer",
    name: "Sprite Sheet Packer",
    shortName: "Sprite Packer",
    tagline: "Pack sprites into an atlas with Phaser and PixiJS JSON",
    icon: Grid3X3,
    category: "game-dev",
    keywords: ["sprite", "atlas", "texture", "pack", "sheet", "texturepacker", "phaser", "pixi", "json"],
    status: "live",
  },
  {
    id: "1x-2x-3x-image-generator",
    name: "1x 2x 3x Image Generator",
    shortName: "1x 2x 3x Generator",
    tagline: "Export @1x, @2x and @3x assets from your largest image",
    icon: Scaling,
    category: "game-dev",
    keywords: ["1x", "2x", "3x", "retina", "@2x", "@3x", "mdpi", "xxhdpi", "pixel art", "resize"],
    status: "live",
  },
  {
    id: "3d-model-converter",
    name: "3D Model Converter",
    shortName: "3D Converter",
    tagline: "View GLB, glTF, FBX and OBJ models, then convert and optimize them",
    icon: Box,
    category: "game-dev",
    keywords: ["3d", "glb", "gltf", "viewer", "fbx", "obj", "stl", "ply", "usdz", "convert", "optimize", "compress", "simplify", "meshopt"],
    status: "live",
  },

  // Developer
  {
    id: "json-formatter",
    name: "JSON Formatter",
    shortName: "JSON Formatter",
    tagline: "Beautify, minify and explore JSON",
    icon: Braces,
    category: "developer",
    group: "Formatters",
    keywords: ["json", "format", "beautify", "pretty print", "minify", "yaml", "csv", "xml"],
    status: "live",
  },
  {
    id: "json-validator",
    name: "JSON Validator",
    shortName: "JSON Validator",
    tagline: "Check JSON and find the exact line of an error",
    icon: ShieldCheck,
    category: "developer",
    group: "Formatters",
    keywords: ["json", "validate", "lint", "check", "error", "syntax"],
    status: "live",
  },
  {
    id: "base64-encode-decode",
    name: "Base64 Encoder / Decoder",
    shortName: "Base64",
    tagline: "Encode and decode text, files and data URIs",
    icon: Binary,
    category: "developer",
    group: "Encoding",
    keywords: ["base64", "encode", "decode", "data uri", "image to base64", "binary"],
    status: "live",
  },
  {
    id: "url-encode-decode",
    name: "URL Encoder / Decoder",
    shortName: "URL Encode",
    tagline: "Percent-encode and decode URLs and query strings",
    icon: Link2,
    category: "developer",
    group: "Encoding",
    keywords: ["url", "encode", "decode", "percent", "uri", "query string", "escape"],
    status: "live",
  },
  {
    id: "jwt-decoder",
    name: "JWT Decoder",
    shortName: "JWT Decoder",
    tagline: "Read JWT claims and verify signatures",
    icon: KeyRound,
    category: "developer",
    group: "Security & Tokens",
    keywords: ["jwt", "token", "decode", "claims", "verify", "jwt.io", "bearer"],
    status: "live",
  },
  {
    id: "hash-generator",
    name: "Hash Generator",
    shortName: "Hash Generator",
    tagline: "MD5, SHA-1 and SHA-256 hashes for text and files",
    icon: Fingerprint,
    category: "developer",
    group: "Security & Tokens",
    keywords: ["hash", "md5", "sha1", "sha256", "sha512", "checksum", "digest"],
    status: "live",
  },
  {
    id: "password-generator",
    name: "Password Generator",
    shortName: "Password",
    tagline: "Strong random passwords from your browser's crypto",
    icon: LockKeyhole,
    category: "developer",
    group: "Security & Tokens",
    keywords: ["password", "generate", "random", "secure", "strong", "passphrase"],
    status: "live",
  },
  {
    id: "uuid-generator",
    name: "UUID Generator",
    shortName: "UUID",
    tagline: "Generate UUID v4 values in bulk",
    icon: Shuffle,
    category: "developer",
    group: "Generators",
    keywords: ["uuid", "guid", "v4", "random", "id", "generate"],
    status: "live",
  },
  {
    id: "unix-timestamp-converter",
    name: "Unix Timestamp Converter",
    shortName: "Timestamp",
    tagline: "Convert epoch time to a date and back",
    icon: Clock3,
    category: "developer",
    group: "Generators",
    keywords: ["timestamp", "unix", "epoch", "date", "time", "milliseconds", "utc"],
    status: "live",
  },
  {
    id: "regex-tester",
    name: "Regex Tester",
    shortName: "Regex Tester",
    tagline: "Test JavaScript regex with live matches and groups",
    icon: Regex,
    category: "developer",
    group: "Utilities",
    keywords: ["regex", "regexp", "regular expression", "test", "match", "replace"],
    status: "live",
  },
  {
    id: "color-converter",
    name: "Color Converter",
    shortName: "Color",
    tagline: "Convert HEX, RGB, HSL and OKLCH colors",
    icon: Palette,
    category: "developer",
    group: "Utilities",
    keywords: ["color", "colour", "hex", "rgb", "hsl", "oklch", "convert", "picker"],
    status: "live",
  },
  {
    "id": "mp4-to-mp3",
    "name": "MP4 to MP3 Converter",
    "shortName": "MP4 to MP3",
    "tagline": "Extract a video's soundtrack without uploading it",
    "icon": Film,
    "category": "video",
    "keywords": [
      "mp4",
      "mp3",
      "extract audio",
      "soundtrack",
      "video to audio",
      "wav",
      "aac"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    "id": "mov-to-mp4",
    "name": "MOV to MP4 Converter",
    "shortName": "MOV to MP4",
    "tagline": "Convert MOV footage to a shareable H.264 MP4",
    "icon": Repeat,
    "category": "video",
    "keywords": [
      "mov",
      "mp4",
      "quicktime",
      "iphone video",
      "h264",
      "convert"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    "id": "mp4-to-gif",
    "name": "MP4 to GIF Converter",
    "shortName": "MP4 to GIF",
    "tagline": "Turn a short MP4 clip into a silent looping GIF",
    "icon": ImagePlay,
    "category": "video",
    "keywords": [
      "mp4",
      "gif",
      "animation",
      "loop",
      "clip",
      "video to gif"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    "id": "webm-to-mp4",
    "name": "WebM to MP4 Converter",
    "shortName": "WebM to MP4",
    "tagline": "Make WebM recordings easier to share as MP4",
    "icon": Repeat,
    "category": "video",
    "keywords": [
      "webm",
      "mp4",
      "vp9",
      "screen recording",
      "h264",
      "convert"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    "id": "png-to-webp",
    "name": "PNG to WebP Converter",
    "shortName": "PNG to WebP",
    "tagline": "Convert PNG images to WebP with transparency",
    "icon": ImageDown,
    "category": "image",
    "keywords": [
      "png",
      "webp",
      "convert",
      "transparent",
      "smaller images"
    ],
    "status": "live"
  },
  {
    "id": "jpg-to-png",
    "name": "JPG to PNG Converter",
    "shortName": "JPG to PNG",
    "tagline": "Make PNG copies of JPG images on your device",
    "icon": ImageDown,
    "category": "image",
    "keywords": [
      "jpg",
      "jpeg",
      "png",
      "convert",
      "image format"
    ],
    "status": "live"
  },
  {
    "id": "webp-to-png",
    "name": "WebP to PNG Converter",
    "shortName": "WebP to PNG",
    "tagline": "Turn still WebP images into transparent PNGs",
    "icon": ImageDown,
    "category": "image",
    "keywords": [
      "webp",
      "png",
      "convert",
      "transparent",
      "image compatibility"
    ],
    "status": "live"
  },
  {
    "id": "compress-png",
    "name": "PNG Compressor",
    "shortName": "Compress PNG",
    "tagline": "Optimize PNG files while keeping their pixels",
    "icon": ImageDown,
    "category": "image",
    "keywords": [
      "png",
      "compress",
      "lossless",
      "optimize",
      "transparency",
      "reduce size"
    ],
    "status": "live"
  },
  {
    "id": "gif-to-sprite-sheet",
    "name": "GIF to Sprite Sheet",
    "shortName": "GIF to Sprites",
    "tagline": "Turn GIFs, animated WebP and videos into sprite sheets for game engines",
    "icon": ImagePlay,
    "category": "game-dev",
    "keywords": [
      "gif",
      "sprite sheet",
      "frames",
      "animation",
      "texture atlas",
      "duration",
      "video",
      "webp",
      "godot",
      "phaser"
    ],
    "status": "live"
  },
  {
    "id": "sprite-sheet-splitter",
    "name": "Sprite Sheet Splitter",
    "shortName": "Split Sprite Sheet",
    "tagline": "Find and cut the sprites on any sheet into separate PNGs",
    "icon": Grid3X3,
    "category": "game-dev",
    "keywords": [
      "sprite sheet",
      "split",
      "slice",
      "grid",
      "sprites",
      "tileset",
      "png frames",
      "auto slice",
      "extract sprites"
    ],
    "status": "live"
  },
  {
    "id": "pixel-art-scaler",
    "name": "Pixel Art Scaler",
    "shortName": "Pixel Art Scaler",
    "tagline": "Enlarge pixel art with crisp nearest-neighbor edges",
    "icon": Scaling,
    "category": "game-dev",
    "keywords": [
      "pixel art",
      "scale",
      "upscale",
      "nearest neighbor",
      "no blur",
      "resize sprites"
    ],
    "status": "live"
  },
  {
    "id": "wav-to-ogg",
    "name": "WAV to OGG Converter",
    "shortName": "WAV to OGG",
    "tagline": "Small OGG files from WAV, all at one matched loudness",
    "icon": Repeat,
    "category": "game-dev",
    "keywords": [
      "wav",
      "ogg",
      "vorbis",
      "game audio",
      "sound effects",
      "audio converter",
      "loudness",
      "normalize",
      "lufs"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    "id": "mp3-to-ogg",
    "name": "MP3 to OGG Converter",
    "shortName": "MP3 to OGG",
    "tagline": "Convert MP3 audio to OGG Vorbis on your device",
    "icon": Repeat,
    "category": "game-dev",
    "keywords": [
      "mp3",
      "ogg",
      "vorbis",
      "game music",
      "audio converter",
      "soundtrack"
    ],
    "isolated": true,
    "status": "live"
  },
  {
    id: "sprite-sheet-to-gif",
    name: "Sprite Sheet to GIF",
    shortName: "Sheet to GIF",
    tagline: "Preview sprite animations live and export a looping GIF",
    icon: CirclePlay,
    category: "game-dev",
    keywords: ["sprite sheet", "gif", "animation", "preview", "animator", "frames", "fps", "ping pong", "onion skin", "walk cycle"],
    status: "live",
  },
  {
    id: "tileset-extruder",
    name: "Tileset Extruder",
    shortName: "Tile Extruder",
    tagline: "Fix lines between tiles by extruding tile edges",
    icon: Expand,
    category: "game-dev",
    keywords: ["tileset", "extrude", "tile bleeding", "seams", "gaps", "lines between tiles", "tiled", "ldtk", "godot", "unity", "phaser", "padding", "spacing", "margin"],
    status: "live",
  },
  {
    id: "sprite-trimmer",
    name: "Sprite Trimmer & Outliner",
    shortName: "Sprite Trimmer",
    tagline: "Trim empty space, add outlines and pad sprites in batches",
    icon: Crop,
    category: "game-dev",
    keywords: ["trim", "crop transparent", "auto crop", "outline", "border", "stroke", "padding", "power of two", "sprites", "batch"],
    status: "live",
  },
  {
    id: "sound-effect-generator",
    name: "Retro Sound Effect Generator",
    shortName: "SFX Generator",
    tagline: "Make 8-bit coins, lasers and jumps; download WAV or OGG",
    icon: AudioWaveform,
    category: "game-dev",
    keywords: ["sfx", "sound effects", "8-bit", "retro", "chiptune", "sfxr", "jsfxr", "bfxr", "coin", "laser", "jump", "explosion", "wav", "ogg"],
    status: "live",
  },
  {
    id: "audio-trimmer",
    name: "Audio Trimmer & Loop Maker",
    shortName: "Audio Trimmer",
    tagline: "Trim, fade and make seamless loops for music and ambience",
    icon: Scissors,
    category: "game-dev",
    keywords: ["trim audio", "cut audio", "audio cutter", "loop", "seamless loop", "crossfade", "fade", "normalize", "silence", "wav", "ogg", "mp3"],
    status: "live",
  },
  {
    id: "audio-sprite-maker",
    name: "Audio Sprite Maker",
    shortName: "Audio Sprite",
    tagline: "Pack sound effects into one file for Howler, Phaser and PixiJS",
    icon: AudioWaveform,
    category: "game-dev",
    keywords: ["audio sprite", "sound sprite", "howler", "phaser", "pixijs", "sound effects", "sfx pack", "ogg", "mp3", "web audio", "html5 game"],
    isolated: true,
    status: "live",
  },
  {
    id: "bitmap-font-generator",
    name: "Bitmap Font Generator",
    shortName: "Bitmap Font",
    tagline: "TTF or OTF to a PNG atlas with BMFont .fnt, XML or JSON",
    icon: Type,
    category: "game-dev",
    keywords: ["bitmap font", "bmfont", "fnt", "font atlas", "ttf", "otf", "kerning", "pixel font", "godot", "phaser", "pixijs", "libgdx"],
    status: "live",
  },
  {
    id: "seamless-texture-maker",
    name: "Seamless Texture Maker",
    shortName: "Seamless Texture",
    tagline: "Make photos and textures tile without visible seams",
    icon: Grid2x2,
    category: "game-dev",
    keywords: ["seamless", "tileable", "texture", "tile", "repeat", "pattern", "mirror", "offset", "ground", "background"],
    status: "live",
  },
  {
    id: "normal-map-generator",
    name: "Normal Map Generator",
    shortName: "Normal Map",
    tagline: "Normal maps for 2D lighting, with a live light preview",
    icon: Mountain,
    category: "game-dev",
    keywords: ["normal map", "2d lighting", "sprite", "height map", "bump map", "bevel", "opengl", "directx", "godot", "unity", "pixel art"],
    status: "live",
  },
  {
    id: "tilemap-extractor",
    name: "Tilemap Extractor",
    shortName: "Tilemap",
    tagline: "Level images to a tileset and a Tiled map, duplicates removed",
    icon: Grid3x3,
    category: "game-dev",
    keywords: ["tilemap", "tileset", "tiled", "tmx", "level", "map", "deduplicate tiles", "rip tiles", "pixel art", "mockup", "tile extractor"],
    status: "live",
  },
  {
    id: "aseprite-converter",
    name: "Aseprite Converter",
    shortName: "Aseprite",
    tagline: "Open .aseprite files without Aseprite: sheets, GIFs, PNGs, Godot",
    icon: Brush,
    category: "game-dev",
    keywords: ["aseprite", "ase", "pixel art", "sprite sheet", "gif", "png", "frames", "tags", "layers", "phaser", "pixijs", "godot", "spriteframes", "libresprite", "itch.io"],
    status: "live",
  },
  {
    id: "aseprite-to-png",
    name: "Aseprite to PNG Converter",
    shortName: "Aseprite to PNG",
    tagline: "Every frame of an .aseprite file as PNG, layers blended exactly",
    icon: Images,
    category: "game-dev",
    keywords: ["aseprite to png", "ase to png", "export frames", "pixel art", "layers", "aseprite viewer"],
    status: "live",
  },
  {
    id: "aseprite-to-gif",
    name: "Aseprite to GIF Converter",
    shortName: "Aseprite to GIF",
    tagline: "Animated GIFs from .aseprite tags, with their timing and direction",
    icon: Film,
    category: "game-dev",
    keywords: ["aseprite to gif", "ase to gif", "animated gif", "pixel art animation", "tags", "ping-pong"],
    status: "live",
  },
  {
    id: "aseprite-to-sprite-sheet",
    name: "Aseprite to Sprite Sheet",
    shortName: "Aseprite Sheet",
    tagline: "Packed sprite sheets with Aseprite JSON and Godot SpriteFrames",
    icon: LayoutGrid,
    category: "game-dev",
    keywords: ["aseprite sprite sheet", "aseprite json", "phaser aseprite", "godot spriteframes", "pixijs spritesheet", "trim", "pack"],
    status: "live",
  },
  {
    id: "msdf-font-generator",
    name: "MSDF Font Generator",
    shortName: "MSDF Font",
    tagline: "TTF and OTF to MSDF atlases that stay sharp at any size",
    icon: CaseSensitive,
    category: "game-dev",
    keywords: ["msdf", "sdf", "mtsdf", "signed distance field", "msdfgen", "msdf-atlas-gen", "msdf-bmfont", "bmfont", "pixijs", "three.js", "a-frame", "font atlas", "webgl text"],
    status: "live",
  },
  {
    id: "collision-shape-generator",
    name: "Collision Shape Generator",
    shortName: "Collision Shapes",
    tagline: "Sprite outlines to collision polygons for Phaser, Godot, Unity, Box2D",
    icon: Shapes,
    category: "game-dev",
    keywords: ["collision", "physics", "polygon", "hitbox", "convex decomposition", "physicseditor", "matter.js", "box2d", "planck", "love2d", "godot", "unity", "polygoncollider2d", "sprite outline", "trace"],
    status: "live",
  },
  {
    id: "godot-collision-polygon",
    name: "Godot Collision Polygon Generator",
    shortName: "Godot Collision",
    tagline: "CollisionPolygon2D scenes traced from your sprites",
    icon: Hexagon,
    category: "game-dev",
    keywords: ["godot", "collisionpolygon2d", "collisionshape2d", "rigidbody2d", "staticbody2d", "area2d", "tscn", "collision polygon"],
    status: "live",
  },
  {
    id: "phaser-matter-physics-shapes",
    name: "Phaser Matter.js Shape Editor",
    shortName: "Phaser Matter Shapes",
    tagline: "Matter.js physics shapes for Phaser 3, in PhysicsEditor's format",
    icon: Atom,
    category: "game-dev",
    keywords: ["phaser", "matter.js", "matter", "physicseditor", "fromPhysicsEditor", "arcade physics", "setCircle", "shape json"],
    status: "live",
  },
  {
    id: "convex-hull-generator",
    name: "Convex Hull Collision Generator",
    shortName: "Convex Hulls",
    tagline: "3D models to convex collision hulls (V-HACD) for Godot, Unity, Rapier",
    icon: Gem,
    category: "game-dev",
    keywords: ["convex hull", "convex decomposition", "v-hacd", "vhacd", "coacd", "collision", "physics", "3d", "mesh collider", "rapier", "cannon-es", "godot", "unity", "glb", "fbx"],
    status: "live",
  },
  {
    id: "unity-convex-mesh-collider",
    name: "Unity Convex Mesh Collider Generator",
    shortName: "Unity Convex Colliders",
    tagline: "Concave models to several convex Mesh Colliders for Unity",
    icon: Pyramid,
    category: "game-dev",
    keywords: ["unity", "mesh collider", "convex", "255 triangles", "rigidbody", "compound collider", "concave", "physx"],
    status: "live",
  },
  {
    id: "godot-convex-collision-shape",
    name: "Godot Convex Collision Shape Generator",
    shortName: "Godot Convex Shapes",
    tagline: "ConvexPolygonShape3D scenes for RigidBody3D, from any 3D model",
    icon: Diamond,
    category: "game-dev",
    keywords: ["godot", "convexpolygonshape3d", "collisionshape3d", "rigidbody3d", "staticbody3d", "tscn", "convex decomposition"],
    status: "live",
  },
  {
    id: "unitypackage-extractor",
    name: "Unitypackage Extractor",
    shortName: "Unitypackage",
    tagline: "Open .unitypackage files without Unity: browse, preview, extract",
    icon: PackageOpen,
    category: "game-dev",
    keywords: ["unitypackage", "unity package", "asset store", "extract", "unpack", "open", "viewer", "fbx", "prefab", "material", "guid", "meta", "itch.io", "without unity"],
    status: "live",
  },
  {
    id: "unitypackage-to-zip",
    name: "Unitypackage to ZIP Converter",
    shortName: "Unitypackage to ZIP",
    tagline: "A .unitypackage as a ZIP with its real folders and file names",
    icon: FileArchive,
    category: "game-dev",
    keywords: ["unitypackage to zip", "unpack unitypackage", "unitypackage to folder", "7-zip", "tar.gz", "meta files"],
    status: "live",
  },
  {
    id: "unitypackage-to-fbx",
    name: "Unitypackage to FBX",
    shortName: "Unitypackage to FBX",
    tagline: "Pull the 3D models and textures out of a .unitypackage",
    icon: Box,
    category: "game-dev",
    keywords: ["unitypackage to fbx", "extract models", "unitypackage to blender", "unitypackage to godot", "unitypackage to obj", "asset pack", "3d models"],
    status: "live",
  },
  {
    id: "unitypackage-to-glb",
    name: "Unitypackage to GLB Converter",
    shortName: "Unitypackage to GLB",
    tagline: "Models and prefabs from a .unitypackage as GLB, with their Unity materials",
    icon: PackageOpen,
    category: "game-dev",
    keywords: ["unitypackage to glb", "unitypackage to gltf", "unity prefab to glb", "unity to godot", "unity to blender", "asset store to godot", "unity materials", "prefab", "scene"],
    status: "live",
  },
  {
    id: "dds-converter",
    name: "DDS Converter",
    shortName: "DDS",
    tagline: "Images to DDS (BC1–BC7) and DDS back to PNG, with mipmaps",
    icon: FileImage,
    category: "game-dev",
    keywords: ["dds", "directdraw surface", "bc7", "bc1", "bc3", "bc5", "dxt1", "dxt5", "texconv", "mipmaps", "modding", "skyrim", "fallout", "texture compression", "normal map"],
    status: "live",
  },
  {
    id: "png-to-dds",
    name: "PNG to DDS Converter",
    shortName: "PNG to DDS",
    tagline: "PNG textures to DDS with BC7, BC1–BC5 and mipmaps",
    icon: ImageUp,
    category: "game-dev",
    keywords: ["png to dds", "dds", "bc7", "dxt1", "dxt5", "mipmaps", "modding", "texture", "convert"],
    status: "live",
  },
  {
    id: "tga-to-dds",
    name: "TGA to DDS Converter",
    shortName: "TGA to DDS",
    tagline: "TGA textures to DDS for game mods and engines",
    icon: ImageUp,
    category: "game-dev",
    keywords: ["tga to dds", "targa", "dds", "bc7", "dxt5", "mipmaps", "modding", "skyrim", "nexus", "texture"],
    status: "live",
  },
  {
    id: "dds-to-png",
    name: "DDS to PNG Converter",
    shortName: "DDS to PNG",
    tagline: "Open DDS textures, view every channel and mip, save PNG or TGA",
    icon: ImageDown,
    category: "game-dev",
    keywords: ["dds to png", "dds viewer", "open dds", "dds to tga", "bc7", "dxt5", "cube map", "mipmaps", "normal map", "modding"],
    status: "live",
  },
  {
    id: "ktx2-converter",
    name: "KTX2 Converter",
    shortName: "KTX2",
    tagline: "PNG, JPEG and GLB textures to KTX2 with Basis Universal",
    icon: Cpu,
    category: "game-dev",
    keywords: ["ktx2", "ktx", "basis", "basis universal", "basisu", "etc1s", "uastc", "gpu texture", "texture compression", "glb", "gltf", "khr_texture_basisu", "three.js", "png to ktx2", "toktx"],
    status: "live",
  },
  {
    id: "skybox-converter",
    name: "Skybox Converter",
    shortName: "Skybox",
    tagline: "Panoramas to cube faces and back, for Unity, Godot and three.js",
    icon: Globe2,
    category: "game-dev",
    keywords: ["skybox", "cubemap", "panorama", "equirectangular", "hdri", "hdr", "cube map", "cross", "sky", "unity", "godot", "unreal", "three.js", "360"],
    status: "live",
  },
  {
    id: "pbr-texture-generator",
    name: "PBR Texture Generator",
    shortName: "PBR Maps",
    tagline: "Normal, height, roughness and AO maps from one photo",
    icon: Layers,
    category: "game-dev",
    keywords: ["pbr", "material", "texture", "normal map", "height map", "roughness map", "ambient occlusion", "ao", "orm", "photo to material", "unity", "unreal", "godot", "blender"],
    status: "live",
  },
  {
    id: "texture-channel-packer",
    name: "Texture Channel Packer",
    shortName: "Channel Packer",
    tagline: "Pack AO, roughness and metallic maps into one texture, or unpack them",
    icon: Blend,
    category: "game-dev",
    keywords: ["channel packing", "texture packer", "rgba channels", "mask map", "orm", "arm", "metallic smoothness", "roughness to smoothness", "unpack texture", "unity", "unreal", "godot", "gltf"],
    status: "live",
  },
  {
    id: "unity-mask-map-generator",
    name: "Unity Mask Map Generator",
    shortName: "Unity Mask Map",
    tagline: "HDRP mask maps from metallic, AO and roughness maps",
    icon: Layers2,
    category: "game-dev",
    keywords: ["unity mask map", "hdrp mask map", "mask map generator", "metallic smoothness", "ambient occlusion", "roughness to smoothness", "hdrp", "urp", "unity lit shader"],
    status: "live",
  },
  {
    id: "orm-texture-packer",
    name: "ORM Texture Packer",
    shortName: "ORM Packer",
    tagline: "Occlusion, roughness and metallic in one texture for Unreal, glTF and Godot",
    icon: Layers2,
    category: "game-dev",
    keywords: ["orm texture", "orm packer", "arm texture", "occlusion roughness metallic", "unreal", "gltf", "godot", "blender", "pack textures"],
    status: "live",
  },
  {
    id: "pixel-art-rotator",
    name: "Pixel Art Rotator",
    shortName: "Pixel Art Rotator",
    tagline: "Rotate sprites with RotSprite: clean edges, no blur, no new colors",
    icon: RotateCw,
    category: "game-dev",
    keywords: ["rotate pixel art", "rotsprite", "pixel art rotation", "rotate sprite", "no blur", "no new colors", "pixel art", "sprite", "aseprite"],
    status: "live",
  },
  {
    id: "8-direction-sprite-generator",
    name: "8 Direction Sprite Generator",
    shortName: "8 Direction Sprites",
    tagline: "Every direction of a top-down sprite as a sheet, rotated with RotSprite",
    icon: Compass,
    category: "game-dev",
    keywords: ["8 direction sprite", "16 directions", "top-down", "rotation sheet", "rotsprite", "rotate pixel art", "sprite sheet", "pixel art", "vehicle sprite"],
    status: "live",
  },
  {
    id: "reduce-image-colors",
    name: "Palette Reducer",
    shortName: "Palette Reducer",
    tagline: "Reduce colors or map images to PICO-8, Game Boy and Lospec palettes",
    icon: SwatchBook,
    category: "game-dev",
    keywords: ["palette", "reduce colors", "indexed png", "png-8", "pico-8", "game boy", "lospec", "dithering", "pixel art", "quantize", "pixelate"],
    status: "live",
  },
  {
    id: "image-to-pixel-art",
    name: "Image to Pixel Art Converter",
    shortName: "Image to Pixel Art",
    tagline: "Turn photos and drawings into pixel art with retro palettes",
    icon: Joystick,
    category: "game-dev",
    keywords: ["pixel art", "pixelate", "photo to pixel art", "8-bit", "retro", "pico-8", "game boy", "palette", "dithering", "sprite"],
    status: "live",
  },
  {
    id: "fbx-to-glb",
    name: "FBX to GLB Converter",
    shortName: "FBX to GLB",
    tagline: "Convert FBX models, rigs and animations to GLB",
    icon: Boxes,
    category: "game-dev",
    keywords: ["fbx", "glb", "gltf", "mixamo", "animation", "rig", "skeleton", "convert", "godot", "unity", "three.js"],
    status: "live",
  },
  {
    id: "obj-to-glb",
    name: "OBJ to GLB Converter",
    shortName: "OBJ to GLB",
    tagline: "Convert OBJ models with their MTL materials to GLB",
    icon: Cuboid,
    category: "game-dev",
    keywords: ["obj", "mtl", "glb", "gltf", "convert", "materials", "textures", "scan"],
    status: "live",
  },
  {
    id: "gltf-to-glb",
    name: "glTF to GLB Converter",
    shortName: "glTF to GLB",
    tagline: "Pack a glTF, its .bin and textures into one GLB",
    icon: Package,
    category: "game-dev",
    keywords: ["gltf", "glb", "bin", "pack", "embed", "textures", "convert", "single file"],
    status: "live",
  },
  {
    id: "glb-to-usdz",
    name: "GLB to USDZ Converter",
    shortName: "GLB to USDZ",
    tagline: "Turn GLB models into USDZ for AR Quick Look",
    icon: Smartphone,
    category: "game-dev",
    keywords: ["glb", "gltf", "usdz", "ar quick look", "iphone", "ipad", "augmented reality", "apple", "convert"],
    status: "live",
  },
  {
    id: "stl-to-glb",
    name: "STL to GLB Converter",
    shortName: "STL to GLB",
    tagline: "Turn STL files into GLB with a color, smooth shading and meters",
    icon: Cylinder,
    category: "game-dev",
    keywords: ["stl", "glb", "gltf", "3d printing", "cad", "color", "smooth shading", "millimeters", "web", "convert"],
    status: "live",
  },
  {
    id: "glb-to-stl",
    name: "GLB to STL Converter",
    shortName: "GLB to STL",
    tagline: "Turn GLB models into STL for 3D printing, sized in millimeters",
    icon: Printer,
    category: "game-dev",
    keywords: ["glb", "gltf", "stl", "3d printing", "slicer", "cura", "prusaslicer", "bambu studio", "millimeters", "convert"],
    status: "live",
  },
  {
    id: "glb-to-obj",
    name: "GLB to OBJ Converter",
    shortName: "GLB to OBJ",
    tagline: "Turn GLB models into OBJ with MTL materials and textures",
    icon: FileBox,
    category: "game-dev",
    keywords: ["glb", "gltf", "obj", "mtl", "textures", "materials", "blender", "maya", "convert"],
    status: "live",
  },
  {
    id: "animation-combiner",
    name: "Animation Combiner",
    shortName: "Animation Combiner",
    tagline: "Merge Mixamo animations and your character into one GLB",
    icon: PersonStanding,
    category: "game-dev",
    keywords: ["mixamo", "animation", "combine", "merge", "fbx", "glb", "character", "rig", "in place", "root motion", "godot", "unity", "three.js"],
    status: "live",
  },
  {
    id: "animation-retargeter",
    name: "Animation Retargeter",
    shortName: "Retargeter",
    tagline: "Put Mixamo and motion capture animations on characters rigged any way",
    icon: Footprints,
    category: "game-dev",
    keywords: ["retarget", "retargeting", "animation", "mixamo", "bvh", "motion capture", "mocap", "unreal", "vroid", "vrm", "rig", "skeleton", "a-pose"],
    status: "live",
  },
  {
    id: "autotile-generator",
    name: "Autotile Generator",
    shortName: "Autotiles",
    tagline: "Turn a small template into 47 autotiles for Godot, Tiled and RPG Maker",
    icon: Blocks,
    category: "game-dev",
    keywords: ["autotile", "47 tile", "blob", "terrain", "tileset", "godot", "tiled", "wang", "rpg maker", "a2", "bitmask", "tilemap", "pixel art"],
    status: "live",
  },
] as const satisfies readonly ToolDefinition[];

export type ToolId = (typeof definitions)[number]["id"];
export interface Tool extends ToolDefinition {
  id: ToolId;
  /** Flat URL at the root: `/<id>`. */
  href: string;
}

/** Every registered tool, including hidden ones. Only use for routing and dev builds. */
export const allTools: readonly Tool[] = definitions.map((definition) => ({ ...definition, href: `/${definition.id}` }));

/** Tools visitors can see. Navigation, search, hubs and the sitemap use this list. */
export const tools: readonly Tool[] = allTools.filter((tool) => tool.status === "live");

/** The headline tool, or undefined when none is live. */
export const flagship = tools.find((tool) => tool.flagship);

export function getTool(id: ToolId): Tool {
  const tool = allTools.find((entry) => entry.id === id);
  if (!tool) throw new Error(`Unknown tool: ${id}`);
  return tool;
}

/** Home page "Popular" row, in display order. Working tools only. */
const popularIds: readonly ToolId[] = ["video-compressor", "image-compressor", "svg-to-png", "sprite-sheet-packer", "json-formatter", "jwt-decoder"];
export const popularTools: readonly Tool[] = popularIds.map(getTool).filter((tool) => tool.status === "live");

/**
 * Shipped recently: these get a NEW sticker and the "Fresh from the burrow"
 * strip on the home page. Prune entries after a couple of months.
 */
const freshIds: readonly ToolId[] = ["mocap-studio", "pixel-art-rotator", "8-direction-sprite-generator", "texture-channel-packer", "unity-mask-map-generator", "orm-texture-packer", "unitypackage-to-glb", "convex-hull-generator", "unity-convex-mesh-collider", "godot-convex-collision-shape", "msdf-font-generator", "collision-shape-generator", "godot-collision-polygon", "phaser-matter-physics-shapes", "unitypackage-extractor", "unitypackage-to-zip", "unitypackage-to-fbx", "aseprite-converter", "aseprite-to-png", "aseprite-to-gif", "aseprite-to-sprite-sheet", "dds-converter", "png-to-dds", "dds-to-png", "tga-to-dds", "ktx2-converter", "tilemap-extractor", "skybox-converter", "audio-sprite-maker", "pbr-texture-generator", "wav-to-ogg", "animation-retargeter", "animation-combiner", "stl-to-glb", "glb-to-stl", "glb-to-obj", "image-to-pixel-art", "fbx-to-glb", "glb-to-usdz", "obj-to-glb", "gltf-to-glb", "autotile-generator", "3d-model-converter", "reduce-image-colors", "bitmap-font-generator", "seamless-texture-maker", "normal-map-generator", "sound-effect-generator", "audio-trimmer", "sprite-sheet-to-gif"];
export const freshTools: readonly Tool[] = freshIds.map(getTool).filter((tool) => tool.status === "live");
export const isFresh = (id: string) => (freshIds as readonly string[]).includes(id);

export function getCategory(id: ToolCategory): Category {
  return categories.find((category) => category.id === id)!;
}

export function getToolsByCategory(category: ToolCategory): readonly Tool[] {
  return tools.filter((tool) => tool.category === category);
}

export function getDeveloperToolsByGroup(group: DeveloperGroup): readonly Tool[] {
  return tools.filter((tool) => tool.category === "developer" && tool.group === group);
}

/** Words a tool is about: its keywords and name, split into words, minus filler. */
const topicWords = (tool: Tool) => new Set(
  [...tool.keywords, tool.name].join(" ").toLowerCase().split(/[^a-z0-9.+]+/).filter((word) => word.length > 1 && !TOPIC_FILLER.has(word)),
);
const TOPIC_FILLER = new Set(["to", "and", "or", "for", "the", "of", "in", "from", "with", "converter", "convert", "generator", "maker", "tool", "online", "free", "file", "files"]);

/**
 * Up to `limit` live tools: same category (then developer group) first, and
 * within that the ones sharing the most topic words, so a texture tool links
 * to texture tools rather than whatever comes first in the registry.
 */
export function getRelatedTools(id: ToolId, limit = 4): readonly Tool[] {
  const tool = getTool(id);
  const words = topicWords(tool);
  const shared = (other: Tool) => [...topicWords(other)].filter((word) => words.has(word)).length;
  const score = (other: Tool) => (other.category === tool.category ? 100 : 0) + (tool.group && other.group === tool.group ? 50 : 0) + Math.min(shared(other), 20);
  return tools
    .filter((other) => other.id !== id)
    .map((other, index) => ({ other, index, score: score(other) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ other }) => other);
}

/**
 * Ranked search over live tools. Every word must match somewhere; names and
 * name prefixes rank above keyword and tagline matches.
 */
export function searchTools(query: string): readonly Tool[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return tools;
  const scored: { tool: Tool; score: number; index: number }[] = [];
  tools.forEach((tool, index) => {
    const name = `${tool.name} ${tool.shortName}`.toLowerCase();
    const extra = [tool.tagline, getCategory(tool.category).label, ...tool.keywords].join(" ").toLowerCase();
    let score = 0;
    for (const word of words) {
      if (name.split(/[\s/()]+/).some((part) => part.startsWith(word))) score += 4;
      else if (name.includes(word)) score += 3;
      else if (tool.keywords.some((keyword) => keyword.startsWith(word))) score += 2;
      else if (extra.includes(word)) score += 1;
      else return;
    }
    scored.push({ tool, score, index });
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).map(({ tool }) => tool);
}

