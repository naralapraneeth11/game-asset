// Copies the Draco mesh decoder and the Basis Universal (KTX2) transcoder that
// ship with three.js into public/, so compressed GLB files and KTX2 textures
// can be previewed without fetching code from a CDN.
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const app = resolve(directory, "../../../..");
const require = createRequire(join(app, "package.json"));
const pinned = "0.187.0";
let root;
try { root = dirname(require.resolve("three")); }
catch { throw new Error("Missing three. Run npm install from game-asset-toolkit."); }
// three's exports hide package.json, so walk up from its entry point.
while (root !== dirname(root) && !(existsSync(join(root, "package.json")) && JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name === "three")) root = dirname(root);
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (version !== pinned) throw new Error(`three must be ${pinned}, but ${version} is installed. Install the pinned package.json dependencies.`);
const source = join(root, "examples/jsm/libs/draco/gltf");
const destination = join(app, "public/tools/3d-converter/draco");
mkdirSync(destination, { recursive: true });
for (const file of ["draco_wasm_wrapper.js", "draco_decoder.wasm"]) {
  if (!existsSync(join(source, file))) throw new Error(`three ${version} no longer ships ${file}. Update src/tools/3d-converter/scripts/prepare.mjs.`);
  copyFileSync(join(source, file), join(destination, file));
}
copyFileSync(join(root, "examples/jsm/libs/draco/README.md"), join(destination, "README.md"));
const basisSource = join(root, "examples/jsm/libs/basis");
const basisDestination = join(app, "public/tools/3d-converter/basis");
mkdirSync(basisDestination, { recursive: true });
for (const file of ["basis_transcoder.js", "basis_transcoder.wasm", "README.md"]) {
  if (!existsSync(join(basisSource, file))) throw new Error(`three ${version} no longer ships basis/${file}. Update src/tools/3d-converter/scripts/prepare.mjs.`);
  copyFileSync(join(basisSource, file), join(basisDestination, file));
}
console.log("Prepared the Draco decoder and the Basis transcoder for the 3D tools.");
