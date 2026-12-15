/**
 * Unity materials (`.mat`) as engine-neutral PBR settings, for glTF.
 *
 * Reads the serialized properties rather than trusting the shader, so the
 * built-in Standard shaders, URP and HDRP Lit, and custom shaders that
 * follow Unity's property names all come out sensibly. No DOM.
 */

import { list, map, num, parseUnityYaml, properties, ref, str, type UnityRef, type YamlMap } from "./unity-yaml";

export interface TextureSlot {
  guid: string;
  /** Tiling and offset, as in the material inspector. */
  scale: [number, number];
  offset: [number, number];
}

export type Workflow = "metallic" | "specular" | "roughness" | "unlit";
export type AlphaMode = "opaque" | "mask" | "blend";

export interface MaterialSpec {
  name: string;
  /** A readable shader name, such as "Standard" or "URP Lit", or the custom shader's file name. */
  shader: string;
  workflow: Workflow;
  /** Base color as stored (sRGB) with alpha. */
  color: [number, number, number, number];
  baseMap: TextureSlot | null;
  normalMap: TextureSlot | null;
  normalScale: number;
  metallic: number;
  /** Smoothness (roughness for the "roughness" workflow), 0 to 1. */
  smoothness: number;
  /**
   * Metallic in R and smoothness in A (Standard, URP); roughness in R for
   * Autodesk Interactive; HDRP's mask map is in `maskMap` instead.
   */
  metallicMap: TextureSlot | null;
  /** Where smoothness comes from when there's a map: its alpha, or the base map's alpha. */
  smoothnessSource: "metallic" | "albedo";
  /** Multiplies the map's smoothness (Standard's _GlossMapScale, URP's _Smoothness). */
  smoothnessScale: number;
  /** HDRP: metallic R, occlusion G, smoothness A, with remap ranges. */
  maskMap: TextureSlot | null;
  maskRemap: { metallic: [number, number]; smoothness: [number, number]; occlusion: [number, number] };
  /** Occlusion in the G channel, as Unity reads it. */
  occlusionMap: TextureSlot | null;
  occlusionStrength: number;
  /** Emission color as stored (sRGB, may exceed 1 for HDR), zero when emission is off. */
  emission: [number, number, number];
  emissionMap: TextureSlot | null;
  alpha: AlphaMode;
  cutoff: number;
  doubleSided: boolean;
  /** Shader keywords, kept for the report. */
  keywords: string[];
}

/** Shaders identified by reference. Built-in shaders share one GUID and differ by fileID. */
const BUILTIN: Record<string, { name: string; workflow: Workflow }> = {
  "46": { name: "Standard", workflow: "metallic" },
  "45": { name: "Standard (Specular setup)", workflow: "specular" },
  "47": { name: "Autodesk Interactive", workflow: "roughness" },
  "10750": { name: "Sprites/Default", workflow: "unlit" },
  "10753": { name: "UI/Default", workflow: "unlit" },
  "10770": { name: "UI/Default", workflow: "unlit" },
  "10782": { name: "UI/Default", workflow: "unlit" },
};
const BUILTIN_GUID = "0000000000000000f000000000000000";
const PACKAGES: Record<string, { name: string; workflow: Workflow }> = {
  "933532a4fcc9baf4fa0491de14d08ed7": { name: "URP Lit", workflow: "metallic" },
  "8d2bb70cbf9db8d4da26e15b26e74248": { name: "URP Simple Lit", workflow: "specular" },
  "650dd9526735d5b46b79224bc6e94025": { name: "URP Unlit", workflow: "unlit" },
  "0ca6dca7396eb48e5849247ffd444914": { name: "URP Baked Lit", workflow: "unlit" },
  "6e4ae4064600d784cac1e41a9e6f2e59": { name: "HDRP Lit", workflow: "metallic" },
  "c4edd00ff2db5b24391a4fcb1762e459": { name: "HDRP Unlit", workflow: "unlit" },
};


