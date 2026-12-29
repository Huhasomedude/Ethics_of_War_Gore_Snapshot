/**
 * Cinematic takedowns (fists out → E grabs a part → click).
 *
 * The opening move depends on which part was grabbed; the rest is a signature
 * sequence written individually for every enemy and boss, with its own camera.
 */
import * as THREE from 'three';
import type { Game, Enemy } from './engine';
import { audio } from './audio';

const V = THREE.Vector3;

/** player HP must be below this to start a takedown (armor does not matter) */
export const TAKEDOWN_HP = 60;
const BOSS_HP_FRACTION = 0.3;

type Cam = 'front' | 'low' | 'high' | 'left' | 'right' | 'orbit' | 'dutch' | 'close' | 'top';
/**
 * Steps, separated by spaces:
 *  rip:X  tear X off and keep it in hand      off:X  tear X off and fling it     crush:X  destroy X
 *  toss   throw what you hold                 club   beat them with what you hold  drive  stab it back into them
 *  jab / cross / upper / knee  strikes        blade  hand-blade slash             halve  split down the middle
 *  waist  cut in two at the waist             lift / slam / spin / twist / kick  body control    stomp
 *  burst  everything comes apart              cam:NAME  change camera angle
 * X: head, armR, armL, legR, legL, torso, wingR, wingL, extra (rings, lids, orbs, capes…)
 */
