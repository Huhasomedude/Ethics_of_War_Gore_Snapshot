/**
 * Runtime behaviour for the Blender-built weapons (models/scripts/weapons.py).
 * Keyframed clips (fire / reload / pump / charge) are scrubbed from game state; continuous
 * motion (spinning barrels, ammo lamps, lightning) is applied to named nodes on top.
 */
import * as THREE from 'three';
import { getModel, ownMaterials } from './assets';

export interface AnimIn {
  t: number; recoil: number; cycle: number; reload: number; pumpAnim: number; pumps: number; loaded: boolean;
  spin: number; charge: number; firing: boolean; ammo: number; ammoFrac: number; shots: number; fan: boolean;
  mag: number; ads: number;
}
export interface WeaponModel { group: THREE.Group; muzzle: THREE.Object3D; update: (dt: number, a: AnimIn) => void; offset: [number, number, number] }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const cl = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ss = (a: number, b: number, v: number) => { const t = cl((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const OFFSETS: Record<string, [number, number, number]> = {
  revolver: [0.2, -0.185, -0.5], powerline: [0.2, -0.185, -0.38], scatter: [0.2, -0.185, -0.4], chaingun: [0.21, -0.185, -0.4],
  rivet: [0.2, -0.195, -0.4], thumper: [0.2, -0.195, -0.42], arc: [0.2, -0.185, -0.4], rocket: [0.2, -0.205, -0.42],
  rail: [0.2, -0.195, -0.4], vector: [0.17, -0.215, -0.52],
};

export function buildWeaponModel(id: string, hands = true): WeaponModel {
  const { root: scene, clips } = getModel('weapon_' + id);
  const g = new THREE.Group(); const root = new THREE.Group(); g.add(root); root.add(scene);
  const node = (n: string) => scene.getObjectByName(n) ?? new THREE.Object3D();
  const list = (p: string, n: number) => Array.from({ length: n }, (_, i) => node(p + i));
  const muzzle = node('muzzle');
  if (!hands) { node('hand_R').visible = false; node('hand_L').visible = false; }
  scene.traverse(o => { o.frustumCulled = false; });

  const mixer = new THREE.AnimationMixer(scene);
  const actions = new Map<string, THREE.AnimationAction>();
  clips.forEach(c => { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); actions.set(c.name, a); });
  /** activate exactly one clip at normalised time k (or none) */
  const pose = (name: string | null, k = 0) => {
    actions.forEach((a, n) => {
      a.setEffectiveWeight(n === name ? 1 : 0);
      if (n === name) a.time = cl(k) * a.getClip().duration * 0.999;
    });
    mixer.update(0);
  };
  /** private material per node so indicator lamps can change colour */
  const lamp = (o: THREE.Object3D) => ownMaterials(o)[0];
  const setColor = (m: THREE.MeshStandardMaterial | undefined, c: number) => { if (m) { m.color.setHex(c); m.emissive.setHex(c); } };
  const lightning = (n: number, seg: number, color: number) => Array.from({ length: n }, () => {
    const geo = new THREE.BufferGeometry().setFromPoints(Array.from({ length: seg }, () => new THREE.Vector3()));
    const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color })); l.frustumCulled = false; l.visible = false; root.add(l); return l;
  });
  const bolt = (l: THREE.Line, a: THREE.Vector3, b: THREE.Vector3, jitter: number) => {
    const pos = l.geometry.attributes.position as THREE.BufferAttribute; const n = pos.count;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1); const j = i === 0 || i === n - 1 ? 0 : jitter;
      pos.setXYZ(i, lerp(a.x, b.x, t) + (Math.random() - 0.5) * j, lerp(a.y, b.y, t) + (Math.random() - 0.5) * j, lerp(a.z, b.z, t) + (Math.random() - 0.5) * j);
    }
    pos.needsUpdate = true;
  };

  let update: WeaponModel['update'] = () => {};
  switch (id) {
    case 'revolver': {
      const drum = node('drum'), shells = list('shell', 6);
      const rest = shells.map(s => ({ p: s.position.clone(), q: s.quaternion.clone() }));
      let drumT = 0, wasReload = false, spent = 6;
      update = (dt, a) => {
        const rel = a.reload;
        if (rel >= 0 && !wasReload) spent = Math.max(1, 6 - a.mag);
        wasReload = rel >= 0;
        const swing = rel >= 0 ? ss(0, 0.16, rel) * (1 - ss(0.84, 0.98, rel)) : 0;
        if (rel >= 0) pose('reload', rel); else pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        shells.forEach((s, i) => { if (rel >= 0 && i >= spent) { s.position.copy(rest[i].p); s.quaternion.copy(rest[i].q); } });
        drumT = lerp(drumT, a.shots * Math.PI / 3 + (rel >= 0 ? rel * 3 * Math.PI : 0), Math.min(1, dt * 18));
        drum.rotation.z = drumT;
        root.rotation.x = a.recoil * 0.32 + swing * 0.38;
        root.rotation.z = -0.58 * swing + (a.fan ? Math.sin(a.t * 30) * 0.03 : 0);
        root.position.z = a.recoil * 0.07;
      };
      break;
    }
    case 'powerline': {
      const press = list('press', 10).map(lamp), led = lamp(node('led')), pellet = node('pellet');
      update = (_dt, a) => {
        const rel = a.reload; const swing = a.pumpAnim < 1 ? Math.sin(a.pumpAnim * Math.PI) : 0;
        if (rel >= 0) pose('reload', rel); else pose(a.pumpAnim < 1 ? 'pump' : null, a.pumpAnim);
        press.forEach((m, i) => setColor(m, i < a.pumps ? (i < 2 ? 0xff9040 : i < 6 ? 0x40e8ff : 0x60ff80) : 0x141a24));
        setColor(led, a.loaded ? 0x44ff66 : 0xff3322);
        pellet.visible = rel > 0.12 && rel < 0.8;
        root.rotation.x = a.recoil * 0.24 + swing * 0.08 + (rel >= 0 ? 0.14 * Math.sin(rel * Math.PI) : 0);
        root.rotation.z = rel >= 0 ? -0.22 * Math.sin(rel * Math.PI) : 0;
        root.position.z = a.recoil * 0.11;
      };
      break;
    }
    case 'scatter': {
      const shell = node('shell');
      update = (_dt, a) => {
        const pk = ss(0.12, 0.45, a.cycle) * (1 - ss(0.5, 0.88, a.cycle));
        pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        shell.visible = a.cycle > 0.25 && a.cycle < 0.7;
        root.rotation.x = a.recoil * 0.3 + pk * 0.04; root.position.z = a.recoil * 0.1; root.position.y = -pk * 0.01;
      };
      break;
    }
    case 'chaingun': {
      const barrels = node('barrels'); let speed = 0;
      // belt: links ride a curve from the ammo box over the feed tray into the receiver
      const links = list('link', 12), port = node('eject');
      const path = new THREE.CatmullRomCurve3([[-0.128, -0.052, -0.03], [-0.127, -0.004, -0.03], [-0.117, 0.033, -0.03], [-0.096, 0.047, -0.03], [-0.076, 0.033, -0.03], [-0.062, 0.016, -0.03], [-0.036, 0.008, -0.03]].map(p => new THREE.Vector3(p[0], p[1], p[2])));
      let feed = 0, ejectT = 0, next = 0;
      const brassGeo = new THREE.CylinderGeometry(0.0085, 0.0095, 0.052, 10).rotateX(Math.PI / 2);
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xd8a640, metalness: 1, roughness: 0.28 });
      const linkGeo = new THREE.BoxGeometry(0.016, 0.004, 0.03);
      const linkMat = new THREE.MeshStandardMaterial({ color: 0x30343a, metalness: 0.9, roughness: 0.4 });
      const casings = Array.from({ length: 24 }, (_, i) => {
        const mesh = new THREE.Mesh(i % 3 === 2 ? linkGeo : brassGeo, i % 3 === 2 ? linkMat : brassMat); mesh.visible = false; mesh.frustumCulled = false; root.add(mesh);
        return { mesh, v: new THREE.Vector3(), spin: 0, life: 0 };
      });
      update = (dt, a) => {
        speed = lerp(speed, a.spin, Math.min(1, dt * 6));
        const shooting = a.firing && a.ammo > 0;
        if (shooting) feed += dt * 9 * Math.max(0.3, speed);
        links.forEach((l, i) => {
          const u = ((i + feed) % links.length) / links.length;
          l.visible = a.ammo > 0 && (i / links.length) < a.ammoFrac + 0.5;
          l.position.copy(path.getPointAt(u));
          const tan = path.getTangentAt(u); l.rotation.z = Math.atan2(tan.y, tan.x) * 0.8;
        });
        ejectT -= dt;
        if (shooting && speed > 0.3 && ejectT <= 0) {
          ejectT = 0.045;
          const c = casings[next]; next = (next + 1) % casings.length;
          c.mesh.visible = true; c.mesh.position.copy(port.position); c.life = 0.55; c.spin = 12 + Math.random() * 18;
          c.v.set(0.42 + Math.random() * 0.3, 0.25 + Math.random() * 0.3, 0.02 + Math.random() * 0.12);
        }
        for (const c of casings) {
          if (c.life <= 0) continue;
          c.life -= dt; c.v.y -= 2.6 * dt; c.mesh.position.addScaledVector(c.v, dt); c.mesh.rotation.x += c.spin * dt; c.mesh.rotation.y += c.spin * 0.6 * dt;
          if (c.life <= 0) c.mesh.visible = false;
        }
        barrels.rotation.z += dt * speed * 28;
        root.position.set(a.firing ? (Math.random() - 0.5) * 0.004 : 0, a.firing ? (Math.random() - 0.5) * 0.004 : 0, a.recoil * 0.06);
        root.rotation.x = a.recoil * 0.06;
      };
      break;
    }
    case 'rivet': {
      const rivets = list('rv', 18), rest = rivets.map(r => r.position.clone()); let agit = 1;
      update = (dt, a) => {
        pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        const shooting = a.firing || a.recoil > 0.12;
        agit = lerp(agit, shooting ? 9 : 1, Math.min(1, dt * (shooting ? 8 : 1.6)));
        rivets.forEach((r, i) => {
          r.visible = i / rivets.length < a.ammoFrac + 0.06 && a.ammo > 0;
          r.position.copy(rest[i]);
          r.position.x += Math.sin(a.t * (3 + i % 4) + i) * 0.0012 * agit;
          r.position.y += Math.abs(Math.sin(a.t * (4 + i % 5) + i * 2)) * 0.0022 * agit;
          r.rotation.x += dt * agit * 1.6; r.rotation.y += dt * agit * 1.2;
        });
        root.position.z = a.recoil * 0.03; root.rotation.x = a.recoil * 0.07;
      };
      break;
    }
    case 'thumper': {
      const drum = node('drum'), rounds = list('round', 6); let dr = 0;
      update = (dt, a) => {
        pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        dr = lerp(dr, a.shots * Math.PI / 3, Math.min(1, dt * 10)); drum.rotation.z = dr;
        rounds.forEach((r, i) => { r.visible = i < Math.min(6, a.ammo); });
        root.rotation.x = a.recoil * 0.4; root.position.z = a.recoil * 0.06;
      };
      break;
    }
    case 'arc': {
      const rings = list('ring', 4), cells = list('cell', 5);
      const tips = Array.from({ length: 3 }, (_, i) => { const an = i / 3 * Math.PI * 2 + 0.5; return new THREE.Vector3(Math.cos(an) * 0.042, 0.03 + Math.sin(an) * 0.042, -0.76); });
      const arcs = lightning(3, 7, 0xc8ffff); const focus = new THREE.Vector3(0, 0.03, -0.8);
      update = (dt, a) => {
        const f = a.firing ? 1 : 0;
        rings.forEach((r, i) => { r.rotation.z += dt * (1 + f * 12) * (i % 2 ? -1 : 1); r.scale.setScalar(1 + (f ? Math.sin(a.t * 40 + i) * 0.06 : 0)); });
        cells.forEach((c, i) => { c.visible = i / 5 < a.ammoFrac + 0.01; });
        arcs.forEach((l, k) => { l.visible = !!f; if (f) bolt(l, tips[k], focus, 0.03); });
        root.position.set((Math.random() - 0.5) * 0.004 * f, (Math.random() - 0.5) * 0.004 * f, 0); root.rotation.x = a.recoil * 0.05;
      };
      break;
    }
    case 'rocket': {
      const tubes = node('tubes'); let rot = 0;
      update = (dt, a) => {
        pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        rot = lerp(rot, a.shots * Math.PI / 2, Math.min(1, dt * 14)); tubes.rotation.z = rot;
        root.rotation.x = a.recoil * 0.35; root.position.z = a.recoil * 0.1; root.position.y = -a.recoil * 0.02;
      };
      break;
    }
    case 'rail': {
      update = (_dt, a) => {
        const c = cl(a.charge);
        if (c > 0) pose('charge', c); else pose(a.cycle < 1 ? 'fire' : null, a.cycle);
        root.rotation.x = a.recoil * 0.3; root.position.z = a.recoil * 0.12 + c * 0.01; root.position.x = c > 0.05 ? (Math.random() - 0.5) * 0.004 * c : 0;
      };
      break;
    }
    case 'vector': {
      const prongs = node('prongs'), sing = node('singularity'), r0 = node('canring0'), r1 = node('canring1'), cells = list('cell', 8).map(lamp);
      const rays = lightning(5, 2, 0xf3c8ff); const focus = new THREE.Vector3(0, 0, -1.04); let open = 0;
      update = (dt, a) => {
        const f = a.firing ? 1 : 0; open = lerp(open, f, Math.min(1, dt * 9));
        pose(open > 0.01 ? 'charge' : null, open);
        if (!f) prongs.rotation.z += dt * 0.9;
        r0.rotation.x += dt * (2 + f * 8); r0.rotation.y += dt * 1.4; r1.rotation.y -= dt * (1.6 + f * 6);
        sing.scale.setScalar(1 + Math.sin(a.t * 6) * 0.08 + f * (0.5 + 0.4 * Math.sin(a.t * 40)));
        cells.forEach((m, i) => setColor(m, i < a.ammo ? 0xe060ff : 0x140c1c));
        rays.forEach((l, i) => {
          l.visible = open > 0.25; if (!l.visible) return;
          const an = i / 5 * Math.PI * 2 + 0.3 + prongs.rotation.z; const r = (0.085 + open * 0.045) * 0.72;
          bolt(l, new THREE.Vector3(Math.cos(an) * r, Math.sin(an) * r, -0.9), focus, 0);
        });
        root.position.set((Math.random() - 0.5) * 0.012 * f, (Math.random() - 0.5) * 0.012 * f, a.recoil * 0.1 + f * 0.04); root.rotation.x = a.recoil * 0.2;
      };
      break;
    }
    default: break;
  }
  g.userData.id = id;
  return { group: g, muzzle, update, offset: OFFSETS[id] ?? [0.2, -0.2, -0.45] };
}
