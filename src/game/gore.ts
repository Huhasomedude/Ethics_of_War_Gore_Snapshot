/**
 * Dismemberment. Every creature is a skinned mesh, so each triangle belongs to the
 * bone that moves it most. That gives every enemy its own set of detachable parts
 * (limbs, heads, wings, lids, rings…) without separate models. A severed part is
 * baked at its current pose and handed to Ethics I / Havok as a rigid body.
 */
import * as THREE from 'three';
import type { Game, Enemy } from './engine';
import { audio } from './audio';

const rand = Math.random;
const V = THREE.Vector3;

const MACHINES = new Set(['mech', 'sentry', 'tilter', 'guard', 'titan', 'daemon', 'deckhand', 'galegunner', 'boss_mars', 'boss_saturn']);
const CRYSTAL = new Set(['crystalhusk', 'shard', 'frost', 'glacierbrute', 'icemite', 'boss_uranus']);
const VOID = new Set(['hollow', 'hollowprime', 'choirvoid', 'voidhound', 'eyeofhades', 'stormwraith', 'thunderhulk', 'boss_pluto', 'boss_moon', 'boss_neptune', 'boss_jupiter']);

/** colour of what comes out, and of sparks */
export function fluid(e: Enemy): [number, number] {
  const id = e.def.id;
  if (MACHINES.has(id)) return [0x14100c, 0xffc040];
  if (CRYSTAL.has(id)) return [0x1f7f9a, 0xbff8ff];
  if (VOID.has(id)) return [0x4a0a7a, 0xd080ff];
  return [0x8a0808, 0xc81414];
}

const segments = new WeakMap<THREE.BufferGeometry, Map<string, number[]>>();
function segment(mesh: THREE.SkinnedMesh): Map<string, number[]> {
  const geo = (mesh.userData.source as THREE.BufferGeometry) ?? mesh.geometry;
  let out = segments.get(geo); if (out) return out;
  out = new Map();
  const index = geo.index, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const count = index ? index.count : geo.attributes.position.count;
  for (let t = 0; t + 2 < count; t += 3) {
    const tri = [0, 1, 2].map(k => (index ? index.getX(t + k) : t + k));
    const w = new Map<number, number>();
    for (const v of tri) for (let c = 0; c < 4; c++) { const b = si.getComponent(v, c), x = sw.getComponent(v, c); if (x > 0) w.set(b, (w.get(b) ?? 0) + x); }
    let best = 0, bw = -1; for (const [b, x] of w) if (x > bw) { bw = x; best = b; }
    const name = mesh.skeleton.bones[best]?.name ?? 'body';
    let list = out.get(name); if (!list) out.set(name, list = []);
    list.push(tri[0], tri[1], tri[2]);
  }
  segments.set(geo, out);
  return out;
}

interface Debris { mesh: THREE.Object3D; body: number | null; life: number; vel: THREE.Vector3; spin: THREE.Vector3; held: boolean; color: number; drip: number }

export class Gore {
  private debris: Debris[] = [];
  private decals: THREE.Mesh[] = [];
  private decalMat = new Map<number, THREE.MeshBasicMaterial>();
  private splat: THREE.Texture;
  private removed = new WeakMap<Enemy, Set<string>>();
  private handled = new WeakSet<Enemy>();

