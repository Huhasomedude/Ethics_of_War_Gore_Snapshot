/**
 * Ethics I lighting model: each level is described with the engine's serialisable
 * EnvironmentDefinition and LightDefinition records, then realised here (sun with a
 * shadow map that follows the player, hemispheric ambient, fog, pooled point lights).
 */
import * as THREE from 'three';
import type { EnvironmentDefinition, LightDefinition } from '../../engine/world/LevelDefinition';
import type { Planet } from './data';
import type { LevelData } from './level';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}` as `#${string}`;
const POOL = 6;

export function describeLighting(planet: Planet, lv: LevelData): { environment: EnvironmentDefinition; lights: LightDefinition[] } {
  const th = planet.theme;
  const mix = new THREE.Color(0xf2f4ff).lerp(new THREE.Color(th.lamp), 0.22);
  return {
    environment: {
      skyZenith: hex(th.sky), skyHorizon: hex(th.fog),
      fog: { start: lv.arena ? 20 : 8, end: lv.arena ? 190 : th.fogFar + 8 },
      sun: { direction: { x: -0.42, y: -1, z: -0.3 }, color: '#fff0dc', intensity: planet.id === 'pluto' ? 1.7 : 2.3 },
      ambient: { sky: hex(mix.getHex()), ground: '#7a685a', intensity: 1.55 },
    },
    lights: lv.lamps.map((l, i) => ({ id: `lamp-${i}`, kind: 'point' as const, position: { x: l.x, y: l.y, z: l.z }, color: hex(l.color), intensity: l.power, range: 17 })),
  };
}

export class LightRig {
  private sun: THREE.DirectionalLight;
  private pool: THREE.PointLight[] = [];
  private defs: LightDefinition[];
  private timer = 0;
  private offset: THREE.Vector3;

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer, planet: Planet, lv: LevelData) {
    const { environment: env, lights } = describeLighting(planet, lv);
    this.defs = lights;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    scene.background = new THREE.Color(planet.theme.sky);
    scene.fog = new THREE.Fog(new THREE.Color(env.skyHorizon), env.fog!.start, env.fog!.end);
    scene.add(new THREE.HemisphereLight(new THREE.Color(env.ambient.sky), new THREE.Color(env.ambient.ground), env.ambient.intensity));
    this.sun = new THREE.DirectionalLight(new THREE.Color(env.sun.color), env.sun.intensity);
    this.offset = new THREE.Vector3(-env.sun.direction.x, -env.sun.direction.y, -env.sun.direction.z).normalize().multiplyScalar(60);
    const s = this.sun.shadow; this.sun.castShadow = true; s.mapSize.set(1536, 1536); s.bias = -0.0006; s.normalBias = 0.06;
    s.camera.left = s.camera.bottom = -36; s.camera.right = s.camera.top = 36; s.camera.near = 1; s.camera.far = 140;
    scene.add(this.sun, this.sun.target);
    for (let i = 0; i < POOL; i++) { const p = new THREE.PointLight(0xffffff, 0, 17, 1.4); this.pool.push(p); scene.add(p); }
  }

  private shadowed = false;
  private enableShadows() {
    this.shadowed = true;
    this.scene.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const mat = m.material as THREE.Material & { transparent?: boolean };
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !mat.transparent) { m.castShadow = !m.userData.kit && !m.userData.treeRadius; m.receiveShadow = true; }
    });
  }

  update(dt: number, at: THREE.Vector3) {
    if (!this.shadowed) this.enableShadows();
    // snap to whole metres so shadow edges do not crawl
    const x = Math.round(at.x), z = Math.round(at.z);
    this.sun.target.position.set(x, at.y, z); this.sun.position.set(x, at.y, z).add(this.offset);
    this.timer -= dt; if (this.timer > 0) return; this.timer = 0.3;
    const near = this.defs.map(d => ({ d, k: (d.position!.x - at.x) ** 2 + (d.position!.z - at.z) ** 2 })).sort((a, b) => a.k - b.k).slice(0, POOL);
    this.pool.forEach((light, i) => {
      const n = near[i]; if (!n || n.k > 45 * 45) { light.intensity = 0; return; }
      const d = n.d; light.position.set(d.position!.x, d.position!.y - 0.35, d.position!.z); light.color.set(d.color); light.intensity = d.intensity * 11;
    });
  }
}
