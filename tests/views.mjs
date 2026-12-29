// Screenshot any levels: node tests/views.mjs earth:1 mars:2 ...  (after npm run build)
import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
const OUT = process.env.SHOTS || '/tmp/shots';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files'] });
const errors = [];
for (const view of process.argv.slice(2)) {
  const page = await browser.newPage({ viewport: { width: 720, height: 405 } });
  page.on('pageerror', e => errors.push(view + ' ' + e.stack?.slice(0, 500)));
  page.on('console', m => { if (m.type() === 'error') errors.push(view + ' ' + m.text().slice(0, 300)); });
  await page.addInitScript(() => localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, dev: true, inv: { owned: ['revolver'], ammo: {}, armor: 0 }, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1 } })));
  await page.goto('file://' + fileURLToPath(new URL('../dist/index.html', import.meta.url)) + '#view=' + view);
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  await page.waitForTimeout(400);
  const urls = await page.evaluate(() => {
    const g = window.__game; cancelAnimationFrame(g.raf); g.dev.god = true;
    const step = n => { for (let i = 0; i < n; i++) { g.paused = false; g.update(1 / 60); g.paused = true; } };
    step(30);
    const snap = () => { step(2); g.render(); return g.renderer.domElement.toDataURL('image/png'); };
    const lv = g.lv, out = [snap()];
    // second view: the most open outdoor cell, or the middle of the largest room
    const rooms = [...lv.rooms].sort((a, b) => (b.outdoor - a.outdoor) || ((b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0)));
    const r = rooms[0];
    if (r) { g.player.pos.set((r.cx + 0.5) * 4, r.fy + 0.1, (r.y1 + 0.3) * 4); g.player.yaw = 0; g.player.pitch = 0.12; g.enemies.forEach(e => { e.removed = true; if (e.model) e.model.group.visible = false; }); step(20); out.push(snap()); }
    return out;
  });
  urls.forEach((u, i) => writeFileSync(`${OUT}/${view.replace(':', '_')}_${i}.png`, Buffer.from(u.split(',')[1], 'base64')));
  await page.close();
}
console.log('errors', [...new Set(errors)].slice(0, 8));
await browser.close();
