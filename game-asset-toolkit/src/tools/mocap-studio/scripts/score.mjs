// npm run score:mocap-real - accuracy on what the real tracker reports, against known joint positions.
import { readFileSync } from "node:fs";
import { Engine } from "../engine.ts";
import { CAMERA, clip, score } from "../tests/clips.mjs";

const engine = await Engine.from(await WebAssembly.compile(readFileSync(new URL("../../../../public/tools/mocap-studio/engine.wasm", import.meta.url))));
console.table([clip("dance", 1.68), clip("walk", 1.8)].map((c) => {
  const s = score(engine, c);
  return { clip: c.name, "tracker cm": +s.cm.tracker.toFixed(1), "solved cm": +s.cm.solved.toFixed(1), "T-pose cm": +s.cm.tpose.toFixed(1), "shake m/s²": +s.shake.toFixed(1), "true shake": +s.shakeReal.toFixed(1), "camera tilt": `${s.tilt.toFixed(1)}° (is ${CAMERA.tilt}°)`, "camera height": `${s.camHeight.toFixed(2)} m (is ${CAMERA.height.toFixed(2)})` };
}));
