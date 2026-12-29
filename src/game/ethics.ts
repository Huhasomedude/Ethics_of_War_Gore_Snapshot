/**
 * Bridge between Ethics of War and the Ethics I engine (../../engine).
 *
 * The engine supplies collision (BrushCollisionWorld), the kinematic first-person
 * controller, the kinematic mover used by enemies, NavGrid pathfinding, sight
 * perception and Havok rigid-body physics. This file turns a generated level into
 * engine colliders and adapts the engine's results back to the game.
 */
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene as BabylonScene } from '@babylonjs/core/scene';
import { BrushCollisionWorld } from '../../engine/physics/BrushCollisionWorld';
import { createConvexShape, boxShape, transformShape } from '../../engine/core/ConvexShape';
import { vec3 } from '../../engine/core/math';
import { FirstPersonController } from '../../engine/player/FirstPersonController';
import { NoclipMode } from '../../engine/player/NoclipMode';
import type { MovementContext, MovementMode, PlayerMotion, MoveCommand } from '../../engine/player/MovementMode';
import { slideMove } from '../../engine/physics/KinematicMover';
import { NavGrid } from '../../engine/enemies/NavGrid';
import { HavokBackend } from '../../engine/physics/backend/babylon/HavokBackend';
import { PhysicsWorld } from '../../engine/physics/PhysicsWorld';
import { EntityManager } from '../../engine/entities/EntityManager';
import { CELL, CRATE_H, T_DOOR, T_SECRET, T_TREE, T_VOID, T_CRATE, isSolidT, stairHeightAt } from './level';
import type { LevelData, Ladder } from './level';

export type { MoveCommand };

export function addBox(w: BrushCollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, name = 'solid') {
  return w.add(transformShape(boxShape(vec3(x1 - x0, y1 - y0, z1 - z0)), vec3((x0 + x1) / 2, y0, (z0 + z1) / 2)), { name });
}

