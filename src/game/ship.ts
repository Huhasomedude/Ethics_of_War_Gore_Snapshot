/**
 * The player's ship: a walkable first-person interior (Ethics I controller and
 * collision) that replaces the old star map. Sit in the pilot seat and fly.
 */
import * as THREE from 'three';
import { BrushCollisionWorld } from '../../engine/physics/BrushCollisionWorld';
import { PlayerController, addBox } from './ethics';
import { applyEnvironment, getModel } from './assets';
import { PLANETS } from './data';
import type { PlanetId } from './data';
import { audio } from './audio';

const V = THREE.Vector3;
const rand = Math.random;

const BODIES: { id: PlanetId; pos: [number, number, number]; r: number; model?: string; base: number; band: number; rings?: boolean }[] = [
  { id: 'earth', pos: [120, -40, -520], r: 60, model: 'planet_earth', base: 0x2b6fc9, band: 0x3f8f50 },
  { id: 'moon', pos: [360, 30, -600], r: 22, base: 0xa9abb4, band: 0x6c6c78 },
  { id: 'mars', pos: [-520, 20, -900], r: 46, base: 0xb4522e, band: 0x7a3018 },
  { id: 'jupiter', pos: [700, -90, -1500], r: 150, base: 0xd6a066, band: 0x8a5a38 },
  { id: 'saturn', pos: [-1150, 140, -1600], r: 120, base: 0xe0cc88, band: 0xa89458, rings: true },
  { id: 'uranus', pos: [-1500, -160, 500], r: 85, base: 0x8fe0e6, band: 0x66c0d0 },
  { id: 'neptune', pos: [1500, 220, 700], r: 82, model: 'planet_neptune', base: 0x3a5ad0, band: 0x24388a },
  { id: 'pluto', pos: [200, 300, 1900], r: 34, model: 'planet_charon', base: 0xc9a98a, band: 0x6a4a50 },
];

/** ship pose survives leaving and returning to the ship */
const memory = { pos: new V(0, 0, 0), quat: new THREE.Quaternion() };

export interface ShipHud {
  seated: boolean; prompt: string; speed: number; near: PlanetId | null; locked: boolean;
  markers: { id: PlanetId; x: number; y: number; dist: number; visible: boolean; locked: boolean }[];
}
export interface ShipOptions { sens: number; fov: number; unlocked: (id: PlanetId) => boolean; onTravel: (id: PlanetId) => void; onHud: (h: ShipHud) => void }

