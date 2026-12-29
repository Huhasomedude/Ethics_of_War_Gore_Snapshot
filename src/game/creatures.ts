/**
 * Runtime wrapper around the Blender-built creature models (models/scripts/creatures.py).
 * Each GLB carries idle / walk / attack / die clips; we scrub them from the AI state so the
 * contact frame of an attack always lines up with the moment the game applies damage.
 */
import * as THREE from 'three';
import type { LookKind } from './data';
import { getModel, ownMaterials } from './assets';

export interface CState { t: number; move: number; attack: number; flash: number; dead: number; seed: number }
export interface CreatureModel { group: THREE.Group; update: (dt: number, s: CState) => void; dispose: () => void }

const NATURAL: Record<LookKind, number> = { biped: 2.25, beast: 1.2, crawler: 0.6, floater: 1.0, golem: 2.5 };
const cl = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

export function buildCreature(model: string, kind: LookKind, height: number): CreatureModel {
  const { root, clips } = getModel(model);
  const group = new THREE.Group();
  group.add(root);
  root.scale.multiplyScalar(height / NATURAL[kind]);

  const mats = ownMaterials(root);
  const base = mats.map(m => ({ e: m.emissive.clone(), i: m.emissiveIntensity }));
  root.traverse(o => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    mesh.computeBoundingSphere();
    if (mesh.boundingSphere) mesh.boundingSphere.radius *= 1.8; // attacks and deaths leave the bind pose
  });

  const mixer = new THREE.AnimationMixer(root);
  const action = (n: string) => {
    const clip = THREE.AnimationClip.findByName(clips, n);
    if (!clip) return null;
    const a = mixer.clipAction(clip); a.play(); a.setEffectiveWeight(n === 'idle' ? 1 : 0);
    return a;
  };
  const idle = action('idle'), walk = action('walk'), attack = action('attack'), die = action('die');
  let walkT = Math.random(), moveK = 0, atkK = 0, atkT = 0, flashed = false;

  const update = (dt: number, s: CState) => {
    const dead = s.dead >= 0;
    moveK += ((s.move > 0.08 ? Math.min(1, s.move * 1.5) : 0) - moveK) * Math.min(1, dt * 9);
    if (s.attack >= 0) { atkT = s.attack; atkK = Math.min(1, atkK + dt * 12); }
    else atkK = Math.max(0, atkK - dt * 7);
    const dk = dead ? cl(s.dead * 8) : 0;
    const a = atkK * (1 - dk), rest = (1 - dk) * (1 - a);
    if (idle) { idle.setEffectiveWeight(rest * (1 - moveK)); idle.time = (s.t + s.seed) % idle.getClip().duration; }
    if (walk) {
      walkT += dt * (0.55 + 0.75 * s.move);
      walk.setEffectiveWeight(rest * moveK); walk.time = walkT % walk.getClip().duration;
    }
    if (attack) { attack.setEffectiveWeight(a); attack.time = cl(atkT) * attack.getClip().duration * 0.999; }
    if (die) { die.setEffectiveWeight(dk); die.time = cl(s.dead) * die.getClip().duration * 0.999; }
    mixer.update(0);

    if (s.flash > 0 || flashed) {
      mats.forEach((m, i) => {
        if (s.flash > 0) { m.emissive.copy(base[i].e).lerp(WHITE, s.flash); m.emissiveIntensity = base[i].i + (1 - base[i].i) * s.flash * 0.8; }
        else { m.emissive.copy(base[i].e); m.emissiveIntensity = base[i].i; }
      });
      flashed = s.flash > 0;
    }
  };

  return { group, update, dispose: () => { mixer.stopAllAction(); mats.forEach(m => m.dispose()); } };
}
const WHITE = new THREE.Color(1, 1, 1);