function slot(textures: YamlMap, names: readonly string[]): TextureSlot | null {
  for (const name of names) {
    const entry = map(textures[name]);
    const texture: UnityRef | null = ref(entry.m_Texture);
    if (!texture?.guid) continue;
    const scale = map(entry.m_Scale), offset = map(entry.m_Offset);
    return { guid: texture.guid, scale: [num(scale.x, 1), num(scale.y, 1)], offset: [num(offset.x), num(offset.y)] };
  }
  return null;
}

function color(colors: YamlMap, names: readonly string[]): [number, number, number, number] | null {
  for (const name of names) {
    if (!(name in colors)) continue;
    const c = map(colors[name]);
    return [num(c.r, 1), num(c.g, 1), num(c.b, 1), num(c.a, 1)];
  }
  return null;
}

function float(floats: YamlMap, names: readonly string[]): number | null {
  for (const name of names) if (name in floats && str(floats[name]) !== "") return num(floats[name]);
  return null;
}

/**
 * The PBR settings of a `.mat`. `shaderName` names a shader by GUID when
 * it is a custom one in the package (its file name), for the report and
 * for an unlit guess.
 */
export function materialSpec(text: string, shaderName: (guid: string) => string | null = () => null): MaterialSpec | null {
  const document = parseUnityYaml(text).find((doc) => doc.type === "Material");
  if (!document) return null;
  const data = document.data;
  const saved = map(data.m_SavedProperties);
  const textures = properties(saved.m_TexEnvs), floats = properties(saved.m_Floats), colors = properties(saved.m_Colors);
  const shaderRef = ref(data.m_Shader);
  const known = shaderRef ? (shaderRef.guid === BUILTIN_GUID ? BUILTIN[shaderRef.fileId] : PACKAGES[shaderRef.guid]) : undefined;
  const custom = shaderRef && !known ? shaderName(shaderRef.guid) : null;
  const shader = known?.name ?? (custom ? custom.replace(/\.(shader|shadergraph)$/i, "") : shaderRef?.guid === BUILTIN_GUID ? `Built-in shader ${shaderRef.fileId}` : "Unknown shader");
  const keywords = [...str(data.m_ShaderKeywords).split(/\s+/), ...list(data.m_ValidKeywords).map(str)].filter(Boolean);
  const hdrp = shader.startsWith("HDRP");
  let workflow: Workflow = known?.workflow ?? (/unlit|sprite|ui\/|particle|skybox/i.test(shader) ? "unlit" : "metallic");
  // URP Lit has a specular mode of its own.
  if (shader === "URP Lit" && float(floats, ["_WorkflowMode"]) === 0) workflow = "specular";

  const baseMap = slot(textures, ["_BaseColorMap", "_BaseMap", "_MainTex", "_Albedo", "_AlbedoMap", "_Diffuse", "_DiffuseMap", "_BaseTexture"]);
  const base = color(colors, ["_BaseColor", "_Color", "_TintColor", "_Tint", "_MainColor"]) ?? [1, 1, 1, 1];
  const normalMap = slot(textures, ["_NormalMap", "_BumpMap", "_Normal"]);
  const metallicMap = workflow === "roughness" ? slot(textures, ["_SpecGlossMap"]) : workflow === "specular" ? slot(textures, ["_SpecGlossMap"]) : slot(textures, ["_MetallicGlossMap", "_MetallicMap"]);
  const maskMap = hdrp ? slot(textures, ["_MaskMap"]) : null;
  const smoothnessValue = float(floats, ["_Smoothness", "_Glossiness"]) ?? 0.5;
  const fromAlbedo = float(floats, ["_SmoothnessTextureChannel"]) === 1;
  // Standard scales the map's smoothness by _GlossMapScale; URP by _Smoothness.
  const smoothnessScale = shader.startsWith("URP") ? smoothnessValue : float(floats, ["_GlossMapScale"]) ?? 1;

  // Transparency: Standard's _Mode, URP's _Surface and _AlphaClip, HDRP's _SurfaceType and _AlphaCutoffEnable.
  const mode = float(floats, ["_Mode"]);
  let alpha: AlphaMode = "opaque";
  if (mode === 1) alpha = "mask";
  else if (mode === 2 || mode === 3) alpha = "blend";
  if (float(floats, ["_Surface", "_SurfaceType"]) === 1) alpha = "blend";
  if (float(floats, ["_AlphaClip", "_AlphaCutoffEnable"]) === 1 && alpha === "opaque") alpha = "mask";
  if (alpha === "opaque" && keywords.some((k) => /_ALPHATEST_ON|_ALPHABLEND_ON|_ALPHAPREMULTIPLY_ON|_SURFACE_TYPE_TRANSPARENT/.test(k))) alpha = keywords.some((k) => /_ALPHATEST_ON/.test(k)) ? "mask" : "blend";
  const cull = float(floats, ["_Cull", "_CullMode"]);
  const doubleSided = cull === 0 || float(floats, ["_DoubleSidedEnable"]) === 1;

  // Emission: Standard and URP need the _EMISSION keyword (or a non-black color on HDRP).
  const emissionColor = color(colors, ["_EmissiveColor", "_EmissionColor"]) ?? [0, 0, 0, 1];
  const emissionOn = hdrp || keywords.includes("_EMISSION") || (!known && emissionColor.slice(0, 3).some((v) => v > 0));
  const emission: [number, number, number] = emissionOn ? [emissionColor[0], emissionColor[1], emissionColor[2]] : [0, 0, 0];

  const remap = (min: string, max: string, fallback: [number, number]): [number, number] => [float(floats, [min]) ?? fallback[0], float(floats, [max]) ?? fallback[1]];
  return {
    name: str(data.m_Name) || "Material",
    shader,
    workflow,
    color: base,
    baseMap,
    normalMap,
    normalScale: float(floats, ["_BumpScale", "_NormalScale"]) ?? 1,
    metallic: workflow === "metallic" ? float(floats, ["_Metallic"]) ?? 0 : workflow === "roughness" ? float(floats, ["_Metallic"]) ?? 0 : 0,
    smoothness: smoothnessValue,
    metallicMap,
    smoothnessSource: fromAlbedo ? "albedo" : "metallic",
    smoothnessScale,
    maskMap,
    maskRemap: { metallic: remap("_MetallicRemapMin", "_MetallicRemapMax", [0, 1]), smoothness: remap("_SmoothnessRemapMin", "_SmoothnessRemapMax", [0, 1]), occlusion: remap("_AORemapMin", "_AORemapMax", [0, 1]) },
    occlusionMap: slot(textures, ["_OcclusionMap"]),
    occlusionStrength: float(floats, ["_OcclusionStrength"]) ?? 1,
    emission,
    emissionMap: emissionOn ? slot(textures, ["_EmissiveColorMap", "_EmissionMap"]) : null,
    alpha,
    cutoff: float(floats, ["_Cutoff", "_AlphaCutoff"]) ?? 0.5,
    doubleSided,
    keywords,
  };
}