  constructor(private g: Game) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!;
    x.fillStyle = '#fff';
    for (let i = 0; i < 46; i++) { const a = rand() * 6.283, d = rand() ** 1.6 * 54, r = Math.max(2, (1 - d / 58) * 20 * rand()); x.beginPath(); x.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, 6.283); x.fill(); }
    this.splat = new THREE.CanvasTexture(c);
  }
  get on() { return this.g.settings.gore !== false; }

  private meshes(e: Enemy): THREE.SkinnedMesh[] {
    const out: THREE.SkinnedMesh[] = [];
    e.model?.group.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh); });
    return out;
  }
  private refresh(e: Enemy) { const m = e.model; if (!m) return; m.group.position.copy(e.pos); m.group.rotation.y = e.yaw; m.group.updateMatrixWorld(true); this.meshes(e).forEach(s => s.skeleton.update()); }

  /** names of the pieces still attached */
  parts(e: Enemy): string[] {
    const gone = this.removed.get(e); const names = new Set<string>();
    for (const m of this.meshes(e)) for (const [n, idx] of segment(m)) if (idx.length >= 24 && !gone?.has(n)) names.add(n);
    return [...names];
  }
  private bone(e: Enemy, name: string): THREE.Bone | null {
    for (const m of this.meshes(e)) { const b = m.skeleton.bones.find(q => q.name === name); if (b) return b; }
    return null;
  }
  partPos(e: Enemy, name: string, out = new V()) {
    const b = this.bone(e, name);
    if (!b) return out.set(e.pos.x, e.pos.y + e.def.height * 0.6, e.pos.z);
    return b.getWorldPosition(out);
  }

  spray(e: Enemy, at: THREE.Vector3, dir: THREE.Vector3 | null, n = 18) {
    const [dark, bright] = fluid(e);
    if (!this.on) { this.g.particles.burst(at, Math.ceil(n / 3), e.def.look.glow, 4, 0.4, 0.08, 8); return; }
    const p = this.g.particles;
    p.burst(at, n, bright, 6, 0.9, 0.06, 18, 0.45); p.burst(at, Math.ceil(n / 2), dark, 3.5, 1.1, 0.09, 16, 0.2);
    if (dir) for (let i = 0; i < n / 2; i++) p.emit(at.x, at.y, at.z, dir.x * 7 + (rand() - 0.5) * 3, dir.y * 7 + rand() * 3, dir.z * 7 + (rand() - 0.5) * 3, 0.7, 0.1, dark, 16);
    if (n >= 14) this.decal(e, at.x + (dir?.x ?? 0) * 1.2 + (rand() - 0.5), at.z + (dir?.z ?? 0) * 1.2 + (rand() - 0.5), 0.6 + rand() * 1.1);
  }
  decal(e: Enemy, x: number, z: number, size: number) {
    if (!this.on) return;
    const color = fluid(e)[0]; let mat = this.decalMat.get(color);
    if (!mat) this.decalMat.set(color, mat = new THREE.MeshBasicMaterial({ color, map: this.splat, transparent: true, depthWrite: false, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -4 }));
    const gy = this.g.groundAt(x, z, e.pos.y + 1); if (gy < -900) return;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat); m.rotation.set(-Math.PI / 2, 0, rand() * 6.28); m.position.set(x, gy + 0.03 + rand() * 0.01, z);
    this.g.scene.add(m); this.decals.push(m);
    if (this.decals.length > 80) { const old = this.decals.shift()!; this.g.scene.remove(old); old.geometry.dispose(); }
  }

  /** bake a set of triangles at the current pose into a free-standing mesh */
  private bake(mesh: THREE.SkinnedMesh, idx: number[]) {
    const src = (mesh.userData.source as THREE.BufferGeometry) ?? mesh.geometry;
    const pos = new Float32Array(idx.length * 3), uv = src.attributes.uv ? new Float32Array(idx.length * 2) : null; const v = new V();
    for (let i = 0; i < idx.length; i++) {
      v.fromBufferAttribute(src.attributes.position, idx[i]); mesh.applyBoneTransform(idx[i], v); v.applyMatrix4(mesh.matrixWorld);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      if (uv) { uv[i * 2] = src.attributes.uv.getX(idx[i]); uv[i * 2 + 1] = src.attributes.uv.getY(idx[i]); }
    }
    return { pos, uv };
  }

  private launch(tris: { pos: number[]; uv: number[]; mat: THREE.Material }[], vel: THREE.Vector3, color: number, held: boolean): Debris | null {
    const box = new THREE.Box3(); const v = new V();
    for (const t of tris) for (let i = 0; i < t.pos.length; i += 3) box.expandByPoint(v.set(t.pos[i], t.pos[i + 1], t.pos[i + 2]));
    if (box.isEmpty()) return null;
    const c = box.getCenter(new V()), size = box.getSize(new V());
    const group = new THREE.Group(); group.position.copy(c);
    for (const t of tris) {
      if (!t.pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(t.pos.map((x, i) => x - (i % 3 === 0 ? c.x : i % 3 === 1 ? c.y : c.z)), 3));
      if (t.uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(t.uv, 2));
      geo.computeVertexNormals();
      const mat = t.mat.clone() as THREE.MeshStandardMaterial; mat.side = THREE.DoubleSide; group.add(new THREE.Mesh(geo, mat));
    }
    this.g.scene.add(group);
    const spin = new V((rand() - 0.5) * 9, (rand() - 0.5) * 9, (rand() - 0.5) * 9);
    const d: Debris = { mesh: group, body: null, life: 9, vel: vel.clone(), spin, held, color, drip: 0 };
    if (!held) d.body = this.g.debris.spawn(c, { x: size.x * 0.36, y: size.y * 0.36, z: size.z * 0.36 }, vel, spin);
    this.debris.push(d);
    if (this.debris.length > 70) this.destroy(this.debris.shift()!);
    return d;
  }

  /** Sever a part and everything hanging off it. `held` leaves it in the player's grip. */
  sever(e: Enemy, name: string, vel: THREE.Vector3, held = false): Debris | null {
    if (!this.on) { this.spray(e, this.partPos(e, name), null, 9); return null; }
    this.refresh(e);
    let gone = this.removed.get(e); if (!gone) this.removed.set(e, gone = new Set());
    const names = new Set<string>([name]);
    const root = this.bone(e, name);
    // limbs take their children; torso bones only take themselves so the body can be pulled apart
    if (root && !/^(root|hips|spine|chest|body)$/i.test(name)) root.traverse(o => { if ((o as THREE.Bone).isBone) names.add(o.name); });
    const at = this.partPos(e, name, new V());
    const tris: { pos: number[]; uv: number[]; mat: THREE.Material }[] = [];
    for (const mesh of this.meshes(e)) {
      const seg = segment(mesh); const take: number[] = [];
      for (const n of names) if (!gone.has(n)) take.push(...(seg.get(n) ?? []));
      if (!take.length) continue;
      const baked = this.bake(mesh, take);
      tris.push({ pos: Array.from(baked.pos), uv: baked.uv ? Array.from(baked.uv) : [], mat: mesh.material as THREE.Material });
      // the body keeps every other triangle
      if (!mesh.userData.source) mesh.userData.source = mesh.geometry;
      const src = mesh.userData.source as THREE.BufferGeometry;
      const keep: number[] = [];
      for (const [n, list] of seg) if (!gone.has(n) && !names.has(n)) keep.push(...list);
      const geo = new THREE.BufferGeometry();
      for (const k in src.attributes) geo.setAttribute(k, src.attributes[k]);
      geo.setIndex(keep); geo.boundingSphere = src.boundingSphere; geo.boundingBox = src.boundingBox;
      if (mesh.geometry !== src) mesh.geometry.setIndex(null);
      mesh.geometry = geo;
    }
    if (!tris.length) return null;
    names.forEach(n => gone!.add(n));
    // raw stump where it came off
    const parent = root?.parent;
    if (root && parent && (parent as THREE.Bone).isBone) {
      const s = parent.getWorldScale(new V()).x || 1;
      const cap = new THREE.Mesh(new THREE.IcosahedronGeometry((e.def.radius * 0.17) / s, 1), new THREE.MeshStandardMaterial({ color: fluid(e)[0], roughness: 0.25, metalness: 0.2 }));
      cap.position.copy(root.position); parent.add(cap);
    }
    this.spray(e, at, vel.lengthSq() > 0.1 ? vel.clone().normalize() : null, 22);
    audio.play('hit', 0.8);
    return this.launch(tris, vel, fluid(e)[0], held);
  }

  /** Cut what is left of the body in two along a plane (normal 'side' = down the middle, 'up' = at the waist). */
  bisect(e: Enemy, axis: 'side' | 'up', force = 4) {
    const center = new V(e.pos.x, e.pos.y + e.def.height * 0.52, e.pos.z);
    if (!this.on) { this.spray(e, center, null, 18); return; }
    this.refresh(e);
    const n = axis === 'up' ? new V(0, 1, 0) : new V(Math.cos(e.yaw), 0, -Math.sin(e.yaw));
    const gone = this.removed.get(e);
    const halves = [0, 1].map(() => [] as { pos: number[]; uv: number[]; mat: THREE.Material }[]);
    const a = new V();
    for (const mesh of this.meshes(e)) {
      const all: number[] = []; for (const [name, list] of segment(mesh)) if (!gone?.has(name)) all.push(...list);
      if (!all.length) continue;
      const { pos, uv } = this.bake(mesh, all);
      const out = halves.map(h => { const o = { pos: [] as number[], uv: [] as number[], mat: mesh.material as THREE.Material }; h.push(o); return o; });
      for (let t = 0; t < all.length; t += 3) {
        a.set(0, 0, 0); for (let k = 0; k < 3; k++) { a.x += pos[(t + k) * 3] / 3; a.y += pos[(t + k) * 3 + 1] / 3; a.z += pos[(t + k) * 3 + 2] / 3; }
        const o = out[a.sub(center).dot(n) > 0 ? 0 : 1];
        for (let k = 0; k < 9; k++) o.pos.push(pos[t * 3 + k]);
        if (uv) for (let k = 0; k < 6; k++) o.uv.push(uv[t * 2 + k]);
      }
    }
    halves.forEach((h, i) => {
      const s = i === 0 ? 1 : -1; const d = this.launch(h, n.clone().multiplyScalar(s * force).add(new V(0, 1.5, 0)), fluid(e)[0], false);
      if (!d) return;
      // exposed cross-section
      const cut = new THREE.Mesh(new THREE.CircleGeometry(1, 14), new THREE.MeshStandardMaterial({ color: fluid(e)[0], roughness: 0.3, side: THREE.DoubleSide }));
      cut.position.copy(center).sub(d.mesh.position).addScaledVector(n, s * 0.015);
      cut.quaternion.setFromUnitVectors(new V(0, 0, 1), n);
      const r = e.def.radius * 0.55; if (axis === 'up') cut.scale.set(r, r * 0.7, 1); else cut.scale.set(r * 0.7, e.def.height * 0.32, 1);
      d.mesh.add(cut);
    });
    for (const mesh of this.meshes(e)) mesh.visible = false;
    for (let i = 0; i < 3; i++) this.spray(e, center.clone().add(new V((rand() - 0.5) * 0.4, (rand() - 0.5) * e.def.height * 0.5, (rand() - 0.5) * 0.4)), null, 26);
    audio.play('explode', 0.35);
  }

  burst(e: Enemy, from: THREE.Vector3, force = 8) {
    const parts = this.parts(e);
    const center = new V(e.pos.x, e.pos.y + e.def.height * 0.5, e.pos.z);
    if (!this.on) { this.spray(e, center, null, 30); return; }
    const order = parts.filter(p => !/^(root|hips|spine|chest|body)$/i.test(p)).slice(0, 9);
    for (const p of order) { const v = this.partPos(e, p, new V()).sub(from).setY(0).normalize().multiplyScalar(force * (0.4 + rand())); v.y = 2 + rand() * 6; v.x += (rand() - 0.5) * 5; v.z += (rand() - 0.5) * 5; this.sever(e, p, v); }
    this.bisect(e, rand() < 0.5 ? 'up' : 'side', force * 0.6);
  }

  /** ordinary (non-cinematic) deaths: overkill and explosions tear bodies apart */
  onDeath(e: Enemy) {
    if (!this.on || this.handled.has(e) || !e.model || e.isBoss) return;
    const d = e.pos.distanceTo(this.g.player.pos); if (d > 40) return;
    const big = this.g.lastBlastAt > this.g.time - 0.15;
    if (big) this.burst(e, this.g.player.pos, 9);
    else if (rand() < 0.45) {
      const limbs = this.parts(e).filter(p => /head|arm|hand|shin|fin|ring|orb|lid|leg|jaw|tail|claw/i.test(p));
      if (limbs.length) { const v = this.g.camera.getWorldDirection(new V()).multiplyScalar(6); v.y = 3 + rand() * 3; this.sever(e, limbs[Math.floor(rand() * limbs.length)], v); }
    }
  }
  claim(e: Enemy) { this.handled.add(e); }

  /** move a held piece with the player's hands, or let it fly */
  carry(d: Debris | null, at: THREE.Vector3) { if (d && d.held) d.mesh.position.lerp(at, 0.4); }
  toss(d: Debris | null, vel: THREE.Vector3) {
    if (!d || !d.held) return;
    d.held = false; d.vel.copy(vel); d.body = this.g.debris.spawn(d.mesh.position, { x: 0.18, y: 0.18, z: 0.18 }, vel, d.spin);
  }

  private destroy(d: Debris) {
    if (d.body !== null) this.g.debris.remove(d.body);
    this.g.scene.remove(d.mesh);
    d.mesh.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  }
  update(dt: number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]; if (d.held) continue;
      d.life -= dt; if (d.life <= 0) { this.destroy(d); this.debris.splice(i, 1); continue; }
      const pose = d.body !== null ? this.g.debris.pose(d.body) : null;
      if (pose) { d.mesh.position.set(pose.position.x, pose.position.y, pose.position.z); d.mesh.quaternion.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w); }
      else { d.vel.y -= 18 * dt; d.mesh.position.addScaledVector(d.vel, dt); const fl = this.g.floorAt(d.mesh.position.x, d.mesh.position.z) + 0.15; if (d.mesh.position.y < fl) { d.mesh.position.y = fl; d.vel.multiplyScalar(0.4); d.vel.y = Math.abs(d.vel.y) * 0.3; } else d.mesh.rotation.x += d.spin.x * dt; }
      d.drip -= dt; if (d.drip <= 0 && d.life > 6.5) { d.drip = 0.07; this.g.particles.emit(d.mesh.position.x, d.mesh.position.y, d.mesh.position.z, 0, 0, 0, 0.6, 0.08, d.color, 14); }
      if (d.life < 1) d.mesh.scale.setScalar(Math.max(0.01, d.life));
    }
  }
  dispose() { this.debris.forEach(d => this.destroy(d)); this.debris = []; this.decals.forEach(m => { this.g.scene.remove(m); m.geometry.dispose(); }); this.decals = []; this.decalMat.forEach(m => m.dispose()); this.splat.dispose(); }
}
