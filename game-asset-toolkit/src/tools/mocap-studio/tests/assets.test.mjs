import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { MODELS, Meter, RUNTIME_VERSION } from "../assets.ts";

const root = new URL("../../../../", import.meta.url);

test("model files are the ones their names promise", () => {
  // They are cached for a year under these names, so changed bytes need a changed name.
  for (const [key, { url, bytes }] of Object.entries(MODELS)) {
    const file = readFileSync(new URL(`public${url}`, root));
    assert.equal(file.length, bytes, key);
    assert.ok(url.includes(`.${createHash("sha256").update(file).digest("hex").slice(0, 8)}.`), `${key} is named after its content`);
  }
  assert.equal(readdirSync(new URL("public/tools/mocap-studio/models/", root)).length, Object.keys(MODELS).length, "no leftover models");
});

test("the MediaPipe runtime matches package.json", () => {
  const { dependencies } = JSON.parse(readFileSync(new URL("package.json", root)));
  assert.equal(dependencies["@mediapipe/tasks-vision"], RUNTIME_VERSION);
  const size = readFileSync(new URL("node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm", root)).length;
  assert.match(readFileSync(new URL("src/tools/mocap-studio/assets.ts", root), "utf8"), new RegExp(`WASM_BYTES = ${size};`));
});

test("the flagship's headers and link rule go together", () => {
  // Without a full page load the policy that blocks MediaPipe's metrics never arrives.
  assert.match(readFileSync(new URL("src/lib/tools.ts", root), "utf8"), /id: "mocap-studio"[\s\S]{0,900}ownDocument: true/);
  assert.match(readFileSync(new URL("src/lib/routes.ts", root), "utf8"), /MOCAP_ROUTE = "\/mocap-studio"/);
});

test("download progress adds files up", () => {
  const seen = [];
  const meter = new Meter((a, b) => seen.push([a, b]));
  meter.track("a", 0, 10); meter.track("b", 0, 30); meter.track("a", 10, 10); meter.track("b", 45, 30);
  assert.deepEqual(seen, [[0, 10], [0, 40], [10, 40], [40, 40]]);
});
