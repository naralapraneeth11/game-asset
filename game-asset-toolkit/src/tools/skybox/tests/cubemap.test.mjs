import { test } from "node:test";
import assert from "node:assert/strict";
import { FACES, LAYOUTS, detectLayout, directionFace, encodeHdr, faceDirection, faceFromName, facesToFaces, facesToPanorama, joinFaces, panoramaDirection, panoramaToFaces, panoramaUv, parseHdr, resample, rotateFace, splitFaces, toneMap } from "../cubemap.ts";

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);

/** A panorama whose colour encodes direction, so any mix-up shows: R = x, G = y, B = z (0–255). */
function directionPanorama(width) {
  const height = width / 2, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [dx, dy, dz] = panoramaDirection((x + 0.5) / width, (y + 0.5) / height);
    const at = (y * width + x) * 4;
    data[at] = Math.round((dx * 0.5 + 0.5) * 255); data[at + 1] = Math.round((dy * 0.5 + 0.5) * 255); data[at + 2] = Math.round((dz * 0.5 + 0.5) * 255); data[at + 3] = 255;
  }
  return { width, height, data };
}

test("face directions and their inverse agree on every face", () => {
  for (const face of FACES) for (const [a, b] of [[0, 0], [0.5, -0.25], [-0.9, 0.9], [0.3, 0.7]]) {
    const hit = directionFace(...faceDirection(face, a, b));
    assert.equal(hit.face, face);
    near(hit.a, a, 1e-12, `${face} a`); near(hit.b, b, 1e-12, `${face} b`);
  }
});

test("faces follow the standard orientation: +X is right of +Z, +Y is up, image tops point up", () => {
  assert.deepEqual(faceDirection("pz", 0, 0), [0, -0, 1]);
  assert.deepEqual(faceDirection("pz", 1, 0), [1, -0, 1], "right edge of +Z leans toward +X");
  assert.deepEqual(faceDirection("pz", 0, -1), [0, 1, 1], "top edge of +Z leans up");
  assert.deepEqual(faceDirection("px", 1, 0), [1, -0, -1], "right edge of +X leans toward −Z (turning right from +X)");
  assert.deepEqual(faceDirection("py", 0, 1), [0, 1, 1], "bottom edge of +Y meets the top of +Z");
  assert.deepEqual(faceDirection("ny", 0, -1), [0, -1, 1], "top edge of −Y meets the bottom of +Z");
});

test("the panorama's centre looks along +Z, its right quarter along +X, and yaw turns it", () => {
  const close = (a, b) => a.every((value, i) => Math.abs(value - b[i]) < 1e-9);
  assert.ok(close(panoramaDirection(0.5, 0.5), [0, 0, 1]));
  assert.ok(close(panoramaDirection(0.75, 0.5), [1, 0, 0]));
  assert.ok(close(panoramaDirection(0.5, 0), [0, 1, 0]));
  for (const [u, v] of [[0.1, 0.3], [0.62, 0.81], [0.99, 0.5]]) {
    const [ru, rv] = panoramaUv(...panoramaDirection(u, v, 30), 30);
    near(ru, u, 1e-9, "u"); near(rv, v, 1e-9, "v");
  }
  const [turned] = panoramaUv(0, 0, 1, 90);
  near(turned, 0.75, 1e-9, "yaw 90° moves forward to the right quarter");
});

