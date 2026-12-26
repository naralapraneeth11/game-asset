# Mocap Studio

Webcam or video to 3D animation, entirely in the browser. This is the site's flagship tool: it has its
own button in the top bar, a band on the home page and the top spot on the Game Dev hub.

`/mocap-studio`. What's missing and what comes next is in [ROADMAP.md](ROADMAP.md).

## How it fits together

    camera or video -> tracker.ts (MediaPipe)          -> 328 numbers per picture
                    -> rust/mocap-engine (WebAssembly)  -> 52-joint skeleton
                    -> stage.ts, retarget.ts (three.js) -> export.ts: FBX, GLB, BVH, face CSV

| File | What it does |
| --- | --- |
| `MocapStudio.tsx` | The markup. Renders once; `studio.ts` drives it |
| `studio.ts` | Camera, calibration, recording, timeline, takes. `mountStudio(root)` returns its clean-up |
| `tracker.ts` | The only file that knows about the AI model. Replace it to upgrade tracking |
| `assets.ts` | Every file that gets downloaded, with sizes for the progress figure |
| `engine.ts`, `solve.worker.ts` | Typed wrapper around the engine; the after-Stop pass off the main thread |
| `stage.ts`, `retarget.ts` | The 3D view; a user's own character |
| `store.ts` | Takes in IndexedDB. Raw tracking is always kept, so old takes improve with the engine |
| `rust/mocap-engine/src/solver.rs` | Fits a fixed-length skeleton to the evidence: 2D, 3D direction, planted feet, floor, joint limits |
| `rust/mocap-engine/src/session.rs` | T-pose calibration, live pass, after-Stop pass |
| `rust/mocap-engine/src/export.rs` | FBX and BVH writers, mannequin |

## Work on it

    npm run dev                 # http://localhost:3000/mocap-studio
    npm run score:mocap-real    # accuracy on what the real tracker reports, against known joints
    npm run score:mocap         # accuracy against simulated motion (needs Rust)
    npm run build:mocap-rust    # rebuild engine.wasm after changing the engine (needs Rust)

Run `score:mocap-real` before and after any change to tracking or solving. The simulated scoreboard is
kinder than reality (about 4 cm there, 13 to 14 cm on real tracker output), so trust the real one.

- `?cpu` tracks on the CPU. `?debug` exposes the state as `window.__ms`, which the browser tests use.
- The code keeps the shape of the standalone app it came from (`main.ts` became `studio.ts`), so
  changes made there can still be merged by diff.

## Privacy, and why links to this page are special

MediaPipe sends usage metrics to `odml.pa.googleapis.com` and has no switch for it. The page's
Content-Security-Policy (`config/next.ts`) refuses every connection to another server, which blocks
that. The policy arrives with the document, so the page must be opened with a full page load:

- the tool is marked `ownDocument` in `src/lib/tools.ts`, and `ToolLink` then uses a plain link;
- if something still navigates here on the client, `MocapStudio.tsx` reloads the page before any
  tracking code runs.

The policy stays while someone clicks on to another tool without a reload. Nothing else on the site
needs another server, except SVG files that link to external images.

## Files served from `public/tools/mocap-studio`

- `models/`: Google's own MediaPipe model files, unchanged (Apache-2.0), named by content hash and
  cached for a year. A new model needs a new name; `tests/assets.test.mjs` checks.
- `vendor/<version>/`: MediaPipe's runtime, copied from node_modules by `scripts/prepare.mjs`. Not in git.
- `engine.wasm`: the engine. Revalidated on every visit, so a rebuild is picked up at once.

First visit: about 31 MB for live capture, 31 MB more for the most accurate model.

## Changes from the standalone app

**Needed to run on a site**
- Mounts and unmounts cleanly: camera, workers, render loop and listeners stop when you leave.
- Google's original model files instead of the repackaged ones. Same results, without the
  "unaligned buffer" warnings. The face model is hosted here too, so no request goes to Google.
- Download progress, a Stop button and time left for long jobs, full screen, the site's themes.

**Fixes**
- Video tracking gave the model wall-clock time, so smoothing depended on the speed of the computer.
  It now gets the video's own time.
- A failed solve left "Solving…" up for ever; it now says so, and keeps the recording.
- Failed or stopped video jobs release the tracker and the video.
- An unplugged camera ends the take and keeps it. So does hiding the tab, because browsers stop
  delivering pictures to hidden tabs.
- Space presses a button reached with the keyboard, and still plays, pauses or stops otherwise.
- "Saved" now means the database has committed. The browser is asked not to evict takes, and leaving
  with an unsaved take asks first.
- Saved takes carry a format number, for the day the tracker's layout changes.

The engine is unchanged. The included `engine.wasm` gives the same output, number for number, as a
fresh build of `rust/mocap-engine`.

## Checks

- **Node:** 11 tests on the real engine and assets, including accuracy ceilings on two performances with
  known joints (`tests/clips.mjs`).
- **Same as the original:** the same video through both apps gives the same tracking (mean
  difference 0.0002) and the same score.
- **Browser, production build:** a virtual webcam shows a 3D performer. The suite runs the T-pose
  guide, countdown, recording, automatic stop, solve, scrub, bridge, undo, re-track, character,
  every export, reload and delete, and checks that no request leaves the machine. A second suite
  covers placement, the policy, keyboard, broken files, stopping jobs and an unplugged camera.
- **Exports:** FBX, GLB and BVH open in Blender 4.2 with joints within 0.03 mm of the take. A
  character's FBX and GLB agree. All import in Godot 4.4.
- **Not tested yet:** a real person and webcam, a real graphics card, Unity, Unreal, Safari, Firefox.
