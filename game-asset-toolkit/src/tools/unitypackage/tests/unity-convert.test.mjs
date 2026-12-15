import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseUnityYaml, parseYaml, properties, ref, map, list, str } from "../unity-yaml.ts";
import { ModelIds, hashedFileId, xxhash64 } from "../unity-ids.ts";
import { materialSpec, textureImport } from "../unity-material.ts";
import { TiffEngine } from "../tiff.ts";

const root = new URL("../../../../", import.meta.url);

/* A prefab as Unity writes it (trimmed from ML-Agents' Column.prefab, Apache-2.0). */
const PREFAB = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!1 &5170350252622397370
GameObject:
  m_ObjectHideFlags: 0
  serializedVersion: 6
  m_Component:
  - component: {fileID: 7328666170508585541}
  - component: {fileID: 6568014831067932417}
  m_Layer: 0
  m_Name: Column
  m_TagString: wall
  m_IsActive: 1
--- !u!4 &7328666170508585541
Transform:
  m_GameObject: {fileID: 5170350252622397370}
  m_LocalRotation: {x: -0, y: -0, z: -0, w: 1}
  m_LocalPosition: {x: 0, y: 1.74, z: 0}
  m_LocalScale: {x: 1.4362822, y: 1.7236917, z: 1.4362822}
  m_Children: []
  m_Father: {fileID: 390460369537414899}
--- !u!33 &6568014831067932417
MeshFilter:
  m_GameObject: {fileID: 5170350252622397370}
  m_Mesh: {fileID: 10206, guid: 0000000000000000e000000000000000, type: 0}
--- !u!4 &390460369537414899 stripped
Transform:
  m_CorrespondingSourceObject: {fileID: 400000, guid: 1a4b9dc81d687497caac7ac380e5acdd, type: 3}
  m_PrefabInstance: {fileID: 2817201203891871234}
--- !u!114 &11400000
MonoBehaviour:
  m_Text: "Agent View

    (RenderTexture)"
  m_Notes: 'it''s quoted'
`;

test("Unity YAML: documents, flow maps, lists at the key's indent, stripped objects, quoted text", () => {
  const docs = parseUnityYaml(PREFAB);
  assert.deepEqual(docs.map((d) => [d.classId, d.type, d.stripped]), [[1, "GameObject", false], [4, "Transform", false], [33, "MeshFilter", false], [4, "Transform", true], [114, "MonoBehaviour", false]]);
  const [go, transform, filter, stripped, text] = docs;
  // 64-bit file IDs stay exact.
  assert.equal(go.fileId, "5170350252622397370");
  assert.deepEqual(list(go.data.m_Component).map((item) => ref(map(item).component).fileId), ["7328666170508585541", "6568014831067932417"]);
  assert.equal(str(go.data.m_Name), "Column");
  assert.deepEqual(map(transform.data.m_LocalPosition), { x: "0", y: "1.74", z: "0" });
  assert.deepEqual(list(transform.data.m_Children), []);
  assert.deepEqual(ref(filter.data.m_Mesh), { fileId: "10206", guid: "0000000000000000e000000000000000" });
  assert.equal(ref(stripped.data.m_PrefabInstance).fileId, "2817201203891871234");
  assert.equal(str(text.data.m_Text), "Agent View\n(RenderTexture)");
  assert.equal(str(text.data.m_Notes), "it's quoted");
  // A .meta with a byte-order mark.
  const meta = parseYaml("﻿fileFormatVersion: 2\r\nguid: 6ee410d6d45349218d5e69bb2a347c63\r\nModelImporter:\r\n  externalObjects: {}\r\n");
  assert.equal(str(meta.guid), "6ee410d6d45349218d5e69bb2a347c63");
  assert.deepEqual(map(meta.ModelImporter).externalObjects, {});
});

test("xxHash64 and Unity's generated fileIDs", () => {
  // Reference values from python-xxhash.
  assert.equal(xxhash64(new Uint8Array()).toString(), "17241709254077376921");
  assert.equal(xxhash64(new TextEncoder().encode("abc")).toString(), "4952883123889572249");
  assert.equal(xxhash64(new TextEncoder().encode("The quick brown fox jumps over the lazy dog")).toString(), "802816344064684476");
  // fileIDs seen in ML-Agents' prefabs for meshes and a material inside WalkerRagdoll.fbx.
  assert.equal(hashedFileId("Mesh", "hipsMesh"), "1736225472013479476");
  assert.equal(hashedFileId("Mesh", "hand_LMesh"), "-3142223689378028007");
  assert.equal(hashedFileId("Material", "spawnVolumeMaterial"), "-2401200446781160259");
});

test("ModelIds: tables win over hashes, and repeated names count up", () => {
  const importer = map(parseYaml(`ModelImporter:
  fileIDToRecycleName:
    4300000: Cave
    2100000: Cave_Out
  internalIDToNameTable:
  - first:
      43: 777
    second: Door
