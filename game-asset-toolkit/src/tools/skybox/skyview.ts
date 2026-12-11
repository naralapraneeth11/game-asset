/**
 * Look around a panorama: drag to turn, scroll or pinch-zoom to change the
 * field of view. Loaded only on the skybox page.
 *
 * three.js shows an equirectangular background with its +X axis on the
 * panorama's centre, so the view starts looking along +X: straight at the
 * centre, which is "forward" in the standard cube map layout.
 */

import * as THREE from "three";

export class SkyView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(75, 1, 0.1, 10);
  private texture: THREE.CanvasTexture | null = null;
  private readonly observer: ResizeObserver;
  private frame = 0;
  private yaw = 0;
  private pitch = 0;
  private drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    const on = <K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => { canvas.addEventListener(type, handler as EventListener, options); this.cleanup.push(() => canvas.removeEventListener(type, handler as EventListener)); };
    on("pointerdown", (event) => { canvas.setPointerCapture(event.pointerId); this.drag = { x: event.clientX, y: event.clientY, yaw: this.yaw, pitch: this.pitch }; });
    on("pointermove", (event) => {
      if (!this.drag) return;
      const speed = (this.camera.fov / Math.max(1, canvas.clientHeight)) * (Math.PI / 180);
      // Grab and drag: the sky follows the pointer.
      this.yaw = this.drag.yaw - (event.clientX - this.drag.x) * speed;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.drag.pitch + (event.clientY - this.drag.y) * speed));
    });
    on("pointerup", () => { this.drag = null; });
    on("wheel", (event) => { event.preventDefault(); this.camera.fov = Math.max(30, Math.min(110, this.camera.fov + event.deltaY * 0.05)); this.camera.updateProjectionMatrix(); }, { passive: false });
    this.resize();
    const tick = () => {
      this.frame = requestAnimationFrame(tick);
      // yaw 0 looks along +X; turning right (positive yaw) moves toward +Z in three's right-handed world.
      const direction = new THREE.Vector3(Math.cos(this.pitch) * Math.cos(this.yaw), Math.sin(this.pitch), Math.cos(this.pitch) * Math.sin(this.yaw));
      this.camera.lookAt(direction);
      this.renderer.render(this.scene, this.camera);
    };
    this.frame = requestAnimationFrame(tick);
  }

  setPanorama(pixels: Uint8ClampedArray, width: number, height: number) {
    const source = document.createElement("canvas");
    source.width = width; source.height = height;
    source.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    this.texture?.dispose();
    this.texture = new THREE.CanvasTexture(source);
    this.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.texture;
  }

  /** Points the view: yaw and pitch in degrees, 0/0 being the panorama's centre. */
  look(yaw: number, pitch: number) { this.yaw = (yaw * Math.PI) / 180; this.pitch = (pitch * Math.PI) / 180; }

  private resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    for (const undo of this.cleanup) undo();
    this.texture?.dispose();
    this.renderer.dispose();
  }
}