/** Floor height at a grid corner, identical to the one the level mesh renders. */
function cornerH(lv: LevelData, gx: number, gz: number) {
  let s = 0, c = 0;
  for (const [ox, oz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
    const cx = Math.max(0, Math.min(lv.W - 1, gx + ox)), cz = Math.max(0, Math.min(lv.H - 1, gz + oz));
    if (lv.tiles[cz * lv.W + cx] !== T_VOID) { s += lv.floorH[cz * lv.W + cx]; c++; }
  }
  return c ? s / c : 0;
}

export class LevelCollision {
  readonly world = new BrushCollisionWorld();
  private dynamic = new Map<number, number>(); // cell -> collider, for doors & secret walls
  private dynCells: number[] = [];

  constructor(private lv: LevelData, private forNav = false) {
    const { W, H, tiles, floorH } = lv; const w = this.world;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, t = tiles[i]; if (t === T_VOID) continue;
      const x0 = x * CELL, z0 = y * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
      if (t === T_DOOR || t === T_SECRET) this.dynCells.push(i);
      if (isSolidT(t) && t !== T_TREE && t !== T_DOOR && t !== T_SECRET) {
        // only cells that border something reachable need a collider
        const exposed = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].some(([dx, dy]) => {
          const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false; const n = tiles[ny * W + nx]; return !isSolidT(n) || n === T_TREE || n === T_DOOR || n === T_SECRET;
        });
        if (exposed) addBox(w, x0, lv.minFloorY - 14, z0, x1, 200, z1, 'wall');
        continue;
      }
      // terrain: two triangular prisms matching the rendered floor quad
      const h00 = cornerH(lv, x, y), h01 = cornerH(lv, x, y + 1), h11 = cornerH(lv, x + 1, y + 1), h10 = cornerH(lv, x + 1, y);
      const lo = Math.min(h00, h01, h11, h10), hi = Math.max(h00, h01, h11, h10);
      if (hi - lo < 0.02) addBox(w, x0, lo - 1.5, z0, x1, hi, z1, 'floor');
      else {
        const prism = (p: [number, number, number][]) => w.add(createConvexShape(
          [...p.map(q => vec3(q[0], lo - 1.5, q[2])), ...p.map(q => vec3(q[0], q[1], q[2]))],
          [[0, 1, 2], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]]), { name: 'floor' });
        prism([[x0, h00, z0], [x0, h01, z1], [x1, h11, z1]]);
        prism([[x0, h00, z0], [x1, h11, z1], [x1, h10, z0]]);
      }
      if (t === T_TREE) addBox(w, x0 + CELL / 2 - 0.42, floorH[i] - 0.5, z0 + CELL / 2 - 0.42, x0 + CELL / 2 + 0.42, floorH[i] + 4, z0 + CELL / 2 + 0.42, 'tree');
      if (t === T_CRATE) addBox(w, x0, floorH[i] - 0.5, z0, x1, floorH[i] + CRATE_H, z1, 'crate');
      if (!forNav && !lv.sky[i]) addBox(w, x0, lv.ceil[i], z0, x1, lv.ceil[i] + 0.6, z1, 'ceiling');
    }
    for (const d of lv.decks) addBox(w, d.x0, d.y - d.thick, d.z0, d.x1, d.y, d.z1, 'deck');
    for (const st of lv.stairs) {
      const n = Math.max(st.steps, 1);
      for (let k = 0; k < n; k++) {
        const a = k / n, b = (k + 1) / n;
        const bx0 = st.axis === 'x' ? st.x0 + (st.x1 - st.x0) * a : st.x0, bx1 = st.axis === 'x' ? st.x0 + (st.x1 - st.x0) * b : st.x1;
        const bz0 = st.axis === 'z' ? st.z0 + (st.z1 - st.z0) * a : st.z0, bz1 = st.axis === 'z' ? st.z0 + (st.z1 - st.z0) * b : st.z1;
        const top = stairHeightAt(st, (bx0 + bx1) / 2, (bz0 + bz1) / 2);
        if (top > st.y0 + 0.02) addBox(w, bx0, st.y0 - 0.5, bz0, bx1, top, bz1, 'stair');
      }
    }
    this.syncDoors();
  }

  /** Doors and secret walls change tile type while the game runs. */
  syncDoors() {
    if (this.forNav) return;
    for (const i of this.dynCells) {
      const t = this.lv.tiles[i]; const solid = t === T_DOOR || t === T_SECRET; const id = this.dynamic.get(i);
      if (solid && id === undefined) {
        const x = (i % this.lv.W) * CELL, z = Math.floor(i / this.lv.W) * CELL;
        this.dynamic.set(i, addBox(this.world, x, this.lv.floorH[i] - 1, z, x + CELL, this.lv.floorH[i] + 12, z + CELL, 'door'));
      } else if (!solid && id !== undefined) { this.world.remove(id); this.dynamic.delete(i); }
    }
  }

  /** Horizontal push-out for a standing body; returns true when something was touched. */
  pushOut(pos: { x: number; y: number; z: number }, r: number, feetY: number) {
    let hit = false;
    for (let it = 0; it < 2; it++) {
      const push = this.world.computePushOut(vec3(pos.x, feetY + 1.25, pos.z), vec3(r, 0.55, r));
      if (!push) break;
      if (push.x === 0 && push.z === 0) break;
      pos.x += push.x; pos.z += push.z; hit = true;
    }
    return hit;
  }

  /** Ethics I slide movement for enemies: the hull rides above step height, the game sets Y. */
  moveBody(pos: { x: number; y: number; z: number }, r: number, height: number, vx: number, vz: number, dt: number) {
    const lift = 0.75;
    const body = { position: vec3(pos.x, pos.y + lift, pos.z), velocity: vec3(vx, 0, vz), halfExtents: vec3(r, Math.max(0.2, (Math.min(height, 2.4) - lift) / 2), r) };
    slideMove(this.world, body, dt, { stepHeight: lift, minGroundNormalY: 0.6 }, null);
    pos.x = body.position.x; pos.z = body.position.z;
  }
}

// ------------------------------------------------------------------ navigation
export class Navigation {
  private grid: NavGrid;
  constructor(lv: LevelData) {
    const col = new LevelCollision(lv, true);
    let hi = 0; for (let i = 0; i < lv.floorH.length; i++) hi = Math.max(hi, lv.floorH[i]);
    this.grid = NavGrid.build(col.world, { min: vec3(0, lv.minFloorY - 4, 0), max: vec3(lv.W * CELL, hi + 30, lv.H * CELL), cellSize: 2, agentWidth: 1, agentHeight: 1.8, stepHeight: 1.1 });
  }
  path(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) { return this.grid.findPath(from, to); }
}

