// Headless two-tab multiplayer tests. From the project root: npm run build && node tests/mp.mjs && node tests/arena.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'fs';
import http from 'http';
export async function start() {
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(readFileSync('dist/index.html')); }).listen(4599);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 480, height: 270 } });
  await context.route(/^https:\/\/(?!localhost)/, r => r.abort());
  await context.addInitScript(() => {
    localStorage.setItem('ptolemy-solar-shooter-v1', JSON.stringify({ completed: {}, inv: { owned: ['revolver', 'scatter', 'chaingun'], ammo: {}, armor: 0 }, dev: true, settings: { sens: 1, fov: 80, volume: 0, music: 0, difficulty: 1 } }));
    // software GL on small CI machines: render at a few fps so one tab cannot starve the other
    window.requestAnimationFrame = f => window.setTimeout(() => f(performance.now()), 200);
    window.cancelAnimationFrame = id => window.clearTimeout(id);

    // stand-in for PeerJS: two tabs talk over BroadcastChannel
    window.Peer = class {
      constructor(id) { this.id = id || 'p' + Math.random().toString(36).slice(2); this.h = {}; this.conns = {}; this.bc = new BroadcastChannel('fakepeer'); this.bc.onmessage = e => this.recv(e.data); setTimeout(() => this.emit('open'), 30); }
      on(n, f) { this.h[n] = f; }
      emit(n, a) { this.h[n]?.(a); }
      mk(peer) { const c = { peer, open: false, h: {}, on: (n, f) => { c.h[n] = f; }, send: d => this.bc.postMessage({ to: peer, from: this.id, k: 'data', d }), close: () => this.bc.postMessage({ to: peer, from: this.id, k: 'close' }) }; this.conns[peer] = c; return c; }
      connect(to) { const c = this.mk(to); setTimeout(() => this.bc.postMessage({ to, from: this.id, k: 'conn' }), 30); return c; }
      recv(m) {
        if (m.to !== this.id) return;
        if (m.k === 'conn') { const c = this.mk(m.from); this.emit('connection', c); c.open = true; c.h.open?.(); this.bc.postMessage({ to: m.from, from: this.id, k: 'ok' }); return; }
        const c = this.conns[m.from]; if (!c) return;
        if (m.k === 'ok') { c.open = true; c.h.open?.(); } else if (m.k === 'data') c.h.data?.(m.d); else c.h.close?.();
      }
      destroy() { Object.values(this.conns).forEach(c => c.close()); this.bc.close(); }
    };
  });
  const errors = [];
  const page = async (hash = '') => {
    const p = await context.newPage();
    p.on('pageerror', e => errors.push('PAGEERROR ' + e.message + '\n' + (e.stack || '').slice(0, 400)));
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/ERR_FAILED|Failed to load resource|GPU stall|ReadPixels/.test(m.text())) errors.push(m.type() + ' ' + m.text().slice(0, 300)); });
    await p.goto('http://localhost:4599/' + hash);
    return p;
  };
  return { page, errors, close: async () => { await browser.close(); server.close(); } };
}