export const SIGNATURES: Record<string, { name: string; moves: string }> = {
  bandit: { name: 'Disarmed & Dangerous', moves: 'cam:right rip:armR club club cam:low upper off:head kick' },
  deputy: { name: 'Badge Revoked', moves: 'cam:close knee twist rip:head cam:front toss jab slam' },
  guard: { name: 'Contract Terminated', moves: 'cam:left cross cross off:armL lift cam:low slam stomp crush:head' },
  knight: { name: 'Dethroned', moves: 'cam:low upper lift cam:high rip:extra cross blade cam:front halve' },
  deckhand: { name: 'Man Overboard', moves: 'cam:dutch kick spin rip:legL club cam:left club toss burst' },
  galegunner: { name: 'Headwind', moves: 'cam:high lift lift off:armR off:armL cam:front kick' },
  drowned: { name: 'Burial at Sea', moves: 'cam:close jab jab rip:torso slam cam:top stomp stomp crush:head' },
  hollow: { name: 'Hollowed Out', moves: 'cam:front drive jab cam:close rip:torso toss cam:low blade waist' },
  hollowprime: { name: 'Prime Cut', moves: 'cam:orbit blade blade off:armR off:armL cam:low upper halve' },
  sleeper: { name: 'Rude Awakening', moves: 'cam:top slam stomp lift cam:right twist off:head' },
  siren: { name: 'Choir Practice Cancelled', moves: 'cam:close twist rip:head drive cam:left toss burst' },
  cinder: { name: 'Snuffed', moves: 'cam:low knee upper cam:high crush:torso off:extra stomp' },
  lurker: { name: 'Caught in the Open', moves: 'cam:dutch lift spin spin slam off:legR off:legL crush:head' },
  choirvoid: { name: 'Final Note', moves: 'cam:orbit rip:extra drive cam:close cross halve' },
  eyeofhades: { name: 'Lights Out', moves: 'cam:close jab jab jab rip:extra toss cam:low upper burst' },
  stormwraith: { name: 'Grounded', moves: 'cam:high lift slam cam:orbit spin rip:armL club waist' },
  gasbag: { name: 'Pressure Release', moves: 'cam:right blade cam:front drive kick spin burst' },
  sentry: { name: 'Wings Clipped', moves: 'cam:close rip:wingL toss rip:wingR toss cam:low off:extra blade halve' },
  daemon: { name: 'Force Quit', moves: 'cam:left rip:wingR club cam:right rip:wingL drive cross burst' },
  tilter: { name: 'Game Over, Tilt', moves: 'cam:dutch spin twist off:wingL cam:top stomp crush:torso' },
  mech: { name: 'Voided Warranty', moves: 'cam:low rip:armR drive cam:left cross rip:torso toss stomp' },
  titan: { name: 'Timber', moves: 'cam:low kick off:legL slam cam:top stomp rip:head toss' },
  crawler: { name: 'Exterminator', moves: 'cam:top stomp rip:legR toss rip:legL toss stomp crush:torso' },
  brinecrab: { name: 'Crab Boil', moves: 'cam:high rip:armL club cam:low kick halve' },
  icemite: { name: 'Cold Snap', moves: 'cam:close lift twist off:legR cross burst' },
  jackalope: { name: 'Antler Trophy', moves: 'cam:right rip:head lift cam:front drive slam' },
  bull: { name: 'Matador', moves: 'cam:left twist twist slam cam:low rip:head toss upper waist' },
  kuiperwolf: { name: 'Jaws of Life', moves: 'cam:close lift rip:head cam:right blade off:legR kick' },
  voidhound: { name: 'Bad Dog', moves: 'cam:dutch knee spin slam rip:legL drive halve' },
  ringhopper: { name: 'Last Hop', moves: 'cam:low upper lift cam:high off:legR off:legL cam:top stomp' },
  frost: { name: 'Ice Breaker', moves: 'cam:right cross cross rip:armR club club cam:front burst' },
  crystalhusk: { name: 'Shatterpoint', moves: 'cam:close jab cross upper off:extra cam:orbit kick burst' },
  shard: { name: 'Gem Cutter', moves: 'cam:front blade cam:left blade cam:right blade halve' },
  glacierbrute: { name: 'Calving Season', moves: 'cam:low rip:armL drive cam:high upper crush:head slam waist' },
  thunderhulk: { name: 'Circuit Breaker', moves: 'cam:low knee rip:extra drive cam:orbit rip:armR club crush:head' },
  boss_earth: { name: 'Term Limit', moves: 'cam:close jab cross jab upper cam:high lift rip:armR club club club cam:low drive rip:head toss halve' },
  boss_moon: { name: 'Eclipse', moves: 'cam:orbit rip:armL toss rip:armR toss cam:top slam stomp stomp burst' },
  boss_mars: { name: 'Hostile Takeover', moves: 'cam:left cross cross rip:torso cam:right drive kick off:legL cam:low blade halve' },
  boss_jupiter: { name: 'Eye of the Storm', moves: 'cam:orbit spin spin rip:extra drive cam:high lift slam waist' },
  boss_saturn: { name: 'Ring Breaker', moves: 'cam:dutch rip:extra club rip:extra club cam:low upper crush:head burst' },
  boss_uranus: { name: 'Thaw', moves: 'cam:close knee knee drive cam:top slam rip:head toss cam:front burst' },
  boss_neptune: { name: 'Crushing Depth', moves: 'cam:low off:legR off:legL slam cam:right twist rip:head drive waist' },
  boss_pluto: { name: 'Heart of the Hollow', moves: 'cam:orbit blade blade rip:armR drive cam:close jab jab rip:torso cam:high lift halve' },
};

const ALIASES: Record<string, RegExp[]> = {
  head: [/^head/i, /jaw|skull|eye|lid/i, /neck/i],
  armR: [/^(uparm|arm|claw)\.?R/i, /(arm|claw|hand|pincer).*R$/i, /^f?leg.*(FR|R0|R1)/i, /fin\.?R/i, /R$/],
  armL: [/^(uparm|arm|claw)\.?L/i, /(arm|claw|hand|pincer).*L$/i, /^f?leg.*(FL|L0|L1)/i, /fin\.?L/i, /L$/],
  legR: [/^(thigh|leg)\.?R/i, /(leg|shin|foot|thigh).*R/i, /R\d?$/],
  legL: [/^(thigh|leg)\.?L/i, /(leg|shin|foot|thigh).*L/i, /L\d?$/],
  wingR: [/(fin|wing)\.?R/i, /ring1|orb1/i, /R$/],
  wingL: [/(fin|wing)\.?L/i, /ring0|orb0/i, /L$/],
  torso: [/^chest/i, /body|thorax|abdomen/i, /spine|hips/i],
  extra: [/cape|lid|ring|orb|tail|crown|horn|antler|shard|crystal/i, /fin|wing/i, /hand/i, /neck/i],
};

