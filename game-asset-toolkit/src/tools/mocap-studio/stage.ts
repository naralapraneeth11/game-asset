// The 3D side: floor, mannequin / skeleton / custom character, camera controls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONF, CONTACT, JOINTS, NJ, OUT, PARENT, type Engine } from './engine';
import type { Character } from './retarget';

export type View = 'mannequin' | 'skeleton' | 'character';
const EDGE = JOINTS.map((_, j) => j).filter((j) => PARENT[j] >= 0);

export class Stage {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  bones: THREE.Bone[] = [];
  mannequin: THREE.SkinnedMesh | null = null;
  holder = new THREE.Group();
  character: Character | null = null;
  view: View = 'mannequin';
  p = Array.from({ length: NJ }, () => new THREE.Vector3());
  q = Array.from({ length: NJ }, () => new THREE.Quaternion());
  rest: THREE.Vector3[] = [];
  private off: THREE.Vector3[] = [];
  private lines: THREE.LineSegments;
  private dots: THREE.InstancedMesh;
  private trail: THREE.Line;
  private feet: THREE.Mesh[] = [];
  private dirty = true;
  private frame = 0;
  private sized: ResizeObserver;

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    el.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#16181c');
    this.scene.fog = new THREE.Fog('#16181c', 7, 16);
    this.scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a3530', 1.6));
    const sun = new THREE.DirectionalLight('#fff4e4', 2.6);
    sun.position.set(2.2, 4.5, 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, far: 14 }); sun.shadow.radius = 5; sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ color: '#23262c', roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.scene.add(floor);
    const grid = new THREE.GridHelper(10, 20, '#4a505b', '#2f333b'); grid.position.y = 0.001; this.scene.add(grid);
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(EDGE.length * 6), 3)).setAttribute('color', new THREE.BufferAttribute(new Float32Array(EDGE.length * 6), 3)), new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false }));
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ depthTest: false }), NJ);
    for (const o of [this.lines, this.dots]) { o.frustumCulled = false; o.renderOrder = 5; }
    this.trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#5cc8ff', transparent: true, opacity: 0.6 })); this.trail.position.y = 0.004; this.trail.frustumCulled = false;
    for (let i = 0; i < 2; i++) { const r = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.125, 32), new THREE.MeshBasicMaterial({ color: '#46d18a', transparent: true, depthWrite: false })); r.rotation.x = -Math.PI / 2; r.position.y = 0.006; r.visible = false; this.feet.push(r); this.scene.add(r); }
    this.scene.add(this.holder, this.lines, this.dots, this.trail);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.maxPolarAngle = 1.62; this.controls.minDistance = 0.6; this.controls.maxDistance = 9;
    this.look('front');
    this.sized = new ResizeObserver(() => this.resize()); this.sized.observe(el); this.resize();
    const loop = () => { this.frame = requestAnimationFrame(loop); if (this.controls.update() || this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; } };
    loop();
  }
  dispose() { cancelAnimationFrame(this.frame); this.sized.disconnect(); this.controls.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove(); }
  look(w: 'front' | 'side' | 'top' | 'three') { const t = { front: [0, 1.15, 4], side: [4, 1.15, 0], top: [0, 5.2, 0.02], three: [2.4, 1.7, 3.1] }[w]; this.controls.target.set(0, 0.92, 0); this.camera.position.set(t[0], t[1], t[2]); this.dirty = true; }
  private resize() { const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true; }

  /** (Re)build the body for the current profile. */
  setBody(eng: Engine) {
    const r = eng.rest();
    this.off = Array.from({ length: NJ }, (_, j) => new THREE.Vector3(r[j * 3], r[j * 3 + 1], r[j * 3 + 2]));
    this.rest = []; this.off.forEach((o, j) => this.rest.push(PARENT[j] < 0 ? o.clone() : o.clone().add(this.rest[PARENT[j]])));
    if (this.mannequin) { this.holder.remove(this.mannequin); this.mannequin.geometry.dispose(); }
    this.bones = JOINTS.map((n, j) => { const b = new THREE.Bone(); b.name = n; b.position.copy(this.off[j]); return b; });
    this.bones.forEach((b, j) => { if (PARENT[j] >= 0) this.bones[PARENT[j]].add(b); });
    const m = eng.mesh();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(m.joint, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(m.w, 4)); g.setIndex(new THREE.BufferAttribute(m.idx, 1));
    this.mannequin = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: '#c9ced8', roughness: 0.55, metalness: 0.05 }));
    this.mannequin.name = 'Mannequin'; this.mannequin.castShadow = true; this.mannequin.frustumCulled = false;
    this.mannequin.add(this.bones[0]); this.mannequin.bind(new THREE.Skeleton(this.bones));
    this.holder.add(this.mannequin);
    this.character?.setSource(this.rest);
    const f = new Float32Array(OUT); f[1] = this.off[0].y; for (let j = 0; j < NJ; j++) f[6 + j * 4] = 1; for (let i = CONF; i < OUT; i++) f[i] = 1;
    this.setView(this.view);
    this.show(f);
  }
  setCharacter(c: Character | null) { if (this.character) this.holder.remove(this.character.root); this.character = c; if (c) { c.setSource(this.rest); this.holder.add(c.root); } this.setView(c ? 'character' : 'mannequin'); }
  setView(v: View) {
    this.view = v === 'character' && !this.character ? 'mannequin' : v;
    if (this.mannequin) this.mannequin.visible = this.view === 'mannequin';
    if (this.character) this.character.root.visible = this.view === 'character';
    this.lines.visible = this.dots.visible = this.view === 'skeleton';
    this.dirty = true;
  }
  fk(f: ArrayLike<number>, o = 0) {
    for (let j = 0; j < NJ; j++) {
      const b = o + 3 + j * 4;
      this.q[j].set(f[b], f[b + 1], f[b + 2], f[b + 3]);
      if (j === 0) this.p[0].set(f[o], f[o + 1], f[o + 2]);
      else { const a = PARENT[j]; this.p[j].copy(this.off[j]).applyQuaternion(this.q[a]).add(this.p[a]); this.q[j].premultiply(this.q[a]); }
    }
  }
  show(f: ArrayLike<number>, o = 0, face?: { names: string[]; v: ArrayLike<number> } | null) {
    this.fk(f, o);
    this.bones.forEach((b, j) => { const i = o + 3 + j * 4; b.quaternion.set(f[i], f[i + 1], f[i + 2], f[i + 3]); });
    this.bones[0]?.position.set(f[o], f[o + 1], f[o + 2]);
    if (this.character && this.view === 'character') this.character.apply(this.p, this.q, face);
    if (this.view === 'skeleton') {
      const lp = this.lines.geometry.attributes.position as THREE.BufferAttribute, lc = this.lines.geometry.attributes.color as THREE.BufferAttribute;
      const c = new THREE.Color(), m = new THREE.Matrix4();
      EDGE.forEach((j, i) => {
        const a = this.p[PARENT[j]], b = this.p[j]; lp.setXYZ(i * 2, a.x, a.y, a.z); lp.setXYZ(i * 2 + 1, b.x, b.y, b.z);
        const k = f[o + CONF + (j < 22 ? j : j < 37 ? 9 : 13)];
        c.set(k < 0.35 ? '#ff6b5e' : /Left/.test(JOINTS[j]) ? '#5cc8ff' : /Right/.test(JOINTS[j]) ? '#ffb454' : '#e8ebf0');
        lc.setXYZ(i * 2, c.r, c.g, c.b); lc.setXYZ(i * 2 + 1, c.r, c.g, c.b);
      });
      lp.needsUpdate = lc.needsUpdate = true;
      for (let j = 0; j < NJ; j++) { const s = j < 22 ? 0.016 : 0.006; m.makeScale(s, s, s).setPosition(this.p[j]); this.dots.setMatrixAt(j, m); }
      this.dots.instanceMatrix.needsUpdate = true;
    }
    for (const s of [0, 1]) { const k = Math.max(f[o + CONTACT + s * 2], f[o + CONTACT + s * 2 + 1]); const r = this.feet[s]; r.visible = k > 0.05 && this.view !== 'character'; r.position.x = (this.p[16 + s * 4].x + this.p[17 + s * 4].x) / 2; r.position.z = (this.p[16 + s * 4].z + this.p[17 + s * 4].z) / 2; (r.material as THREE.MeshBasicMaterial).opacity = k * 0.8; }
    this.dirty = true;
  }
  setTrail(frames: Float32Array | null) {
    const pts: THREE.Vector3[] = [];
    if (frames) for (let i = 0; i < frames.length; i += OUT) pts.push(new THREE.Vector3(frames[i], 0, frames[i + 2]));
    this.trail.geometry.dispose(); this.trail.geometry = new THREE.BufferGeometry().setFromPoints(pts); this.trail.visible = pts.length > 1; this.dirty = true;
  }
}
