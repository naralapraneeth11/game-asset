"use client";

import { memo, useEffect, useRef } from "react";
import styles from "./MocapStudio.module.css";

/**
 * The studio's markup. `studio.ts` drives it directly (camera frames arrive 30 to 60 times a
 * second), so this component renders once and never again. Ids carry an `ms-` prefix because the
 * page around it has ids of its own.
 */
export default memo(function MocapStudio() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The policy that blocks MediaPipe's metrics comes with this page's own document. If a client-side
    // navigation brought us here instead, load the page properly before any tracking code runs.
    const loaded = performance.getEntriesByType("navigation")[0]?.name;
    if (loaded && new URL(loaded).pathname !== window.location.pathname) { window.location.reload(); return; }
    let stop: (() => void) | undefined, gone = false;
    import("./studio")
      .then(({ mountStudio }) => { if (!gone && root.current) stop = mountStudio(root.current); })
      .catch((error) => { console.error(error); const line = root.current?.querySelector("#ms-status"); if (line) line.textContent = "The studio could not load. Reload the page."; });
    return () => { gone = true; stop?.(); };
  }, []);

  return (
    <div ref={root} className={styles.studio} role="group" aria-label="Mocap Studio">
      <div className={styles.top}>
        <span id="ms-status" className={styles.status} role="status">Loading…</span>
        <button id="ms-stopJob" type="button" hidden>Stop</button>
        <label>Your height <input id="ms-height" size={6} autoComplete="off" placeholder="178 or 5'10" /></label>
        <label>Tracking <select id="ms-quality" defaultValue="full"><option value="full">Fast</option><option value="heavy">Accurate</option></select></label>
        <label><input type="checkbox" id="ms-hands" defaultChecked /> Hands</label>
        <label><input type="checkbox" id="ms-face" /> Face <em>beta</em></label>
        <details id="ms-more" className={styles.more}>
          <summary>More</summary>
          <div>
            <label>Camera <select id="ms-cam" /></label>
            <label>Camera view angle <input id="ms-fov" type="number" min={40} max={120} /></label>
            <label>Countdown <select id="ms-count" defaultValue="3"><option>3</option><option>5</option><option>10</option></select></label>
            <label>Stop after <select id="ms-maxlen" defaultValue="0"><option value="0">I stop it</option><option value="5">5 s</option><option value="10">10 s</option><option value="30">30 s</option><option value="60">60 s</option></select></label>
            <label><input type="checkbox" id="ms-tstop" defaultChecked /> Hold a T-pose to stop</label>
            <label><input type="checkbox" id="ms-mirror" defaultChecked /> Mirror the live view</label>
            <button id="ms-handscan" type="button">Measure my fingers (close-up)</button>
          </div>
        </details>
        <button id="ms-full" type="button">Full screen</button>
      </div>

      <div className={styles.views}>
        <section className={styles.camera} aria-label="Camera">
          <video id="ms-video" playsInline muted />
          <canvas id="ms-overlay" />
          <div id="ms-guide" className={styles.guide} hidden><p id="ms-guideMsg" /><ul id="ms-checks" /><div id="ms-ring" className={styles.ring}><i /></div></div>
          <div id="ms-big" className={styles.big} hidden />
          <div id="ms-hint" className={styles.hint} hidden />
          <div id="ms-welcome" className={styles.welcome}>
            <h2>Turn on your camera</h2>
            <p>Stand 8 to 9 feet back so your whole body fits. Video stays on this device.</p>
            <button id="ms-startCam" type="button" className="go">Turn on camera</button>
            <button type="button" data-open-video>Use a video file</button>
          </div>
        </section>
        <section className={styles.stage} aria-label="3D view">
          <div id="ms-stage" className={styles.canvas} />
          <div className={styles.float}><button type="button" data-look="front">Front</button><button type="button" data-look="side">Side</button><button type="button" data-look="top">Top</button><button type="button" data-look="three">3/4</button></div>
          <div className={`${styles.float} ${styles.right}`}>
            <select id="ms-view" aria-label="Show" defaultValue="mannequin"><option value="mannequin">Mannequin</option><option value="skeleton">Skeleton</option><option value="character" disabled>My character</option></select>
            <button id="ms-loadChar" type="button">Load character</button>
          </div>
        </section>
      </div>

      <div className={styles.bar} data-bar>
        <div id="ms-liveBar" className={styles.row}>
          <button id="ms-rec" type="button" className="go" disabled>Start take</button>
          <button id="ms-calib" type="button" disabled>Recalibrate</button>
          <button type="button" data-open-video>Open video</button>
          <span id="ms-stats" className={styles.dim} />
        </div>
        <div id="ms-studio" hidden>
          <div className={styles.row}>
            <button id="ms-toLive" type="button">Back to live</button>
            <button id="ms-stepB" type="button" title="Previous frame (,)" aria-label="Previous frame">◀</button>
            <button id="ms-play" type="button" className="go">Play</button>
            <button id="ms-stepF" type="button" title="Next frame (.)" aria-label="Next frame">▶</button>
            <select id="ms-speed" aria-label="Speed" defaultValue="1"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select>
            <span id="ms-clock" className={styles.clock} />
            <span className={styles.gap} />
            <label>Smoothing <input type="range" id="ms-smooth" min="0" max="1" step="0.05" /></label>
            <label><input type="checkbox" id="ms-lock" /> Foot lock</label>
            <label>Frame rate <select id="ms-fps" defaultValue="30"><option>24</option><option>30</option><option>60</option></select></label>
            <button id="ms-retrack" type="button" title="Runs the most accurate body model over the recorded video">Re-track in high quality</button>
          </div>
          <canvas id="ms-tl" className={styles.timeline} tabIndex={0} role="img" aria-label="Timeline. Drag to scrub, drag the ends to trim, comma and period step a frame." />
          <div className={styles.row}>
            <span className={styles.dim}>Drag the ends to trim. Shift-drag to mark a bad stretch.</span>
            <span id="ms-fixbox" hidden><select id="ms-part" aria-label="Body part to fix" defaultValue="all"><option value="all">Whole body</option><option value="la">Left arm</option><option value="ra">Right arm</option><option value="ll">Left leg</option><option value="rl">Right leg</option><option value="up">Spine and head</option></select> <button id="ms-bridge" type="button">Bridge it</button></span>
            <button id="ms-undo" type="button" hidden>Undo last fix</button>
            <span className={styles.gap} />
            <label><input type="checkbox" id="ms-inplace" /> In place</label>
            <button type="button" className="go" data-x="fbx">Export FBX</button>
            <button type="button" data-x="glb">GLB</button>
            <button type="button" data-x="bvh">BVH</button>
            <button type="button" data-x="face" hidden id="ms-xface">Face CSV</button>
          </div>
        </div>
        <div id="ms-takes" className={styles.takes} />
      </div>
      <input type="file" id="ms-vidFile" accept="video/*" aria-label="Video file" hidden />
      <input type="file" id="ms-charFile" accept=".glb,.gltf,.vrm,.fbx" aria-label="Character file" hidden />
    </div>
  );
});
