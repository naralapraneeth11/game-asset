// Copies MediaPipe's runtime from node_modules into public/, so the studio never loads code from a CDN.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const app = resolve(directory, "../../../..");
const root = join(app, "node_modules/@mediapipe/tasks-vision");
if (!existsSync(root)) throw new Error("Missing @mediapipe/tasks-vision. Run npm install from game-asset-toolkit.");
const pinned = /RUNTIME_VERSION = '([^']+)'/.exec(readFileSync(resolve(directory, "../assets.ts"), "utf8"))[1];
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (version !== pinned) throw new Error(`@mediapipe/tasks-vision must be ${pinned}, but ${version} is installed. Update RUNTIME_VERSION and WASM_BYTES in src/tools/mocap-studio/assets.ts together with package.json.`);
const vendor = join(app, "public/tools/mocap-studio/vendor"), destination = join(vendor, version);
mkdirSync(destination, { recursive: true });
for (const old of readdirSync(vendor)) if (old !== version) rmSync(join(vendor, old), { recursive: true });
for (const [from, to] of [["wasm/vision_wasm_internal.js"], ["wasm/vision_wasm_internal.wasm"], ["LICENSE", "LICENSE.txt"], ["NOTICE", "NOTICE.txt"]]) {
  const source = join(root, from), target = join(destination, to ?? from.split("/").pop());
  if (!existsSync(target) || statSync(target).size !== statSync(source).size) copyFileSync(source, target);
}
console.log(`Prepared the MediaPipe ${version} runtime for Mocap Studio.`);
