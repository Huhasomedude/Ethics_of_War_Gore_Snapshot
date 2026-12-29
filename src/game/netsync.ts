/**
 * World synchronisation for peer-to-peer play.
 *
 * Authority:
 *  - Host owns enemies (AI, health, spawns), shared pickups, drops and level completion.
 *  - Every player owns their own body: position, health and ammo.
 *  - Hits are detected by whoever fired (what you see is what you hit). Guests report enemy
 *    damage to the host; in the arena, shooters report damage to the victim.
 *  - Enemy projectiles are replicated, and each player resolves hits against themselves.
 * Every packet carries the match sequence number so stragglers from a previous level are ignored.
 */
import * as THREE from 'three';
import type { Game, Enemy, Pickup, LevelStats } from './engine';
import type { MPGameCfg } from './net';
import { PLANETS, WEAPON_BY_ID } from './data';
import type { ProjDef, AmmoType } from './data';
import { getModel, ownMaterials } from './assets';
import { buildWeaponModel } from './weaponModels';
import { glowTexture } from './textures';
import { audio } from './audio';

type V3 = THREE.Vector3;
const V3 = THREE.Vector3;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const vec = (v: V3) => [r2(v.x), r2(v.y), r2(v.z)];

export interface Target { id: string | null; pos: V3; vel: V3; dead: boolean; noise: number }

export interface RemotePlayer {
  id: string; name: string; color: number; group: THREE.Group; gun: THREE.Group; flash: THREE.Sprite; target: V3; vel: V3;
  yaw: number; pitch: number; hp: number; weapon: string; firing: boolean; dead: boolean; air: boolean; kills: number; deaths: number;
  noise: number; seen: boolean; deadT: number; runK: number; speed: number;
  mixer: THREE.AnimationMixer; act: Record<string, THREE.AnimationAction>; mats: THREE.Material[]; shownWeapon: string; weaponHolder: THREE.Group;
}

interface NetState { id: string; name: string; color: number; pos: number[]; yaw: number; pitch: number; hp: number; weapon: string; firing: boolean; dead: boolean; air: boolean; kills: number; deaths: number }
type EnemyRow = [number, string, number, number, number, number, number, number, string, number, number, number, number];
interface Snap { es: EnemyRow[]; kills: number; total: number; secrets: number; time: number; portal: boolean; exitT: number; slow: number }
/* eslint-disable @typescript-eslint/no-explicit-any */
type Packet = { t: string; ep?: number; [k: string]: any };

export class NetSync {
  remotes = new Map<string, RemotePlayer>();
  localKills = 0; localDeaths = 0;
  vortex = { pos: new V3(), t: 0 };
  private netT = 0; private enemyNetT = 0; private vortexT = 0; private vectorDmgT = 0;
  private hits = new Map<number, { dmg: number; dir: number[] | null }>();
  private lost = false;
  /** when each peer was last heard from (crashed tabs and dead links never send a goodbye) */
  private heard = new Map<string, number>(); private lastTick = 0;
  private cfg: MPGameCfg;
  private g: Game;

  constructor(g: Game, cfg: MPGameCfg) {
    this.g = g; this.cfg = cfg;
    const s = cfg.session;
    s.onPacket = (from, p) => this.onPacket(from, p as Packet);
    s.onPeerLeft = id => this.peerLeft(id);
    s.peers.forEach(p => { if (p.id !== s.localId) this.ensureRemote(p.id, p.name, p.color); });
  }

  get session() { return this.cfg.session; }
  get coop() { return this.cfg.mode === 'coop'; }
  get isHost() { return this.cfg.session.role === 'host'; }
  /** co-op guest: enemies are mirrored from the host */
  get isMirror() { return this.coop && !this.isHost; }

  send(p: Packet) { this.session.send({ ...p, ep: this.cfg.seq }); }
  private sendTo(id: string, p: Packet) { this.session.sendTo(id, { ...p, ep: this.cfg.seq }); }

  /** announce that this client's world exists and wants / offers the current state */
  start() { this.send({ t: this.isHost ? 'hostready' : 'ready' }); }

  dispose() {
    this.session.onPacket = null; this.session.onPeerLeft = null;
    this.remotes.forEach(r => this.removeRemote(r));
  }

