/**
 * Loads every Blender-built model (src/assets/models, see models/scripts) and the shared
 * surface textures, then hands out clones. Call loadAssets() once before creating a Game.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const MODEL_URLS = import.meta.glob('../assets/models/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const TEX_URLS = import.meta.glob('../assets/textures/*.{jpg,png}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.\w+$/, '');
const models = new Map<string, GLTF>();
const textures = new Map<string, THREE.Texture>();
let loading: Promise<void> | null = null;
let ready = false;
const listeners = new Set<(p: number) => void>();

export const assetsReady = () => ready;
export const getTexture = (name: string) => textures.get(name) ?? null;

async function loadTexture(url: string, name: string) {
  const t = await new THREE.TextureLoader().loadAsync(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (!name.endsWith('_normal')) t.colorSpace = THREE.SRGBColorSpace;
  textures.set(name, t);
}

/** Box-projected detail UVs (the web GLBs omit them to stay small). */
function boxUV(geo: THREE.BufferGeometry) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  if (!pos || !nor || geo.attributes.uv) return;
  const uv = new Float32Array(pos.count * 2);
  geo.computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  // quantised meshes are stored in integer-ish units; normalise by the longest side
  const unit = Math.max(size.x, size.y, size.z) > 40 ? 2 / Math.max(size.x, size.y, size.z) * 2 : 2.4;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    let u = x, v = y;
    if (ax >= ay && ax >= az) u = z; else if (ay >= az) v = z;
    uv[i * 2] = u * unit; uv[i * 2 + 1] = v * unit;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const done = new WeakSet<THREE.Material>();
function dressMaterial(m: THREE.MeshStandardMaterial) {
  if (done.has(m)) return;
  done.add(m);
  const surf = m.name.split('_')[0];
  if (surf === 'needles' || surf === 'leaves') {
    m.map = textures.get(surf) ?? null;
    m.alphaTest = 0.45; m.side = THREE.DoubleSide; m.transparent = false;
    m.color.setScalar(surf === 'leaves' ? 0.85 : 1.15);
  } else if (surf !== 'plain') {
    const map = textures.get(surf + '_albedo'), nm = textures.get(surf + '_normal');
    if (map) { m.map = map; m.color.multiplyScalar(1.45); }
    if (nm) { m.normalMap = nm; m.normalScale.set(0.7, 0.7); }
  }
  m.emissiveIntensity = Math.min(m.emissiveIntensity, 1.25);
  m.envMapIntensity = 1;
  m.needsUpdate = true;
}

async function loadModel(loader: GLTFLoader, url: string, name: string) {
  const g = await loader.loadAsync(url);
  g.scene.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    boxUV(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    list.forEach(m => dressMaterial(m as THREE.MeshStandardMaterial));
  });
  models.set(name, g);
}

export function loadAssets(onProgress?: (p: number) => void): Promise<void> {
  if (ready) { onProgress?.(1); return Promise.resolve(); }
  if (onProgress) listeners.add(onProgress);
  if (!loading) {
    loading = (async () => {
      await Promise.all(Object.entries(TEX_URLS).map(([p, u]) => loadTexture(u, baseName(p))));
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const list = Object.entries(MODEL_URLS);
      let n = 0;
      for (let i = 0; i < list.length; i += 6) {
        await Promise.all(list.slice(i, i + 6).map(async ([p, u]) => {
          await loadModel(loader, u, baseName(p));
          n++; listeners.forEach(f => f(n / list.length));
        }));
        await new Promise(r => window.setTimeout(r, 0)); // let the loading screen animate
      }
      ready = true; listeners.clear();
    })().catch(e => { loading = null; throw e; });
  }
  return loading;
}

export interface Model { root: THREE.Group; clips: THREE.AnimationClip[] }

/** Fresh instance. Geometry & materials are shared unless the caller clones them. */
export function getModel(name: string): Model {
  const g = models.get(name);
  if (!g) { console.warn('missing model', name); return { root: new THREE.Group(), clips: [] }; }
  return { root: skeletonClone(g.scene) as THREE.Group, clips: g.animations };
}

/** Clone the materials of an instance so it can be tinted/flashed independently. */
export function ownMaterials(root: THREE.Object3D, filter?: (m: THREE.MeshStandardMaterial) => boolean) {
  const map = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.MeshStandardMaterial;
    if (filter && !filter(src)) return;
    let c = map.get(src);
    if (!c) { c = src.clone(); done.add(c); map.set(src, c); }
    mesh.material = c;
  });
  return [...map.values()];
}

/** Recolour the materials tagged "tint" by the Blender scripts. */
export function tint(root: THREE.Object3D, color: number) {
  return ownMaterials(root, m => m.name.endsWith('_tint')).map(m => { m.color.setHex(color); m.emissive.setHex(color); return m; });
}

/** One InstancedMesh per primitive of a static model, placed by the given matrices. */
export function instanced(name: string, matrices: THREE.Matrix4[]): THREE.Group {
  const out = new THREE.Group();
  if (!matrices.length) return out;
  const { root } = getModel(name);
  root.updateMatrixWorld(true);
  const tmp = new THREE.Matrix4();
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, matrices.length);
    matrices.forEach((m, i) => im.setMatrixAt(i, tmp.multiplyMatrices(m, mesh.matrixWorld)));
    im.computeBoundingSphere();
    out.add(im);
  });
  return out;
}

/** Image-based lighting so metals and paints read correctly. */
export function applyEnvironment(renderer: THREE.WebGLRenderer, scenes: THREE.Scene[], intensity = 0.55) {
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scenes.forEach(s => { s.environment = env; s.environmentIntensity = intensity; });
  pm.dispose();
  return env;
}
