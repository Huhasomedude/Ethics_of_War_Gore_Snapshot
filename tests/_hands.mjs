import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
const URLB = 'file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
await page.addInitScript(() => { window.requestAnimationFrame = f => window.setTimeout(() => f(performance.now()), 700); window.cancelAnimationFrame = id => clearTimeout(id); try { localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, dev: true, inv: { owned: ['revolver', 'powerline', 'scatter', 'chaingun', 'rivet', 'thumper', 'arc', 'rocket', 'rail', 'vector'], ammo: { pellets: 40, shells: 40, bullets: 300, nails: 200, grenades: 20, cells: 200, rockets: 20, slugs: 20, vector: 3 }, armor: 0 }, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1 } })); } catch {} });
const load = async view => { await page.goto('about:blank'); await page.goto(URLB + '#view=' + view); await page.waitForFunction(() => window.__game, null, { timeout: 120000 }); await page.waitForTimeout(200);
  await page.evaluate(() => { const g = window.__game; g.dev.god = true; window.step = n => { for (let i = 0; i < n; i++) { g.paused = false; g.update(1 / 60); g.paused = true; } }; g.paused = true; g.resume = () => {}; g.enemies.forEach(e => { e.removed = true; if (e.model) e.model.group.visible = false; }); }); };
const shot = async n => { const u = await page.evaluate(() => { const g = window.__game; g.render(); return g.renderer.domElement.toDataURL('image/png'); }); writeFileSync(`/tmp/shots/${n}.png`, Buffer.from(u.split(',')[1], 'base64')); };
await load('earth:1');
const act = f => page.evaluate(f);
for (let i = 1; i < 10; i++) { await page.evaluate(i => { const g = window.__game; g.equipInstant(i); window.step(20); }, i); await shot('w' + i); }
await act(() => { const g = window.__game; g.equipInstant(1); window.step(20); g.plPumps = 0; g.plLoaded = true; g.pump(); window.step(9); }); await shot('pump');
await act(() => { const g = window.__game; g.equipInstant(0); window.step(30); g.revMag = 0; g.reloadKey(); window.step(48); }); await shot('rev_reload');
await act(() => { const g = window.__game; window.step(60); g.toggleFists(); window.step(20); }); await shot('fists');
for (const [view, n] of [['saturn:2', 'saturn'], ['uranus:2', 'uranus'], ['neptune:2', 'neptune'], ['pluto:2', 'pluto'], ['moon:2', 'moon']]) {
  await load(view);
  await page.evaluate(() => { const g = window.__game, lv = g.lv; const rooms = [...lv.rooms].sort((a, b) => (b.outdoor - a.outdoor) || ((b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))); const r = rooms[0]; g.player.pos.set((r.cx + 0.5) * 4, r.fy + 0.1, (r.y1 + 0.3) * 4); g.player.yaw = 0.4; g.player.pitch = 0.12; window.step(30); });
  await shot(n);
}
await browser.close();