  // ------------------------------------------------------------ remote players
  private ensureRemote(id: string, name: string, color: number): RemotePlayer {
    let r = this.remotes.get(id);
    if (r) return r;
    const group = new THREE.Group();
    const { root, clips } = getModel('player');
    root.scale.multiplyScalar(0.82); root.rotation.y = Math.PI; // models face +Z, players look down -Z
    group.add(root);
    const mats = ownMaterials(root, m => m.name.endsWith('_team'));
    mats.forEach(m => { m.color.setHex(color); if (m.name.startsWith('plain')) m.emissive.setHex(color); });
    root.traverse(o => { o.frustumCulled = false; });
    const mixer = new THREE.AnimationMixer(root);
    const act: Record<string, THREE.AnimationAction> = {};
    clips.forEach(c => { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(c.name === 'idle' ? 1 : 0); act[c.name] = a; });

    const gun = new THREE.Group(); gun.position.set(0.17, 1.3, -0.16); group.add(gun);
    const weaponHolder = new THREE.Group(); gun.add(weaponHolder);
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    flash.scale.setScalar(0.6); flash.position.z = -0.9; flash.visible = false; gun.add(flash);

    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 56; const ctx = cv.getContext('2d')!;
    ctx.font = 'bold 30px Rajdhani, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 6; ctx.strokeText(name, 128, 38); ctx.fillText(name, 128, 38);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthWrite: false, transparent: true }));
    tag.scale.set(2.4, 0.52, 1); tag.position.y = 2.2; group.add(tag);

    group.position.copy(this.g.player.pos); group.visible = false;
    this.g.scene.add(group);
    r = { id, name, color, group, gun, flash, target: group.position.clone(), vel: new V3(), yaw: 0, pitch: 0, hp: 100, weapon: 'revolver', firing: false, dead: false, air: false, kills: 0, deaths: 0, noise: 0, seen: false, deadT: 0, runK: 0, speed: 0, mixer, act, mats, shownWeapon: '', weaponHolder };
    this.remotes.set(id, r); return r;
  }

  private removeRemote(r: RemotePlayer) {
    this.g.scene.remove(r.group); r.mats.forEach(m => m.dispose()); this.remotes.delete(r.id);
  }

  private peerLeft(id: string) {
    if (id === 'host') {
      if (this.lost) return; this.lost = true;
      this.g.banner = { title: 'CONNECTION LOST', text: 'The host left the match.', t: 10 };
      window.setTimeout(() => this.g.cb.onHostLost?.(), 2500);
      return;
    }
    const r = this.remotes.get(id);
    if (r) { this.g.msg(`${r.name} left the match`, 2.5); this.removeRemote(r); }
  }

  private applyState(st: NetState) {
    if (st.id === this.session.localId) return;
    const r = this.ensureRemote(st.id, st.name, st.color);
    const next = new V3(st.pos[0], st.pos[1], st.pos[2]);
    r.vel.subVectors(next, r.target).multiplyScalar(1 / 0.066); if (r.vel.length() > 30) r.vel.set(0, 0, 0);
    r.target.copy(next);
    if (!r.seen || (r.dead && !st.dead) || r.group.position.distanceTo(next) > 6) { r.group.position.copy(next); r.yaw = r.group.rotation.y = st.yaw; }
    r.seen = true;
    r.yaw = st.yaw; r.pitch = st.pitch; r.hp = st.hp; r.weapon = st.weapon; r.firing = st.firing; r.dead = st.dead; r.air = st.air; r.kills = st.kills; r.deaths = st.deaths;
  }

  private localState(): NetState {
    const s = this.session, p = this.g.player;
    return { id: s.localId, name: s.name, color: s.color, pos: vec(p.pos), yaw: r2(p.yaw), pitch: r2(p.pitch), hp: Math.ceil(p.hp), weapon: this.g.currentWeaponId(), firing: this.g.isFiring() || this.g.flashT > 0, dead: p.dead, air: !p.onGround, kills: this.localKills, deaths: this.localDeaths };
  }

