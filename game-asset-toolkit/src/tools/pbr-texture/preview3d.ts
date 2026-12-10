/**
 * The live material preview: the maps on a sphere, cube or flat tile, lit by
 * a soft room and a light that circles slowly, with depth from the height map.
 * Loaded only on the PBR page, after a photo is added.
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Convention } from "./material";

export type Shape = "sphere" | "cube" | "plane";
export interface PreviewTextures { width: number; height: number; baseColor: HTMLCanvasElement; normal: HTMLCanvasElement; heightMap: HTMLCanvasElement; roughness: HTMLCanvasElement; occlusion: HTMLCanvasElement }

export class MaterialPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
  private readonly controls: OrbitControls;
  private readonly light = new THREE.DirectionalLight(0xffffff, 2.2);
  private readonly material = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0 });
  private readonly mesh: THREE.Mesh;
  private readonly textures: THREE.CanvasTexture[] = [];
  private readonly observer: ResizeObserver;
  private frame = 0;
  private angle = 0.6;
  private last = 0;
  private aspect = 1;
  private tiles = 1;
  private shape: Shape = "sphere";
  orbiting = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const environment = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    environment.dispose();
    this.scene.add(this.light, this.light.target);
    this.mesh = new THREE.Mesh(this.geometry("sphere"), this.material);
    this.scene.add(this.mesh);
    this.camera.position.set(0, 0.4, 4.1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 6;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    const tick = (time: number) => {
      this.frame = requestAnimationFrame(tick);
      if (this.orbiting && this.last) this.angle += Math.min(0.05, (time - this.last) / 1000) * 0.6;
      this.last = time;
      this.light.position.set(Math.cos(this.angle) * 4, 2.5, Math.sin(this.angle) * 4 + 1.5);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private geometry(shape: Shape): THREE.BufferGeometry {
    const width = this.aspect >= 1 ? 1 : this.aspect, height = this.aspect >= 1 ? 1 / this.aspect : 1;
    if (shape === "cube") return new THREE.BoxGeometry(1.5, 1.5, 1.5, 96, 96, 96);
    if (shape === "plane") return new THREE.PlaneGeometry(2.4 * width, 2.4 * height, 256, 256);
    return new THREE.SphereGeometry(1, 256, 128);
  }

  setShape(shape: Shape) {
    this.shape = shape;
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.geometry(shape);
    this.mesh.rotation.set(shape === "plane" ? -0.35 : 0, shape === "cube" ? 0.6 : 0, 0);
  }

  setMaps(maps: PreviewTextures, convention: Convention, depth: number, tiles: number) {
    const aspect = maps.width / maps.height;
    const reshape = aspect !== this.aspect;
    this.aspect = aspect;
    this.tiles = tiles;
    for (const texture of this.textures.splice(0)) texture.dispose();
    const make = (source: HTMLCanvasElement, color: boolean) => {
      const texture = new THREE.CanvasTexture(source);
      texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(tiles, tiles);
      texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.textures.push(texture);
      return texture;
    };
    this.material.map = make(maps.baseColor, true);
    this.material.normalMap = make(maps.normal, false);
    // Three.js reads normal maps the OpenGL way; DirectX maps point green down.
    this.material.normalScale.set(1, convention === "directx" ? -1 : 1);
    this.material.roughnessMap = make(maps.roughness, false);
    this.material.roughness = 1;
    this.material.aoMap = make(maps.occlusion, false);
    this.material.aoMapIntensity = 1;
    this.material.displacementMap = depth > 0 ? make(maps.heightMap, false) : null;
    this.material.displacementScale = depth * 0.04;
    this.material.displacementBias = -depth * 0.02;
    this.material.needsUpdate = true;
    if (reshape && this.shape === "plane") this.setShape("plane");
  }

  setTiles(tiles: number) {
    this.tiles = tiles;
    for (const texture of this.textures) texture.repeat.set(tiles, tiles);
  }

  get tiling() { return this.tiles; }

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
    this.controls.dispose();
    for (const texture of this.textures) texture.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }
}