const zoneLabel = (part: string) => {
  const side = /\.?R\d?$/.test(part) ? 'right ' : /\.?L\d?$/.test(part) ? 'left ' : '';
  const n = part.replace(/\.?[RL]\d?$/, '').replace(/\d+$/, '').replace(/_/g, ' ');
  const map: Record<string, string> = { uparm: 'arm', forearm: 'forearm', thigh: 'leg', shin: 'shin', fin: 'wing', orb: 'orbital', chest: 'chest', spine: 'spine', hips: 'hips' };
  return (side + (map[n] ?? n)).toUpperCase();
};

/** opening move, chosen by what you took hold of */
function opener(part: string) {
  if (/head|neck|jaw|lid/i.test(part)) return 'twist rip:grabbed toss';
  if (/arm|hand|claw|fin|wing|ring|orb/i.test(part)) return 'twist rip:grabbed club toss';
  if (/leg|thigh|shin|foot|tail/i.test(part)) return 'lift slam off:grabbed';
  return 'jab drive off:grabbed';
}

export interface TakedownHud { phase: 'grab' | 'cine'; title: string; part: string }

export class Takedown {
  private e: Enemy | null = null;
  private phase: 'idle' | 'grab' | 'cine' = 'idle';
  private part = '';
  private steps: string[] = [];
  private step = 0; private st = 0; private fired = false; private dur = 0.4;
  private held: ReturnType<Game['gore']['sever']> = null;
  private cam: Cam = 'front'; private camPos = new V(); private look = new V(); private grabT = 0; private total = 0;
  private base = new V(); private baseYaw = 0; private offY = 0; private push = 0; private kick = 0;
  handPose = { open: true, reach: 0, together: 0, spread: 0, lift: 0 };

  constructor(private g: Game) {}
  get active() { return this.phase !== 'idle'; }
  holds(e: Enemy) { return this.e === e; }
  hud(): TakedownHud | null {
    if (!this.e) return null;
    const sig = SIGNATURES[this.e.def.id];
    return { phase: this.phase as 'grab' | 'cine', title: sig?.name ?? 'Takedown', part: zoneLabel(this.part) };
  }