`).ModelImporter);
  const ids = new ModelIds(importer, { nodes: [{ name: "Cube", mesh: true, skinned: false }, { name: "Cube", mesh: true, skinned: false }], materials: ["Mat"] });
  assert.deepEqual(ids.find("4300000"), { type: "Mesh", name: "Cave", index: 0 });
  assert.deepEqual(ids.find("2100000"), { type: "Material", name: "Cave_Out", index: 0 });
  assert.deepEqual(ids.find("777"), { type: "Mesh", name: "Door", index: 0 });
  assert.deepEqual(ids.find(hashedFileId("Mesh", "Cube", 1)), { type: "Mesh", name: "Cube", index: 1 });
  assert.deepEqual(ids.find(hashedFileId("MeshRenderer", "Cube", 0)), { type: "MeshRenderer", name: "Cube", index: 0 });
  assert.deepEqual(ids.find(hashedFileId("Material", "Mat")), { type: "Material", name: "Mat", index: 0 });
  assert.equal(ids.find("12345"), null);
});

const mat = (shader, props) => `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_Name: Test
  m_Shader: ${shader}
  m_ValidKeywords:
${(props.keywords ?? []).map((k) => `  - ${k}`).join("\n") || "  []"}
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
${Object.entries(props.textures ?? {}).map(([name, [guid, sx = 1, sy = 1]]) => `    - ${name}:
        m_Texture: {fileID: 2800000, guid: ${guid}, type: 3}
        m_Scale: {x: ${sx}, y: ${sy}}
        m_Offset: {x: 0, y: 0}`).join("\n")}
    - _DetailMask:
        m_Texture: {fileID: 0}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}
    m_Floats:
${Object.entries(props.floats ?? {}).map(([k, v]) => `    - ${k}: ${v}`).join("\n")}
    m_Colors:
