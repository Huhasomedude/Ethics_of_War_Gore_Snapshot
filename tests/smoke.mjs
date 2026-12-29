// Headless smoke test: node tests/smoke.mjs [planet:level]  (after npm run build)
import { chromium } from 'playwright';
import { fileURLToPath } from 'url';
const OUT = process.env.SHOTS || '/tmp/shots';
const view = process.argv[2] || 'earth:1';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 720, height: 405 } });
const errors = [];
page.on('pageerror', e => errors.push('PAGE ' + e.stack?.slice(0, 600)));
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 300)); });
await page.addInitScript(() => localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, dev: true, inv: { owned: ['revolver', 'powerline', 'chaingun'], ammo: { bullets: 200, pellets: 30 }, armor: 50 }, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1, gore: true } })));
await page.goto('file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url)) + '#view=' + view);
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.waitForTimeout(1500);
await page.evaluate(() => { const g = window.__game; cancelAnimationFrame(g.raf); });
import { writeFileSync } from 'fs';
const shot = async n => { const url = await page.evaluate(() => { const g = window.__game; g.render(); return g.renderer.domElement.toDataURL('image/png'); }); writeFileSync(`${OUT}/${n}.png`, Buffer.from(url.split(',')[1], 'base64')); console.log('shot', n); };
const run = (fn, arg) => page.evaluate(fn, arg);
await run(() => { const g = window.__game; g.paused = true; g.dev.god = true; window.step = (n) => { for (let i = 0; i < n; i++) { g.paused = false; g.update(1 / 60); g.paused = true; } }; window.step(5); });
await shot('start');
console.log('move', await run(() => { const g = window.__game; const a = g.player.pos.clone(); g.keys.add('KeyW'); window.step(45); g.keys.delete('KeyW'); window.step(10); const moved = a.distanceTo(g.player.pos); g.keys.add('Space'); g.jumpEdge = true; const y = g.player.pos.y; window.step(12); g.keys.delete('Space'); const up = g.player.pos.y - y; window.step(60); return { moved, jump: up, ground: g.player.onGround, y: g.player.pos.y, start: a.y }; }));
console.log('havok', await run(() => !!window.__game.debris.world));
// takedown on a freshly spawned townie
console.log('grab', await run(() => {
  const g = window.__game; const p = g.player;
  g.enemies.forEach(e => { e.removed = true; if (e.model) e.model.group.visible = false; });
  p.pitch = -0.05; const e = g.spawnEnemy('bandit', p.pos.x - Math.sin(p.yaw) * 3, p.pos.z - Math.cos(p.yaw) * 3, false); window.e = e; e.state = 'idle'; window.step(3);
  g.dev.god = false; p.hp = 50; g.toggleFists(); const ok = g.takedown.tryGrab(); window.step(8); return { ok, hud: g.takedown.hud(), parts: g.gore.parts(e) };
}));
await shot('grab');
await run(() => { window.__game.takedown.click(); window.step(62); }); await shot('cine1');
await run(() => { window.step(40); }); await shot('cine2');
console.log('after', await run(() => { window.step(220); const g = window.__game; return { active: g.takedown.active, state: window.e.state, hp: g.player.hp, debris: g.gore.debris.length, bodies: g.debris.bodies.length }; }));
await shot('after');
// every enemy and boss signature runs to completion
console.log('all', await run(async () => {
  const g = window.__game; const p = g.player; const bad = []; g.dev.god = false;
  const ids = 'bandit brinecrab bull choirvoid cinder crawler crystalhusk daemon deckhand deputy drowned eyeofhades frost galegunner gasbag glacierbrute guard hollow hollowprime icemite jackalope knight kuiperwolf lurker mech ringhopper sentry shard siren sleeper stormwraith thunderhulk tilter titan voidhound'.split(' ');
  for (const id of ids) {
    g.gore.debris.splice(0).forEach(d => g.scene.remove(d.mesh));
    try {
      const e = g.spawnEnemy(id, p.pos.x - Math.sin(p.yaw) * 3, p.pos.z - Math.cos(p.yaw) * 3, false); e.state = 'idle'; window.step(1); p.hp = 40; p.pitch = 0;
      if (!g.takedown.tryGrab()) { bad.push(id + ':nograb'); e.removed = true; continue; }
      g.takedown.click(); let n = 0; while (g.takedown.active && n < 900) { window.step(5); n += 5; }
      if (g.takedown.active || e.state !== 'dead') bad.push(id + ':stuck ' + e.state);
      e.removed = true; if (e.model) { g.scene.remove(e.model.group); }
    } catch (err) { bad.push(id + ':' + err.message); }
  }
  return bad;
}));
await run(() => { const g = window.__game; g.toggleFists(); g.dev.god = true; g.devSpawnPlayer(); window.step(20); }); await shot('mannequin');
await run(() => { const g = window.__game; g.mannequin.model.group.visible = false; g.equipInstant(3); g.mouse.left = true; window.step(50); }); await shot('chaingun');
await run(() => { const g = window.__game; g.mouse.left = false; g.equipInstant(0); g.revMag = 1; window.step(3); g.reloadKey(); window.step(30); }); await shot('reload');
console.log('errors', [...new Set(errors)].slice(0, 12));
await browser.close();