  /** E with fists out. Returns false when nothing was in reach, so E can still open doors. */
  tryGrab(): boolean {
    const g = this.g; const p = g.player; if (p.dead || this.active) return false;
    const eye = g.camera.position; const dir = g.camera.getWorldDirection(new V());
    const reach = p.onGround ? 4.2 : 7.5; // mid-air you can pounce
    let best: Enemy | null = null, bs = 0.55;
    for (const e of g.enemies) {
      if (e.state === 'dead' || e.state === 'dormant' || e.removed || !e.model) continue;
      const c = new V(e.pos.x, e.pos.y + e.def.height * 0.55, e.pos.z); const to = c.sub(eye); const d = to.length();
      if (d - e.def.radius > reach) continue;
      const score = dir.dot(to.normalize()); if (score > bs && g.hasLOS(eye.x, eye.y, eye.z, e.pos.x, e.pos.y + e.def.height * 0.6, e.pos.z)) { bs = score; best = e; }
    }
    if (!best) return false;
    if (p.hp >= TAKEDOWN_HP) { g.msg(`Takedowns unlock below ${TAKEDOWN_HP} HP`, 1.6); return true; }
    if (best.isBoss && best.hp > best.maxHp * BOSS_HP_FRACTION) { g.msg(`Weaken the boss below ${BOSS_HP_FRACTION * 100}% first`, 1.8); return true; }
    this.e = best; this.phase = 'grab'; this.grabT = 0; this.total = 0;
    g.mouse.left = g.mouse.right = false; p.vel.set(0, 0, 0);
    // square up to the target
    const dist = best.def.radius + 1.15 + Math.max(0, best.def.height - 2) * 0.55;
    const fwd = new V(best.pos.x - p.pos.x, 0, best.pos.z - p.pos.z); if (fwd.lengthSq() < 0.01) fwd.set(dir.x, 0, dir.z); fwd.normalize();
    this.base.set(p.pos.x + fwd.x * dist, best.pos.y, p.pos.z + fwd.z * dist);
    g.col.pushOut(this.base, best.def.radius * 0.6, p.pos.y);
    if (!best.def.flying) { const gy = g.groundAt(this.base.x, this.base.z, p.pos.y + 1); if (gy > -900) this.base.y = gy; } else this.base.y = p.pos.y + 1.45 - best.def.height * 0.5;
    this.baseYaw = Math.atan2(-fwd.x, -fwd.z); this.offY = 0; this.push = 0; this.kick = 0;
    this.camPos.copy(eye);
    best.pos.copy(this.base); best.yaw = this.baseYaw; this.pose(0);
    // which part is under the crosshair?
    const parts = this.parts(); let pick = parts[0] ?? 'chest', ps = -2;
    for (const n of parts) { const s = dir.dot(g.gore.partPos(best, n, new V()).sub(eye).normalize()); if (s > ps) { ps = s; pick = n; } }
    this.part = pick; this.handPose = { open: true, reach: 1, together: 0, spread: 0, lift: 0 };
    audio.play('swing', 0.8);
    return true;
  }
  private parts() { return this.g.gore.parts(this.e!).filter(n => !/^root$|foot|forearm|shin/i.test(n)); }
  /** E again while holding: move your grip to the next part */
  regrab() {
    if (this.phase !== 'grab') return;
    const list = this.parts(); if (!list.length) return;
    this.part = list[(list.indexOf(this.part) + 1) % list.length]; this.grabT = 0; audio.play('equip', 0.4);
  }
  release() { if (this.phase === 'grab') { this.phase = 'idle'; this.e = null; } }
  click() {
    if (this.phase !== 'grab' || !this.e) return;
    const e = this.e; const sig = SIGNATURES[e.def.id] ?? SIGNATURES.bandit;
    this.phase = 'cine'; this.g.gore.claim(e);
    this.steps = `${opener(this.part)} ${sig.moves}`.split(' '); this.step = 0; this.st = 0; this.fired = false; this.held = null; this.cam = 'front';
    audio.play('roar', 0.5);
  }

  private resolve(alias: string): string | null {
    const parts = this.g.gore.parts(this.e!);
    if (alias === 'grabbed' && parts.includes(this.part)) return this.part;
    for (const re of ALIASES[alias] ?? []) { const hit = parts.find(p => re.test(p)); if (hit) return hit; }
    const loose = parts.filter(p => !/^(root|hips|spine|chest|body)$/i.test(p));
    return loose.length ? loose[Math.floor(Math.random() * loose.length)] : null;
  }

  private pose(flinch: number) {
    const e = this.e!; const m = e.model; if (!m) return;
    m.group.position.copy(e.pos); m.group.rotation.y = e.yaw; m.group.visible = true;
    m.update(1 / 60, { t: e.t, move: 0, attack: flinch > 0 ? 0.15 + flinch * 0.2 : -1, flash: 0, dead: -1, seed: e.seed });
    m.group.updateMatrixWorld(true);
  }

  private impact(n = 20, part = 'torso') {
    const e = this.e!; const name = this.resolve(part);
    const at = name ? this.g.gore.partPos(e, name, new V()) : new V(e.pos.x, e.pos.y + e.def.height * 0.6, e.pos.z);
    this.g.gore.spray(e, at, this.g.camera.getWorldDirection(new V()).multiplyScalar(0.5), n);
    this.g.shake = Math.max(this.g.shake, 0.9); this.kick = 1; audio.play('hit', 1);
  }

