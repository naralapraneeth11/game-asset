# Mocap Studio: architecture review and roadmap

Written when the tool joined the site, at the end of its first phase. It records what is solid, what is
missing, how we know, and the order I'd fix it in.

## Where it stands

A working product: guided calibration, live preview, recording, a second pass with the whole take in
view, a repair timeline, your own character, and exports that open correctly in Blender and Godot.

### Measured

| | Today | Notes |
| --- | --- | --- |
| Joint error, dance | **14.1 cm** | The tracker's own 3D is 13.2 cm off before the engine starts |
| Joint error, walk | **13.2 cm** | Tracker: 13.8 cm |
| Joint error, T-pose | 8.7–10.2 cm | Should be the easiest case: this is calibration bias |
| Camera tilt | 2.6° and 4.3° too steep | Camera height comes out 20 cm too high as a result |
| Shake | 1.9× the real motion's | After both passes |
| Simulated scoreboard | 3.5–4.0 cm | Same engine, kinder input |
| Exports in Blender | ≤ 0.03 mm | FBX, GLB, BVH |
| Solving a 6 s take | 0.2–0.7 s | Tracking it takes far longer |

Joint error is the mean distance between solved and true joints with the hips lined up
(`npm run score:mocap-real`). The performers are game characters with slim limbs and big hair, so a real
person will probably score better. The comparison between tracker and engine is what matters.

**The headline:** the tracker is the ceiling. On real input the engine makes motion steadier, keeps bones
rigid and feet planted, but can't recover depth the tracker got wrong. Better solving alone won't get
us to professional quality; better evidence will.

## What's well built

- **One seam for the AI model.** `tracker.ts` turns any model into 328 numbers. Swapping it touches
  nothing downstream.
- **Raw evidence is kept, never the result.** Every old take improves when the engine does.
- **Two passes.** Causal and quick while live; the whole take, forwards and backwards, after Stop.
- **A real solver.** Fixed bone lengths, joint limits, floor, planted feet and image evidence in one fit,
  with a check for the mirrored-limb mistake single cameras make.
- **No dependencies in the engine**, and a scoreboard from day one.
- **Local by design.**

## Gaps

**P1** stands between this and a tool people rely on. **P2** makes it professional. **P3** can wait.

### Accuracy

| | Gap | Evidence | Direction |
| --- | --- | --- | --- |
| P1 | Never scored on a real person | Only simulations and two rendered characters | Record 5 clips (below) and score by eye and by foot slide; keep them as fixtures |
| P1 | Calibration trusts the tracker's legs as a plumb line, and the tracker leans them | Tilt 2.6–4.3° off, height 20 cm off, T-pose 9–10 cm off | Solve tilt, height and distance from the picture: known height, and head, hip and foot rays |
| P1 | Tracker depth | In the dance the left hand averages 31 cm too far from the camera, and the tracker already put it there | Evaluate newer body models through ONNX Runtime on WebGPU. Licence first: many body models forbid commercial use |
| P2 | Lens angle is a 66° guess | Wrong angle means wrong distance and scale | Ask for the camera model, or measure it during the T-pose |
| P2 | Frame-by-frame solve with smoothing after | 1.9× shake | Solve windows of frames together, with speed and contact as part of the fit |
| P2 | Contacts are feet on one flat floor | No jumps, stairs, chairs, hands or knees | Contacts per limb, with a height; let the user mark them |
| P3 | One camera | Depth and hidden limbs | A phone as a second camera |
| P3 | One person | With two in view it picks one | Choose the person, then track more |

### Speed

| | Gap | Direction |
| --- | --- | --- |
| P1 | Tracking runs on the main thread, so slow models freeze the page | Move `tracker.ts` into a worker, fed with VideoFrames |
| P1 | Video files are seeked picture by picture and resampled to 30 fps | Decode in order with WebCodecs. Mediabunny is already in this repo for the video tools. Faster, and it keeps the video's own frame rate |
| P2 | Unknown speed on real graphics cards | Measure on three machines; pick Fast or Accurate automatically |

### Editing

| | Gap | Direction |
| --- | --- | --- |
| P1 | Bridge is the only repair, with undo but no redo | Undo and redo for everything; nudge a joint over a range; pin a foot or hand |
| P1 | No loops | Find the best loop points and blend them. Games need this more than anything else here |
| P1 | Trimming and marking need a mouse and Shift | Handles for touch; full keyboard control; the timeline as a proper slider for screen readers |
| P2 | One clip at a time | Split a take, name parts, export them together |
| P2 | Ends at export | Send a take straight to the Animation Combiner and Retargeter |

### Characters and files

| | Gap | Direction |
| --- | --- | --- |
| P1 | Unity and Unreal untested | Import checks in both, then a preset for each |
| P1 | Bones match by name only; an unusual rig is refused | A mapping screen: pick the missing bones, remember the choice |
| P2 | A character's FBX has no mesh, which surprises people | Say so at the button; then write skinned FBX |
| P2 | A VRM exports as plain GLB, losing its avatar data | Keep the VRM extension; add VRMA |
| P2 | Face is a CSV, or morphs named exactly like ARKit's | Map to VRM expressions; blendshapes in FBX |
| P3 | Root motion is on or off | Per axis, and turn-in-place |

### Reliability

| | Gap | Direction |
| --- | --- | --- |
| P1 | Takes live in one browser only | Save and open a project file with the raw tracking, edits and video |
| P1 | `studio.ts` is one 500-line controller whose states are spread over several variables | Split into camera, recorder, timeline and library around one explicit state machine, each with tests |
| P1 | Safari and Firefox untested | Test, then support or say no clearly |
| P2 | Recorded video uses up to 90 MB a minute | Show space used; offer to keep motion only |
| P2 | The engine has no version check | `abi_version`, like the site's other engines |
| P2 | Hosting: 31 to 62 MB per new visitor | Watch bandwidth. If it grows, serve `models/` from storage without egress fees, and add that host to the policy |

## The order

1. **Trust the numbers.** Real clips, real graphics cards, Unity and Unreal, Safari and Firefox. Split
   `studio.ts` while it's small. *Done when* every gap above has a number instead of a guess.
2. **Fix calibration, move tracking off the main thread, decode video properly.** *Done when* tilt is
   within 1°, the T-pose is under 5 cm, and the page never freezes.
3. **A better tracker** behind the same seam. *Done when* both benchmark clips are under 8 cm, live runs
   at 30 fps on an ordinary laptop with a graphics card, and the licence allows a public site.
4. **Edit like an animator.** Loops, undo and redo, joint nudges, project files, touch and keyboard.
   *Done when* a take goes from webcam to a looping walk in a game without opening Blender.
5. **Any character, any engine.** Mapping screen, engine presets, skinned FBX, VRM.
6. **Bigger stages.** Two cameras, several people, contacts beyond the floor.

## Decisions for the owner

1. **Footage.** Five clips of 10 to 20 seconds, starting with a T-pose: walk, turn around, sit and stand,
   fast arms, hands near the face. Phase 1 starts with these.
2. **First engine to perfect:** Unity, Unreal or Godot?
3. **Who comes first:** game developers (loops, root motion, engines) or VTubers (face, VRM, live)?
4. **Hosting plan,** which decides when the models need to move.