  private updateRemotes(dt: number) {
    for (const r of this.remotes.values()) {
      r.noise = Math.max(0, r.noise - dt);
      r.group.visible = r.seen;
      const px = r.group.position.x, pz = r.group.position.z;
      r.group.position.lerp(r.target, Math.min(1, dt * 14));
      let d = r.yaw - r.group.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      r.group.rotation.y += d * Math.min(1, dt * 16);
      r.gun.rotation.x = r.pitch;
      r.speed += (Math.hypot(r.group.position.x - px, r.group.position.z - pz) / Math.max(dt, 1e-3) - r.speed) * Math.min(1, dt * 10);
      r.deadT = r.dead ? r.deadT + dt : 0;
      r.gun.visible = !r.dead;
      if (r.shownWeapon !== r.weapon) {
        r.shownWeapon = r.weapon; r.weaponHolder.clear();
        const w = buildWeaponModel(r.weapon, false); w.group.scale.setScalar(1.05); r.weaponHolder.add(w.group);
      }
      r.runK += ((r.speed > 1.5 ? 1 : 0) - r.runK) * Math.min(1, dt * 8);
      const die = r.dead ? 1 : 0, jump = !r.dead && r.air ? 1 : 0, ground = 1 - die - jump;
      const { idle, run, jump: j, die: d2 } = r.act;
      if (idle) { idle.setEffectiveWeight(ground * (1 - r.runK)); idle.time = (idle.time + dt) % idle.getClip().duration; }
      if (run) { run.setEffectiveWeight(ground * r.runK); run.time = (run.time + dt * clamp(r.speed / 9, 0.6, 1.7)) % run.getClip().duration; }
      if (j) j.setEffectiveWeight(jump);
      if (d2) { d2.setEffectiveWeight(die); d2.time = clamp(r.deadT / 0.9, 0, 0.999) * d2.getClip().duration; }
      r.mixer.update(0);
    }
  }

  // ------------------------------------------------------------ targeting (host AI)
  targets(): Target[] {
    const p = this.g.player;
    const list: Target[] = [{ id: null, pos: p.pos, vel: p.vel, dead: p.dead, noise: this.g.noiseT }];
    if (this.coop && this.isHost) for (const r of this.remotes.values()) if (r.seen) list.push({ id: r.id, pos: r.group.position, vel: r.vel, dead: r.dead, noise: r.noise });
    return list;
  }

  hurtRemote(id: string, dmg: number, knock: V3 | null, slow: boolean) {
    this.sendTo(id, { t: 'hurt', dmg, k: knock ? vec(knock) : null, slow });
  }

  // ------------------------------------------------------------ outgoing events
  fire(kind: string, o: V3, d: V3, w: string, style?: string) {
    this.send({ t: 'shot', from: this.session.localId, kind, o: vec(o), d: [r2(d.x), r2(d.y), r2(d.z)], w, style });
  }
  detonate() { this.send({ t: 'det', from: this.session.localId }); }
  enemyHit(id: number, dmg: number, dir: V3 | null) {
    const h = this.hits.get(id);
    if (h) h.dmg += dmg; else this.hits.set(id, { dmg, dir: dir ? vec(dir) : null });
  }
  enemyProjectile(o: V3, d: V3, pd: ProjDef, dmg: number) { this.send({ t: 'eproj', o: vec(o), d: [d.x, d.y, d.z], pd, dmg }); }
  pvpDamage(target: string, dmg: number) { this.sendTo(target, { t: 'pdmg', target, dmg: r2(dmg), from: this.session.localId }); }
  died(killer: string | null) {
    this.localDeaths++;
    if (killer) this.send({ t: 'kill', killer, victim: this.session.localId });
  }
  secret(i: number) { this.send({ t: 'secret', i }); }
  requestPickup(id: number) { this.send({ t: 'take', id, from: this.session.localId }); }
  pickupTaken(k: Pickup, by: string) { this.send({ t: 'taken', id: k.id, by }); }
  dropped(k: Pickup) { if (this.isHost) this.send({ t: 'drop', ...this.dropRow(k) }); }
  private dropRow(k: Pickup) { return { id: k.id, kind: k.kind, value: k.value, p: vec(k.pos), ammo: k.ammo }; }
  announce(text: string, sound: string) { if (this.isHost) this.send({ t: 'msg', text, sound }); }
  finish(stats: LevelStats) { if (this.isHost && this.coop) this.send({ t: 'finish', stats }); }

  vectorAt(pos: V3, dt: number) {
    if (this.isMirror) {
      this.vortexT -= dt;
      if (this.vortexT <= 0) { this.vortexT = 0.08; this.send({ t: 'vortex', p: vec(pos) }); }
    } else if (!this.coop) {
      this.vectorDmgT -= dt;
      if (this.vectorDmgT <= 0) {
        this.vectorDmgT = 0.2;
        for (const r of this.remotes.values()) if (!r.dead && r.group.position.distanceTo(pos) < 5) this.pvpDamage(r.id, 34);
      }
    }
  }