  private run(cmd: string, arg: string) {
    const g = this.g, e = this.e!; const fwd = g.camera.getWorldDirection(new V()); const side = new V(-fwd.z, 0, fwd.x);
    const fling = (s: number) => fwd.clone().multiplyScalar(3).addScaledVector(side, s * (3 + Math.random() * 3)).add(new V(0, 4, 0));
    const h = this.handPose;
    switch (cmd) {
      case 'cam': this.cam = arg as Cam; break;
      case 'rip': { const n = this.resolve(arg); if (n) { if (this.held) g.gore.toss(this.held, fling(1)); this.held = g.gore.sever(e, n, new V(), true); this.impact(28, arg); } h.open = false; h.reach = 0.4; h.together = 1; break; }
      case 'off': { const n = this.resolve(arg); if (n) g.gore.sever(e, n, fling(arg.endsWith('L') ? -1 : 1)); g.shake = 0.8; h.open = false; h.spread = 1; break; }
      case 'crush': { const n = this.resolve(arg); if (n) g.gore.sever(e, n, new V((Math.random() - 0.5) * 9, -3, (Math.random() - 0.5) * 9)); this.impact(36, arg); h.open = false; h.together = 1; break; }
      case 'toss': g.gore.toss(this.held, fling(Math.random() < 0.5 ? -1 : 1)); this.held = null; h.open = true; h.spread = 0.8; audio.play('swing', 0.7); break;
      case 'club': this.impact(24); h.open = false; h.reach = 1; h.lift = 0.08; break;
      case 'drive': this.impact(30); h.open = false; h.reach = 1.3; h.together = 0.6; if (this.held) { g.gore.toss(this.held, fwd.clone().multiplyScalar(14)); this.held = null; } break;
      case 'jab': case 'cross': case 'knee': this.impact(16); h.open = false; h.reach = cmd === 'knee' ? 0.3 : 1.2; h.together = cmd === 'cross' ? 0.8 : 0; this.push += 0.12; break;
      case 'upper': this.impact(22, 'head'); h.open = false; h.reach = 0.8; h.lift = 0.16; this.offY += 0.35; break;
      case 'kick': this.impact(20); h.reach = 0; this.push += 0.55; audio.play('land', 0.8); break;
      case 'blade': { this.impact(30); h.open = true; h.reach = 1; h.spread = 1; const c = new V(e.pos.x, e.pos.y + e.def.height * (0.4 + Math.random() * 0.35), e.pos.z); g.beam(c.clone().addScaledVector(side, -1.3).add(new V(0, 0.45, 0)), c.clone().addScaledVector(side, 1.3).add(new V(0, -0.45, 0)), 0xaef4ff, 0.035, 0.22); audio.play('swing', 1); break; }
      case 'halve': g.gore.bisect(e, 'side', 4.5); g.shake = 1.2; h.open = true; h.spread = 1.4; h.reach = 0.7; break;
      case 'waist': g.gore.bisect(e, 'up', 3.5); g.shake = 1.2; h.open = true; h.spread = 0.6; h.lift = 0.1; break;
      case 'lift': this.offY += 0.6; h.open = false; h.reach = 0.7; h.lift = 0.14; audio.play('jump', 0.6); break;
      case 'slam': this.offY = -0.35; this.impact(30); h.open = false; h.lift = -0.12; h.reach = 0.9; audio.play('explode', 0.35); break;
      case 'stomp': this.impact(30); h.lift = -0.18; h.reach = 0.2; audio.play('land', 1); break;
      case 'spin': e.yaw += Math.PI * 0.9; h.open = false; h.spread = 0.5; audio.play('dash', 0.7); break;
      case 'twist': e.yaw += 0.7; h.open = false; h.together = 0.5; h.reach = 0.6; audio.play('equip', 0.8); break;
      case 'burst': g.gore.burst(e, g.player.pos, 8); g.shake = 1.4; h.open = true; h.spread = 1.6; audio.play('explode', 0.5); break;
    }
    this.dur = cmd === 'cam' ? 0.001 : cmd === 'halve' || cmd === 'burst' || cmd === 'waist' ? 0.7 : cmd === 'rip' || cmd === 'lift' ? 0.46 : 0.3;
  }

  private finish() {
    const g = this.g, e = this.e!;
    g.gore.toss(this.held, g.camera.getWorldDirection(new V()).multiplyScalar(5)); this.held = null;
    this.phase = 'idle'; this.e = null;
    if (!g.gore.on && e.model) e.model.group.rotation.x = 0;
    g.damageEnemy(e, e.hp + 1e6, null, false, null, true);
    if (e.state !== 'dead') g.killEnemy(e);
    if (e.state === 'dead' && !g.gore.on) e.deadT = 0;
    if (g.heal(e.isBoss ? 40 : 14)) g.msg('Takedown — chassis repaired', 1.4);
  }