function planetTexture(base: number, band: number, bands: boolean) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d')!;
  const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
  g.fillStyle = hex(base); g.fillRect(0, 0, 512, 256);
  g.fillStyle = hex(band);
  if (bands) for (let i = 0; i < 26; i++) { g.globalAlpha = 0.2 + rand() * 0.55; g.fillRect(0, rand() * 256, 512, 2 + rand() * 16); }
  else for (let i = 0; i < 320; i++) { g.globalAlpha = 0.15 + rand() * 0.4; g.beginPath(); g.arc(rand() * 512, 20 + rand() * 216, 2 + rand() ** 3 * 34, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Ship {
  private renderer: THREE.WebGLRenderer;
  private room = new THREE.Scene();
  private space = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(75, 1, 0.05, 100);
  private sky = new THREE.PerspectiveCamera(75, 1, 1, 12000);
  private col = new BrushCollisionWorld();
  private mover: PlayerController;
  private keys = new Set<string>();
  private yaw = 0; private pitch = -0.05;
  private seated = false; private paused = false;
  private speed = 0; private turn = new V(); // pitch, yaw, roll rates
  private raf = 0; private last = performance.now(); private hudT = 0; private jump = false;
  private planets: { id: PlanetId; obj: THREE.Object3D; r: number }[] = [];
  private dust: THREE.Points;

  constructor(private container: HTMLElement, private opts: ShipOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); this.renderer.autoClear = false;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
    container.appendChild(this.renderer.domElement);
    this.cam.rotation.order = 'YXZ';

    // interior
    const model = getModel('ship_interior').root; this.room.add(model);
    this.room.add(new THREE.HemisphereLight(0xe4ecff, 0x40332a, 1.5));
    for (const [x, y, z, c, i] of [[0, 3.6, 3, 0xfff0dc, 16], [0, 3.6, -3, 0xfff0dc, 16], [0, 2.4, -8.4, 0x50d8ff, 7], [0, 2.4, 5, 0x60ffb0, 6]]) {
      const l = new THREE.PointLight(c, i, 14, 1.5); l.position.set(x, y, z); this.room.add(l);
    }
    // weapons on the armory rack
    ['rail', 'scatter', 'rocket', 'chaingun', 'arc', 'thumper'].forEach((id, i) => {
      const w = getModel('weapon_' + id).root; for (const n of ['hand_R', 'hand_L']) { const h = w.getObjectByName(n); if (h) h.visible = false; }
      w.position.set(-3.45, 1.05 + Math.floor(i / 2) * 0.8, -2.2 + (i % 2) * 1.9); w.scale.setScalar(1.15); this.room.add(w);
    });

    // collision for walking around
    const c = this.col;
    addBox(c, -5, -1, -11, 5, 0, 7);
    addBox(c, -5, 0, -11, -4.05, 5, 7); addBox(c, 4.05, 0, -11, 5, 5, 7);
    addBox(c, -5, 0, -11, 5, 5, -9.4); addBox(c, -5, 0, 6.25, 5, 5, 7);
    addBox(c, -4, 0, -9.4, -2.7, 1.2, -7.1); addBox(c, 2.7, 0, -9.4, 4, 1.2, -7.1);
    addBox(c, -0.45, 0, -7.85, 0.45, 2, -6.9);
    addBox(c, -4.05, 0, -3.1, -2.95, 3.2, 0.7); addBox(c, 3.0, 0, -2.3, 4.05, 3.2, -0.1);
    addBox(c, -1.15, 0, 5.15, 1.15, 1.1, 6.25);
    addBox(c, -5, 3.9, -11, 5, 5, 7);
    this.mover = new PlayerController({ world: c, syncDoors: () => {} }, 20, []);
    this.mover.ctl.configure({ maxSpeed: 4.6, sprintSpeed: 6.5, jumpHeight: 0.6, slideEnabled: false });
    this.mover.teleport({ x: 0, y: 0, z: 2.5 });

    // space
    const stars = new Float32Array(3600 * 3);
    for (let i = 0; i < 3600; i++) { const v = new V().randomDirection().multiplyScalar(6000); stars.set([v.x, v.y, v.z], i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(stars, 3));
    const starField = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false })); starField.name = 'stars'; this.space.add(starField);
    const dg = new THREE.BufferGeometry(); const dust = new Float32Array(500 * 3);
    for (let i = 0; i < dust.length; i++) dust[i] = (rand() - 0.5) * 160;
    dg.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x9ab8ff, size: 1.2, sizeAttenuation: false, transparent: true, opacity: 0.6 })); this.dust.frustumCulled = false; this.space.add(this.dust);
    const sun = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 20), new THREE.MeshBasicMaterial({ color: 0xfff0b0 })); sun.position.set(-200, 500, 2600); this.space.add(sun);
    const light = new THREE.DirectionalLight(0xfff4e0, 3); light.position.copy(sun.position); this.space.add(light, new THREE.AmbientLight(0x6070a0, 0.8));
    for (const b of BODIES) {
      const g = new THREE.Group(); g.position.set(...b.pos);
      if (b.model) {
        const m = getModel(b.model).root; const s = new THREE.Box3().setFromObject(m).getBoundingSphere(new THREE.Sphere());
        m.scale.multiplyScalar(b.r / Math.max(0.001, s.radius)); g.add(m);
      } else {
        g.add(new THREE.Mesh(new THREE.SphereGeometry(b.r, 48, 32), new THREE.MeshStandardMaterial({ map: planetTexture(b.base, b.band, b.id === 'jupiter' || b.id === 'saturn' || b.id === 'uranus'), roughness: 0.95 })));
      }
      if (b.rings) for (let i = 0; i < 5; i++) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(b.r * (1.35 + i * 0.17), b.r * (1.48 + i * 0.17), 80), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xc8b478 : 0x8a7a50, side: THREE.DoubleSide, transparent: true, opacity: 0.75 }));
        ring.rotation.x = -1.25; g.add(ring);
      }
      this.space.add(g); this.planets.push({ id: b.id, obj: g, r: b.r });
    }
    applyEnvironment(this.renderer, [this.room], 0.35);
    this.resize(); this.bind();
    this.raf = requestAnimationFrame(this.frame);
  }

  private bind() {
    window.addEventListener('keydown', this.onKey); window.addEventListener('keyup', this.onUp); window.addEventListener('resize', this.resize);
    document.addEventListener('mousemove', this.onMove); window.addEventListener('blur', this.onBlur);
    this.renderer.domElement.addEventListener('mousedown', this.lock);
  }
  lock = () => { try { const r = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined; r?.catch?.(() => {}); } catch { /* sandboxed */ } };
  setPaused(p: boolean) { this.paused = p; if (p) { this.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); } }
  private onBlur = () => this.keys.clear();
  private onUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };
  private onKey = (e: KeyboardEvent) => {
    if (this.paused) return;
    if (e.code === 'Space') e.preventDefault();
    if (e.repeat) return; this.keys.add(e.code);
    if (e.code === 'Space') {
      if (this.seated) { this.seated = false; this.speed = 0; this.mover.teleport({ x: 0, y: 0, z: -5.8 }); this.yaw = 0; this.pitch = -0.1; this.keys.delete('Space'); audio.play('equip', 0.6); }
      else this.jump = true;
    }
    if (e.code === 'KeyE') this.use();
  };
  private onMove = (e: MouseEvent) => {
    if (this.paused || (!document.pointerLockElement && !(e.buttons & 1))) return;
    const k = this.opts.sens * 0.0021;
    if (this.seated) { this.turn.y -= e.movementX * k * 0.9; this.turn.x -= e.movementY * k * 0.9; }
    else { this.yaw -= e.movementX * k; this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * k, -1.4, 1.4); }
  };
  private station(): 'seat' | 'armory' | 'augment' | 'terminal' | null {
    const p = this.mover.motion.position;
    if (Math.hypot(p.x, p.z + 7.3) < 1.9) return 'seat';
    if (p.x < -1.7 && p.z > -3.6 && p.z < 1.2) return 'armory';
    if (p.x > 1.7 && p.z > -3.2 && p.z < 0.8) return 'augment';
    if (Math.abs(p.x) < 2 && p.z > 3.8) return 'terminal';
    return null;
  }
  private nearest() {
    let best: { id: PlanetId; gap: number; range: number } | null = null;
    for (const p of this.planets) {
      const gap = p.obj.position.distanceTo(memory.pos) - p.r, range = p.r * 1.3 + 70;
      if (gap < range && (!best || gap < best.gap)) best = { id: p.id, gap, range };
    }
    return best;
  }
  private use() {
    if (!this.seated) { if (this.station() === 'seat') { this.seated = true; this.turn.set(0, 0, 0); audio.play('door', 0.5); } return; }
    const n = this.nearest(); if (!n) return;
    if (this.opts.unlocked(n.id)) { audio.play('portal', 0.8); this.setPaused(true); this.opts.onTravel(n.id); }
  }

  resize = () => {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    for (const c of [this.cam, this.sky]) { c.aspect = w / h; c.fov = this.opts.fov; c.updateProjectionMatrix(); }
  };

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    if (!this.paused) this.update(dt);
    this.render(dt);
  };

  private update(dt: number) {
    const k = this.keys; const axis = (a: string, b: string) => (k.has(a) ? 1 : 0) - (k.has(b) ? 1 : 0);
    if (this.seated) {
      // W/S throttle, A/D bank & turn, mouse steers, Shift boosts
      const boost = k.has('ShiftLeft') ? 2.6 : 1;
      const target = axis('KeyW', 'KeyS') * 140 * boost;
      this.speed += (target - this.speed) * Math.min(1, dt * 1.3);
      const ad = axis('KeyA', 'KeyD');
      const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.clamp(this.turn.x, -0.06, 0.06), THREE.MathUtils.clamp(this.turn.y, -0.06, 0.06) + ad * 0.7 * dt, ad * 0.9 * dt, 'YXZ'));
      this.turn.multiplyScalar(Math.max(0, 1 - dt * 7));
      memory.quat.multiply(rot).normalize();
      const fwd = new V(0, 0, -1).applyQuaternion(memory.quat);
      memory.pos.addScaledVector(fwd, this.speed * dt);
      // planets are solid: stop at the atmosphere
      for (const p of this.planets) { const d = memory.pos.clone().sub(p.obj.position); const min = p.r + 25; if (d.length() < min) memory.pos.copy(p.obj.position).add(d.setLength(min)); }
      if (memory.pos.length() > 3600) memory.pos.setLength(3600);
    } else {
      this.speed *= Math.max(0, 1 - dt * 2);
      this.mover.tick({ forward: axis('KeyW', 'KeyS'), right: -axis('KeyD', 'KeyA'), up: 0, jumpPressed: this.jump, jumpHeld: k.has('Space'), yaw: this.yaw + Math.PI, pitch: this.pitch, sprintHeld: k.has('ShiftLeft') }, dt, { noclip: false, speed: 1 });
    }
    this.jump = false;
    for (const p of this.planets) p.obj.rotation.y += dt * 0.02;
    this.hudT -= dt; if (this.hudT <= 0) { this.hudT = 0.06; this.opts.onHud(this.hud()); }
  }

  private hud(): ShipHud {
    const n = this.nearest(); const s = this.station();
    let prompt = '';
    if (this.seated) prompt = n ? (this.opts.unlocked(n.id) ? `E — Descend to ${PLANETS[n.id].name}` : `${PLANETS[n.id].name} is locked — ${PLANETS[n.id].unlock}`) : 'SPACE — leave the cockpit';
    else if (s === 'seat') prompt = 'E — Take the pilot seat';
    else if (s) prompt = { armory: 'ARMORY — offline until a later refit', augment: 'AUGMENTATION BOARD — offline until a later refit', terminal: 'SHIP COMPUTER — offline until a later refit' }[s];
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const markers = !this.seated ? [] : this.planets.map(p => {
      const v = p.obj.position.clone().sub(memory.pos).applyQuaternion(memory.quat.clone().invert());
      const behind = v.z > 0; const q = v.clone().applyMatrix4(this.sky.projectionMatrix);
      let x = q.x, y = q.y;
      if (behind || Math.abs(x) > 0.9 || Math.abs(y) > 0.85) { const a = Math.atan2(v.y, v.x); x = Math.cos(a) * 0.88; y = Math.sin(a) * 0.82; }
      return { id: p.id, x: (x * 0.5 + 0.5) * w, y: (-y * 0.5 + 0.5) * h, dist: Math.max(0, Math.round(p.obj.position.distanceTo(memory.pos) - p.r)), visible: !behind, locked: !this.opts.unlocked(p.id) };
    });
    return { seated: this.seated, prompt, speed: Math.round(this.speed), near: n?.id ?? null, locked: !!n && !this.opts.unlocked(n.id), markers };
  }

  private render(dt: number) {
    const r = this.renderer;
    if (this.seated) { this.cam.position.set(0, 1.98, -7.35); this.cam.rotation.set(-0.12, 0, 0); }
    else { const p = this.mover.motion.position; this.cam.position.set(p.x, p.y + 1.65, p.z); this.cam.rotation.set(this.pitch, this.yaw, 0); }
    // space is viewed from the ship's pose; the interior is drawn over it
    this.sky.position.copy(memory.pos);
    this.sky.quaternion.copy(memory.quat).multiply(this.cam.quaternion);
    this.space.getObjectByName('stars')!.position.copy(memory.pos);
    const a = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) {
      // keep a box of dust around the ship so speed is readable
      for (let c = 0; c < 3; c++) { const centre = memory.pos.getComponent(c); let v = a.getComponent(i, c); if (v - centre > 80) v -= 160; if (centre - v > 80) v += 160; if (Math.abs(v - centre) > 160) v = centre + (rand() - 0.5) * 160; a.setComponent(i, c, v); }
    }
    a.needsUpdate = dt > 0;
    r.clear(); r.render(this.space, this.sky); r.clearDepth(); r.render(this.room, this.cam);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey); window.removeEventListener('keyup', this.onUp); window.removeEventListener('resize', this.resize);
    document.removeEventListener('mousemove', this.onMove); window.removeEventListener('blur', this.onBlur);
    if (document.pointerLockElement) document.exitPointerLock();
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