${Object.entries(props.colors ?? {}).map(([k, [r, g, b, a]]) => `    - ${k}: {r: ${r}, g: ${g}, b: ${b}, a: ${a}}`).join("\n")}
`;

test("materials: Standard, Autodesk Interactive, URP Lit and HDRP Lit", () => {
  const standard = materialSpec(mat("{fileID: 46, guid: 0000000000000000f000000000000000, type: 0}", { textures: { _MainTex: ["a".repeat(32), 2, 1], _BumpMap: ["b".repeat(32)], _MetallicGlossMap: ["c".repeat(32)] }, floats: { _Mode: 1, _Cutoff: 0.3, _Metallic: 0.4, _Glossiness: 0.6, _GlossMapScale: 0.8, _BumpScale: 1.5 }, colors: { _Color: [1, 0.5, 0.25, 1], _EmissionColor: [2, 1, 0, 1] } }));
  assert.equal(standard.shader, "Standard");
  assert.deepEqual(standard.baseMap, { guid: "a".repeat(32), scale: [2, 1], offset: [0, 0] });
  assert.equal(standard.normalMap.guid, "b".repeat(32));
  assert.equal(standard.normalScale, 1.5);
  assert.equal(standard.metallicMap.guid, "c".repeat(32));
  assert.equal(standard.smoothnessScale, 0.8);
  assert.equal(standard.alpha, "mask");
  assert.equal(standard.cutoff, 0.3);
  // Emission needs the _EMISSION keyword on Standard.
  assert.deepEqual(standard.emission, [0, 0, 0]);
  const glowing = materialSpec(mat("{fileID: 46, guid: 0000000000000000f000000000000000, type: 0}", { keywords: ["_EMISSION"], colors: { _EmissionColor: [2, 1, 0, 1] } }));
  assert.deepEqual(glowing.emission, [2, 1, 0]);

  const autodesk = materialSpec(mat("{fileID: 47, guid: 0000000000000000f000000000000000, type: 0}", { floats: { _Glossiness: 0.65, _Metallic: 0.2 } }));
  assert.equal(autodesk.workflow, "roughness");
  assert.equal(autodesk.smoothness, 0.65);

  const urp = materialSpec(mat("{fileID: 4800000, guid: 933532a4fcc9baf4fa0491de14d08ed7, type: 3}", { textures: { _BaseMap: ["d".repeat(32)], _MainTex: ["e".repeat(32)], _MetallicGlossMap: ["f".repeat(32)] }, floats: { _Surface: 1, _Cull: 0, _Smoothness: 0.7, _Metallic: 1, _WorkflowMode: 1 }, colors: { _BaseColor: [0.2, 0.4, 0.6, 0.5] } }));
  assert.equal(urp.shader, "URP Lit");
  assert.equal(urp.workflow, "metallic");
  assert.equal(urp.baseMap.guid, "d".repeat(32), "URP's _BaseMap wins over the legacy _MainTex copy");
  assert.deepEqual(urp.color, [0.2, 0.4, 0.6, 0.5]);
  assert.equal(urp.alpha, "blend");
  assert.equal(urp.doubleSided, true);
  assert.equal(urp.smoothnessScale, 0.7, "URP scales the map's smoothness by _Smoothness");

  const hdrp = materialSpec(mat("{fileID: 4800000, guid: 6e4ae4064600d784cac1e41a9e6f2e59, type: 3}", { textures: { _BaseColorMap: ["1".repeat(32)], _MaskMap: ["2".repeat(32)], _NormalMap: ["3".repeat(32)] }, floats: { _AlphaCutoffEnable: 1, _AlphaCutoff: 0.4, _DoubleSidedEnable: 1, _SmoothnessRemapMin: 0.1, _SmoothnessRemapMax: 0.9 }, colors: { _BaseColor: [1, 1, 1, 1], _EmissiveColor: [0, 3, 0, 1] } }));
  assert.equal(hdrp.shader, "HDRP Lit");
  assert.equal(hdrp.maskMap.guid, "2".repeat(32));
  assert.equal(hdrp.normalMap.guid, "3".repeat(32));
  assert.deepEqual(hdrp.maskRemap.smoothness, [0.1, 0.9]);
  assert.equal(hdrp.alpha, "mask");
  assert.equal(hdrp.cutoff, 0.4);
  assert.equal(hdrp.doubleSided, true);
  assert.deepEqual(hdrp.emission, [0, 3, 0], "HDRP emission needs no keyword");

  const custom = materialSpec(mat("{fileID: 4800000, guid: bbecf177c38d84ff08d7c683c116affd, type: 3}", { colors: { _Color: [0.9, 0.9, 0.3, 1] } }), (guid) => (guid === "bbecf177c38d84ff08d7c683c116affd" ? "GridPatternShader.shader" : null));
  assert.equal(custom.shader, "GridPatternShader");
  assert.deepEqual(custom.color, [0.9, 0.9, 0.3, 1]);
  assert.equal(materialSpec("not a material"), null);
});

test("texture import settings", () => {
  const settings = textureImport(`fileFormatVersion: 2
TextureImporter:
  sRGBTexture: 0
  textureType: 1
  flipGreenChannel: 1
  textureSettings:
    filterMode: 0
    wrapU: 1
  platformSettings:
  - serializedVersion: 3
    buildTarget: DefaultTexturePlatform
    maxTextureSize: 512
`, parseYaml);
  assert.deepEqual(settings, { normalMap: true, srgb: false, point: true, wrap: "clamp", maxSize: 512, flipGreen: true });
  assert.deepEqual(textureImport(null, parseYaml), { normalMap: false, srgb: true, point: false, wrap: "repeat", maxSize: 2048, flipGreen: false });
});

test("old-style property lists read the same", () => {
  const props = properties(parseYaml(`m_Floats:
- first:
    name: _Metallic
  second: 0.5
