// Ship flow and scenery audit: node tests/ship.mjs  (after npm run build)
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
const OUT = process.env.SHOTS || '/tmp/shots';
const URLB = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files'] });
const errors = [];
const page = await browser.newPage({ viewport: { width: 720, height: 405 } });
page.on('pageerror', e => errors.push(e.stack?.slice(0, 500)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
await page.addInitScript(() => localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, dev: true, inv: { owned: ['revolver'], ammo: {}, armor: 0 }, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1 } })));
await page.goto(URLB);
await page.waitForTimeout(1000);
await page.locator('button', { hasText: /play|deploy|star map|campaign|start|board/i }).first().click();
await page.waitForFunction(() => window.__ship, null, { timeout: 120000 });
const run = (f, a) => page.evaluate(f, a);
const shot = async n => { const u = await run(() => { const s = window.__ship; s.render(0.016); return s.renderer.domElement.toDataURL('image/png'); }); writeFileSync(`${OUT}/${n}.png`, Buffer.from(u.split(',')[1], 'base64')); };
await run(() => { const s = window.__ship; cancelAnimationFrame(s.raf); window.step = n => { for (let i = 0; i < n; i++) s.update(1 / 60); }; window.key = (code, type = 'keydown') => window.dispatchEvent(new KeyboardEvent(type, { code })); window.step(10); });
await shot('ship_walk');
console.log('walk', await run(() => { window.key('KeyW'); window.step(200); window.key('KeyW', 'keyup'); const p = window.__ship.mover.motion.position; return { x: p.x, z: p.z, station: window.__ship.station() }; }));
await run(() => { window.key('KeyE'); window.key('KeyE', 'keyup'); window.step(2); });
await shot('ship_cockpit');
console.log('fly', await run(() => {
  const s = window.__ship; const start = s.sky.position.clone();
  window.key('KeyW'); window.step(150); window.key('KeyW', 'keyup'); s.render(0.016);
  const moved = s.sky.position.distanceTo(start);
  window.key('Space'); window.key('Space', 'keyup'); window.step(5); const left = !s.seated;
  window.key('KeyW'); window.step(90); window.key('KeyW', 'keyup'); window.key('KeyE'); window.key('KeyE', 'keyup'); window.step(30);
  return { moved, leftSeat: left, back: s.seated, near: s.nearest()?.id ?? null, speed: s.speed };
}));
await shot('ship_flight');
console.log('arrive', await run(() => {
  const s = window.__ship; let n = 0;
  window.key('KeyW'); while (!s.nearest() && n < 1500) { window.step(10); n += 10; } window.key('KeyW', 'keyup'); window.step(10);
  return { near: s.nearest()?.id ?? null, frames: n };
}));
await shot('ship_planet');
await run(() => { window.key('KeyE'); window.key('KeyE', 'keyup'); });
await page.waitForTimeout(800);
console.log('after E', (await page.locator('body').innerText()).slice(0, 160).replace(/\n/g, ' | '));
// tree audit runs inside a loaded game
await page.goto(URLB + '#view=earth:1'); await page.reload();
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
console.log('audit', JSON.stringify(await run(() => { cancelAnimationFrame(window.__game.raf); return window.__game.auditScenery(); })).slice(0, 700));
console.log('errors', [...new Set(errors)].slice(0, 8));
await browser.close();
