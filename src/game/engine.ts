import * as THREE from 'three';
import { PLANETS, ENEMY_BY_ID, BOSSES, POLITICIANS, WEAPONS, WEAPON_BY_ID, AMMO_MAX } from './data';
import type { PlanetId, Planet, EnemyDef, AmmoType, ProjDef } from './data';
import { generateLevel, buildLevelMesh, auditTrees, stairHeightAt, CELL, CRATE_H, CORR_H, T_WALL, T_FLOOR, T_DOOR, T_DOORO, T_SECRET, T_CRATE, T_PILLAR, T_TREE, T_CLIFF, T_VOID, isSolidT, levelUniforms } from './level';
import type { LevelData } from './level';
import { buildWeaponModel } from './weaponModels';
import type { WeaponModel } from './weaponModels';
import { buildCreature } from './creatures';
import type { CreatureModel } from './creatures';
import { audio } from './audio';
import { glowTexture } from './textures';
import { updateEnemy } from './ai';
import type { MPGameCfg } from './net';
import { ARENA_LOADOUT, ARENAS, buildArenaDetails, generateArena } from './arena';
import { applyEnvironment, getModel, tint } from './assets';
import { NetSync } from './netsync';
import type { Target } from './netsync';
import { LevelCollision, Navigation, PlayerController, DebrisPhysics } from './ethics';
import { LightRig } from './lighting';
import { Gore } from './gore';
import { Takedown } from './executions';
import type { TakedownHud } from './executions';

const V3 = THREE.Vector3;
type V3 = THREE.Vector3;
const rand = Math.random;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const hashStr = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export interface Settings { gore?: boolean; sens: number; fov: number; volume: number; music: number; difficulty: 0 | 1 | 2 }
export interface Inventory { owned: string[]; ammo: Record<string, number>; armor: number }
export interface LevelStats { kills: number; totalKills: number; secrets: number; totalSecrets: number; time: number }
export interface DevFlags { enabled: boolean; god: boolean; infAmmo: boolean; noclip: boolean; reveal: boolean; speed: number; timeScale: number; stats: boolean }
export interface HudState {
  hp: number; armor: number; weaponIdx: number; ammoText: string; ammoLabel: string; owned: boolean[]; ammos: Record<string, number>; maxAmmo: Record<string, number>;
  pumps: number; loaded: boolean; loadP: number; revMag: number; kills: number; totalKills: number; secrets: number; totalSecrets: number; time: number;
  banner: { title: string; text: string } | null; msg: string; hit: number; hitHead: boolean; hurt: number; pickup: number; warp: number; zoom: boolean; ads: number; charge: number;
  boss: { name: string; title: string; hp: number; max: number } | null; mp: { mode: string; code: string; kills: number; deaths: number; peers: { name: string; color: string; hp: number; kills: number; deaths: number; dead: boolean }[] } | null; stamina: number; exhausted: boolean; sprinting: boolean; fps: number; dead: boolean; slow: boolean; levelName: string; planet: string; level: number;
  devInfo: string; portalOpen: boolean; vecCharge: number; fists: boolean; take: TakedownHud | null;
}
export interface GameCallbacks { onHud: (h: HudState) => void; onComplete: (s: LevelStats, inv: Inventory) => void; onDead: () => void; onPause: () => void; onHostLost?: () => void }
export interface GameOptions { planet: PlanetId; level: number; inv: Inventory; settings: Settings; dev: boolean; cb: GameCallbacks; mp?: MPGameCfg | null }

export interface Enemy {
  id: number; def: EnemyDef; pos: THREE.Vector3; vel: THREE.Vector3; kb: THREE.Vector3; yaw: number; hp: number; maxHp: number;
  state: 'dormant' | 'idle' | 'chase' | 'attack' | 'dead'; room: number; ambush: boolean; awake: boolean; model: CreatureModel | null;
  t: number; atkCD: number; atkT: number; atkDone: boolean; painT: number; flash: number; deadT: number; seed: number; los: boolean; losT: number;
  strafe: number; strafeT: number; blinkCD: number; mode: 'walk' | 'windup' | 'leap' | 'cwind' | 'charge' | 'stun' | 'swing'; modeT: number; dirX: number; dirZ: number; vy: number;
  targetId?: string | null; isBoss: boolean; phase: number; summonCD: number; burst: number; burstT: number; pattern: string; removed: boolean; counted: boolean; moveAmt: number; tauntT: number; hitOnce: boolean; moved: number; summoned: boolean;
  snapPos?: THREE.Vector3; snapYaw: number;
}
interface Proj { ghost?: boolean; owner?: string; obj: THREE.Object3D; pos: THREE.Vector3; vel: THREE.Vector3; hostile: boolean; dmg: number; life: number; radius: number; grav: number; bounce: boolean; fuse: number; splash: number; style: string; slow: boolean; trailT: number; color: number; spin: number }
export interface Pickup { id: number; pendingT: number; kind: string; ammo?: AmmoType; weapon?: string; value: number; obj: THREE.Object3D; pos: THREE.Vector3; t: number; taken: boolean; respawnT: number; secret: boolean }
interface FX { obj: THREE.Object3D; life: number; max: number; kind: 'beam' | 'blast' | 'ring' | 'sprite'; s0: number; s1: number; mat?: THREE.Material & { opacity: number } }
interface RayHit { t: number; nx: number; ny: number; nz: number; hit: boolean }