// ------------------------------------------------------------------ player
/** Game-specific movement mode plugged into the engine controller. */
class LadderMode implements MovementMode {
  static readonly id = 'ladder';
  readonly id = LadderMode.id;
  readonly collides = false;
  ladder: Ladder | null = null;
  exitRequested = false;
  tick({ motion, command, dt }: MovementContext) {
    const l = this.ladder; if (!l) { this.exitRequested = true; return; }
    const up = command.forward > 0 || command.jumpHeld, down = command.forward < 0;
    const p = motion.position; motion.velocity = vec3(0, up ? 7.4 : down ? -6 : 0, 0);
    let x = p.x, y = p.y + motion.velocity.y * dt, z = p.z;
    const k = Math.min(1, dt * 8);
    if (up || down) { x += (l.x - x) * k; z += (l.z + l.nz * 0.55 - z) * k; }
    else { x += -Math.cos(command.yaw) * command.right * 5 * dt; z += Math.sin(command.yaw) * command.right * 5 * dt; }
    if (up && y >= l.y1 - 0.1) { y = l.y1 + 0.05; z = l.z - l.nz * 1.15; motion.velocity = vec3(0, 0, -l.nz * 4.5); this.exitRequested = true; }
    if (down && y <= l.y0 + 0.05) { y = l.y0 + 0.02; this.exitRequested = true; }
    motion.position = vec3(x, y, z);
  }
}

export class PlayerController {
  readonly ctl: FirstPersonController;
  private ladderMode = new LadderMode();
  private ladderCD = 0;

  constructor(private col: Pick<LevelCollision, 'world' | 'syncDoors'>, gravity: number, private ladders: Ladder[]) {
    this.ctl = new FirstPersonController(col.world, {
      gravity, maxSpeed: 11.5, sprintSpeed: 17.25, groundAcceleration: 10, friction: 9, stopSpeed: 3,
      jumpHeight: 1.75, stepHeight: 0.6, hullWidth: 0.9, hullHeight: 1.8, eyeHeight: 1.65,
      airAcceleration: 2.6, airWishSpeed: 6.5, airSpeedGain: false, sprintAcceleration: 14, sprintDeceleration: 10,
      crouchSpeed: 6, slideMinSpeed: 13, slideBoost: 3, slideBoostLimit: 22, slideDeceleration: 9, terminalSpeed: 60,
    });
    this.ctl.registerMode(new NoclipMode(2.6));
    this.ctl.registerMode(this.ladderMode);
  }
  get motion(): PlayerMotion { return this.ctl.motion; }
  get onLadder() { return this.ctl.modeId === LadderMode.id; }
  teleport(p: { x: number; y: number; z: number }) { this.ctl.teleport(vec3(p.x, p.y + 0.05, p.z)); }

  tick(cmd: MoveCommand, dt: number, opts: { noclip: boolean; speed: number }) {
    this.ladderCD -= dt;
    if (opts.noclip) { if (this.ctl.modeId !== NoclipMode.id) this.ctl.setMode(NoclipMode.id); }
    else if (this.ctl.modeId === NoclipMode.id) this.ctl.setMode('walk');
    else {
      const p = this.motion.position;
      const l = this.ladders.find(q => Math.hypot(p.x - q.x, p.z - q.z) < 1.25 && p.y >= q.y0 - 0.5 && p.y <= q.y1 + 0.2);
      const climbing = l && this.ladderCD <= 0 && ((cmd.forward > 0 || cmd.jumpHeld) ? p.y < l.y1 - 0.05 : cmd.forward < 0 ? p.y > l.y0 + 0.2 : this.onLadder);
      if (climbing) { this.ladderMode.ladder = l; if (!this.onLadder) { this.ladderMode.exitRequested = false; this.ctl.setMode(LadderMode.id); } }
      else if (this.onLadder) this.ladderMode.exitRequested = true;
    }
    this.col.syncDoors();
    this.ctl.setModifier('game', c => { c.maxSpeed *= opts.speed; c.sprintSpeed *= opts.speed; });
    const events = this.ctl.tick(cmd, dt);
    if (this.onLadder && this.ladderMode.exitRequested) {
      const v = { ...this.motion.velocity };
      this.ladderCD = 0.4; this.ladderMode.exitRequested = false; this.ctl.setMode('walk'); this.motion.velocity = v;
    }
    return events;
  }
}