  // ------------------------------------------------------------ tick
  private checkSilence() {
    const now = performance.now();
    if (now - this.lastTick > 2000) this.heard.forEach((_, id) => this.heard.set(id, now)); // we stalled, not them
    this.lastTick = now;
    for (const [id, at] of this.heard) {
      if (now - at < 15000) continue;
      this.heard.delete(id); this.peerLeft(id);
    }
  }

  tick(dt: number) {
    this.checkSilence();
    this.updateRemotes(dt);
    this.vortex.t = Math.max(0, this.vortex.t - dt);
    if (this.hits.size) {
      this.send({ t: 'ehit', list: [...this.hits].map(([id, h]) => [id, r2(h.dmg), h.dir]) });
      this.hits.clear();
    }
    this.netT -= dt;
    if (this.netT <= 0) {
      this.netT = 0.066;
      if (!this.isHost) this.send({ t: 'state', ...this.localState() });
      else {
        const list = [this.localState(), ...[...this.remotes.values()].filter(r => r.seen).map(r => ({ id: r.id, name: r.name, color: r.color, pos: vec(r.target), yaw: r.yaw, pitch: r.pitch, hp: r.hp, weapon: r.weapon, firing: r.firing, dead: r.dead, air: r.air, kills: r.kills, deaths: r.deaths }))];
        this.send({ t: 'states', list });
      }
    }
    if (this.isHost && this.coop) {
      this.enemyNetT -= dt;
      if (this.enemyNetT <= 0) { this.enemyNetT = 0.1; this.send({ t: 'esnap', ...this.snapshot() }); }
    }
  }

  private snapshot(): Snap {
    const g = this.g;
    return {
      es: g.enemies.filter(e => !e.removed).map(e => [e.id, e.def.id, r2(e.pos.x), r2(e.pos.y), r2(e.pos.z), r2(e.yaw), Math.ceil(e.hp), Math.round(e.maxHp), e.state, r2(e.atkT), r2(e.moveAmt), r2(e.flash), e.awake ? 1 : 0]),
      kills: g.kills, total: g.totalKills, secrets: g.secretsFound, time: r2(g.time), portal: g.portalOpen, exitT: r2(g.exitT), slow: r2(g.enemyTime),
    };
  }

  private applySnapshot(s: Snap) {
    const g = this.g;
    g.kills = s.kills; g.totalKills = s.total; g.secretsFound = s.secrets; g.time = s.time;
    if (!g.vec.active) g.enemyTime = s.slow;
    for (const [id, defId, x, y, z, yaw, hp, maxHp, state, atkT, move, flash, awake] of s.es) {
      let e: Enemy | null | undefined = g.enemies.find(q => q.id === id);
      if (!e) {
        if (state === 'dead') continue;
        e = g.spawnEnemy(defId, x, z, false, true);
        if (!e) continue;
        e.id = id; e.pos.set(x, y, z);
      }
      if (!e.snapPos) { e.snapPos = new V3(x, y, z); e.pos.set(x, y, z); e.yaw = yaw; } else e.snapPos.set(x, y, z);
      if (e.pos.distanceTo(e.snapPos) > 5) { g.teleportFx(e, e.snapPos); e.pos.copy(e.snapPos); }
      if (hp < e.hp) e.flash = 1;
      e.snapYaw = yaw; e.hp = hp; e.maxHp = maxHp; e.atkT = atkT; e.moveAmt = move; e.flash = Math.max(e.flash, flash);
      if (e.state === 'dead') continue;
      if (state === 'dead') { g.mirrorDeath(e); continue; }
      if (awake && !e.awake) g.wakeEnemy(e);
      if (e.state === 'dormant' && state !== 'dormant') g.teleportFx(e, e.pos);
      e.state = state as Enemy['state']; e.awake = !!awake;
    }
    // anything the host has already cleared away (e.g. killed before we joined) must not linger here
    const alive = new Set(s.es.map(r => r[0]));
    for (const e of g.enemies) if (!e.removed && e.state !== 'dead' && !alive.has(e.id)) { e.state = 'dead'; e.deadT = 8; e.removed = true; if (e.model) { g.scene.remove(e.model.group); e.model.dispose(); e.model = null; } }
    if (s.portal && !g.portalOpen) g.openPortal();
    if (s.exitT >= 0 && g.exitT < 0) { audio.play('door', 0.8); g.msg('Elevator engaged — descending deeper…', 3); }
    g.exitT = s.exitT;
  }