test("panorama to faces puts each direction on its face, and back again", () => {
  const panorama = directionPanorama(256);
  const faces = panoramaToFaces(panorama, 32);
  for (const face of FACES) {
    const centre = faces[face].data.subarray((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 3);
    const [dx, dy, dz] = faceDirection(face, 1 / 32, 1 / 32);
    const length = Math.hypot(dx, dy, dz);
    near(centre[0], (dx / length * 0.5 + 0.5) * 255, 6, `${face} R`); near(centre[1], (dy / length * 0.5 + 0.5) * 255, 6, `${face} G`); near(centre[2], (dz / length * 0.5 + 0.5) * 255, 6, `${face} B`);
  }
  const back = facesToPanorama(faces, 256);
  let worst = 0;
  for (let y = 8; y < 120; y++) for (let x = 0; x < 256; x++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(back.data[(y * 256 + x) * 4 + c] - panorama.data[(y * 256 + x) * 4 + c]));
  assert.ok(worst < 14, `round trip stays close (worst ${worst})`);
});

test("layouts join and split back to the same faces, and shapes are recognised", () => {
  const faces = Object.fromEntries(FACES.map((face, i) => [face, { width: 4, height: 4, data: Uint8ClampedArray.from({ length: 64 }, (_, k) => (i * 40 + k) % 256) }]));
  for (const layout of Object.keys(LAYOUTS)) {
    const joined = joinFaces(faces, layout);
    assert.equal(joined.width, LAYOUTS[layout].columns * 4);
    assert.equal(detectLayout(joined.width, joined.height), layout);
    const split = splitFaces(joined, layout);
    for (const face of FACES) assert.deepEqual(split[face].data, faces[face].data, `${layout} ${face}`);
  }
  // The vertical cross keeps −Z turned 180°, as crosses are drawn.
  const joined = joinFaces(faces, "cross-v");
  assert.equal(joined.data[((12 + 3) * 12 + 4 + 3) * 4], faces.nz.data[0]);
  assert.equal(detectLayout(2048, 1024), "panorama");
  assert.equal(detectLayout(1000, 700), null);
});

test("face names are recognised in the common schemes", () => {
  const cases = { "sky_px.png": "px", "negx.jpg": "nx", "Skybox_Top.png": "py", "bottom.jpg": "ny", "space_ft.tga": "pz", "night-back.png": "nz", "posy.hdr": "py", "cubemap_nz.webp": "nz", "sky+x.png": "px", "sky-y.png": "ny", "photo.jpg": null };
  for (const [name, face] of Object.entries(cases)) assert.equal(faceFromName(name), face, name);
});

test("Radiance HDR round-trips within RGBE precision, run-length encoded", () => {
  const width = 40, height = 3, data = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = i < 20 ? 1.5 : 0.001 * i; data[i * 4 + 1] = 40 + i; data[i * 4 + 2] = 0; data[i * 4 + 3] = 1; }
  const bytes = encodeHdr({ width, height, data });
  assert.match(new TextDecoder().decode(bytes.subarray(0, 60)), /^#\?RADIANCE\n/);
  const back = parseHdr(bytes);
  assert.equal(back.width, width); assert.equal(back.height, height);
  for (let i = 0; i < width * height; i++) {
    const max = Math.max(data[i * 4], data[i * 4 + 1]);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(back.data[i * 4 + c] - data[i * 4 + c]) <= max / 128 + 1e-6, `pixel ${i} channel ${c}`);
  }
  assert.ok(bytes.length < 40 + width * height * 4, "repeated values are compressed");
  assert.throws(() => parseHdr(new TextEncoder().encode("P6\n")), /isn't a Radiance HDR/);
});

test("tone mapping keeps order, rolls off highlights and passes 8-bit images through", () => {
  const hdr = { width: 4, height: 1, data: Float32Array.of(0, 0, 0, 1, 0.18, 0.18, 0.18, 1, 1, 1, 1, 1, 20, 20, 20, 1) };
  const out = toneMap(hdr, 0);
  assert.ok(out.data[0] === 0 && out.data[0] < out.data[4] && out.data[4] < out.data[8] && out.data[8] < out.data[12]);
  assert.ok(out.data[12] <= 255 && out.data[12] > 240);
  assert.ok(toneMap(hdr, 1).data[4] > out.data[4], "more exposure is brighter");
  const ldr = { width: 1, height: 1, data: Uint8ClampedArray.of(1, 2, 3, 255) };
  assert.equal(toneMap(ldr, 0), ldr);
});

test("turning faces matches turning the panorama, and quarter turns are exact", () => {
  const panorama = directionPanorama(512);
  const faces = panoramaToFaces(panorama, 64);
  for (const yaw of [90, 37]) {
    const direct = panoramaToFaces(panorama, 64, yaw), turned = facesToFaces(faces, 64, yaw);
    let worst = 0;
    for (const face of FACES) for (let i = 0; i < direct[face].data.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(direct[face].data[i] - turned[face].data[i]));
    assert.ok(worst < 12, `yaw ${yaw}: worst ${worst}`);
  }
  // A quarter turn only moves the side faces round: the output looking along −X (longitude −90°) shows what
  // was straight ahead (+Z, longitude 0), pixel for pixel.
  const quarter = facesToFaces(faces, 64, 90);
  assert.deepEqual(quarter.nx.data, faces.pz.data);
  assert.deepEqual(quarter.pz.data, faces.px.data);
  const four = facesToFaces(facesToFaces(facesToFaces(facesToFaces(faces, 64, 90), 64, 90), 64, 90), 64, 90);
  for (const face of FACES) assert.deepEqual(four[face].data, faces[face].data, `four quarter turns give ${face} back exactly`);
});

test("rotateFace turns clockwise and four turns are the identity; resample keeps a flat image flat", () => {
  const face = { width: 2, height: 2, data: Uint8ClampedArray.of(1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0) };
  assert.deepEqual([...rotateFace(face, 1).data].filter((_, i) => i % 4 === 0), [3, 1, 4, 2]);
  assert.deepEqual(rotateFace(rotateFace(face, 2), 2).data, face.data);
  const flat = { width: 64, height: 32, data: new Float32Array(64 * 32 * 4).fill(0.5) };
  assert.ok(resample(flat, 16, 8).data.every((value) => Math.abs(value - 0.5) < 1e-6));
});