// ------------------------------------------------------------------ rigid-body debris (Havok through Ethics I PhysicsWorld)
let havok: Promise<HavokBackend> | null = null;
let havokScene: BabylonScene | null = null;

export interface Body { id: number }
export class DebrisPhysics {
  world: PhysicsWorld | null = null;
  private bodies: number[] = [];
  private statics = new Map<string, number>();
  private disposed = false;

  constructor(private lv: LevelData | null, private gravity: number) {
    havokScene ??= new BabylonScene(new NullEngine());
    havok ??= HavokBackend.create(havokScene, { gravity: vec3(0, -gravity, 0) });
    havok.then(backend => {
      if (this.disposed) return;
      backend.setGravity(vec3(0, -this.gravity, 0));
      this.world = new PhysicsWorld(backend, new BrushCollisionWorld(), new EntityManager());
    }).catch(e => { console.warn('Havok unavailable', e); havok = null; });
  }

  private staticBox(key: string, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) {
    if (!this.world || this.statics.has(key)) return;
    this.statics.set(key, this.world.createBody({ motion: 'static', mirror: false, pose: { position: vec3(cx, cy, cz), rotation: { x: 0, y: 0, z: 0, w: 1 } }, shapes: [{ kind: 'box', halfExtents: vec3(hx, hy, hz) }] }));
  }

  /** Static floor and walls are created only around places where something breaks apart. */
  private ground(x: number, z: number) {
    const lv = this.lv; if (!lv) { this.staticBox('flat', 0, -0.5, 0, 200, 0.5, 200); return; }
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const cx = gx + dx, cz = gz + dz; if (cx < 0 || cz < 0 || cx >= lv.W || cz >= lv.H) continue;
      const i = cz * lv.W + cx, t = lv.tiles[i]; if (t === T_VOID) continue;
      const top = isSolidT(t) && t !== T_TREE ? lv.floorH[i] + 8 : lv.floorH[i] + (t === T_CRATE ? CRATE_H : 0);
      this.staticBox(`${cx},${cz}`, (cx + 0.5) * CELL, top - 4, (cz + 0.5) * CELL, CELL / 2, 4, CELL / 2);
    }
  }

  spawn(pos: { x: number; y: number; z: number }, half: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }, spin: { x: number; y: number; z: number }): number | null {
    if (!this.world) return null;
    this.ground(pos.x, pos.z);
    const id = this.world.createBody({ motion: 'dynamic', mirror: false, mass: 6, linearDamping: 0.15, angularDamping: 0.6, pose: { position: vec3(pos.x, pos.y, pos.z), rotation: { x: 0, y: 0, z: 0, w: 1 } }, shapes: [{ kind: 'box', halfExtents: vec3(Math.max(0.05, half.x), Math.max(0.05, half.y), Math.max(0.05, half.z)) }] });
    this.world.setVelocity(id, vec3(vel.x, vel.y, vel.z), vec3(spin.x, spin.y, spin.z));
    this.bodies.push(id);
    return id;
  }
  pose(id: number) { return this.world && this.world.has(id) ? this.world.poseOf(id) : null; }
  remove(id: number) { if (this.world?.has(id)) this.world.destroyBody(id); this.bodies = this.bodies.filter(b => b !== id); }
  step(dt: number) { if (this.world && this.bodies.length && dt > 0) this.world.step(Math.min(dt, 1 / 30), 2); }
  dispose() {
    this.disposed = true;
    if (!this.world) return;
    for (const id of [...this.bodies, ...this.statics.values()]) if (this.world.has(id)) this.world.destroyBody(id);
    this.world.dispose(); this.world = null; this.bodies = []; this.statics.clear();
  }
}