  // ------------------------------------------------------------ incoming
  private onPacket(from: string, p: Packet) {
    const g = this.g, s = this.session;
    if (!p || p.ep !== this.cfg.seq) return;
    this.heard.set(from, performance.now());
    switch (p.t) {
      case 'hostready': if (!this.isHost) this.send({ t: 'ready' }); break;
      case 'ready':
        if (this.isHost) this.sendTo(from, {
          t: 'sync', secrets: g.lv.secrets.map((x, i) => (x.opening ? i : -1)).filter(i => i >= 0),
          taken: this.coop ? g.pickups.filter(k => k.taken && k.kind !== 'weapon').map(k => k.id) : g.pickups.filter(k => k.taken).map(k => k.id),
          drops: g.pickups.slice(g.levelPickups).filter(k => !k.taken).map(k => this.dropRow(k)),
        });
        break;
      case 'sync':
        (p.secrets as number[]).forEach(i => g.openSecret(i, false));
        (p.drops as any[]).forEach(d => this.addDrop(d));
        (p.taken as number[]).forEach(id => { const k = g.pickups.find(q => q.id === id); if (k) g.consumePickup(k); });
        break;
      case 'state': if (this.isHost) this.applyState(p as unknown as NetState); break;
      case 'states': if (!this.isHost) (p.list as NetState[]).forEach(st => this.applyState(st)); break;
      case 'shot':
        if (p.from === s.localId) break;
        this.remoteShot(p as any);
        if (this.isHost) s.broadcast(p, from);
        break;
      case 'det':
        if (p.from === s.localId) break;
        g.detonateRemote(p.from);
        if (this.isHost) s.broadcast(p, from);
        break;
      case 'pdmg': if (p.target === s.localId) g.damageFromPlayer(p.dmg, p.from); break;
      case 'hurt': if (!this.isHost) {
        g.damagePlayer(p.dmg, null, p.slow, true);
        if (p.k) { g.player.vel.x += p.k[0]; g.player.vel.z += p.k[2]; if (p.k[1]) { g.player.vel.y = p.k[1]; g.player.onGround = false; } g.shake = Math.max(g.shake, 0.7); }
      } break;
      case 'kill': {
        if (p.killer === s.localId) this.localKills++;
        const kr = this.remotes.get(p.killer); if (kr) kr.kills++;
        const vr = this.remotes.get(p.victim); if (vr) vr.deaths++;
        if (this.isHost) s.broadcast(p, from);
        if (p.victim !== s.localId) g.msg(`${p.killer === s.localId ? 'You' : kr?.name || 'A player'} fragged ${vr?.name || 'a player'}`, 2.5);
        break;
      }
      case 'ehit':
        if (this.isHost && this.coop) for (const [id, dmg, dir] of p.list as [number, number, number[] | null][]) {
          const e = g.enemies.find(q => q.id === id);
          if (!e) continue;
          if (e.state === 'dormant') continue;
          g.damageEnemy(e, dmg, null, false, dir ? new V3(dir[0], dir[1], dir[2]) : null, true);
        }
        break;
      case 'vortex': if (this.isHost) { this.vortex.pos.set(p.p[0], p.p[1], p.p[2]); this.vortex.t = 0.25; } break;
      case 'eproj': if (!this.isHost) {
        const o = new V3(p.o[0], p.o[1], p.o[2]);
        g.fireProj(o, new V3(p.d[0], p.d[1], p.d[2]), p.pd, p.dmg, true);
        audio.play('enemyShot', clamp(1 - g.player.pos.distanceTo(o) / 50, 0.05, 0.6));
      } break;
      case 'esnap': if (this.isMirror) this.applySnapshot(p as unknown as Snap); break;
      case 'secret':
        g.openSecret(p.i, false);
        if (this.isHost) s.broadcast(p, from);
        break;
      case 'take': if (this.isHost) {
        const k = g.pickups.find(q => q.id === p.id);
        if (k && !k.taken) { g.consumePickup(k); this.pickupTaken(k, p.from); }
      } break;
      case 'taken': if (!this.isHost) {
        const k = g.pickups.find(q => q.id === p.id);
        if (!k) break;
        if (p.by === s.localId) g.applyPickup(k, true);
        g.consumePickup(k);
      } break;
      case 'drop': if (!this.isHost) this.addDrop(p as any); break;
      case 'msg': if (!this.isHost) { g.msg(p.text, 4); audio.play(p.sound, 0.7); } break;
      case 'finish': if (!this.isHost) g.finishRemote(p.stats); break;
      default: break;
    }
  }