// ============================================================ particles
class Particles {
  floorFn: ((x: number, z: number) => number) | null = null;
  N = 900; mesh: THREE.InstancedMesh; pos = new Float32Array(this.N * 3); vel = new Float32Array(this.N * 3); life = new Float32Array(this.N); max = new Float32Array(this.N); size = new Float32Array(this.N); grav = new Float32Array(this.N); cur = 0;
  private d = new THREE.Object3D(); private c = new THREE.Color();
  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), this.N);
    this.mesh.frustumCulled = false; for (let i = 0; i < this.N; i++) { this.mesh.setColorAt(i, this.c.setRGB(1, 1, 1)); this.d.scale.setScalar(0); this.d.updateMatrix(); this.mesh.setMatrixAt(i, this.d.matrix); }
    scene.add(this.mesh);
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, color: number, grav: number) {
    const i = this.cur; this.cur = (this.cur + 1) % this.N; const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z; this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz; this.life[i] = life; this.max[i] = life; this.size[i] = size; this.grav[i] = grav;
    this.mesh.setColorAt(i, this.c.setHex(color)); if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  burst(p: THREE.Vector3, n: number, color: number, speed: number, life: number, size: number, grav = 12, up = 0.3) {
    for (let i = 0; i < n; i++) { const a = rand() * 6.283, b = rand() * 2 - 1 + up, s = speed * (0.3 + rand() * 0.7); const r = Math.sqrt(Math.max(0, 1 - clamp(b, -1, 1) ** 2)); this.emit(p.x, p.y, p.z, Math.cos(a) * r * s, clamp(b, -1, 1) * s, Math.sin(a) * r * s, life * (0.5 + rand() * 0.5), size * (0.5 + rand()), color, grav); }
  }
  update(dt: number) {
    for (let i = 0; i < this.N; i++) {
      const k = i * 3; const d = this.d;
      if (this.life[i] > 0) {
        this.life[i] -= dt; this.vel[k + 1] -= this.grav[i] * dt; this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
        const fl = (this.floorFn ? this.floorFn(this.pos[k], this.pos[k + 2]) : 0) + 0.04;
        if (this.pos[k + 1] < fl) { this.pos[k + 1] = fl; this.vel[k + 1] *= -0.3; this.vel[k] *= 0.6; this.vel[k + 2] *= 0.6; }
        d.position.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]); d.scale.setScalar(this.size[i] * Math.max(0, this.life[i] / this.max[i])); d.rotation.set(i, i * 2, 0);
      } else d.scale.setScalar(0);
      d.updateMatrix(); this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Game {
  opts: GameOptions; settings: Settings; cb: GameCallbacks; planet: Planet; levelNum: number;
  container: HTMLElement; renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera; wScene = new THREE.Scene(); wCamera: THREE.PerspectiveCamera;
  lv!: LevelData; lvGroup!: THREE.Group; particles!: Particles; dev: DevFlags;
  player = { pos: new V3(), vel: new V3(), yaw: 0, pitch: 0, hp: 100, armor: 0, onGround: true, stamina: 1, sprinting: false, exhausted: false, sprintK: 0, regenDelay: 0, slowT: 0, dead: false, bob: 0, deadT: 0, landKick: 0, pitchKick: 0, safePos: new V3(), onLadder: false, ladderCD: 0 };
  enemies: Enemy[] = []; projs: Proj[] = []; pickups: Pickup[] = []; fx: FX[] = [];
  col!: LevelCollision; nav!: Navigation; mover!: PlayerController; debris!: DebrisPhysics; lights!: LightRig; gore!: Gore; takedown!: Takedown;
  mannequin: { model: CreatureModel; t: number } | null = null; lastBlastAt = -9; crouchK = 0; fists = false; punchT = 1; punchSide = 0; fistsModel: THREE.Group | null = null; jumpEdge = false;
  keys = new Set<string>(); mouse = { left: false, right: false }; fireEdge = false; altEdge = false;
  paused = true; finished = false; fallbackLook = false; time = 0; fps = 60; raf = 0; last = 0; hudT = 0; mapT = 0;
  owned: Set<string>; ammo: Record<string, number>;
  cur = 0; lastW = 0; swap = -1; swapTo = 0; swapped = false; fireCD = 0; recoil = 0; cycle = 1; cycleDur = 0.3; shots = 0; flashT = 0; spin = 0; charge = 0; fanning = false; zoom = false;
  revMag = 6; revReload = -1; revEjected = false; sprintPose = 0; spinWasFiring = false; plPumps = 0; plLoaded = true; plLoadT = -1; plPumpT = 1; plPumpCD = 0; plHoldWait = 0; ads = 0; arcOn = false; arcT = 0;
  vec = { active: false, t: 0, dur: 2.4, pos: new V3(), dir: new V3(), origin: new V3() }; enemyTime = 1; warp = 0; vecMesh: THREE.Group | null = null;
  models = new Map<string, WeaponModel>(); flashSprites = new Map<string, THREE.Sprite>(); wHolder = new THREE.Group();
  kills = 0; totalKills = 0; secretsFound = 0; noiseT = 0; hpMul = 1; dmgMul = 1; shake = 0; hurt = 0; pickupFlash = 0; hit = 0; hitHead = false; flashLight!: THREE.PointLight; flashBoost = 0;
  message = ''; msgT = 0; banner: { title: string; text: string; t: number } | null = null; bossRef: Enemy | null = null; portalOpen = true; portal!: THREE.Group; portalRings: THREE.Object3D[] = []; exitPos = new V3(); elevator: THREE.Group | null = null; elevDoors: THREE.Object3D[] = []; exitT = -1;
  explored!: Uint8Array; minimap: HTMLCanvasElement | null = null; enemyId = 0; rh: RayHit = { t: 0, nx: 0, ny: 0, nz: 0, hit: false };
  mpCfg: MPGameCfg | null = null; net: NetSync | null = null; netApplying = false; spawnPoints: THREE.Vector3[] = []; levelPickups = 0; pickupId = 0; difficulty: 0 | 1 | 2 = 1; ticker: Worker | null = null;
  arenaDetails: THREE.Group | null = null;
  stars!: THREE.Points; sky!: THREE.Sprite; skyLandmarks!: THREE.Group; wasLocked = false; lookDX = 0; lookDY = 0; swayX = 0; swayY = 0; startedAt = 0; bossName = ''; secretMat: THREE.Material | null = null; revealMat = new THREE.MeshBasicMaterial({ color: 0xff00ff });

  constructor(container: HTMLElement, opts: GameOptions) {
    this.container = container; this.opts = opts; this.settings = opts.settings; this.cb = opts.cb; this.planet = PLANETS[opts.planet]; this.levelNum = opts.level;
    this.dev = { enabled: opts.dev, god: false, infAmmo: false, noclip: false, reveal: false, speed: 1, timeScale: 1, stats: opts.dev };
    this.mpCfg = opts.mp ?? null;
    this.owned = new Set(this.mpCfg?.mode === 'arena' ? ARENA_LOADOUT.owned : opts.inv.owned);
    this.ammo = this.mpCfg?.mode === 'arena' ? { ...ARENA_LOADOUT.ammo } : { ...opts.inv.ammo };
    this.player.armor = this.mpCfg?.mode === 'arena' ? 25 : opts.inv.armor;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement); this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    this.camera = new THREE.PerspectiveCamera(this.settings.fov, 1, 0.05, 500); this.camera.rotation.order = 'YXZ';
    this.wCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
    this.resize(); audio.init(); audio.setVolumes(this.settings.volume, this.settings.music);
    this.buildWorld(); this.bind();
    this.equipInstant(this.mpCfg?.mode === 'arena' ? 0 : this.bestWeaponIndex());
    this.difficulty = this.mpCfg?.difficulty ?? this.settings.difficulty; const d = this.difficulty; this.dmgMul = [0.6, 1, 1.5][d] * (this.planet.id === 'moon' ? 1.5 : 1 + 0.03 * this.planet.tier);
    this.hpMul = [0.85, 1, 1.2][d] * (this.planet.id === 'moon' ? 2.2 : 1 + 0.05 * this.planet.tier + 0.012 * this.levelNum);
    this.enemies.forEach(e => { if (!e.isBoss) e.hp = e.maxHp = e.def.hp * this.hpMul; });
    this.setupMultiplayer();
    applyEnvironment(this.renderer, [this.scene, this.wScene]);
    this.banner = this.lv.arena
      ? { title: this.lv.arena.name, text: ARENAS[this.planet.id].feature, t: 7 }
      : { title: `${this.planet.name} · ${this.levelNum}/${this.planet.levels}`, text: `${this.lv.name}${this.planet.beats[this.levelNum] ? ' — ' + this.planet.beats[this.levelNum] : ''}`, t: 7 };
    this.updateCamera(0.016);
    this.last = performance.now(); this.startedAt = 0; this.raf = requestAnimationFrame(this.frame);
    // a hidden tab gets no animation frames: keep a multiplayer world running anyway
    // (timers in a Web Worker are not throttled the way page timers are in background tabs)
    if (this.mpCfg) {
      const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'], { type: 'text/javascript' }));
      this.ticker = new Worker(url); URL.revokeObjectURL(url);
      this.ticker.onmessage = () => { if (document.hidden) this.step(performance.now()); };
    }
    this.net?.start();
  }

  bestWeaponIndex() { for (let i = WEAPONS.length - 1; i >= 0; i--) if (this.owned.has(WEAPONS[i].id) && WEAPONS[i].id !== 'vector') return i; return 0; }

  // ============================================================ world
  buildWorld() {
    const pl = this.planet, th = pl.theme; const seed = hashStr(pl.id + ':' + this.levelNum);
    this.lv = this.mpCfg?.mode === 'arena' ? generateArena(pl.id) : generateLevel(pl.id, this.levelNum, seed, this.mpCfg ? [...this.mpCfg.owned] : [...this.owned]);
    const lv = this.lv;
    this.lvGroup = buildLevelMesh(lv, pl); this.scene.add(this.lvGroup);
    if (lv.arena) { this.arenaDetails = buildArenaDetails(pl.id); this.scene.add(this.arenaDetails); }
    this.lights = new LightRig(this.scene, this.renderer, pl, lv);
    this.flashLight = new THREE.PointLight(0xffaa55, 0, 36, 1.6); this.scene.add(this.flashLight);
    this.wScene.add(new THREE.HemisphereLight(0xdfe8ff, 0x50402e, 1.7)); const wd = new THREE.DirectionalLight(0xfff4e8, 2.6); wd.position.set(0.5, 1, 0.8); this.wScene.add(wd); this.wScene.add(this.wHolder);
    // stars + sky body
    const sp = new Float32Array(900); for (let i = 0; i < 300; i++) { const a = rand() * 6.283, b = Math.acos(rand() * 1.8 - 0.9), r = 300; sp[i * 3] = Math.sin(b) * Math.cos(a) * r; sp[i * 3 + 1] = Math.cos(b) * r; sp[i * 3 + 2] = Math.sin(b) * Math.sin(a) * r; }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.8, sizeAttenuation: false, fog: false })); this.stars.frustumCulled = false; this.scene.add(this.stars);
    this.sky = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: th.lamp, fog: false, depthWrite: false, transparent: true, opacity: 0.85 })); this.sky.scale.setScalar(pl.id === 'earth' ? 90 : 60); this.scene.add(this.sky);
    this.skyLandmarks = this.buildSkyLandmarks(pl.id); this.scene.add(this.skyLandmarks);
    this.particles = new Particles(this.scene); this.particles.floorFn = (x, z) => this.floorAt(x, z);
    // player
    this.player.pos.set(lv.spawn.x, lv.spawn.y, lv.spawn.z); this.player.safePos.copy(this.player.pos); this.player.yaw = lv.spawn.yaw; this.player.hp = Math.max(100, this.opts.inv.armor ? 100 : 100);
    // enemies
    const boss = BOSSES[pl.bossId];
    lv.enemies.forEach(s => { const d = ENEMY_BY_ID[s.def]; const e = this.makeEnemy(d, s.x, s.z, s.room, s.ambush, s.y); e.counted = true; this.totalKills++; this.enemies.push(e); });
    if (lv.isBoss && lv.bossPos) {
      const name = pl.id === 'earth' ? POLITICIANS[seed % POLITICIANS.length] : boss.name; this.bossName = name;
      const bd: EnemyDef = { id: 'boss_' + boss.id, name, size: 'boss', hp: boss.hp, speed: boss.speed, dmg: boss.dmg, ai: 'shooter', radius: boss.radius, height: boss.height, look: boss.look, rate: 1.6, range: 60, intro: [0, 0], weight: 0, flying: boss.flying, hover: boss.flying ? 3.5 : undefined, blurb: boss.title, proj: { speed: 22, dmg: boss.dmg, color: boss.color, size: 0.3, style: 'orb' } };
      const e = this.makeEnemy(bd, lv.bossPos.x, lv.bossPos.z, lv.rooms.length ? lv.rooms.findIndex(r => r.kind === 'boss') : 0, false); e.isBoss = true; e.counted = true; e.hp = e.maxHp = bd.hp * [0.8, 1, 1.25][this.mpCfg?.difficulty ?? this.settings.difficulty]; this.totalKills++;
      this.bossRef = e; this.enemies.push(e); this.portalOpen = false;
    }
    // pickups
    lv.pickups.forEach(p => this.makePickup(p.kind, p.value, p.x, p.z, p.ammo, p.weapon, p.secret, p.y));
    this.levelPickups = this.pickups.length;
    // exit portal
    this.exitPos.set(lv.exit.x, this.floorAt(lv.exit.x, lv.exit.z), lv.exit.z);
    this.portal = new THREE.Group(); this.portal.position.copy(this.exitPos);
    const gate = getModel('portal').root; this.portal.add(gate);
    this.portalRings = [0, 1, 2].map(i => gate.getObjectByName('ring' + i) ?? new THREE.Object3D());
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 10, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x66ffcc, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); beam.position.y = 5; this.portal.add(beam);
    this.portal.visible = this.portalOpen && lv.exitKind === 'portal' && !lv.arena; this.scene.add(this.portal);
    if (lv.exitKind === 'elevator') this.buildElevator();
    this.col = new LevelCollision(lv); this.nav = new Navigation(lv);
    this.mover = new PlayerController(this.col, th.gravity, lv.ladders); this.mover.teleport(this.player.pos);
    this.debris = new DebrisPhysics(lv, th.gravity); this.gore = new Gore(this); this.takedown = new Takedown(this);
    this.explored = new Uint8Array(lv.W * lv.H);
    lv.secrets.forEach(s => { s.mesh!.userData.mat = s.mesh!.material; });
    audio.startMusic(pl.music, seed);
  }

  makeEnemy(def: EnemyDef, x: number, z: number, room: number, ambush: boolean, baseY?: number): Enemy {
    const fl = !!def.flying;
    const by = baseY !== undefined ? baseY : this.floorAt(x, z);
    return {
      id: this.enemyId++, def, pos: new V3(x, by + (fl ? 1 + (def.hover ?? 2) - def.height / 2 : 0), z), vel: new V3(), kb: new V3(), yaw: rand() * 6.28, hp: def.hp, maxHp: def.hp, state: ambush ? 'dormant' : 'idle', room, ambush, awake: false, model: null,
      t: rand() * 10, atkCD: 0.5 + rand(), atkT: -1, atkDone: false, painT: 0, flash: 0, deadT: 0, seed: rand() * 6.28, los: false, losT: rand() * 0.2, strafe: rand() < 0.5 ? 1 : -1, strafeT: 1 + rand() * 2, blinkCD: 2 + rand() * 3,
      snapYaw: 0, mode: 'walk', modeT: 0, dirX: 0, dirZ: 1, vy: 0, isBoss: false, phase: 1, summonCD: 6, burst: 0, burstT: 0, pattern: '', removed: false, counted: false, moveAmt: 0, tauntT: 12, hitOnce: false, moved: 0, summoned: false,
    };
  }
  ensureModel(e: Enemy) {
    if (e.model) return; const d = e.def;
    e.model = buildCreature(e.isBoss ? 'boss_' + d.id.replace('boss_', '') : 'enemy_' + d.id, d.look.kind, d.height); this.scene.add(e.model.group);
  }
  spawnEnemy(id: string, x: number, z: number, awake = true, summoned = true) {
    const d = ENEMY_BY_ID[id]; if (!d) return null; const e = this.makeEnemy(d, x, z, -1, false); e.hp = e.maxHp = d.hp * this.hpMul; e.summoned = summoned; if (awake) { e.awake = true; e.state = 'chase'; }
    this.enemies.push(e); this.particles.burst(new V3(x, 1, z), 14, d.look.glow, 6, 0.6, 0.18, 2); audio.play('teleport', 0.5); return e;
  }
  wakeEnemy(e: Enemy) {
    if (e.awake) return; e.awake = true; e.state = 'chase';
    if (e.isBoss) { this.banner = { title: e.def.name, text: e.def.blurb, t: 5 }; audio.play('bossTaunt', 1); this.msg(BOSSES[this.planet.bossId].taunts[0], 4); }
  }
  // wake a pack when one member notices you
  alertNear(e: Enemy) { for (const o of this.enemies) if (!o.awake && o.state === 'idle' && o.room === e.room && e.room >= 0) this.wakeEnemy(o); }

  makePickup(kind: string, value: number, x: number, z: number, ammo?: AmmoType, weapon?: string, secret = false, baseY?: number): Pickup {
    const g = new THREE.Group(); let y = 0.7;
    if (kind === 'health' || kind === 'armor') g.add(getModel('pickup_' + kind).root);
    else if (kind === 'ammo') { g.add(getModel('pickup_ammo_' + (ammo ?? 'bullets')).root); if (ammo === 'vector') y = 1.0; }
    else if (kind === 'weapon' && weapon) {
      const m = buildWeaponModel(weapon, false); m.group.scale.setScalar(1.3); m.group.rotation.y = -Math.PI / 2; m.group.position.set(-0.1, 0, 0); g.add(m.group); y = 1.3;
      const col = new THREE.Color(WEAPON_BY_ID[weapon].css);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 14, 16, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); beam.position.y = 6; g.add(beam);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 })); sp.scale.setScalar(2.8); g.add(sp);
    }
    g.position.set(x, y, z); this.scene.add(g);
    const fy = baseY !== undefined ? baseY : this.floorAt(x, z); g.position.y += fy;
    const k: Pickup = { id: this.pickupId++, pendingT: 0, kind, ammo, weapon, value, obj: g, pos: new V3(x, fy, z), t: rand() * 6, taken: false, respawnT: 0, secret };
    this.pickups.push(k); return k;
  }

  // ============================================================ events
  bind() {
    window.addEventListener('keydown', this.onKeyDown); window.addEventListener('keyup', this.onKeyUp); window.addEventListener('mousedown', this.onMouseDown); window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove); window.addEventListener('wheel', this.onWheel, { passive: true }); window.addEventListener('contextmenu', this.onCtx); window.addEventListener('resize', this.resize);
    document.addEventListener('pointerlockchange', this.onLock); document.addEventListener('pointerlockerror', this.onLockErr); window.addEventListener('blur', this.onBlur);
  }
  unbind() {
    window.removeEventListener('keydown', this.onKeyDown); window.removeEventListener('keyup', this.onKeyUp); window.removeEventListener('mousedown', this.onMouseDown); window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove); window.removeEventListener('wheel', this.onWheel); window.removeEventListener('contextmenu', this.onCtx); window.removeEventListener('resize', this.resize);
    document.removeEventListener('pointerlockchange', this.onLock); document.removeEventListener('pointerlockerror', this.onLockErr); window.removeEventListener('blur', this.onBlur);
  }
  onBlur = () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; };
  onCtx = (e: Event) => { if (!this.paused) e.preventDefault(); };
  onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Escape') { if (!this.paused && !document.pointerLockElement) { this.setPaused(true); this.cb.onPause(); } return; }
    if (this.paused) return; if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (e.repeat) return; this.keys.add(e.code);
    if (e.code === 'Space') this.jumpEdge = true;
    if (this.takedown.active) { if (e.code === 'KeyE') this.takedown.regrab(); if (e.code === 'KeyF') this.takedown.release(); return; }
    if (e.code === 'KeyF') { this.toggleFists(); return; }
    if (this.fists) {
      if (e.code === 'KeyE') { if (!this.takedown.tryGrab()) this.useKey(); return; }
      if (/^(Digit\d|KeyQ)$/.test(e.code)) this.toggleFists();
    }
    const m = /^Digit(\d)$/.exec(e.code); if (m) { const n = +m[1]; this.selectWeapon(n === 0 ? 9 : n - 1); }
    if (e.code === 'KeyR') this.reloadKey(); if (e.code === 'KeyE') this.useKey(); if (e.code === 'KeyQ') this.selectWeapon(this.lastW);
  };
  onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };
  onMouseDown = (e: MouseEvent) => { if (this.paused) return; if (this.takedown.active) { if (e.button === 0) this.takedown.click(); if (e.button === 2) this.takedown.release(); return; } if (this.fists) { if (e.button === 0 && !this.player.dead) this.punch(); return; } if (e.button === 0) { this.mouse.left = true; this.fireEdge = true; } if (e.button === 2) { this.mouse.right = true; this.altEdge = true; } };
  onMouseUp = (e: MouseEvent) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; };
  onMouseMove = (e: MouseEvent) => {
    if (this.paused || this.player.dead) return; if (!document.pointerLockElement && !this.fallbackLook) return;
    const k = this.settings.sens * 0.0021 * (this.zoom ? 0.4 : this.ads > 0.3 ? 0.65 : 1); this.player.yaw -= e.movementX * k; this.player.pitch = clamp(this.player.pitch - e.movementY * k, -1.5, 1.5); this.lookDX += e.movementX; this.lookDY += e.movementY;
  };
  onWheel = (e: WheelEvent) => { if (this.paused) return; const dir = e.deltaY > 0 ? 1 : -1; let i = this.cur; for (let n = 0; n < 10; n++) { i = (i + dir + 10) % 10; if (this.owned.has(WEAPONS[i].id)) { this.selectWeapon(i); break; } } };
  autoTry = false; retried = false;
  onLock = () => { const locked = !!document.pointerLockElement; if (locked) this.fallbackLook = false; if (!locked && this.wasLocked && !this.paused) { this.setPaused(true); this.cb.onPause(); } this.wasLocked = locked; };
  onLockErr = () => {
    if (this.autoTry) { this.autoTry = false; if (!this.paused) { this.setPaused(true); this.cb.onPause(); } return; }
    this.fallbackLook = true;
    if (!this.retried) { this.retried = true; window.setTimeout(() => { if (!this.paused && !document.pointerLockElement) this.lock(); }, 1300); }
  };
  resize = () => { const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.wCamera.aspect = w / h; this.wCamera.updateProjectionMatrix(); };
  lock() { try { const r = this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined; if (r && r.catch) r.catch(() => this.onLockErr()); } catch { this.onLockErr(); } }
  resume(auto = false) { this.paused = false; this.autoTry = auto; this.retried = false; this.lock(); this.last = performance.now(); audio.init(); }
  setPaused(p: boolean) { this.paused = p; if (p) { this.keys.clear(); this.mouse.left = this.mouse.right = false; this.fanning = false; this.zoom = false; this.stopArc(); if (document.pointerLockElement) document.exitPointerLock(); } }
  dispose() {
    this.net?.dispose(); this.ticker?.terminate();
    cancelAnimationFrame(this.raf); this.unbind(); audio.stopMusic(); audio.arcStop(); if (document.pointerLockElement) document.exitPointerLock();
    this.enemies.forEach(e => e.model?.dispose()); this.gore.dispose(); this.debris.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
  getInventory(): Inventory { return { owned: [...this.owned], ammo: { ...this.ammo }, armor: Math.round(this.player.armor) }; }
  msg(t: string, d = 2.6) { this.message = t; this.msgT = d; }

  // ============================================================ spatial helpers
  tileAt(cx: number, cz: number) { const lv = this.lv; if (cx < 0 || cz < 0 || cx >= lv.W || cz >= lv.H) return T_WALL; return lv.tiles[cz * lv.W + cx]; }
  tileWorld(x: number, z: number) { return this.tileAt(Math.floor(x / CELL), Math.floor(z / CELL)); }
  floorAt(x: number, z: number) {
    const lv = this.lv; const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    if (cx < 0 || cz < 0 || cx >= lv.W || cz >= lv.H) return lv.env === 'skybridge' ? -999 : 0;
    if (lv.tiles[cz * lv.W + cx] === T_VOID) return -999;
    const fx = x / CELL - 0.5, fz = z / CELL - 0.5; const x0 = Math.floor(fx), z0 = Math.floor(fz); const tx = fx - x0, tz = fz - z0;
    const h = (gx: number, gz: number) => {
      const ix = clamp(gx, 0, lv.W - 1), iz = clamp(gz, 0, lv.H - 1);
      const id = iz * lv.W + ix;
      return lv.tiles[id] === T_VOID ? lv.floorH[cz * lv.W + cx] : lv.floorH[id];
    };
    return lerp(lerp(h(x0, z0), h(x0 + 1, z0), tx), lerp(h(x0, z0 + 1), h(x0 + 1, z0 + 1), tx), tz);
  }
  groundAt(x: number, z: number, curY = 0) {
    let best = this.floorAt(x, z);
    if (best > -900 && this.tileWorld(x, z) === T_CRATE) best += CRATE_H;
    for (const st of this.lv.stairs) {
      if (x >= st.x0 - 0.2 && x <= st.x1 + 0.2 && z >= st.z0 - 0.2 && z <= st.z1 + 0.2) {
        const sy = stairHeightAt(st, x, z);
        if (curY >= sy - 0.9 && sy > best) best = sy;
      }
    }
    for (const dk of this.lv.decks) {
      if (x >= dk.x0 && x <= dk.x1 && z >= dk.z0 && z <= dk.z1 && curY >= dk.y - 0.75 && dk.y > best) best = dk.y;
    }
    return best;
  }
  ceilAt(x: number, z: number, curY = 0) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL); const lv = this.lv; if (cx < 0 || cz < 0 || cx >= lv.W || cz >= lv.H) return 1e4;
    const i = cz * lv.W + cx; if (lv.tiles[i] === T_VOID) return 1e4;
    let c = lv.sky[i] ? lv.floorH[i] + 80 : lv.ceil[i];
    for (const dk of lv.decks) {
      if (x >= dk.x0 && x <= dk.x1 && z >= dk.z0 && z <= dk.z1 && curY < dk.y - dk.thick - 0.1) c = Math.min(c, dk.y - dk.thick);
    }
    return c;
  }
  resolve(pos: THREE.Vector3, r: number, feetY: number): boolean { return this.col.pushOut(pos, r, feetY); }
  solidAtPoint(x: number, y: number, z: number) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL); const lv = this.lv; if (cx < 0 || cz < 0 || cx >= lv.W || cz >= lv.H) return false;
    const i = cz * lv.W + cx; const t = lv.tiles[i];
    for (const dk of lv.decks) if (x >= dk.x0 && x <= dk.x1 && z >= dk.z0 && z <= dk.z1 && y >= dk.y - dk.thick && y <= dk.y) return true;
    for (const st of lv.stairs) if (x >= st.x0 && x <= st.x1 && z >= st.z0 && z <= st.z1 && y >= st.y0 && y <= stairHeightAt(st, x, z)) return true;
    if (t === T_VOID) return false;
    if (y < lv.floorH[i]) return true;
    if (t === T_TREE) { const ddx = x - (cx + 0.5) * CELL, ddz = z - (cz + 0.5) * CELL; return ddx * ddx + ddz * ddz < 0.36 && y < lv.floorH[i] + 3.2; }
    if (isSolidT(t)) { if ((t === T_WALL || t === T_PILLAR || t === T_CLIFF) && y > lv.wallTop[i]) return false; return true; }
    if (t === T_CRATE && y < lv.floorH[i] + CRATE_H) return true;
    if (!lv.sky[i] && y > lv.ceil[i]) return true;
    return false;
  }
  private rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, max: number): number | null {
    const invx = dx !== 0 ? 1 / dx : 1e9, invy = dy !== 0 ? 1 / dy : 1e9, invz = dz !== 0 ? 1 / dz : 1e9;
    const tx1 = (x0 - ox) * invx, tx2 = (x1 - ox) * invx, ty1 = (y0 - oy) * invy, ty2 = (y1 - oy) * invy, tz1 = (z0 - oz) * invz, tz2 = (z1 - oz) * invz;
    const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
    const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
    if (tmax < 0 || tmin > tmax || tmin > max) return null;
    return Math.max(0, tmin);
  }
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): RayHit {
    const h = this.rh; h.t = max; h.nx = 0; h.ny = 0; h.nz = 0; h.hit = false; const lv = this.lv; const W = lv.W;
    let subT = max;
    for (const dk of lv.decks) { const t = this.rayBox(ox, oy, oz, dx, dy, dz, dk.x0, dk.y - dk.thick, dk.z0, dk.x1, dk.y, dk.z1, subT); if (t !== null && t < subT) { subT = t; h.ny = dy > 0 ? -1 : 1; } }
    for (const st of lv.stairs) { const t = this.rayBox(ox, oy, oz, dx, dy, dz, st.x0, st.y0, st.z0, st.x1, st.y1, st.z1, subT); if (t !== null && t < subT) { subT = t; h.ny = 1; } }
    let cx = Math.floor(ox / CELL), cz = Math.floor(oz / CELL); const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? CELL / Math.abs(dx) : Infinity, tdz = dz !== 0 ? CELL / Math.abs(dz) : Infinity;
    let tmx = dx > 0 ? ((cx + 1) * CELL - ox) / dx : dx < 0 ? (cx * CELL - ox) / dx : Infinity; let tmz = dz > 0 ? ((cz + 1) * CELL - oz) / dz : dz < 0 ? (cz * CELL - oz) / dz : Infinity;
    let tE = 0, nx = 0, nz = 0;
    for (let i = 0; i < 500; i++) {
      if (tE >= subT) break;
      if (cx < 0 || cz < 0 || cx >= W || cz >= lv.H) break;
      const idx = cz * W + cx; const t = lv.tiles[idx]; const yE = oy + dy * tE; const fy = lv.floorH[idx];
      if (t !== T_VOID) {
        if (t === T_TREE) {
          // only the trunk blocks shots & sight lines; foliage is soft
          const qx = ox - (cx + 0.5) * CELL, qz = oz - (cz + 0.5) * CELL;
          const a = dx * dx + dz * dz, b = 2 * (qx * dx + qz * dz), c = qx * qx + qz * qz - 0.3025; const disc = b * b - 4 * a * c;
          if (a > 1e-9 && disc >= 0) {
            const t0 = (-b - Math.sqrt(disc)) / (2 * a);
            if (t0 >= tE - 1e-4 && t0 >= 0 && t0 < subT) { const yh = oy + dy * t0; if (yh >= fy - 0.1 && yh <= fy + 3.2) { const hx = qx + dx * t0, hz = qz + dz * t0, hl = Math.hypot(hx, hz) || 1; h.t = t0; h.nx = hx / hl; h.nz = hz / hl; h.ny = 0; h.hit = true; return h; } }
          }
        } else {
          const wallHit = isSolidT(t) && !((t === T_WALL || t === T_PILLAR || t === T_CLIFF) && yE > lv.wallTop[idx]);
          if (wallHit || (t === T_CRATE && yE < fy + CRATE_H && yE >= fy)) { if (tE < subT) { h.t = tE; h.nx = nx; h.nz = nz; h.ny = 0; h.hit = true; return h; } }
        }
        const tN = Math.min(tmx, tmz, subT); const ceilH = lv.sky[idx] ? 1e9 : lv.ceil[idx]; const yN = oy + dy * tN;
        if (dy > 0 && yN > ceilH) { h.t = Math.max(tE, (ceilH - oy) / dy); h.ny = -1; h.hit = true; return h; }
        if (dy < 0) {
          if (t === T_CRATE && yE >= fy + CRATE_H && yN < fy + CRATE_H) { h.t = Math.max(tE, (fy + CRATE_H - oy) / dy); h.ny = 1; h.hit = true; return h; }
          if (yN < fy) { h.t = Math.max(tE, (fy - oy) / dy); h.ny = 1; h.hit = true; return h; }
        }
      }
      const tN = Math.min(tmx, tmz, subT);
      if (tN >= subT) break;
      if (tmx < tmz) { cx += sx; tE = tmx; tmx += tdx; nx = -sx; nz = 0; } else { cz += sz; tE = tmz; tmz += tdz; nz = -sz; nx = 0; }
    }
    if (subT < max) { h.t = subT; h.hit = true; }
    return h;
  }
  hasLOS(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0; const len = Math.hypot(dx, dy, dz); if (len < 0.01) return true;
    const h = this.raycast(x0, y0, z0, dx / len, dy / len, dz / len, len); return !h.hit;
  }
  frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    this.step(now);
    this.render();
  };
  step(now: number) {
    const raw = (now - this.last) / 1000; this.last = now; this.fps = lerp(this.fps, 1 / Math.max(raw, 0.001), 0.05);
    // multiplayer never freezes: opening the menu only takes your hands off the controls
    if (this.finished) return;
    if (this.mpCfg) {
      // shared worlds must keep real time: catch up in small steps after a slow or throttled frame
      let left = Math.min(1, Math.max(0, raw));
      while (left > 0.0005 && !this.finished) { const dt = Math.min(0.05, left); left -= dt; this.update(dt); }
    } else if (!this.paused) this.update(Math.min(0.05, Math.max(0, raw)) * this.dev.timeScale);
  }
  render() {
    const r = this.renderer; r.clear(); r.render(this.scene, this.camera); r.clearDepth(); r.render(this.wScene, this.wCamera);
  }
  update(dt: number) {
    this.time += dt; this.noiseT = Math.max(0, this.noiseT - dt); this.hurt = Math.max(0, this.hurt - dt * 1.8); this.pickupFlash = Math.max(0, this.pickupFlash - dt * 2.5); this.hit = Math.max(0, this.hit - dt * 5); this.shake = Math.max(0, this.shake - dt * 3.5);
    if (this.arenaDetails) (this.arenaDetails.userData.animate as ((dt: number) => void) | undefined)?.(dt);
    this.msgT -= dt; if (this.banner) { this.banner.t -= dt; if (this.banner.t <= 0) this.banner = null; }
    // a cinematic takedown owns the camera and freezes the rest of the fight
    if (this.takedown.active && !this.mpCfg) {
      this.takedown.update(dt); this.gore.update(dt); this.debris.step(dt); this.updateFX(dt); this.particles.update(dt); this.updateCamera(dt);
      this.hudT -= dt; if (this.hudT <= 0) { this.hudT = 0.05; this.cb.onHud(this.hudState()); this.drawMinimap(); }
      return;
    }
    if (this.takedown.active) this.takedown.update(dt);
    this.updatePlayer(dt); if (this.fists) this.updateFists(dt); else this.updateWeapons(dt); this.updateVector(dt); this.updateDoors(dt);
    this.updateMannequin(dt); this.gore.update(dt); this.debris.step(dt); this.lights.update(dt, this.player.pos);
    this.net?.tick(dt); this.updateEnemies(dt); this.updateProjectiles(dt); this.updatePickups(dt); this.updateFX(dt); this.particles.update(dt);
    this.flashBoost = Math.max(0, this.flashBoost - dt * 7); this.flashLight.intensity = this.flashBoost * 30;
    audio.intensity = clamp(this.enemies.filter(e => e.awake && e.state !== 'dead').length / 8, 0.1, 1);
    // portal & elevator: any team member can take the squad through (the host decides)
    const decides = this.mpCfg?.mode !== 'arena' && !this.net?.isMirror;
    const living = this.net ? this.net.targets().filter(t => !t.dead) : this.player.dead ? [] : [this.player];
    if (this.portal.visible) {
      this.portalRings.forEach((c, i) => { c.rotation.z += dt * (1.2 + i * 0.6) * (i % 2 ? -1 : 1); c.rotation.y += dt * 0.35 * i; });
      if (decides && living.some(t => Math.hypot(t.pos.x - this.exitPos.x, t.pos.z - this.exitPos.z) < 2.4)) this.finish();
    }
    if (this.elevator) {
      const inCab = (q: THREE.Vector3) => Math.abs(q.x - this.exitPos.x) < 3.6 && Math.abs(q.z - this.exitPos.z) < 2.6;
      if (decides && this.exitT < 0 && living.some(t => inCab(t.pos))) { this.exitT = 0; audio.play('door', 0.8); this.msg('Elevator engaged — descending deeper…', 3); }
      if (this.exitT >= 0) {
        if (decides) this.exitT += dt; const k = clamp(this.exitT / 0.8, 0, 1);
        this.elevDoors.forEach((m, i) => { const base = m.userData.base as THREE.Vector3; m.position.z = base.z + (i === 0 ? 1 : -1) * (1 - k) * 1.9; });
        this.player.pos.x = lerp(this.player.pos.x, this.exitPos.x, Math.min(1, dt * 3)); this.shake = Math.max(this.shake, 0.15);
        if (decides && this.exitT > 1.5) this.finish();
      }
    }
    this.updateCamera(dt); this.explore(dt);
    this.hudT -= dt; if (this.hudT <= 0) { this.hudT = 0.05; this.cb.onHud(this.hudState()); this.drawMinimap(); }
  }
  finish() {
    if (this.finished) return;
    const stats = { kills: this.kills, totalKills: this.totalKills, secrets: this.secretsFound, totalSecrets: this.lv.totalSecrets, time: this.time };
    this.net?.finish(stats); this.finishRemote(stats);
  }
  finishRemote(stats: LevelStats) {
    if (this.finished) return; this.finished = true; audio.play('portal', 1); audio.arcStop(); this.mouse.left = this.mouse.right = false; if (document.pointerLockElement) document.exitPointerLock();
    this.cb.onComplete(stats, this.getInventory());
  }

  // ============================================================ player
  updatePlayer(dt: number) {
    const p = this.player, k = this.keys, d = this.dev;
    if (p.dead) { p.deadT += dt; p.pitch = lerp(p.pitch, -0.6, dt * 2); p.sprinting = false; if (this.mpCfg?.mode === 'arena' && p.deadT > 3) this.respawnArena(); else if (this.mpCfg?.mode === 'coop' && p.deadT > 5) this.respawnCoop(); return; }
    p.slowT = Math.max(0, p.slowT - dt); p.landKick = Math.max(0, p.landKick - dt * 5); p.pitchKick = lerp(p.pitchKick, 0, Math.min(1, dt * 9));
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0), str = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const moving = fwd !== 0 || str !== 0;
    // ---- sprint: limited stamina, and can only be STARTED with your feet on the ground
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    const canSprint = moving && fwd >= 0 && !this.mover.onLadder && this.ads < 0.3;
    if (p.onGround) {
      if (p.exhausted && p.stamina >= 0.35) p.exhausted = false;
      const want = shift && canSprint && !p.exhausted && p.stamina > 0;
      if (want && !p.sprinting) audio.play('dash', 0.22);
      p.sprinting = want;
    } else if (!shift) p.sprinting = false;
    if (p.sprinting && p.onGround) {
      p.stamina = Math.max(0, p.stamina - dt / 4.2); p.regenDelay = 0.9;
      if (p.stamina <= 0) { p.sprinting = false; p.exhausted = true; this.msg('Out of breath — stamina recovering', 1.4); }
    } else if (!p.sprinting) {
      p.regenDelay -= dt; if (p.regenDelay <= 0) p.stamina = Math.min(1, p.stamina + dt / 3.4);
    }
    if (p.onGround) p.sprintK = p.sprinting ? Math.min(1, p.sprintK + dt / 0.5) : Math.max(0, p.sprintK - dt / 0.6);

    // ---- movement & collision: Ethics I kinematic first-person controller
    const m = this.mover.motion;
    if (m.position.x !== p.pos.x || m.position.y !== p.pos.y || m.position.z !== p.pos.z) { // moved by the game (respawn, elevator…)
      this.mover.teleport(p.pos); m.velocity.x = p.vel.x; m.velocity.y = p.vel.y; m.velocity.z = p.vel.z;
    } else { m.velocity.x = p.vel.x; m.velocity.y = p.vel.y; m.velocity.z = p.vel.z; }
    const crouch = k.has('KeyC');
    const events = this.mover.tick({
      forward: fwd, right: -str, up: k.has('Space') ? 1 : 0, jumpPressed: this.jumpEdge, jumpHeld: k.has('Space'),
      yaw: p.yaw + Math.PI, pitch: p.pitch, sprintHeld: p.sprinting, crouchHeld: crouch, crouchPressed: false,
    }, dt, { noclip: d.noclip, speed: d.speed * (p.slowT > 0 ? 0.55 : 1) });
    this.jumpEdge = false;
    p.pos.set(m.position.x, m.position.y, m.position.z); p.vel.set(m.velocity.x, m.velocity.y, m.velocity.z);
    p.onGround = !!m.ground; p.onLadder = this.mover.onLadder;
    if (events.jumped) audio.play('jump', 0.4);
    if (events.landedSpeed !== null && events.landedSpeed > 9) { p.landKick = Math.min(1, events.landedSpeed / 22); audio.play('land', 0.5); }
    if (p.onGround && this.tileWorld(p.pos.x, p.pos.z) !== T_VOID) p.safePos.copy(p.pos);
    const hs = Math.hypot(p.vel.x, p.vel.z); p.bob += dt * hs * 0.62 * (p.onGround ? 1 : 0.2);
    if (d.god) p.hp = Math.max(p.hp, 100);
    // ---- skybridge abyss
    if (p.pos.y < this.lv.minFloorY - 16) {
      if (d.god) { p.pos.copy(p.safePos); p.vel.set(0, 0, 0); this.msg('Rescued from the abyss (God mode)', 1.5); }
      else { this.msg('Swallowed by the storm abyss!', 2); this.damagePlayer(99999, null); }
    }
  }
  damagePlayer(amount: number, from?: THREE.Vector3 | null, slow = false, scaled = false) {
    if (this.takedown.active && amount < 9999) return;
    const p = this.player; if (p.dead || this.dev.god || this.finished) return;
    if (!scaled) amount *= this.dmgMul; const ab = Math.min(p.armor, amount * 0.6); p.armor -= ab; p.hp -= amount - ab; this.hurt = Math.min(1, this.hurt + amount / 25 + 0.25); this.shake = Math.min(1.2, this.shake + amount / 40); p.pitchKick += 0.03; audio.play('hurt', 0.8);
    if (slow) p.slowT = 2.5; void from;
    if (p.hp <= 0) this.playerDie(null);
  }
  heal(n: number) { const p = this.player; if (p.hp >= 100) return false; p.hp = Math.min(100, p.hp + n); return true; }

  // ============================================================ secrets/doors/use
  useKey() {
    const p = this.player; const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    for (const s of this.lv.secrets) { if (s.opening) continue; const dx = s.cx - p.pos.x, dz = s.cz - p.pos.z; const d = Math.hypot(dx, dz); if (d < 4.8 && (dx * fx + dz * fz) / (d || 1) > 0.5) { const i = this.lv.secrets.indexOf(s); this.openSecret(i, true); this.net?.secret(i); return; } }
    audio.play('click', 0.3);
  }
  openSecret(i: number, mine: boolean) {
    const s = this.lv.secrets[i]; if (!s || s.opening) return;
    s.opening = true; s.found = true; this.secretsFound++; audio.play('secret', mine ? 1 : 0.5); this.msg(mine ? 'You found a secret!' : 'A team-mate found a secret!', 3); if (mine) this.shake = 0.4;
  }
  updateDoors(dt: number) {
    const lv = this.lv; const p = this.player; const near = (x: number, z: number, r: number) => { for (const e of this.enemies) if (e.awake && e.state !== 'dead' && Math.hypot(e.pos.x - x, e.pos.z - z) < r) return true; return false; };
    for (const d of lv.doors) {
      const pd = Math.hypot(p.pos.x - d.cx, p.pos.z - d.cz); let want = pd < 7 || near(d.cx, d.cz, 4.5), anyone = pd <= 3.2;
      if (this.net) for (const r of this.net.remotes.values()) { if (!r.seen || r.dead) continue; const rd = Math.hypot(r.group.position.x - d.cx, r.group.position.z - d.cz); if (rd < 7) want = true; if (rd <= 3.2) anyone = true; }
      if (want) { if (d.state === 'closed') { audio.play('door', pd < 20 ? 0.5 : 0.2); d.state = 'open'; } d.hold = 1.0; }
      else { d.hold -= dt; if (d.hold <= 0 && d.state === 'open' && !anyone && !near(d.cx, d.cz, 3.2)) { d.state = 'closed'; audio.play('door', pd < 20 ? 0.3 : 0.1); } }
      const target = d.state === 'open' ? 1 : 0; d.open = clamp(d.open + Math.sign(target - d.open) * dt * 2.6, 0, 1); if (Math.abs(d.open - target) < 0.001) d.open = target;
      d.panels.forEach((m, i) => { const base = m.userData.base as THREE.Vector3; const off = (i === 0 ? -1 : 1) * CELL * d.open * 0.98; if (d.axis === 'x') m.position.set(base.x, base.y, base.z + off); else m.position.set(base.x + off, base.y, base.z); m.visible = d.open < 0.99; });
      const t = d.open > 0.6 ? T_DOORO : T_DOOR; d.cells.forEach(c => { lv.tiles[c.y * lv.W + c.x] = t; });
    }
    for (const s of lv.secrets) if (s.opening && s.open < 1) {
      s.open = Math.min(1, s.open + dt * 0.7); s.mesh!.position.y = s.open * CORR_H; if (s.open > 0.45) lv.tiles[s.y * lv.W + s.x] = T_FLOOR; if (s.open >= 1) s.mesh!.visible = false;
      if (rand() < 0.5) this.particles.emit(s.cx + (rand() - 0.5) * 3, 0.2, s.cz + (rand() - 0.5) * 3, 0, 1.5, 0, 0.8, 0.12, 0x9a8a7a, 3);
    }
  }
  explore(dt: number) {
    this.mapT -= dt; if (this.mapT > 0) return; this.mapT = 0.2; const lv = this.lv; const cx = Math.floor(this.player.pos.x / CELL), cz = Math.floor(this.player.pos.z / CELL);
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) { if (dx * dx + dz * dz > 40) continue; const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= lv.W || z >= lv.H) continue; if (lv.tiles[z * lv.W + x] === T_SECRET) continue; this.explored[z * lv.W + x] = 1; }
  }
  drawMinimap() {
    const cv = this.minimap; if (!cv) return; const g = cv.getContext('2d'); if (!g) return; const S = cv.width; const lv = this.lv; const sc = 4; const R = Math.floor(S / sc / 2);
    const px = this.player.pos.x / CELL, pz = this.player.pos.z / CELL; const cx = Math.floor(px), cz = Math.floor(pz);
    g.clearRect(0, 0, S, S); g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, 0, S, S);
    const rev = this.dev.reveal;
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= lv.W || z >= lv.H) continue; const i = z * lv.W + x; if (!this.explored[i] && !rev) continue; const t = lv.tiles[i];
      const sx = S / 2 + (x - px) * sc, sy = S / 2 + (z - pz) * sc;
      if (t === T_VOID) continue;
      g.fillStyle = t === T_WALL ? '#3a3f4a' : t === T_CLIFF ? '#524438' : t === T_PILLAR ? '#4a505e' : t === T_DOOR || t === T_DOORO ? '#e8c040' : t === T_CRATE ? '#8a6a3a' : t === T_TREE ? '#2f6a3a' : t === T_SECRET ? (rev ? '#ff40ff' : '#3a3f4a') : '#9aa4b8'; g.fillRect(sx, sy, sc, sc);
    }
    const ex = S / 2 + (this.exitPos.x / CELL - px) * sc, ey = S / 2 + (this.exitPos.z / CELL - pz) * sc; if (this.explored[Math.floor(this.exitPos.z / CELL) * lv.W + Math.floor(this.exitPos.x / CELL)] || rev) { g.fillStyle = this.portalOpen ? '#40ffb0' : '#ff4040'; g.fillRect(ex - 2, ey - 2, 5, 5); }
    if (rev) { g.fillStyle = '#ff3030'; this.enemies.forEach(e => { if (e.state !== 'dead') g.fillRect(S / 2 + (e.pos.x / CELL - px) * sc - 1, S / 2 + (e.pos.z / CELL - pz) * sc - 1, 3, 3); }); g.fillStyle = '#40e0ff'; this.pickups.forEach(pk => { if (!pk.taken) g.fillRect(S / 2 + (pk.pos.x / CELL - px) * sc - 1, S / 2 + (pk.pos.z / CELL - pz) * sc - 1, 3, 3); }); }
    g.save(); g.translate(S / 2, S / 2); g.rotate(-this.player.yaw); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, -5); g.lineTo(4, 4); g.lineTo(-4, 4); g.closePath(); g.fill(); g.restore();
  }

  // ============================================================ camera / viewmodel
  updateCamera(dt: number) {
    const p = this.player; const cam = this.camera; const hs = Math.hypot(p.vel.x, p.vel.z);
    const bobY = p.onGround ? Math.sin(p.bob * 2) * 0.045 * Math.min(1, hs / 8) * (1 + p.sprintK * 0.45) : 0; const dead = p.dead ? Math.min(1, p.deadT * 1.5) : 0;
    this.crouchK = lerp(this.crouchK, this.mover.motion.crouched ? 0.7 : 0, Math.min(1, dt * 12));
    cam.position.set(p.pos.x, p.pos.y + 1.65 - this.crouchK - dead * 1.1 + bobY - p.landKick * 0.18, p.pos.z);
    if (this.shake > 0) cam.position.add(new V3((rand() - 0.5) * this.shake * 0.2, (rand() - 0.5) * this.shake * 0.2, (rand() - 0.5) * this.shake * 0.2));
    if (this.takedown.active) { this.takedown.camera(cam); this.poseFists(); levelUniforms.uPlayer.value.copy(cam.position); return; }
    const str = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    cam.rotation.set(p.pitch + p.pitchKick, p.yaw, lerp(cam.rotation.z, -str * 0.025 + dead * 0.8, Math.min(1, dt * 8)));
    let fov = this.settings.fov + Math.min(14, hs * 0.35) + p.sprintK * 5 + this.warp * 22 * Math.sin(this.time * 14) * 0.3 + this.warp * 10; if (this.zoom) fov = 22; else if (this.ads > 0.01) fov = lerp(fov, this.settings.fov * 0.68, this.ads);
    cam.fov = lerp(cam.fov, fov, Math.min(1, dt * 10)); cam.updateProjectionMatrix();
    levelUniforms.uPlayer.value.copy(cam.position); levelUniforms.uBoost.value = 0.38 + (this.flashT > 0 ? 0.55 : 0) + this.flashBoost * 1.2;
    this.stars.position.copy(cam.position); this.sky.position.set(cam.position.x + 160, 120, cam.position.z - 220);
    this.skyLandmarks.position.set(cam.position.x, 0, cam.position.z);
    // viewmodel
    if (this.fists) { this.poseFists(); return; }
    const w = WEAPONS[this.cur]; const m = this.models.get(w.id); if (!m) return;
    const lower = this.swap < 0 ? 0 : this.swap < 0.5 ? this.swap * 2 : (1 - this.swap) * 2;
    this.swayX = lerp(this.swayX, clamp(-this.lookDX * 0.0006, -0.04, 0.04), Math.min(1, dt * 10)); this.swayY = lerp(this.swayY, clamp(this.lookDY * 0.0006, -0.04, 0.04), Math.min(1, dt * 10)); this.lookDX = this.lookDY = 0;
    const sprintT = p.sprinting && p.onGround && hs > 7 && !this.mouse.left && this.ads < 0.05 && this.swap < 0 && this.revReload < 0 && this.plLoadT < 0 ? 1 : 0;
    this.sprintPose = lerp(this.sprintPose, sprintT, Math.min(1, dt * 10)); const spz = this.sprintPose;
    const mv = Math.min(1, hs / 9) * (p.onGround ? 1 : 0.1) * (1 - this.ads * 0.75) * (1 + spz * 1.3);
    const off = m.offset; const adsK = w.id === 'powerline' ? this.ads : 0;
    const px = lerp(off[0], 0, adsK) + Math.sin(p.bob) * 0.012 * mv + this.swayX * (1 - adsK * 0.6);
    const py = lerp(off[1], -0.0705, adsK) + Math.abs(Math.cos(p.bob)) * 0.012 * mv - lower * 0.4 - p.landKick * 0.04 * (1 - adsK * 0.6) + this.swayY * (1 - adsK * 0.6) - (this.zoom ? 5 : 0);
    const pz = lerp(off[2], -0.24, adsK) + this.recoil * 0.02;
    this.wHolder.scale.setScalar(0.88); this.wHolder.position.set(px + 0.035 * spz, py - 0.07 * spz, pz + 0.05 * spz);
    this.wHolder.rotation.set(lower * 0.9 + this.swayY * 2 * (1 - adsK * 0.7) - 0.3 * spz, this.swayX * 1.5 * (1 - adsK * 0.7) + 0.42 * spz, (-str * 0.03 + Math.sin(p.bob) * 0.01 * mv) * (1 - adsK * 0.8) + 0.16 * spz);
    this.wCamera.fov = lerp(this.settings.fov * 0.9, this.settings.fov * 0.72, adsK) + this.warp * 8; this.wCamera.updateProjectionMatrix();
    m.update(dt, { t: this.time, recoil: this.recoil, cycle: this.cycle, reload: this.currentReloadP(), pumpAnim: this.plPumpT, pumps: this.plPumps, loaded: this.plLoaded, spin: this.spin, charge: this.charge, firing: this.isFiring(), ammo: this.ammo[w.ammo] ?? 0, ammoFrac: this.ammoFrac(), shots: this.shots, fan: this.fanning, mag: this.revMag, ads: adsK });
    this.wHolder.updateMatrixWorld(true); this.wCamera.updateMatrixWorld(true); this.camera.updateMatrixWorld(true);
    const fs = this.flashSprites.get(w.id); if (fs) { fs.visible = this.flashT > 0; fs.scale.setScalar(0.28 + rand() * 0.2); (fs.material as THREE.SpriteMaterial).rotation = rand() * 6; }
  }
  currentReloadP() { const id = WEAPONS[this.cur].id; if (id === 'revolver') return this.revReload >= 0 ? this.revReload / 1.1 : -1; if (id === 'powerline') return this.plLoadT >= 0 ? this.plLoadT / 5 : -1; return -1; }
  ammoFrac() { const w = WEAPONS[this.cur]; if (w.ammo === 'inf') return 1; return clamp((this.ammo[w.ammo] ?? 0) / Math.min(AMMO_MAX[w.ammo], w.id === 'arc' ? 100 : 40), 0, 1); }
  isFiring() { const id = WEAPONS[this.cur].id; return (id === 'arc' && this.arcOn) || (id === 'chaingun' && this.spin > 0.3 && this.mouse.left) || (id === 'vector' && this.vec.active) || (id === 'rail' && this.charge > 0.05); }
  currentWeaponId() { return WEAPONS[this.cur].id; }
  ensureWeaponModel(id: string) {
    let m = this.models.get(id); if (m) return m; m = buildWeaponModel(id); m.group.visible = false; this.wHolder.add(m.group); this.models.set(id, m);
    const col = new THREE.Color(WEAPON_BY_ID[id].css); const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); sp.visible = false; m.muzzle.add(sp); this.flashSprites.set(id, sp); return m;
  }
  equipInstant(i: number) { this.cur = i; this.lastW = i; this.models.forEach(m => { m.group.visible = false; }); this.ensureWeaponModel(WEAPONS[i].id).group.visible = true; }
  selectWeapon(i: number) {
    if (i === this.cur || this.swap >= 0 || this.player.dead) return; const w = WEAPONS[i]; if (!this.owned.has(w.id)) { return; }
    this.swapTo = i; this.swap = 0; this.swapped = false; this.stopArc(); this.zoom = false; audio.play('equip', 0.6);
  }
  // ============================================================ fists
  toggleFists() {
    if (this.player.dead || this.swap >= 0) return;
    this.fists = !this.fists; this.stopArc(); this.zoom = false; this.ads = 0; this.charge = 0; this.mouse.left = this.mouse.right = false; audio.play('equip', 0.6);
    if (!this.fistsModel) { this.fistsModel = getModel('weapon_fists').root as THREE.Group; this.fistsModel.traverse(o => { o.frustumCulled = false; }); this.fistsModel.scale.setScalar(0.68); this.wScene.add(this.fistsModel); }
    this.fistsModel.visible = this.fists; this.wHolder.visible = !this.fists;
    if (this.fists) this.msg('Fists — LMB punch · E grab a body part · F holster', 3);
  }
  updateFists(dt: number) { this.punchT = Math.min(1, this.punchT + dt / 0.28); this.fireEdge = this.altEdge = false; }
  punch() {
    if (this.punchT < 0.7) return; this.punchT = 0; this.punchSide ^= 1; audio.play('swing', 0.5); this.noiseT = 0.4;
    const o = this.camera.position; const dir = this.aimDir(0, new V3());
    let best: Enemy | null = null, bt = 3.6;
    for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const t = this.rayCyl(o, dir, e, bt); if (t !== null && t < bt) { bt = t; best = e; } }
    if (best) { const pt = o.clone().addScaledVector(dir, bt); this.damageEnemy(best, 42, pt, false, dir.clone()); this.gore.spray(best, pt, dir, 10); this.shake = Math.max(this.shake, 0.35); }
    else if (this.net && this.mpCfg?.mode === 'arena') for (const r of this.net.remotes.values()) { if (!r.dead && r.group.position.distanceTo(this.player.pos) < 3) this.net.pvpDamage(r.id, 35); }
  }
  poseFists() {
    const g = this.fistsModel; if (!g) return;
    const hold = this.takedown.active; const t = this.takedown.handPose;
    const jab = this.punchT < 1 ? Math.sin(this.punchT * Math.PI) : 0;
    const p = this.player; const bob = Math.sin(p.bob) * 0.01;
    g.position.set(bob, -0.17 + Math.abs(Math.cos(p.bob)) * 0.008, -0.42);
    for (const [name, sx] of [['hand_R', 1], ['hand_L', -1], ['open_R', 1], ['open_L', -1]] as const) {
      const n = g.getObjectByName(name); if (!n) continue;
      const open = name.startsWith('open'); n.visible = hold ? open === t.open : !open;
      const mine = !hold && (this.punchSide ? sx > 0 : sx < 0) ? jab : 0;
      n.position.set(sx * (0.17 - mine * 0.12 - (hold ? t.together * 0.11 : 0) + (hold ? t.spread * 0.16 : 0)), -0.02 + mine * 0.07 + (hold ? t.lift : 0), -mine * 0.3 - (hold ? t.reach * 0.26 : 0));
    }
  }

  // ============================================================ weapons
  hasAmmo(t: AmmoType, n = 1) { return t === 'inf' || this.dev.infAmmo || (this.ammo[t] ?? 0) >= n; }
  useAmmo(t: AmmoType, n = 1) { if (t === 'inf' || this.dev.infAmmo) return true; if ((this.ammo[t] ?? 0) < n) return false; this.ammo[t] -= n; return true; }
  addAmmo(t: AmmoType, n: number) { const mx = AMMO_MAX[t]; if ((this.ammo[t] ?? 0) >= mx) return false; this.ammo[t] = Math.min(mx, (this.ammo[t] ?? 0) + n); return true; }
  stopArc() { if (this.arcOn) { this.arcOn = false; audio.arcStop(); } this.arcLines.forEach(l => { l.visible = false; }); }
  arcLines: THREE.Line[] = [];
  private _mw = new V3();
  muzzleWorld(out: THREE.Vector3) {
    const w = WEAPONS[this.cur]; const m = this.models.get(w.id);
    if (m) {
      this.wHolder.updateMatrixWorld(true);
      m.muzzle.getWorldPosition(this._mw);
      this._mw.project(this.wCamera);
      this._mw.z = 0.5;
      this._mw.unproject(this.camera);
      this._mw.sub(this.camera.position).normalize();
      out.copy(this.camera.position).addScaledVector(this._mw, 0.95);
      return out;
    }
    const c = this.camera; out.set(0.22, -0.16, -0.95).applyQuaternion(c.quaternion).add(c.position); return out;
  }
  aimDir(spread: number, out: THREE.Vector3) {
    out.set((rand() - 0.5) * 2 * spread, (rand() - 0.5) * 2 * spread, -1).normalize().applyQuaternion(this.camera.quaternion); return out;
  }
  kickFire(recoil: number, shake: number, noise = true, flash = true) {
    this.recoil = recoil; this.cycle = 0; this.shots++; if (flash) { this.flashT = 0.055; this.flashBoost = Math.max(this.flashBoost, 0.5); } this.player.pitchKick += 0.012 * recoil; this.shake = Math.max(this.shake, shake); if (noise) this.noiseT = 0.7;
  }
  updateWeapons(dt: number) {
    const p = this.player; this.fireCD -= dt; this.recoil = Math.max(0, this.recoil - dt * 7); this.cycle = Math.min(1, this.cycle + dt / this.cycleDur); this.flashT -= dt; this.plPumpT = Math.min(1, this.plPumpT + dt / 0.42); this.plPumpCD -= dt;
    if (this.swap >= 0) { this.swap += dt / 0.3; if (this.swap >= 0.5 && !this.swapped) { this.swapped = true; this.lastW = this.cur; this.cur = this.swapTo; this.models.forEach(m => { m.group.visible = false; }); this.ensureWeaponModel(WEAPONS[this.cur].id).group.visible = true; this.revReload = -1; this.plLoadT = -1; this.charge = 0; this.spin = 0; this.fanning = false; } if (this.swap >= 1) this.swap = -1; }
    const edgeL = this.fireEdge, edgeR = this.altEdge; this.fireEdge = false; this.altEdge = false;
    if (p.dead || this.swap >= 0) { if (this.swap >= 0) { this.stopArc(); } return; }
    const L = this.mouse.left, A = this.mouse.right; const id = WEAPONS[this.cur].id; const org = new V3(), dir = new V3(); this.muzzleWorld(org);
    // powerline loading runs in the background even when not selected? only while selected.
    switch (id) {
      case 'revolver': {
        if (this.revReload >= 0) {
          this.revReload += dt;
          if (!this.revEjected && this.revReload >= 0.22) { this.revEjected = true; audio.play('click', 0.45); }
          if (this.revReload >= 1.1) { this.revReload = -1; this.revMag = 6; audio.play('loadDone', 0.5); }
          break;
        }
        this.fanning = A && this.revMag > 0;
        const fan = this.fanning; if (this.fireCD <= 0 && this.revMag > 0 && ((fan) || (L && (edgeL || this.fireCD < -0.02)))) {
          this.revMag--; this.fireCD = fan ? 0.09 : 0.27; this.cycleDur = 0.2; this.kickFire(fan ? 0.5 : 1, fan ? 0.1 : 0.15); this.aimDir(fan ? 0.055 : 0.003, dir); this.fireHit(org, dir, fan ? 24 : 36, 200, 1, 1.5, 0xffe0a0, 0.03, 'fire'); audio.play(fan ? 'fan' : 'revolver', 0.9);
        } else if ((L || A) && this.revMag === 0 && this.fireCD <= 0) { this.reloadKey(); }
        break;
      }
      case 'powerline': {
        if (this.plLoadT >= 0) { this.plLoadT += dt; if (this.plLoadT >= 5) { this.plLoadT = -1; this.plLoaded = true; this.plHoldWait = 0.35; audio.play('loadDone', 0.8); this.msg('Pellet loaded — press R to pump', 1.6); } }
        // Right-click = Iron Sights! R = Load pellet & pump lever!
        const wantAds = A && this.plLoadT < 0 && !p.dead;
        this.ads = lerp(this.ads, wantAds ? 1 : 0, Math.min(1, dt * 14));
        if (this.keys.has('KeyR') && this.plLoaded && this.plLoadT < 0) {
          this.plHoldWait -= dt;
          if (this.plHoldWait <= 0 && this.plPumpCD <= 0 && this.plPumpT >= 1 && this.plPumps < 10) this.pump();
        } else this.plHoldWait = 0.28;
        if (edgeL) {
          if (!this.plLoaded) { this.msg(this.plLoadT >= 0 ? 'Loading pellet…' : 'Load a pellet — press R', 1.5); audio.play('click', 0.5); }
          else if (this.plPumps < 3) { this.msg(`Not enough pressure — press R to pump (${this.plPumps}/3 min)`, 1.5); audio.play('click', 0.7); }
          else if (this.fireCD <= 0) this.firePowerline(org, dir);
        }
        break;
      }
      case 'scatter': {
        if (this.fireCD > 0) break;
        if (edgeR && this.hasAmmo('shells', 2)) { this.useAmmo('shells', 2); this.fireCD = 1.0; this.cycleDur = 0.9; this.kickFire(2.2, 0.5); for (let i = 0; i < 16; i++) { this.aimDir(0.095, dir); this.fireHit(org, dir, 10, 70, 1, 1, 0xffc070, 0.02, 'pellet'); } this.beamFlash(); audio.play('scatter', 1); window.setTimeout(() => audio.play('scatterPump', 0.75), 360); this.player.vel.addScaledVector(dir.set(0, 0, 1).applyQuaternion(this.camera.quaternion).setY(0).normalize(), 4); }
        else if ((L && (edgeL || true)) && !edgeR) { if (!this.hasAmmo('shells')) { if (edgeL) { audio.play('click', 0.6); this.msg('Out of shells'); } break; } this.useAmmo('shells'); this.fireCD = 0.72; this.cycleDur = 0.6; this.kickFire(1.3, 0.3); for (let i = 0; i < 8; i++) { this.aimDir(0.07, dir); this.fireHit(org, dir, 11, 70, 1, 1, 0xffc070, 0.02, 'pellet'); } audio.play('scatter', 1); window.setTimeout(() => audio.play('scatterPump', 0.7), 260); }
        break;
      }
      case 'chaingun': {
        if (L && this.hasAmmo('bullets')) { if (this.spin === 0) audio.play('chainSpinUp', 0.8); this.spinWasFiring = true; this.spin = Math.min(1, this.spin + dt / 0.85); if (this.spin > 0.3 && this.fireCD <= 0) { this.useAmmo('bullets'); this.fireCD = lerp(0.14, 0.045, (this.spin - 0.3) / 0.7); this.cycleDur = 0.1; this.kickFire(0.35, 0.05, true); this.aimDir(0.012 + this.spin * 0.02, dir); this.fireHit(org, dir, 12, 220, 1, 1.4, 0xffe070, 0.025, 'bullet'); audio.play('chaingun', 0.55); } else if (this.spin <= 0.3 && edgeL) audio.play('click', 0.4); }
        else { if (this.spin > 0.3 && this.spinWasFiring) audio.play('chainSpinDown', 0.7); this.spinWasFiring = false; this.spin = Math.max(0, this.spin - dt / 0.7); if (L && !this.hasAmmo('bullets') && edgeL) { audio.play('click', 0.6); this.msg('Out of rounds'); } }
        break;
      }
      case 'rivet': {
        if (this.fireCD > 0) break;
        if (edgeR && this.hasAmmo('nails', 5)) { this.useAmmo('nails', 5); this.fireCD = 0.5; this.cycleDur = 0.2; this.kickFire(1.2, 0.15); for (let i = 0; i < 5; i++) { this.aimDir(0.06, dir); this.fireProj(org, dir, { speed: 75, dmg: 24, color: 0xffa040, size: 0.09, style: 'bolt' }, 24, false, 'nail'); } audio.play('rivet', 0.9); }
        else if (L) { if (!this.hasAmmo('nails')) { if (edgeL) { audio.play('click', 0.6); this.msg('Out of rivets'); } break; } this.useAmmo('nails'); this.fireCD = 0.095; this.cycleDur = 0.09; this.kickFire(0.5, 0.05); this.aimDir(0.012, dir); this.fireProj(org, dir, { speed: 80, dmg: 22, color: 0xffa040, size: 0.09, style: 'bolt' }, 22, false, 'nail'); audio.play('rivet', 0.6); }
        break;
      }
      case 'thumper': {
        if (edgeR) this.detonateGrenades();
        if (this.fireCD <= 0 && L && edgeL) { if (!this.hasAmmo('grenades')) { audio.play('click', 0.6); this.msg('Out of grenades'); break; } this.useAmmo('grenades'); this.fireCD = 0.6; this.cycleDur = 0.4; this.kickFire(1.6, 0.25); this.aimDir(0.004, dir); dir.y += 0.12; dir.normalize(); this.fireProj(org, dir, { speed: 24, dmg: 95, color: 0x60c040, size: 0.2, style: 'orb', splash: 6 }, 95, false, 'grenade'); audio.play('thump', 1); }
        break;
      }
      case 'arc': {
        const want = L && this.hasAmmo('cells');
        if (want) { if (!this.arcOn) { this.arcOn = true; audio.arcStart(); } this.arcT -= dt; this.fireArc(org, dir, this.arcT <= 0); if (this.arcT <= 0) this.arcT = 0.05; this.recoil = 0.2; this.flashT = 0.05; this.noiseT = 0.3; }
        else { this.stopArc(); if (L && edgeL) { audio.play('click', 0.6); this.msg('Out of arc cells'); } }
        break;
      }
      case 'rocket': {
        if (this.fireCD <= 0 && L && edgeL) { if (!this.hasAmmo('rockets')) { audio.play('click', 0.6); this.msg('Out of rockets'); break; } this.useAmmo('rockets'); this.fireCD = 0.78; this.cycleDur = 0.5; this.kickFire(1.9, 0.35); this.aimDir(0.003, dir); this.fireProj(org, dir, { speed: 32, dmg: 120, color: 0xff7a30, size: 0.28, style: 'rocket', splash: 7 }, 120, false, 'rocket'); audio.play('rocket', 1); }
        break;
      }
      case 'rail': {
        this.zoom = A && !this.player.dead;
        if (L && this.fireCD <= 0 && this.hasAmmo('slugs')) { if (this.charge === 0) audio.play('railCharge', 0.6); this.charge = Math.min(1, this.charge + dt / 0.6); if (this.charge >= 1) this.fireRail(org, dir); }
        else if (this.charge > 0) { if (this.charge >= 0.45 && this.fireCD <= 0) this.fireRail(org, dir); else this.charge = Math.max(0, this.charge - dt * 3); }
        if (L && edgeL && !this.hasAmmo('slugs')) { audio.play('click', 0.6); this.msg('Out of slugs'); }
        break;
      }
      case 'vector': {
        if (L && edgeL && !this.vec.active && this.fireCD <= 0) { if (!this.hasAmmo('vector')) { audio.play('click', 0.7); this.msg('Vector cells depleted'); } else this.startVector(org); }
        break;
      }
      default: break;
    }
    if (id !== 'arc') this.stopArc(); if (id !== 'rail') { this.zoom = false; this.charge = 0; } if (id !== 'chaingun') this.spin = Math.max(0, this.spin - dt);
    if (id !== 'revolver') this.fanning = false; if (id !== 'powerline') this.ads = 0;
  }
  pump() {
    if (this.plPumps >= 10) { this.msg('Max pressure!', 0.8); audio.play('click', 0.5); this.plPumpCD = 0.3; return; }
    this.plPumps++; this.plPumpT = 0; this.plPumpCD = 0.42; audio.play('pump', 0.8);
  }
  reloadKey() {
    const id = WEAPONS[this.cur].id;
    if (id === 'revolver' && this.revReload < 0 && this.revMag < 6) { this.revReload = 0; this.revEjected = false; audio.play('load', 0.7); }
    if (id === 'powerline') {
      if (this.plLoadT >= 0) return;
      if (!this.plLoaded) {
        if (!this.hasAmmo('pellets')) { this.msg('No pellets left!', 1.5); audio.play('click', 0.6); return; }
        this.useAmmo('pellets'); this.plLoadT = 0; audio.play('load', 0.9); this.msg('Loading pellet… (5 s)', 1.5);
      } else if (this.plPumpCD <= 0) {
        this.pump();
      }
    }
  }
  firePowerline(org: THREE.Vector3, dir: THREE.Vector3) {
    const pumps = this.plPumps; const dmg = 1000 * (pumps * 0.1); const pierce = pumps >= 10 ? 3 : pumps >= 7 ? 2 : 1;
    this.plLoaded = false; this.plPumps = 0; this.fireCD = 0.4; this.cycleDur = 0.4; this.kickFire(1.0 + pumps * 0.12, 0.1 + pumps * 0.03);
    this.aimDir(0.0, dir); this.fireHit(org, dir, dmg, 400, pierce, 2, 0xcfe8ff, 0.05 + pumps * 0.006, 'pellet'); audio.play('powerline', 0.6 + pumps * 0.06);
    this.msg(`Shot @ ${pumps * 10}% power — press R to load another pellet`, 2.5);
  }
  fireRail(org: THREE.Vector3, dir: THREE.Vector3) {
    const c = this.charge; this.charge = 0; this.useAmmo('slugs'); this.fireCD = 0.9; this.cycleDur = 0.7; this.kickFire(2.2, 0.55); this.aimDir(0, dir);
    this.fireHit(org, dir, 230 * (0.5 + c * 0.5), 300, 99, 2, 0xa8c8ff, 0.2, 'rail'); audio.play('rail', 1);
  }
  beamFlash() { this.flashBoost = 1; }
  // generic hitscan: damages up to `pierce` enemies along the ray, stops at walls
  fireHit(org: THREE.Vector3, dir: THREE.Vector3, dmg: number, range: number, pierce: number, hsMul: number, color: number, width: number, kind: string) {
    const h = this.raycast(org.x, org.y, org.z, dir.x, dir.y, dir.z, range); const wallT = h.t; const hits: { e: Enemy; t: number; hy: number }[] = [];
    // ray starts at muzzle (offset from camera) — aim from camera for accuracy
    const cam = this.camera.position; const co = new V3().copy(cam);
    const hc = this.raycast(co.x, co.y, co.z, dir.x, dir.y, dir.z, range); const wallC = hc.t; const nrm = new V3(hc.nx, hc.ny, hc.nz); const wallHit = hc.hit; void wallT;
    for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const t = this.rayCyl(co, dir, e, wallC); if (t !== null) hits.push({ e, t, hy: co.y + dir.y * t }); }
    hits.sort((a, b) => a.t - b.t); let end = wallC; let n = 0;
    for (const hh of hits) { if (n >= pierce) break; const e = hh.e; const head = e.def.look.kind !== 'floater' && e.def.look.kind !== 'crawler' && hh.hy > e.pos.y + e.def.height * 0.78; const pt = new V3().copy(co).addScaledVector(dir, hh.t); this.damageEnemy(e, dmg * (head ? hsMul : 1), pt, head, dir); n++; end = hh.t; if (kind === 'rail') end = wallC; }
    if (pierce > 1 && n < pierce) end = wallC; if (n >= pierce && pierce < 99) end = hits[n - 1].t;
    const endP = new V3().copy(co).addScaledVector(dir, end);
    if (kind !== 'pellet' || width > 0.04) this.beam(org, endP, color, width, kind === 'rail' ? 0.45 : kind === 'pellet' ? 0.25 : 0.07);
    else this.beam(org, endP, color, width, 0.06);
    if (wallHit && end >= wallC - 0.01) { this.impact(endP, nrm, kind === 'rail' ? 0xa8c8ff : 0xffd080, kind === 'rail' || dmg > 150 ? 14 : 4); }
    if (kind === 'rail') this.particles.burst(endP, 16, 0xa8c8ff, 8, 0.5, 0.12, 4);
    this.netFire('hit', co, dir, WEAPONS[this.cur].id);
    if (this.mpCfg?.mode === 'arena' && this.net) {
      let bestT = wallC, bestR: { id: string; group: THREE.Group } | null = null;
      for (const r of this.net.remotes.values()) { if (r.dead) continue; const fake = { pos: r.group.position, def: { radius: 0.55, height: 1.8 } } as unknown as Enemy; const t = this.rayCyl(co, dir, fake, bestT); if (t !== null && t < bestT) { bestT = t; bestR = r; } }
      if (bestR) { const head = co.y + dir.y * bestT > bestR.group.position.y + 1.45; this.net.pvpDamage(bestR.id, dmg * (head ? hsMul : 1)); this.hit = 1; this.hitHead = head; audio.play(head ? 'headshot' : 'hit', 0.6); }
    }
  }
  impact(p: THREE.Vector3, n: THREE.Vector3, color: number, count: number) {
    const q = new V3().copy(p).addScaledVector(n, 0.05); this.particles.burst(q, count, color, 5, 0.4, 0.07, 14, 0.4); this.particles.burst(q, Math.ceil(count / 2), 0x8a8478, 2.5, 0.6, 0.12, 4, 0.2);
  }
  rayCyl(o: THREE.Vector3, d: THREE.Vector3, e: Enemy, maxT: number): number | null {
    const r = e.def.radius * 1.08 + 0.05; const ox = o.x - e.pos.x, oz = o.z - e.pos.z; const a = d.x * d.x + d.z * d.z; if (a < 1e-8) return null;
    const b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r; const disc = b * b - 4 * a * c; if (disc < 0) return null; const s = Math.sqrt(disc);
    let t = (-b - s) / (2 * a); const t2 = (-b + s) / (2 * a); if (t2 < 0) return null; if (t < 0) t = 0;
    const y0 = e.pos.y - 0.05, y1 = e.pos.y + e.def.height + 0.05; const yy = o.y + d.y * t; if (yy < y0 || yy > y1) { const y2 = o.y + d.y * t2; if (y2 < y0 || y2 > y1) return null; t = Math.max(t, 0); }
    return t <= maxT ? t : null;
  }
  fireArc(org: THREE.Vector3, dir: THREE.Vector3, tick: boolean) {
    this.aimDir(0.0, dir); const cam = this.camera.position; const range = 24;
    const hc = this.raycast(cam.x, cam.y, cam.z, dir.x, dir.y, dir.z, range); let bestE: Enemy | null = null, bt = hc.t;
    for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const t = this.rayCyl(cam, dir, e, bt); if (t !== null && t < bt) { bt = t; bestE = e; } }
    while (this.arcLines.length < 4) { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 10 }, () => new V3())), new THREE.LineBasicMaterial({ color: 0xaaf4ff })); l.frustumCulled = false; this.scene.add(l); this.arcLines.push(l); }
    const end = new V3().copy(cam).addScaledVector(dir, bt); const chain: V3[] = [org.clone(), end]; const hitEs: Enemy[] = [];
    if (bestE) { hitEs.push(bestE); let from: Enemy = bestE; for (let k = 0; k < 3; k++) { let nb: Enemy | null = null, nd = 9; for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed || hitEs.includes(e)) continue; const d = Math.hypot(e.pos.x - from.pos.x, e.pos.z - from.pos.z); if (d < nd && this.hasLOS(from.pos.x, from.pos.y + 1, from.pos.z, e.pos.x, e.pos.y + 1, e.pos.z)) { nd = d; nb = e; } } if (!nb) break; hitEs.push(nb); from = nb; } }
    let rival: string | null = null;
    if (this.mpCfg?.mode === 'arena' && this.net) for (const r of this.net.remotes.values()) { if (r.dead) continue; const t = this.rayCyl(cam, dir, { pos: r.group.position, def: { radius: 0.7, height: 1.8 } } as unknown as Enemy, bt); if (t !== null && t < bt) { bt = t; rival = r.id; bestE = null; end.copy(cam).addScaledVector(dir, t); hitEs.length = 0; } }
    if (tick) { this.useAmmo('cells'); this.netFire('arc', cam, dir, 'arc'); if (rival) { this.net!.pvpDamage(rival, 7); this.hit = 1; } hitEs.forEach((e, i) => this.damageEnemy(e, i === 0 ? 8 : 5, new V3(e.pos.x, e.pos.y + e.def.height * 0.6, e.pos.z), false, dir, true)); if (!bestE && hc.hit) this.impact(end, new V3(hc.nx, hc.ny, hc.nz), 0x80f0ff, 3); }
    const pathFor = (a: V3, b: V3, line: THREE.Line) => { const pos = line.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < 10; i++) { const t = i / 9; const j = i === 0 || i === 9 ? 0 : Math.sin(t * Math.PI) * 0.28; pos.setXYZ(i, lerp(a.x, b.x, t) + (rand() - 0.5) * j, lerp(a.y, b.y, t) + (rand() - 0.5) * j, lerp(a.z, b.z, t) + (rand() - 0.5) * j); } pos.needsUpdate = true; line.visible = true; };
    pathFor(chain[0], chain[1], this.arcLines[0]); pathFor(chain[0], chain[1], this.arcLines[1]);
    for (let i = 0; i < 2; i++) { const l = this.arcLines[2 + i]; const a = hitEs[i], b = hitEs[i + 1]; if (a && b) pathFor(new V3(a.pos.x, a.pos.y + 1, a.pos.z), new V3(b.pos.x, b.pos.y + 1, b.pos.z), l); else l.visible = false; }
  }
  detonateGrenades() { let any = false; for (const pr of [...this.projs]) if (pr.style === 'grenade' && !pr.ghost && !pr.hostile) { this.killProj(pr, true); any = true; } if (any) this.net?.detonate(); }
  detonateRemote(owner: string) { for (const pr of [...this.projs]) if (pr.style === 'grenade' && pr.owner === owner) this.killProj(pr, true); }

  // ============================================================ vector state ray
  startVector(org: THREE.Vector3) {
    this.useAmmo('vector'); this.netFire('vector', org, new V3(0, 0, -1).applyQuaternion(this.camera.quaternion), 'vector'); const v = this.vec; v.active = true; v.t = 0; v.origin.copy(org); this.fireCD = 3; this.cycleDur = 1; this.kickFire(2.5, 0.8); audio.play('vector', 1);
    if (!this.vecMesh) {
      const g = new THREE.Group(); const core = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0x000000 })); g.add(core);
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1.35, 20, 14), new THREE.MeshBasicMaterial({ color: 0xc040ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide })); g.add(halo);
      for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(2 + i * 0.7, 0.07, 6, 40), new THREE.MeshBasicMaterial({ color: i === 0 ? 0xffffff : 0xe060ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })); r.rotation.x = 1.1 + i * 0.3; r.rotation.y = i; g.add(r); }
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xe8a0ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); beam.geometry.rotateX(Math.PI / 2); beam.name = 'beam'; g.add(beam);
      const beam2 = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })); beam2.geometry.rotateX(Math.PI / 2); beam2.name = 'beam2'; g.add(beam2);
      this.vecMesh = g; this.scene.add(g);
    }
    this.vecMesh.visible = true;
  }
  updateVector(dt: number) {
    const v = this.vec; if (!v.active) { this.enemyTime = lerp(this.enemyTime, 1, Math.min(1, dt * 5)); this.warp = Math.max(0, this.warp - dt * 2); return; }
    v.t += dt; const k = v.t / v.dur; this.enemyTime = 0.22; this.warp = Math.min(1, v.t * 4) * (1 - Math.max(0, (k - 0.85) / 0.15));
    const cam = this.camera.position; v.dir.set(0, 0, -1).applyQuaternion(this.camera.quaternion); const h = this.raycast(cam.x, cam.y, cam.z, v.dir.x, v.dir.y, v.dir.z, 55);
    const L = Math.max(4, h.t - 1.5); v.pos.copy(cam).addScaledVector(v.dir, L); const vf = this.floorAt(v.pos.x, v.pos.z) + 1; if (v.pos.y < vf) v.pos.y = vf;
    const g = this.vecMesh!; g.position.copy(v.pos); const grow = Math.min(1, v.t * 3) * (k > 0.85 ? 1 + (k - 0.85) * 6 : 1); const coreS = 0.9 + Math.sin(this.time * 20) * 0.1; g.children[0].scale.setScalar(coreS * (k > 0.9 ? (1 - k) * 8 + 0.2 : 1) * grow); g.children[1].scale.setScalar(grow * 1.2); g.children.forEach((c, i) => { if (i >= 2 && i < 5) { c.rotation.z += dt * (3 + i); c.scale.setScalar(grow); } });
    const org = this.muzzleWorld(new V3()); const bm = g.getObjectByName('beam') as THREE.Mesh, b2 = g.getObjectByName('beam2') as THREE.Mesh; const mid = new V3().addVectors(org, v.pos).multiplyScalar(0.5); const len = org.distanceTo(v.pos);
    for (const [m, w] of [[bm, 0.55 + Math.sin(this.time * 40) * 0.1], [b2, 0.2]] as [THREE.Mesh, number][]) { m.position.copy(mid).sub(v.pos); m.lookAt(org); m.scale.set(w, w, len); }
    for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const ex = e.pos.x - v.pos.x, ey = e.pos.y + e.def.height / 2 - v.pos.y, ez = e.pos.z - v.pos.z; const d = Math.hypot(ex, ey, ez); const resist = e.isBoss ? 0.25 : e.def.size === 'large' ? 0.6 : 1;
      if (d < 30) { const pull = (6 + (1 - d / 30) * 26) * resist; const inv = 1 / (d || 1); e.kb.x -= ex * inv * pull * dt * 6; e.kb.z -= ez * inv * pull * dt * 6; if (e.def.flying) e.pos.y -= ey * inv * pull * dt * 0.6; e.pos.x -= ex * inv * pull * dt * 0.5; e.pos.z -= ez * inv * pull * dt * 0.5; if (!e.awake) this.wakeEnemy(e); }
      if (d < 4.5) this.damageEnemy(e, 170 * dt, new V3(e.pos.x, e.pos.y + e.def.height / 2, e.pos.z), false, null, true);
      const t = ((e.pos.x - org.x) * v.dir.x + (e.pos.y + 1 - org.y) * v.dir.y + (e.pos.z - org.z) * v.dir.z); if (t > 0 && t < len) { const cx = org.x + v.dir.x * t - e.pos.x, cy = org.y + v.dir.y * t - e.pos.y - 1, cz = org.z + v.dir.z * t - e.pos.z; if (cx * cx + cy * cy + cz * cz < 2.6) this.damageEnemy(e, 110 * dt, new V3(e.pos.x, e.pos.y + 1, e.pos.z), false, null, true); } }
    this.net?.vectorAt(v.pos, dt);
    if (rand() < 0.8) { const a = rand() * 6.28; this.particles.emit(v.pos.x + Math.cos(a) * 5, v.pos.y + (rand() - 0.5) * 4, v.pos.z + Math.sin(a) * 5, 0, 0, 0, 0.5, 0.2, 0xe060ff, 0); }
    this.particles.burst(v.pos, 2, 0xffffff, 8, 0.4, 0.15, 0);
    if (v.t >= v.dur) { v.active = false; g.visible = false; this.flashBoost = 2.5; this.explode(v.pos, 13, 480, 'player', 0.1); this.spawnBlast(v.pos, 13, 0xe060ff); audio.play('vectorEnd', 1); this.shake = 1.5; }
  }

  // ============================================================ projectiles
  fireProj(origin: THREE.Vector3, dir: THREE.Vector3, pd: ProjDef, dmg: number, hostile: boolean, kind = 'enemy', owner?: string) {
    const ghost = owner !== undefined;
    const mkSprite = (c: number, s: number) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); sp.scale.setScalar(s); return sp; };
    const g = new THREE.Group();
    let radius = pd.size, grav = 0, bounce = false, fuse = 0;
    const shape = (name: string, scale = 1, color?: number) => { const m = getModel(name).root; m.scale.multiplyScalar(scale); if (color !== undefined) { const own = tint(m, color); g.userData.own = own; } g.add(m); };
    if (kind === 'grenade') { shape('proj_grenade'); g.add(mkSprite(0x51ff62, 0.65)); grav = 18; bounce = true; fuse = 2.0; radius = 0.25; }
    else if (kind === 'nail') { shape('proj_nail'); g.add(mkSprite(0xffa040, 0.4)); radius = 0.12; }
    else if (pd.style === 'orb') { shape('proj_orb', pd.size / 0.16, pd.color); g.add(mkSprite(pd.color, pd.size * 5)); radius = pd.size + 0.15; }
    else if (pd.style === 'bolt') { shape('proj_bolt', Math.max(0.8, pd.size / 0.13), pd.color); g.add(mkSprite(pd.color, pd.size * 4)); radius = pd.size + 0.12; }
    else if (pd.style === 'rocket') { shape('proj_rocket', 1.1); g.add(mkSprite(pd.color, 1.3)); radius = 0.3; }
    else if (pd.style === 'ice') { shape('proj_ice', pd.size / 0.2, pd.color); g.add(mkSprite(pd.color, pd.size * 5)); radius = pd.size + 0.15; }
    else { shape('proj_spike', Math.max(0.8, pd.size / 0.13), pd.color); g.add(mkSprite(pd.color, pd.size * 4)); radius = pd.size + 0.12; }
    g.position.copy(origin); g.lookAt(origin.clone().add(dir)); this.scene.add(g);
    const style = kind === 'grenade' ? 'grenade' : kind === 'nail' ? 'nail' : kind === 'rocket' ? 'rocket' : pd.style;
    this.projs.push({ ghost, owner, obj: g, pos: origin.clone(), vel: dir.clone().multiplyScalar(pd.speed), hostile, dmg, life: 6, radius, grav, bounce, fuse, splash: pd.splash ?? 0, style, slow: !!pd.slow, trailT: 0, color: pd.color, spin: rand() * 6 });
    if (!ghost && !hostile) this.netFire('proj', origin, dir, WEAPONS[this.cur].id, style);
    if (hostile && this.net?.coop && this.net.isHost) this.net.enemyProjectile(origin, dir, pd, dmg);
  }
  killProj(p: Proj, explode: boolean) {
    const i = this.projs.indexOf(p); if (i >= 0) this.projs.splice(i, 1); this.scene.remove(p.obj);
    (p.obj.userData.own as THREE.Material[] | undefined)?.forEach(m => m.dispose()); p.obj.traverse(o => { if ((o as THREE.Sprite).isSprite) (o as THREE.Sprite).material.dispose(); });
    if (explode && p.splash > 0 && !p.ghost) this.explode(p.pos, p.splash, p.dmg, p.hostile ? 'enemy' : 'player');
    else if (explode && p.splash > 0) { this.spawnBlast(p.pos, p.splash, 0xffa040); audio.play('explode', clamp(1 - this.player.pos.distanceTo(p.pos) / 60, 0.1, 0.8)); }
    else if (explode) this.particles.burst(p.pos, 6, p.color, 4, 0.3, 0.08);
  }
  updateProjectiles(dt: number) {
    const pl = this.player;
    for (const p of [...this.projs]) {
      const sdt = p.hostile ? dt * this.enemyTime : dt; p.life -= sdt; p.fuse > 0 && (p.fuse -= sdt);
      if (p.life <= 0) { this.killProj(p, p.style === 'grenade'); continue; } if (p.style === 'grenade' && p.fuse <= 0) { this.killProj(p, true); continue; }
      const steps = Math.max(1, Math.ceil((p.vel.length() * sdt) / 0.5)); const h = sdt / steps; let dead = false;
      for (let s = 0; s < steps && !dead; s++) {
        p.vel.y -= p.grav * h; const px = p.pos.x, py = p.pos.y, pz = p.pos.z; p.pos.addScaledVector(p.vel, h);
        if (this.solidAtPoint(p.pos.x, p.pos.y, p.pos.z)) {
          if (p.bounce) { // reflect on whichever axis is blocked
            let bx = false, by = false, bz = false; if (this.solidAtPoint(p.pos.x, py, pz)) bx = true; if (this.solidAtPoint(px, p.pos.y, pz)) by = true; if (this.solidAtPoint(px, py, p.pos.z)) bz = true; if (!bx && !by && !bz) by = true;
            p.pos.set(px, py, pz); if (bx) p.vel.x *= -0.55; if (by) { p.vel.y *= -0.5; p.vel.x *= 0.8; p.vel.z *= 0.8; } if (bz) p.vel.z *= -0.55; if (by && Math.abs(p.vel.y) < 1) p.vel.y = 0;
          } else { this.impact(p.pos, new V3(0, 1, 0), p.color, 5); this.killProj(p, true); dead = true; break; }
        }
        if (!p.hostile && !p.ghost && this.mpCfg?.mode === 'arena' && this.net) {
          for (const r of this.net.remotes.values()) { if (r.dead) continue; const dx = r.group.position.x - p.pos.x, dz = r.group.position.z - p.pos.z; if (dx * dx + dz * dz < (0.55 + p.radius) ** 2 && p.pos.y > r.group.position.y && p.pos.y < r.group.position.y + 1.85) { this.net.pvpDamage(r.id, p.dmg); this.killProj(p, p.splash > 0); dead = true; break; } }
          if (dead) break;
        }
        // cosmetic stop: enemy shots that strike a team-mate, and team-mates' shots that strike something
        if (this.net && (p.hostile ? this.net.coop && this.net.isHost : p.ghost)) {
          let struck = false;
          if (p.hostile) for (const r of this.net.remotes.values()) { if (!r.dead && r.seen && Math.hypot(r.group.position.x - p.pos.x, r.group.position.z - p.pos.z) < 0.55 + p.radius && p.pos.y > r.group.position.y - 0.1 && p.pos.y < r.group.position.y + 1.85) struck = true; }
          else for (const e of this.enemies) if (e.state !== 'dead' && e.state !== 'dormant' && !e.removed && Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < e.def.radius + p.radius && p.pos.y > e.pos.y - 0.1 && p.pos.y < e.pos.y + e.def.height + 0.1) struck = true;
          if (struck) { this.killProj(p, true); dead = true; break; }
        }
        if (p.ghost) continue;
        if (!p.hostile) {
          for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z; if (dx * dx + dz * dz < (e.def.radius + p.radius) ** 2 && p.pos.y > e.pos.y - 0.1 && p.pos.y < e.pos.y + e.def.height + 0.1) { if (p.splash > 0) { this.killProj(p, true); } else { this.damageEnemy(e, p.dmg, p.pos.clone(), false, p.vel.clone().normalize()); this.killProj(p, false); } dead = true; break; } }
        } else {
          const dx = pl.pos.x - p.pos.x, dz = pl.pos.z - p.pos.z; if (!pl.dead && dx * dx + dz * dz < (0.55 + p.radius) ** 2 && p.pos.y > pl.pos.y - 0.1 && p.pos.y < pl.pos.y + 1.85) { if (p.splash > 0) this.killProj(p, true); else { this.damagePlayer(p.dmg, p.pos, p.slow); this.killProj(p, false); } dead = true; break; }
        }
      }
      if (dead) continue;
      p.obj.position.copy(p.pos); if (p.style !== 'grenade') { const tv = p.vel; if (tv.lengthSq() > 0.01) p.obj.lookAt(p.pos.x + tv.x, p.pos.y + tv.y, p.pos.z + tv.z); } else p.obj.rotation.x += dt * 8;
      p.trailT -= dt; if (p.trailT <= 0 && (p.style === 'rocket' || p.style === 'grenade' || p.style === 'orb' || p.style === 'ice')) { p.trailT = 0.03; this.particles.emit(p.pos.x, p.pos.y, p.pos.z, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, 0.4, p.style === 'rocket' ? 0.2 : 0.1, p.style === 'rocket' ? 0xffaa40 : p.color, 0); }
    }
  }

  // ============================================================ explosions / fx
  spawnBlast(p: THREE.Vector3, r: number, color: number) {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }); const s = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), m); s.position.copy(p); this.scene.add(s);
    this.fx.push({ obj: s, life: 0.4, max: 0.4, kind: 'blast', s0: 0.3, s1: r * 0.9, mat: m });
    const m2 = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }); const rg = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 24), m2); rg.position.copy(p); rg.rotation.x = -Math.PI / 2; rg.position.y = Math.max(0.1, p.y * 0.2); this.scene.add(rg);
    this.fx.push({ obj: rg, life: 0.5, max: 0.5, kind: 'ring', s0: 0.5, s1: r * 1.3, mat: m2 });
    this.particles.burst(p, 26, color, r * 1.6, 0.8, 0.28, 8); this.particles.burst(p, 14, 0xffffff, r, 0.5, 0.18, 6); this.flashBoost = Math.max(this.flashBoost, 1);
    this.flashLight.position.copy(p); this.flashLight.color.setHex(color);
  }
  explode(pos: THREE.Vector3, radius: number, dmg: number, owner: 'player' | 'enemy' | 'neutral', selfMul = 0.45) {
    this.lastBlastAt = this.time;
    const color = owner === 'enemy' ? 0xff8a30 : 0xffa040; if (selfMul !== 0.1) this.spawnBlast(pos, radius, color); audio.play('explode', clamp(1 - this.player.pos.distanceTo(pos) / 60, 0.2, 1));
    if (owner !== 'enemy') for (const e of this.enemies) { if (e.state === 'dead' || e.removed || e.state === 'dormant') continue; const c = new V3(e.pos.x, e.pos.y + e.def.height / 2, e.pos.z); const d = c.distanceTo(pos) - e.def.radius * 0.6; if (d < radius) { const f = 1 - Math.max(0, d) / radius; this.damageEnemy(e, dmg * (0.3 + 0.7 * f), c, false, c.clone().sub(pos).normalize(), true); const dir = c.clone().sub(pos).setY(0).normalize(); if (!e.isBoss && e.def.size !== 'large') { e.kb.x += dir.x * 14 * f; e.kb.z += dir.z * 14 * f; } } }
    if (this.mpCfg?.mode === 'arena' && owner !== 'enemy' && this.net) for (const r of this.net.remotes.values()) { if (r.dead) continue; const rc = new V3(r.group.position.x, r.group.position.y + 0.9, r.group.position.z); const rd = rc.distanceTo(pos); if (rd < radius) this.net.pvpDamage(r.id, dmg * (1 - rd / radius)); }
    const pc = new V3(this.player.pos.x, this.player.pos.y + 0.9, this.player.pos.z); const d = pc.distanceTo(pos); const pl = this.player;
    if (d < radius * 1.1) { const f = 1 - d / (radius * 1.1); const dir = pc.clone().sub(pos).normalize(); if (owner === 'enemy') this.damagePlayer(dmg * (0.4 + 0.6 * f), pos); else { this.damagePlayer(dmg * f * selfMul, pos); } if (owner !== 'enemy' && selfMul > 0.1) { pl.vel.x += dir.x * 20 * f; pl.vel.z += dir.z * 20 * f; pl.vel.y = Math.max(pl.vel.y, dir.y * 20 * f + 5 * f); pl.onGround = false; } this.shake = Math.min(1.5, this.shake + f); }
  }
  beam(a: THREE.Vector3, b: THREE.Vector3, color: number, width: number, life: number) {
    const len = a.distanceTo(b); if (len < 0.05) return; const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    const g = this.beamGeo || (this.beamGeo = (() => { const q = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true); q.rotateX(Math.PI / 2); return q; })()); const mesh = new THREE.Mesh(g, m);
    mesh.position.addVectors(a, b).multiplyScalar(0.5); mesh.lookAt(b); mesh.scale.set(width, width, len); this.scene.add(mesh); this.fx.push({ obj: mesh, life, max: life, kind: 'beam', s0: width, s1: width * 0.2, mat: m });
  }
  beamGeo: THREE.BufferGeometry | null = null;
  updateFX(dt: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.life -= dt; const k = 1 - f.life / f.max;
      if (f.mat) f.mat.opacity = Math.max(0, 1 - k) * (f.kind === 'blast' ? 0.85 : 0.9);
      if (f.kind === 'blast' || f.kind === 'ring') f.obj.scale.setScalar(lerp(f.s0, f.s1, Math.sqrt(k))); else if (f.kind === 'beam') { f.obj.scale.x = f.obj.scale.y = lerp(f.s0, f.s1, k); }
      if (f.life <= 0) { this.scene.remove(f.obj); if (f.kind !== 'beam') (f.obj as THREE.Mesh).geometry.dispose(); f.mat?.dispose(); this.fx.splice(i, 1); }
    }
  }

  // ============================================================ enemies
  damageEnemy(e: Enemy, amount: number, point: THREE.Vector3 | null, head: boolean, dir: THREE.Vector3 | null, silent = false) {
    if (e.state === 'dead' || e.state === 'dormant') return;
    if (this.net?.isMirror) { // the host owns enemy health: report the hit, show feedback now
      if (this.netApplying) return;
      this.net.enemyHit(e.id, amount, dir); e.flash = 1; if (!silent) { this.hit = 1; this.hitHead = head; audio.play(head ? 'headshot' : 'hit', 0.6); }
      if (point) this.particles.burst(point, silent ? 2 : 6, e.def.look.glow, 4, 0.5, 0.1, 10, 0.3);
      return;
    }
    e.hp -= amount; e.flash = 1; if (!e.awake) { this.wakeEnemy(e); this.alertNear(e); }
    if (!silent) { this.hit = 1; this.hitHead = head; audio.play(head ? 'headshot' : 'hit', 0.6); }
    if (point) this.particles.burst(point, silent ? 2 : 6, e.def.look.glow, 4, 0.5, 0.1, 10, 0.3);
    if (!e.isBoss && amount > e.maxHp * 0.18 && rand() < 0.7 && e.mode !== 'charge') { e.painT = 0.3; if (e.mode === 'windup' || e.mode === 'swing') { e.mode = 'walk'; e.atkT = -1; } }
    if (dir && !e.isBoss && e.def.size !== 'large') { e.kb.x += dir.x * Math.min(8, amount * 0.05); e.kb.z += dir.z * Math.min(8, amount * 0.05); }
    if (e.hp <= 0) this.killEnemy(e);
  }
  killEnemy(e: Enemy) {
    if (e.state === 'dead') return; e.state = 'dead'; e.deadT = 0; e.hp = 0; e.atkT = -1; if (e.counted) this.kills++; audio.play('kill', 0.7); this.gore.onDeath(e);
    const c = new V3(e.pos.x, e.pos.y + e.def.height * 0.5, e.pos.z); this.particles.burst(c, 22 + (e.def.size === 'large' ? 20 : 0), e.def.look.color, 7, 1.0, 0.2, 14); this.particles.burst(c, 10, e.def.look.glow, 5, 0.8, 0.14, 8);
    if (e.def.id === 'gasbag') this.explode(c, 5.5, 45, 'neutral', 0.9);
    if (e.isBoss) this.onBossDeath(e); else if (rand() < 0.3 && !e.summoned) { const r = rand(); if (r < 0.45) this.dropPickup('health', 15, e.pos.x, e.pos.z); else { const owned = [...(this.mpCfg?.owned ?? this.owned)].map(id => WEAPON_BY_ID[id].ammo).filter(a => a !== 'inf' && a !== 'vector'); if (owned.length) { const a = owned[Math.floor(rand() * owned.length)]; this.dropPickup('ammo', Math.max(1, Math.round({ pellets: 4, shells: 4, bullets: 30, nails: 25, grenades: 3, cells: 20, rockets: 3, slugs: 2, vector: 0, inf: 0 }[a] ?? 3)), e.pos.x, e.pos.z, a); } } }
  }
  dropPickup(kind: string, value: number, x: number, z: number, ammo?: AmmoType) { const k = this.makePickup(kind, value, x, z, ammo); this.net?.dropped(k); }
  /** guest side of an enemy death decided by the host */
  mirrorDeath(e: Enemy) {
    e.state = 'dead'; e.deadT = 0; e.hp = 0; e.atkT = -1; audio.play('kill', 0.5);
    const c = new V3(e.pos.x, e.pos.y + e.def.height * 0.5, e.pos.z); this.particles.burst(c, 22 + (e.def.size === 'large' ? 20 : 0), e.def.look.color, 7, 1.0, 0.2, 14); this.particles.burst(c, 10, e.def.look.glow, 5, 0.8, 0.14, 8);
    if (e.def.id === 'gasbag') { this.netApplying = true; this.explode(c, 5.5, 45, 'neutral', 0.9); this.netApplying = false; }
  }
  openPortal() {
    this.portalOpen = true; this.portal.visible = this.lv.exitKind === 'portal'; this.banner = { title: 'VICTORY', text: `${this.bossRef?.def.name ?? 'The boss'} has fallen. The exit portal is open.`, t: 6 }; audio.play('portal', 1); this.flashBoost = 2; this.shake = 1.2;
  }
  teleportFx(e: Enemy, to: THREE.Vector3) { this.particles.burst(new V3(to.x, to.y + 1, to.z), 12, e.def.look.glow, 5, 0.5, 0.15, 0); audio.play('teleport', 0.3); }
  onBossDeath(e: Enemy) {
    for (const o of this.enemies) if (o !== e && o.state !== 'dead' && o.summoned) this.killEnemy(o);
    this.portalOpen = true; this.portal.visible = this.lv.exitKind === 'portal'; this.banner = { title: 'VICTORY', text: `${e.def.name} has fallen. The exit portal is open.`, t: 6 }; audio.play('portal', 1); this.flashBoost = 2; this.shake = 1.2; this.enemyTime = 1;
    const x = e.pos.x, z = e.pos.z; for (let i = 0; i < 4; i++) this.dropPickup(i % 2 ? 'armor' : 'health', 50, x + Math.cos(i * 1.57) * 3, z + Math.sin(i * 1.57) * 3);
    if (this.owned.has('vector') || this.mpCfg?.owned.includes('vector')) this.dropPickup('ammo', 1, x, z + 3, 'vector');
  }
  bossTaunt(e: Enemy) { const t = BOSSES[this.planet.bossId].taunts; const line = t[Math.floor(rand() * t.length)]; this.msg(line, 4); audio.play('bossTaunt', 0.7); this.net?.announce(line, 'bossTaunt'); void e; }
  /** who this enemy is after: nearest living player (sticky, so it does not flicker) */
  targetFor(e: Enemy): Target {
    if (!this.net) return {
 id: null, pos: this.player.pos, vel: this.player.vel, dead: this.player.dead, noise: this.noiseT };
    const all = this.net.targets(); let best = all[0], bd = Infinity;
    for (const t of all) { if (t.dead) continue; const d = Math.hypot(t.pos.x - e.pos.x, t.pos.z - e.pos.z) * (t.id === e.targetId ? 0.75 : 1); if (d < bd) { bd = d; best = t; } }
    e.targetId = best.id; return best;
  }
  hitTarget(t: Target, dmg: number, from: THREE.Vector3, knock: THREE.Vector3 | null = null, slow = false) {
    if (t.dead) return;
    if (t.id === null) {
      this.damagePlayer(dmg, from, slow);
      if (knock) { const p = this.player; p.vel.x += knock.x; p.vel.z += knock.z; if (knock.y) { p.vel.y = knock.y; p.onGround = false; } this.shake = Math.max(this.shake, 0.8); }
    } else this.net?.hurtRemote(t.id, dmg * this.dmgMul, knock, slow);
  }
  bossSummon(e: Enemy) {
    const ids = BOSSES[this.planet.bossId].summon; const n = 2 + e.phase; for (let i = 0; i < n; i++) { const a = rand() * 6.28, r = 5 + rand() * 4; const x = e.pos.x + Math.cos(a) * r, z = e.pos.z + Math.sin(a) * r; if (this.tileWorld(x, z) !== T_FLOOR) continue; this.spawnEnemy(ids[Math.floor(rand() * ids.length)], x, z); }
    audio.play('roar', 1);
  }
  blinkEnemy(e: Enemy) {
    const p = this.targetFor(e).pos; for (let t = 0; t < 10; t++) { const a = rand() * 6.28, r = 7 + rand() * 8; const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r; if (this.tileWorld(x, z) !== T_FLOOR) continue; if (!this.hasLOS(x, 1.5, z, p.x, 1.5, p.z)) continue; this.particles.burst(new V3(e.pos.x, e.pos.y + 1, e.pos.z), 12, e.def.look.glow, 5, 0.5, 0.15, 0); e.pos.x = x; e.pos.z = z; e.vel.set(0, 0, 0); this.particles.burst(new V3(x, e.pos.y + 1, z), 12, e.def.look.glow, 5, 0.5, 0.15, 0); audio.play('teleport', 0.4); return; }
  }
  enemyShoot(e: Enemy, speedMul = 1) {
    const d = e.def; const pd = d.proj; if (!pd) return; const p = this.targetFor(e); const o = new V3(e.pos.x, e.pos.y + d.height * 0.65, e.pos.z);
    const dist = Math.hypot(p.pos.x - o.x, p.pos.z - o.z); const lead = clamp(dist / pd.speed, 0, 1) * 0.35;
    const tgt = new V3(p.pos.x + p.vel.x * lead, p.pos.y + 1.1, p.pos.z + p.vel.z * lead); const dir = tgt.sub(o).normalize(); const fwd = new V3(dir.x, 0, dir.z).normalize(); o.addScaledVector(fwd, d.radius + 0.3);
    const n = pd.count ?? 1; for (let i = 0; i < n; i++) { const dd = dir.clone(); const sp = pd.spread ?? 0.02; const ang = n > 1 ? (i - (n - 1) / 2) * sp * 2 : 0; const c = Math.cos(ang), s = Math.sin(ang); const x = dd.x * c - dd.z * s, z = dd.x * s + dd.z * c; dd.x = x; dd.z = z; dd.x += (rand() - 0.5) * 0.02; dd.y += (rand() - 0.5) * 0.02; dd.normalize(); this.fireProj(o, dd, { ...pd, speed: pd.speed * speedMul }, e.isBoss ? d.dmg : pd.dmg, true); }
    audio.play(d.size === 'large' || e.isBoss ? 'enemyBig' : 'enemyShot', clamp(1 - dist / 50, 0.1, 0.8));
  }
  pathBudget = 3;
  updateEnemies(dt: number) {
    this.pathBudget = 3;
    const p = this.player.pos; const et = this.enemyTime; const act: Enemy[] = [];
    for (const e of this.enemies) {
      if (e.removed) continue;
      if (e.state === 'dormant') { // ambush rooms trigger when any player enters the room
        if (this.net?.isMirror) continue;
        if ((this.net ? this.net.targets() : [this.player]).some(t => !t.dead && this.lv.roomOf[Math.floor(t.pos.z / CELL) * this.lv.W + Math.floor(t.pos.x / CELL)] === e.room)) { e.state = 'chase'; e.awake = true; this.particles.burst(new V3(e.pos.x, e.pos.y + 1, e.pos.z), 14, e.def.look.glow, 6, 0.6, 0.16, 0); audio.play('teleport', 0.35); } else continue;
      }
      const dx = p.x - e.pos.x, dz = p.z - e.pos.z; const d2 = dx * dx + dz * dz;
      if (d2 < 75 * 75 || this.net) this.ensureModel(e); const m = e.model; if (!m) continue;
      if (e.state === 'dead') { e.deadT += dt; e.flash = Math.max(0, e.flash - dt * 5); if (e.deadT > 7) { this.scene.remove(m.group); m.dispose(); e.model = null; e.removed = true; continue; } }
      else if (this.net?.isMirror) {
        e.t += dt; e.flash = Math.max(0, e.flash - dt * 5);
        if (e.snapPos) { e.pos.lerp(e.snapPos, Math.min(1, dt * 12)); let dy = e.snapYaw - e.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.yaw += dy * Math.min(1, dt * 12); }
        act.push(e);
      }
      else if (this.takedown.holds(e)) { e.flash = 0; }
      else if (d2 < 110 * 110 || e.awake || this.net) { updateEnemy(this, e, dt * et); act.push(e); }
      m.group.visible = d2 < (this.planet.theme.fogFar + 15) ** 2; if (!m.group.visible) continue;
      m.group.position.copy(e.pos); m.group.rotation.y = e.yaw; const dead = e.state === 'dead' ? clamp(e.deadT / 0.7, 0, 1) : -1;
      m.update(dt * (e.state === 'dead' ? 1 : et), { t: e.t, move: clamp(e.moveAmt, 0, 1), attack: e.atkT, flash: e.flash, dead, seed: e.seed });
      if (e.state === 'dead' && e.deadT > 5) m.group.scale.setScalar(Math.max(0.01, 1 - (e.deadT - 5) / 2));
    }
    // a team-mate's singularity drags the host's monsters too
    const vx = this.net?.vortex;
    if (vx && vx.t > 0) {
      this.enemyTime = Math.min(this.enemyTime, 0.25);
      for (const e of this.enemies) { if (e.state === 'dead' || e.state === 'dormant' || e.removed) continue; const dx = e.pos.x - vx.pos.x, dz = e.pos.z - vx.pos.z, d = Math.hypot(dx, dz); if (d > 30 || d < 0.3) continue; const pull = (6 + (1 - d / 30) * 26) * (e.isBoss ? 0.25 : e.def.size === 'large' ? 0.6 : 1) * dt * 0.6; e.pos.x -= dx / d * pull; e.pos.z -= dz / d * pull; if (!e.awake) this.wakeEnemy(e); }
    }
    // separation
    if (this.net?.isMirror) return;
    for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
      const a = act[i], b = act[j]; if (!a.awake || !b.awake) continue; const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; const r = a.def.radius + b.def.radius; const d2 = dx * dx + dz * dz; if (d2 < r * r && d2 > 1e-6 && Math.abs(a.pos.y - b.pos.y) < 2) { const d = Math.sqrt(d2); const k = (r - d) * 0.5 / d; const ma = a.isBoss ? 0 : 1, mb = b.isBoss ? 0 : 1; a.pos.x -= dx * k * ma; a.pos.z -= dz * k * ma; b.pos.x += dx * k * mb; b.pos.z += dz * k * mb; }
    }
  }

  // ============================================================ pickups
  updatePickups(dt: number) {
    const p = this.player;
    for (const k of this.pickups) {
      if (k.taken) {
        if (this.lv.arena) { k.respawnT -= dt; if (k.respawnT <= 0) { k.taken = false; this.scene.add(k.obj); } }
        continue;
      }
      k.t += dt; k.pendingT -= dt; const baseY = k.kind === 'weapon' ? 1.3 : k.kind === 'ammo' && k.ammo === 'vector' ? 1.0 : 0.75; k.obj.position.y = k.pos.y + baseY + Math.sin(k.t * 2.5) * 0.12; k.obj.rotation.y += dt * (k.kind === 'weapon' ? 1.6 : 1.1);
      if (p.dead) continue; const dx = p.pos.x - k.pos.x, dz = p.pos.z - k.pos.z; if (dx * dx + dz * dz > 2.2 * 2.2 || Math.abs(p.pos.y - k.pos.y) > 3.2) continue;
      // co-op weapons are per player (everyone gets one); everything else is shared and arbitrated by the host
      const shared = !!this.net && !(this.net.coop && k.kind === 'weapon');
      if (shared && !this.net!.isHost) { if (k.pendingT <= 0 && this.canUse(k)) { k.pendingT = 0.6; this.net!.requestPickup(k.id); } continue; }
      if (this.applyPickup(k)) { this.consumePickup(k); if (shared) this.net!.pickupTaken(k, this.mpCfg!.session.localId); }
    }
  }
  canUse(k: Pickup) {
    if (k.kind === 'health') return this.player.hp < 100;
    if (k.kind === 'armor') return this.player.armor < 100;
    if (k.kind === 'ammo' && k.ammo) return (this.ammo[k.ammo] ?? 0) < AMMO_MAX[k.ammo];
    return true;
  }
  applyPickup(k: Pickup, granted = false) {
    const p = this.player; let ok = false;
    if (k.kind === 'health') { ok = this.heal(k.value); if (ok) this.msg(`+${k.value} health`, 1.2); }
    else if (k.kind === 'armor') { if (p.armor < 100) { p.armor = Math.min(100, p.armor + k.value); ok = true; this.msg(`+${k.value} armor`, 1.2); } }
    else if (k.kind === 'ammo' && k.ammo) { ok = this.addAmmo(k.ammo, k.value); if (ok) this.msg(`+${k.value} ${k.ammo}`, 1.2); }
    else if (k.kind === 'weapon' && k.weapon) { ok = true; this.giveWeapon(k.weapon); }
    if (ok || granted) { this.pickupFlash = 1; if (k.kind !== 'weapon') audio.play('pickup', 0.6); }
    return ok;
  }
  consumePickup(k: Pickup) {
    if (k.taken) return; k.taken = true; k.respawnT = k.ammo === 'vector' ? 45 : k.kind === 'health' ? 16 : 22; this.scene.remove(k.obj);
  }
  giveWeapon(id: string) {
    const w = WEAPON_BY_ID[id]; const first = !this.owned.has(id); this.owned.add(id); const start: Record<string, number> = { pellets: 15, shells: 12, bullets: 100, nails: 80, grenades: 8, cells: 60, rockets: 8, slugs: 8, vector: 3 };
    if (w.ammo !== 'inf') this.addAmmo(w.ammo, start[w.ammo] ?? 10); if (id === 'powerline' && first) { this.plLoaded = true; this.plPumps = 0; }
    audio.play('weapon', 1); this.banner = { title: w.name, text: w.desc, t: 6 }; this.msg(`You got the ${w.name}!`, 3);
    const idx = WEAPONS.findIndex(x => x.id === id); this.selectWeapon(idx);
  }

  // ============================================================ multiplayer (PeerJS / WebRTC)
  setupMultiplayer() {
    const mp = this.mpCfg; if (!mp) return;
    const s = mp.session;
    this.net = new NetSync(this, mp);
    const idx = Math.max(0, s.peers.findIndex(p => p.id === s.localId));
    if (mp.mode === 'arena') {
      this.enemies = []; this.totalKills = 0; this.portalOpen = false; this.portal.visible = false;
      this.spawnPoints = (this.lv.arena?.spawns || []).map(p => new V3(p.x, p.y, p.z));
      if (!this.spawnPoints.length) this.spawnPoints = [this.player.pos.clone()];
      const sp = this.spawnPoints[idx % this.spawnPoints.length]; this.player.pos.copy(sp); this.player.safePos.copy(sp);
      this.explored.fill(1);
    } else {
      // fan the squad out so nobody starts inside a team-mate
      this.player.pos.z += ((idx % 3) - 1) * 1.3; this.player.pos.x += Math.floor(idx / 3) * 1.3; this.resolve(this.player.pos, 0.55, this.player.pos.y); this.player.safePos.copy(this.player.pos);
      this.spawnPoints = [this.player.pos.clone()];
    }
  }
  netFire(kind: string, o: THREE.Vector3, d: THREE.Vector3, w: string, style?: string) { this.net?.fire(kind, o, d, w, style); }
  damageFromPlayer(dmg: number, fromId: string) {
    const p = this.player; if (p.dead || this.finished) return;
    const ab = Math.min(p.armor, dmg * 0.5); p.armor -= ab; p.hp -= dmg - ab; this.hurt = Math.min(1, this.hurt + 0.4); this.shake = Math.min(1, this.shake + 0.3); audio.play('hurt', 0.7);
    if (p.hp <= 0) this.playerDie(fromId);
  }
  playerDie(killer: string | null) {
    const p = this.player; if (p.dead) return;
    p.hp = 0; p.dead = true; p.deadT = 0; this.stopArc(); this.vec.active = false; if (this.vecMesh) this.vecMesh.visible = false; this.enemyTime = 1; this.warp = 0; this.mouse.left = this.mouse.right = false;
    if (this.mpCfg?.mode === 'arena') this.net?.died(killer);
    else if (this.mpCfg) { this.net?.died(null); this.msg('Chassis down — rebooting beside your squad…', 4.5); }
    else window.setTimeout(() => { if (!this.finished) this.cb.onDead(); }, 1600);
  }
  respawnArena() {
    const p = this.player; if (!this.spawnPoints.length) return;
    let best = this.spawnPoints[0], bd = -1;
    for (const sp of this.spawnPoints) { let dmin = 1e9; for (const r of this.net?.remotes.values() ?? []) dmin = Math.min(dmin, Math.hypot(r.group.position.x - sp.x, r.group.position.z - sp.z)); if (dmin > bd) { bd = dmin; best = sp; } }
    p.pos.copy(best); p.safePos.copy(best); p.vel.set(0, 0, 0); p.hp = 100; p.armor = 25; p.dead = false; p.deadT = 0; p.pitch = 0;
    this.ammo = { ...ARENA_LOADOUT.ammo }; this.revMag = 6; this.plLoaded = true; this.plPumps = 0;
    this.msg('Back in the fight!', 1.6);
  }
  respawnCoop() {
    const p = this.player; const at = this.net?.buddy() ?? this.spawnPoints[0];
    p.pos.copy(at); p.safePos.copy(at); p.vel.set(0, 0, 0); p.hp = 100; p.armor = Math.max(p.armor, 25); p.dead = false; p.deadT = 0; p.pitch = 0;
    this.msg('Chassis rebooted', 1.6);
  }

  // ============================================================ dev tools
  devGiveAll() { WEAPONS.forEach(w => { this.owned.add(w.id); if (w.ammo !== 'inf') this.ammo[w.ammo] = AMMO_MAX[w.ammo]; }); this.player.armor = 100; this.player.hp = 100; this.msg('All weapons + full ammo'); }
  devKillAll() { this.enemies.forEach(e => { if (e.state !== 'dead' && e.state !== 'dormant') this.damageEnemy(e, 1e7, null, false, null, true); }); }
  devHeal() { this.player.hp = 100; this.player.armor = 100; }
  devGoExit() { this.player.pos.set(this.exitPos.x - 4, this.exitPos.y, this.exitPos.z); this.player.vel.set(0, 0, 0); }
  /** dev mode: check every level of every planet for tree canopies reaching into buildings */
  auditScenery() {
    const report: string[] = []; let trees = 0;
    for (const pl of Object.values(PLANETS)) for (let n = 1; n <= pl.levels + 1; n++) {
      const arena = n > pl.levels;
      const lv = arena ? generateArena(pl.id) : generateLevel(pl.id, n, hashStr(pl.id + ':' + n), ['revolver']);
      const group = buildLevelMesh(lv, pl); const r = auditTrees(lv, group); trees += r.trees;
      if (r.clipping) report.push(`${pl.id}:${arena ? 'arena' : n} ${r.clipping}/${r.trees}`);
      group.traverse(o => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh) m.dispose(); });
    }
    return { trees, report };
  }
  /** dev mode: stand a copy of your own chassis in front of you to look at it (it turns slowly) */
  devSpawnPlayer() {
    const p = this.player; const x = p.pos.x - Math.sin(p.yaw) * 3.2, z = p.pos.z - Math.cos(p.yaw) * 3.2;
    if (!this.mannequin) {
      const model = buildCreature('player', 'biped', 1.85); tint(model.group, 0x40e8ff); this.mannequin = { model, t: 0 }; this.scene.add(model.group);
    }
    const g = this.mannequin.model.group; const gy = this.groundAt(x, z, p.pos.y + 1); g.position.set(x, gy > -900 ? gy : p.pos.y, z); g.rotation.y = p.yaw; audio.play('teleport', 0.5);
  }
  updateMannequin(dt: number) {
    const m = this.mannequin; if (!m) return; m.t += dt; m.model.group.rotation.y += dt * 0.5;
    m.model.update(dt, { t: m.t, move: 0, attack: -1, flash: 0, dead: -1, seed: 0 });
  }
  devSpawn(id: string) { if (this.net?.isMirror) return; const p = this.player.pos; const fx = -Math.sin(this.player.yaw), fz = -Math.cos(this.player.yaw); this.spawnEnemy(id, p.x + fx * 8, p.z + fz * 8, true, true); }
  devReveal(on: boolean) { this.dev.reveal = on; this.lv.secrets.forEach(s => { if (s.mesh && !s.opening) s.mesh.material = on ? this.revealMat : (s.mesh.userData.mat as THREE.Material); }); }
  buildElevator() {
    const g = new THREE.Group(); const e = this.exitPos; g.position.copy(e); this.scene.add(g); this.elevator = g;
    g.add(getModel('elevator').root);
    for (const s of [-1, 1]) { const d = new THREE.Group(); d.add(getModel('elevator_door').root); d.position.set(-3.9, 2.0, s * 1.95); d.userData.base = d.position.clone(); d.position.z = s * 1.95 + s * 1.9; g.add(d); this.elevDoors.push(d); }
    this.elevDoors.reverse();
    const pl = new THREE.PointLight(0x9ad0ff, 18, 14, 1.5); pl.position.set(0, 3.5, 0); g.add(pl);
  }

  buildSkyLandmarks(pid: PlanetId): THREE.Group {
    const g = new THREE.Group();
    const T = (c: number, o: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, fog: false, side: THREE.DoubleSide, depthWrite: false });
    // distant scenery ignores fog and scene lights: it is painted with its own baked colours
    const far = (name: string, x: number, y: number, z: number, sx: number, sy = sx, color = 0xffffff) => {
      const m = getModel(name).root; m.position.set(x, y, z); m.scale.multiply(new THREE.Vector3(sx, sy, sx));
      m.traverse(o => { const mesh = o as THREE.Mesh; if (!mesh.isMesh) return; const src = mesh.material as THREE.MeshStandardMaterial; const glows = src.emissive && src.emissive.getHex() !== 0; mesh.material = new THREE.MeshBasicMaterial({ color: glows ? src.emissive.clone() : src.color.clone().multiply(new THREE.Color(color)), vertexColors: !glows && !!mesh.geometry.attributes.color, fog: false }); });
      g.add(m); return m;
    };
    // mountains have rock and snow primitives: darken them towards a silhouette of the given hue
    const peak = (x: number, z: number, r: number, h: number, color: number, seed = 'a') => far('mountain_' + seed, x, h / 2 - 16, z, r, h, color);
    if (pid === 'earth') {
      // Twin Spanish Peaks in the distance with glowing broadcast beacon on West Spanish Peak
      peak(-140, -240, 90, 140, 0x8880c0); peak(-30, -262, 78, 108, 0x9a86c8, 'b');
      far('sky_antenna', -140, 112, -240, 1);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xc050ff, fog: false, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); glow.position.set(-140, 143, -240); glow.scale.setScalar(55); g.add(glow);
    } else if (pid === 'moon') {
      far('planet_earth', -110, 95, -210, 28);
    } else if (pid === 'mars') {
      for (const [x, z, r] of [[-130, -200, 42], [110, -210, 34], [-20, -240, 55]]) far('sky_dome', x, -2, z, r);
      peak(165, -220, 74, 70, 0xd07050);
    } else if (pid === 'jupiter') {
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(360, 360, 8, 48), T(0x7c4820, 0.65)); deck.position.set(0, -45, 0); g.add(deck);
      for (const [x, z] of [[-140, -180], [150, -170], [40, -230]]) far('sky_antenna', x, -40, z, 4.6);
    } else if (pid === 'saturn') {
      far('planet_saturn', 110, 105, -220, 48);
    } else if (pid === 'uranus') {
      const rg = new THREE.Mesh(new THREE.RingGeometry(150, 175, 96), T(0x9be8f2, 0.38)); rg.position.set(0, 20, -160); rg.rotation.set(0.3, 0.1, 1.45); g.add(rg);
      const aur = new THREE.Mesh(new THREE.TorusGeometry(130, 14, 8, 72), T(0x40ffb0, 0.18)); aur.position.set(0, 115, -180); aur.rotation.x = 1.25; g.add(aur);
    } else if (pid === 'neptune') {
      far('planet_neptune', -100, 90, -220, 52);
      for (const x of [-160, -40, 130]) { const pl = new THREE.Mesh(new THREE.ConeGeometry(10, 90, 24, 1, true), T(0x70e8ff, 0.22)); pl.position.set(x, 38, -210); g.add(pl); }
    } else if (pid === 'pluto') {
      far('planet_charon', 95, 100, -210, 42);
      peak(-140, -190, 34, 105, 0x8060c0, 'b'); peak(-50, -230, 40, 132, 0x6a50a0); peak(160, -180, 30, 96, 0x8060c0, 'b');
    }
    return g;
  }

  devTeleportSecret() { const s = this.lv.secrets.find(x => !x.opening); if (s) { this.player.pos.set(s.cx - s.dx * 3, 0, s.cz - s.dy * 3); this.player.yaw = Math.atan2(-s.dx, -s.dy); } }
  devComplete() { this.finish(); }

  hudState(): HudState {
    const w = WEAPONS[this.cur]; const p = this.player; const id = w.id;
    let ammoText = w.ammo === 'inf' ? '∞' : this.dev.infAmmo ? '∞' : String(this.ammo[w.ammo] ?? 0); let ammoLabel = w.ammo === 'inf' ? `${this.revMag}/6` : w.ammo;
    if (id === 'revolver') ammoLabel = this.revReload >= 0 ? 'reloading' : `${this.revMag} / 6 · infinite`; if (id === 'powerline') ammoLabel = 'pellets'; 
    const boss = this.bossRef && this.bossRef.awake && this.bossRef.state !== 'dead' ? { name: this.bossRef.def.name, title: this.bossRef.def.blurb, hp: Math.max(0, this.bossRef.hp), max: this.bossRef.maxHp } : null;
    const stats = this.dev.stats && this.dev.enabled ? `${this.fps.toFixed(0)} fps · ${this.enemies.filter(e => e.awake && e.state !== 'dead').length} awake / ${this.enemies.length} · ${this.projs.length} proj · pos ${(p.pos.x / CELL).toFixed(0)},${(p.pos.z / CELL).toFixed(0)}` : '';
    return { fists: this.fists, take: this.takedown.hud(),
      hp: Math.ceil(p.hp), armor: Math.ceil(p.armor), weaponIdx: this.cur, ammoText, ammoLabel, owned: WEAPONS.map(x => this.owned.has(x.id)), ammos: this.ammo, maxAmmo: AMMO_MAX,
      pumps: this.plPumps, loaded: this.plLoaded, loadP: this.plLoadT >= 0 ? this.plLoadT / 5 : -1, revMag: this.revMag, kills: this.kills, totalKills: this.totalKills, secrets: this.secretsFound, totalSecrets: this.lv.totalSecrets, time: this.time,
      banner: this.banner ? { title: this.banner.title, text: this.banner.text } : null, msg: this.msgT > 0 ? this.message : '', hit: this.hit, hitHead: this.hitHead, hurt: this.hurt, pickup: this.pickupFlash, warp: this.warp, zoom: this.zoom, ads: this.ads, charge: this.charge,
      boss, mp: this.net ? this.net.hud() : null, stamina: this.player.stamina, exhausted: this.player.exhausted, sprinting: this.player.sprinting && this.player.onGround, fps: this.fps, dead: p.dead, slow: p.slowT > 0, levelName: this.lv.name, planet: this.planet.name, level: this.levelNum, devInfo: stats, portalOpen: this.portalOpen, vecCharge: this.vec.active ? this.vec.t / this.vec.dur : 0,
    };
  }
}