  update(dt: number) {
    const e = this.e; if (!e) return;
    const g = this.g; this.total += dt; e.t += dt * 0.4;
    if (g.player.dead || e.state === 'dead' || e.removed) { this.phase = 'idle'; this.e = null; return; }
    if (this.phase === 'grab') {
      this.grabT += dt; this.pose(0.2 + Math.sin(this.total * 30) * 0.1);
      e.pos.set(this.base.x + Math.sin(this.total * 40) * 0.02, this.base.y, this.base.z);
      if (this.grabT > 3.5) this.release();
      return;
    }
    this.st += dt;
    while (!this.fired && this.step < this.steps.length) {
      const [cmd, arg = ''] = this.steps[this.step].split(':');
      this.run(cmd, arg); this.fired = true; this.st = 0;
      if (cmd === 'cam') { this.step++; this.fired = false; }
    }
    if (this.fired && this.st >= this.dur) { this.fired = false; this.step++; this.st = 0; }
    // body settles back after each hit
    this.offY += (0 - this.offY) * Math.min(1, dt * 1.8); this.push += (0 - this.push) * Math.min(1, dt * 2.5); this.kick = Math.max(0, this.kick - dt * 5);
    const dx = Math.sin(this.baseYaw), dz = Math.cos(this.baseYaw);
    e.pos.set(this.base.x - dx * this.push, this.base.y + this.offY, this.base.z - dz * this.push);
    this.pose(this.kick);
    if (this.held) g.gore.carry(this.held, g.camera.position.clone().addScaledVector(g.camera.getWorldDirection(new V()), 1.05).add(new V(0, -0.28 + this.handPose.lift, 0)));
    if (this.step >= this.steps.length) { this.finish(); }
  }

  camera(cam: THREE.PerspectiveCamera) {
    const e = this.e; if (!e) return;
    const g = this.g, p = g.player; const height = Math.max(1, e.def.height);
    const eye = new V(p.pos.x, p.pos.y + 1.65, p.pos.z);
    const target = new V(this.base.x, this.base.y + height * 0.58 + this.offY * 0.5, this.base.z);
    const back = eye.clone().sub(target).setY(0).normalize(); const side = new V(-back.z, 0, back.x);
    const d = e.def.radius + 1.45 + Math.max(0, height - 2) * 0.7;
    const want = target.clone().addScaledVector(back, d).add(new V(0, 0.25, 0)); let roll = 0;
    const mode: Cam = this.phase === 'grab' ? 'front' : this.cam;
    if (mode === 'low') want.y = this.base.y + 0.55;
    if (mode === 'high') want.y = target.y + height * 0.65;
    if (mode === 'left') want.addScaledVector(side, -d * 0.6);
    if (mode === 'right') want.addScaledVector(side, d * 0.6);
    if (mode === 'orbit') want.addScaledVector(side, Math.sin(this.total * 2.2) * d * 0.8);
    if (mode === 'dutch') { roll = 0.22; want.y -= 0.25; }
    if (mode === 'close') want.lerp(target, 0.22);
    if (mode === 'top') { want.y = target.y + height * 0.9 + 0.5; want.lerp(new V(target.x, want.y, target.z), 0.35); }
    // never let the camera pass through level geometry
    const to = want.clone().sub(target); const len = to.length(); to.normalize();
    const hit = g.raycast(target.x, target.y, target.z, to.x, to.y, to.z, len);
    if (hit.hit) want.copy(target).addScaledVector(to, Math.max(0.5, hit.t - 0.25));
    this.camPos.lerp(want, 0.2);
    cam.position.copy(this.camPos);
    if (g.shake > 0) cam.position.add(new V((Math.random() - 0.5) * g.shake * 0.12, (Math.random() - 0.5) * g.shake * 0.12, (Math.random() - 0.5) * g.shake * 0.12));
    this.look.copy(target); cam.lookAt(this.look); cam.rotateZ(roll);
    cam.fov += ((this.phase === 'grab' ? 68 : 72 - this.kick * 8) - cam.fov) * 0.2; cam.updateProjectionMatrix();
  }
}