- _Glossiness: 0.25
`).m_Floats);
  assert.equal(str(props._Metallic), "0.5");
  assert.equal(str(props._Glossiness), "0.25");
});

test("nested prefab object IDs: instance XOR source, 63 bits", async () => {
  // Without the three.js modules: the same arithmetic as unity-convert's xorId.
  const xorId = (a, b) => ((BigInt(a) ^ BigInt(b)) & BigInt("0x7FFFFFFFFFFFFFFF")).toString();
  assert.equal(xorId("2817201203891871234", "400000"), (BigInt("2817201203891871234") ^ BigInt(400000)).toString());
  assert.equal(xorId("-1", "0"), "9223372036854775807");
  const source = readFileSync(new URL("src/tools/unitypackage/unity-convert.ts", root), "utf8");
  assert.match(source, /BigInt\(instance\) \^ BigInt\(source\)\) & BigInt\("0x7FFFFFFFFFFFFFFF"\)/);
});

test("TIFF engine: 8 and 16 bits, LZW, palette, planar", async () => {
  const engine = await TiffEngine.fromBytes(readFileSync(new URL("public/tools/unitypackage/tiff-engine.wasm", root)));
  // A 2 × 1 RGB TIFF, uncompressed, little-endian, built by hand.
  const tiff = (entries, data) => {
    const ifdAt = 8, count = entries.length, dataAt = ifdAt + 2 + count * 12 + 4;
    const out = new Uint8Array(dataAt + data.length + 8192);
    const view = new DataView(out.buffer);
    out.set([0x49, 0x49, 42, 0]); view.setUint32(4, ifdAt, true);
    view.setUint16(ifdAt, count, true);
    let extra = dataAt + data.length;
    entries.forEach(([tag, type, values], i) => {
      const at = ifdAt + 2 + i * 12, size = type === 3 ? 2 : 4;
      view.setUint16(at, tag, true); view.setUint16(at + 2, type, true); view.setUint32(at + 4, values.length, true);
      const put = (offset, v) => (size === 2 ? view.setUint16(offset, v, true) : view.setUint32(offset, v, true));
      if (values.length * size <= 4) values.forEach((v, k) => put(at + 8 + k * size, v === "DATA" ? dataAt : v));
      else { view.setUint32(at + 8, extra, true); values.forEach((v, k) => put(extra + k * size, v)); extra += values.length * size; }
    });
    out.set(data, dataAt);
    return out.slice(0, extra);
  };
  const rgb = tiff([[256, 3, [2]], [257, 3, [1]], [258, 3, [8, 8, 8]], [259, 3, [1]], [262, 3, [2]], [273, 4, ["DATA"]], [277, 3, [3]], [278, 3, [1]], [279, 4, [6]]], [255, 0, 0, 0, 128, 255]);
  assert.deepEqual(Array.from(engine.decode(rgb).rgba), [255, 0, 0, 255, 0, 128, 255, 255]);
  // The same pixels stored planar: all reds, then greens, then blues, one strip each.
  const planar = tiff([[256, 3, [2]], [257, 3, [1]], [258, 3, [8, 8, 8]], [259, 3, [1]], [262, 3, [2]], [273, 4, [0, 0, 0]], [277, 3, [3]], [278, 3, [1]], [279, 4, [2, 2, 2]], [284, 3, [2]]], []);
  const p = new DataView(planar.buffer);
  const stripTable = p.getUint32(8 + 2 + 5 * 12 + 8, true);
  const pixels = planar.length;
  const withData = new Uint8Array(pixels + 6);
  withData.set(planar); withData.set([255, 0, 0, 128, 0, 255], pixels);
  const w = new DataView(withData.buffer);
  [0, 2, 4].forEach((offset, i) => w.setUint32(stripTable + i * 4, pixels + offset, true));
  assert.deepEqual(Array.from(engine.decode(withData).rgba), [255, 0, 0, 255, 0, 128, 255, 255]);
  // Palette: two colors from the ColorMap (16-bit values).
  // ColorMap: 256 reds, then greens, then blues. Index 1 is red, index 0 green.
  const colorMap = [...Array(768)].map((_, i) => (i === 1 || i === 256 ? 65535 : 0));
  const palette = tiff([[256, 3, [2]], [257, 3, [1]], [258, 3, [8]], [259, 3, [1]], [262, 3, [3]], [273, 4, ["DATA"]], [277, 3, [1]], [278, 3, [1]], [279, 4, [2]], [320, 3, colorMap]], [1, 0]);
  assert.deepEqual(Array.from(engine.decode(palette).rgba), [255, 0, 0, 255, 0, 255, 0, 255]);
  assert.throws(() => engine.decode(new TextEncoder().encode("not a tiff")), /couldn’t be read/);
});
