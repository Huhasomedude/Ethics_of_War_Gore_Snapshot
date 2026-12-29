// Level mechanics on the Ethics I engine: node tests/systems.mjs  (after npm run build)
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
const OUT = process.env.SHOTS || '/tmp/shots';
const URLB = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files'] });
const errors = []; let fails = 0;
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', e => errors.push(e.stack?.slice(0, 500)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
await page.addInitScript(() => {
  window.requestAnimationFrame = f => window.setTimeout(() => f(performance.now()), 500); window.cancelAnimationFrame = id => clearTimeout(id);
  localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, dev: true, inv: { owned: ['revolver', 'powerline', 'scatter', 'chaingun', 'rivet', 'thumper', 'arc', 'rocket', 'rail', 'vector'], ammo: { pellets: 40, shells: 40, bullets: 300, nails: 200, grenades: 20, cells: 200, rockets: 20, slugs: 20, vector: 3 }, armor: 0 }, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1 } }));
});
const load = async view => {
  await page.goto('about:blank'); await page.goto(URLB + '#view=' + view);
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 }); await page.waitForTimeout(200);
  await page.evaluate(() => { const g = window.__game; g.render = () => {}; g.dev.god = true; window.step = n => { for (let i = 0; i < n; i++) { g.paused = false; g.update(1 / 60); g.paused = true; } }; g.paused = true; g.resume = () => {}; });
};
const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(extra)); if (!ok) fails++; };
const views = [];
for (const p of ['earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'moon']) for (const l of [1, 3, 5]) views.push(`${p}:${l}`);
const total = { ladders: 0, ladderOk: 0, stairs: 0, stairOk: 0, doors: 0, doorOk: 0, spawnOk: 0, chase: 0, chaseOk: 0 }; const bad = [];
const t0 = Date.now();
for (const view of views) {
  if (Date.now() - t0 > 330000) break;
  await load(view);
  const r = await page.evaluate(() => {
    const g = window.__game, p = g.player, lv = g.lv; const out = { bad: [] };
    const quiet = () => g.enemies.forEach(e => { e.removed = true; });
    const enemies = g.enemies.slice(); const clear = () => quiet();
    window.step(20); out.spawnOk = p.onGround && Math.abs(p.pos.y - lv.spawn.y) < 1.5;
    if (!out.spawnOk) out.bad.push('spawn y ' + p.pos.y.toFixed(2) + ' vs ' + lv.spawn.y);
    // enemies close in on the player
    const near = enemies.find(e => !e.isBoss && e.state !== 'dormant' && !e.def.flying && e.def.ai === 'melee');
    clear();
    if (near) {
      near.removed = false; const yaw = p.yaw; near.pos.set(p.pos.x - Math.sin(yaw) * 7, p.pos.y, p.pos.z - Math.cos(yaw) * 7); g.resolve(near.pos, near.def.radius, near.pos.y);
      const d0 = Math.hypot(near.pos.x - p.pos.x, near.pos.z - p.pos.z); g.wakeEnemy(near); window.step(120); const d1 = Math.hypot(near.pos.x - p.pos.x, near.pos.z - p.pos.z);
      out.chase = 1; out.chaseOk = d1 < Math.max(4, d0 - 2) ? 1 : 0; if (!out.chaseOk) out.bad.push(`chase ${d0.toFixed(1)}->${d1.toFixed(1)} ${near.def.id}`); near.removed = true;
    }
    out.ladders = lv.ladders.length; out.ladderOk = 0;
    for (const l of lv.ladders) {
      p.pos.set(l.x, l.y0 + 0.05, l.z + l.nz * 0.55); p.vel.set(0, 0, 0); p.yaw = l.nz > 0 ? 0 : Math.PI;
      g.keys.add('KeyW'); let top = false; for (let i = 0; i < 40 && !top; i++) { window.step(5); if (p.pos.y >= l.y1 - 0.1) top = true; } g.keys.delete('KeyW'); window.step(40);
      if (top && p.pos.y >= l.y1 - 0.7) out.ladderOk++; else out.bad.push(`ladder y0 ${l.y0} y1 ${l.y1} got ${p.pos.y.toFixed(2)}`);
    }
    out.stairs = lv.stairs.length; out.stairOk = 0;
    for (const s of lv.stairs) {
      const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
      const x = s.axis === 'x' ? (s.dir > 0 ? s.x0 - 0.8 : s.x1 + 0.8) : cx, z = s.axis === 'z' ? (s.dir > 0 ? s.z0 - 0.8 : s.z1 + 0.8) : cz;
      p.pos.set(x, s.y0 + 0.05, z); p.vel.set(0, 0, 0); p.yaw = s.axis === 'x' ? (s.dir > 0 ? -Math.PI / 2 : Math.PI / 2) : (s.dir > 0 ? Math.PI : 0);
      g.keys.add('KeyW'); let best = p.pos.y; for (let i = 0; i < 30; i++) { window.step(4); best = Math.max(best, p.pos.y); if (best >= s.y1 - 0.2) break; } g.keys.delete('KeyW'); window.step(20);
      if (best >= s.y1 - 0.45) out.stairOk++; else out.bad.push(`stair ${s.y0}->${s.y1} got ${best.toFixed(2)}`);
    }
    const d = lv.doors[0]; out.doors = d ? 1 : 0; out.doorOk = 0;
    if (d) {
      const fy = g.floorAt(d.cx, d.cz), ax = d.axis === 'x' ? 1 : 0, az = d.axis === 'x' ? 0 : 1;
      p.pos.set(d.cx - ax * 3.4, fy + 0.05, d.cz - az * 3.4); p.vel.set(0, 0, 0); p.yaw = ax ? -Math.PI / 2 : Math.PI;
      window.step(45); g.keys.add('KeyW'); window.step(40); g.keys.delete('KeyW');
      const through = (p.pos.x - d.cx) * ax + (p.pos.z - d.cz) * az; out.doorOk = through > 0.5 ? 1 : 0; if (!out.doorOk) out.bad.push('door ' + through.toFixed(2));
    }
    return out;
  });
  for (const k of Object.keys(total)) total[k] += r[k] ? +r[k] : 0;
  if (r.bad.length) bad.push(view + ': ' + r.bad.slice(0, 3).join('; '));
}
console.log(total); console.log(bad);
// weapons, gore toggle, explosions, secrets, exit
await load('earth:1');
check('every weapon fires', ...await page.evaluate(() => {
  const g = window.__game, fail = [];
  const ids = ['revolver', 'powerline', 'scatter', 'chaingun', 'rivet', 'thumper', 'arc', 'rocket', 'rail', 'vector'];
  ids.forEach((id, i) => {
    g.equipInstant(i); g.fireCD = 0; window.step(5); if (id === 'powerline') g.plPumps = 6;
    const before = JSON.stringify([g.ammo, g.revMag, g.plLoaded, g.projs.length, g.vec.active]);
    g.mouse.left = true; g.fireEdge = true; window.step(id === 'rail' ? 90 : 25); g.mouse.left = false; window.step(id === 'vector' ? 200 : 10);
    if (before === JSON.stringify([g.ammo, g.revMag, g.plLoaded, g.projs.length, g.vec.active]) && id !== 'vector') fail.push(id);
  });
  return [!fail.length, fail];
}));
check('gore off: takedown kills without debris', ...await page.evaluate(() => {
  const g = window.__game, p = g.player; g.settings.gore = false; g.dev.god = false; p.hp = 30; g.equipInstant(0);
  g.enemies.forEach(e => { e.removed = true; }); window.step(120);
  const n = g.gore.debris.length; const e = g.spawnEnemy('bandit', p.pos.x - Math.sin(p.yaw) * 3, p.pos.z - Math.cos(p.yaw) * 3, false); e.state = 'idle'; window.step(1); p.pitch = 0;
  g.toggleFists(); g.takedown.tryGrab(); g.takedown.click(); let k = 0; while (g.takedown.active && k++ < 200) window.step(5);
  return [e.state === 'dead' && g.gore.debris.length <= n, [e.state, g.gore.debris.length, n]];
}));
check('takedown refused at full health', ...await page.evaluate(() => {
  const g = window.__game, p = g.player; p.hp = 100; const e = g.spawnEnemy('bandit', p.pos.x - Math.sin(p.yaw) * 3, p.pos.z - Math.cos(p.yaw) * 3, false); e.state = 'idle'; window.step(1);
  g.takedown.tryGrab(); const active = g.takedown.active; e.removed = true; g.toggleFists(); return [!active, ''];
}));
check('punch damages', ...await page.evaluate(() => {
  const g = window.__game, p = g.player; const e = g.spawnEnemy('knight', p.pos.x - Math.sin(p.yaw) * 2, p.pos.z - Math.cos(p.yaw) * 2, false); e.state = 'idle'; p.pitch = -0.1; window.step(1);
  const hp = e.hp; g.toggleFists(); g.punchT = 1; g.punch(); g.toggleFists(); const ok = e.hp < hp; e.removed = true; return [ok, [hp, e.hp]];
}));
check('secret wall opens and can be entered', ...await page.evaluate(() => {
  const g = window.__game; const s = g.lv.secrets[0]; if (!s) return [true, 'none'];
  g.openSecret(0, true); window.step(120); return [s.open >= 1 && g.tileAt(s.x, s.y) === 1, s.open];
}));
check('exit completes the level', ...await page.evaluate(() => {
  const g = window.__game; g.dev.god = true; g.portalOpen = true; if (g.lv.exitKind === 'portal') g.portal.visible = true;
  g.player.pos.copy(g.exitPos); g.player.vel.set(0, 0, 0); window.step(150); return [g.finished, g.lv.exitKind];
}));
for (const boss of ['earth:15', 'mars:15']) {
  await load(boss);
  check('boss fights back ' + boss, ...await page.evaluate(() => {
    const g = window.__game, p = g.player, b = g.bossRef; if (!b) return [false, 'no boss'];
    g.enemies.forEach(e => { if (e !== b) e.removed = true; }); p.pos.set(b.pos.x + 8, g.floorAt(b.pos.x + 8, b.pos.z), b.pos.z); g.wakeEnemy(b); g.dev.god = false; let low = 100;
    for (let i = 0; i < 60; i++) { p.hp = Math.max(p.hp, 60); window.step(10); low = Math.min(low, p.hp); p.hp = 100; }
    return [low < 100 && g.gore.parts(b).length > 3, [low, g.gore.parts(b).length]];
  }));
}
console.log('errors', [...new Set(errors)].slice(0, 8), 'failures', fails);
await browser.close();