  private addDrop(d: { id: number; kind: string; value: number; p: number[]; ammo?: AmmoType }) {
    if (this.g.pickups.some(k => k.id === d.id)) return;
    const k = this.g.makePickup(d.kind, d.value, d.p[0], d.p[2], d.ammo, undefined, false, d.p[1]);
    k.id = d.id;
  }

  /** purely cosmetic replay of another player's weapon */
  private remoteShot(shot: { from: string; kind: string; o: number[]; d: number[]; w: string; style?: string }) {
    const g = this.g, r = this.remotes.get(shot.from);
    if (r) r.noise = 0.7;
    const dir = new V3(shot.d[0], shot.d[1], shot.d[2]).normalize();
    const eye = new V3(shot.o[0], shot.o[1], shot.o[2]);
    const org = r ? new V3(r.group.position.x, r.group.position.y + 1.35, r.group.position.z).addScaledVector(dir, 0.9) : eye;
    if (r) { r.flash.visible = true; window.setTimeout(() => { r.flash.visible = false; }, 50); }
    const loud = clamp(1 - g.player.pos.distanceTo(org) / 55, 0.08, 0.6);
    if (shot.kind !== 'arc') audio.play(({ arc: 'rail', rocket: 'rocket', thumper: 'thump' } as Record<string, string>)[shot.w] ?? shot.w, loud);
    const trace = (range: number) => { const h = g.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, range); return { h, end: eye.clone().addScaledVector(dir, h.t) }; };
    if (shot.kind === 'hit') { const { h, end } = trace(90); g.beam(org, end, new THREE.Color(WEAPON_BY_ID[shot.w]?.css || '#ffffff').getHex(), 0.045, 0.08); if (h.hit) g.impact(end, new V3(h.nx, h.ny, h.nz), 0xffd080, 4); }
    else if (shot.kind === 'arc') g.beam(org, trace(24).end, 0x7deeff, 0.1, 0.07);
    else if (shot.kind === 'vector') { const { end } = trace(55); g.beam(org, end, 0xe060ff, 0.45, 2.3); g.spawnBlast(end, 4, 0xe060ff); }
    else if (shot.kind === 'proj') {
      const style = shot.style === 'rocket' ? 'rocket' : shot.style === 'grenade' ? 'grenade' : 'nail';
      const pd: ProjDef = style === 'rocket' ? { speed: 32, dmg: 0, color: 0xff7a30, size: 0.28, style: 'rocket', splash: 7 } : style === 'grenade' ? { speed: 24, dmg: 0, color: 0x51ff62, size: 0.2, style: 'orb', splash: 6 } : { speed: 80, dmg: 0, color: 0xffa040, size: 0.09, style: 'bolt' };
      g.fireProj(eye.addScaledVector(dir, 0.6), dir, pd, 0, false, style, shot.from);
    }
  }

  hud() {
    const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
    const p = this.g.player;
    return {
      mode: this.cfg.mode, code: this.session.code, kills: this.localKills, deaths: this.localDeaths,
      peers: [{ name: this.session.name, color: hex(this.session.color), hp: Math.ceil(p.hp), kills: this.localKills, deaths: this.localDeaths, dead: p.dead },
        ...[...this.remotes.values()].sort((a, b) => b.kills - a.kills).map(r => ({ name: r.name, color: hex(r.color), hp: Math.ceil(r.hp), kills: r.kills, deaths: r.deaths, dead: r.dead }))],
    };
  }

  /** a living team-mate to respawn beside */
  buddy(): V3 | null {
    for (const r of this.remotes.values()) if (r.seen && !r.dead) return r.group.position;
    return null;
  }

  planetName() { return PLANETS[this.cfg.planet].name; }
}