/** Texture import settings from a texture's `.meta`. */
export interface TextureImport {
  normalMap: boolean;
  srgb: boolean;
  /** Point filtering, as pixel art uses. */
  point: boolean;
  wrap: "repeat" | "clamp" | "mirror";
  maxSize: number;
  flipGreen: boolean;
}

export function textureImport(metaText: string | null, parseMeta: (text: string) => YamlMap): TextureImport {
  const importer = metaText ? map(parseMeta(metaText).TextureImporter) : {};
  const settings = map(importer.textureSettings);
  const wrap = num(settings.wrapU ?? settings.wrapMode, -1);
  const platforms = list(importer.platformSettings).map(map);
  const platform = platforms.find((p) => str(p.buildTarget) === "DefaultTexturePlatform" || str(p.buildTarget) === "Standalone");
  const maxSize = num(platform?.maxTextureSize, num(importer.maxTextureSize, 2048)) || 2048;
  return {
    normalMap: num(importer.textureType) === 1,
    srgb: num(importer.sRGBTexture ?? map(importer.mipmaps).sRGBTexture, 1) !== 0,
    point: num(settings.filterMode, -1) === 0,
    wrap: wrap === 1 ? "clamp" : wrap === 2 || wrap === 3 ? "mirror" : "repeat",
    maxSize,
    flipGreen: num(importer.flipGreenChannel) === 1,
  };
}
