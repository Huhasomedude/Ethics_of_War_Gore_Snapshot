import { start } from './lib.mjs';
const t = await start();
const host = await t.page(), guest = await t.page();
const click = async (p, re) => { await p.waitForFunction(src => [...document.querySelectorAll('button')].some(b => new RegExp(src).test(b.textContent) && !b.disabled), re.source, { timeout: 120000 }); await p.evaluate(src => [...document.querySelectorAll('button')].find(b => new RegExp(src).test(b.textContent)).click(), re.source); };
const wait = ms => host.waitForTimeout(ms);
const G = (p, fn, a) => p.evaluate(fn, a);
for (const p of [host, guest]) p.setDefaultTimeout(120000);
let fails = 0; const check = (name, ok, extra = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + ' ' + extra); if (!ok) fails++; };
await click(host, /Multiplayer/); await click(host, /Host game/);
await host.waitForFunction(() => /Deploy squad/i.test(document.body.textContent), null, { timeout: 90000 });
const code = (await host.locator('body').innerText()).match(/\b[A-HJ-NP-Z2-9]{5}\b/)[0];
await click(guest, /Multiplayer/); await guest.locator('input[placeholder="CODE"]').fill(code); await click(guest, /Join ▸/);
await wait(800); await click(host, /Deploy squad/);
for (const p of [host, guest]) await p.waitForFunction(() => window.__game, null, { timeout: 90000 });
for (const p of [host, guest]) await G(p, () => { const g = window.__game; g.render = () => {}; g.resume = () => {}; g.paused = false; });
await wait(2500);
const sig = p => G(p, () => { const g = window.__game; return JSON.stringify([Array.from(g.lv.tiles).join(''), g.lv.pickups.length, g.pickups.map(k => k.kind + Math.round(k.pos.x)).join(), g.lv.enemies.length]); });
check('identical level despite different inventories', await sig(host) === await sig(guest));
check('both see each other', await G(host, () => window.__game.net.remotes.size === 1) && await G(guest, () => window.__game.net.remotes.size === 1));
await G(host, () => { window.__game.dev.god = true; });
await G(guest, () => { window.__game.dev.god = true; });
// guest damages and kills an enemy
const id = await G(guest, () => { const g = window.__game; const e = g.enemies.find(e => e.state !== 'dormant'); g.damageEnemy(e, 7, null, false, null); return e.id; });
await wait(700);
const hp = p => G(p, id => { const e = window.__game.enemies.find(e => e.id === id); return e ? [Math.ceil(e.hp), e.state, e.maxHp] : null; }, id);
let h = await hp(host), c = await hp(guest); check('guest hit reaches host and mirrors back', h[0] === c[0] && h[0] < h[2], JSON.stringify([h, c]));
await G(guest, id => { const g = window.__game; g.damageEnemy(g.enemies.find(e => e.id === id), 99999, null, false, null); }, id);
await wait(900);
h = await hp(host); c = await hp(guest); check('guest kill syncs', h[1] === 'dead' && c?.[1] !== undefined && c[1] === 'dead', JSON.stringify([h, c]));
check('kill counter matches', await G(host, () => window.__game.kills) === await G(guest, () => window.__game.kills));
// enemies target and hurt the guest
const tgt = await G(guest, () => { const g = window.__game; g.dev.god = false; g.player.hp = 100; const e = g.enemies.find(e => e.state !== 'dead' && e.state !== 'dormant'); g.player.pos.set(e.pos.x + 1.4, e.pos.y, e.pos.z); g.player.vel.set(0, 0, 0); return e.id; });
await wait(10000);
const hurt = await G(guest, () => window.__game.player.hp);
check('enemy attacks the guest', hurt < 100, 'guest hp ' + hurt + ' target ' + await G(host, id => window.__game.enemies.find(e => e.id === id)?.targetId ?? 'host', tgt));
// enemy projectiles replicate
await G(guest, () => { const g = window.__game; g.dev.god = true; g.player.hp = 100; g.player.dead = false; });
await G(host, () => { const g = window.__game; window.__n = 0; const n = window.__n; g.fireProj(g.player.pos.clone().setY(g.player.pos.y + 3), g.player.pos.clone().set(0, 1, 0), { speed: 2, dmg: 1, color: 0xff0000, size: 0.2, style: 'orb' }, 1, true); });
await wait(400); check('hostile projectile replicated to guest', await G(guest, () => window.__game.projs.some(p => p.hostile)));
// secrets
const n = await G(guest, () => { const g = window.__game; if (!g.lv.secrets.length) return 0; g.openSecret(0, true); g.net.secret(0); return 1; });
await wait(700); if (n) check('secret opens for host', await G(host, () => window.__game.lv.secrets[0].opening && window.__game.secretsFound === 1));
// shared pickup
const pk = await G(guest, () => { const g = window.__game; const k = g.pickups.find(k => !k.taken && (k.kind === 'ammo' || k.kind === 'health' || k.kind === 'armor')); if (!k) return null; g.player.hp = 40; g.player.armor = 0; if (k.ammo) g.ammo[k.ammo] = 0; g.player.pos.copy(k.pos); g.player.vel.set(0, 0, 0); return k.id; });
await wait(1200);
if (pk !== null) check('shared pickup taken once for everyone', await G(host, id => window.__game.pickups.find(k => k.id === id).taken, pk) && await G(guest, id => window.__game.pickups.find(k => k.id === id).taken, pk));
// doors follow remote players
const door = await G(guest, () => { const g = window.__game; const d = [...g.lv.doors].sort((a, b) => b.cx - a.cx)[0]; if (!d) return null; g.player.pos.set(d.cx - (d.axis === 'x' ? 2.5 : 0), g.floorAt(d.cx, d.cz), d.cz - (d.axis === 'z' ? 2.5 : 0)); g.player.vel.set(0, 0, 0); return d.id; });
await wait(1500); if (door !== null) check('door opens on host for guest', await G(host, id => window.__game.lv.doors.find(d => d.id === id).open > 0.5, door));
// guest gunfire is visible to the host
await G(host, () => { const g = window.__game, f = g.fireProj.bind(g); window.__ghosts = 0; g.fireProj = (...a) => { if (a[6] !== undefined) window.__ghosts++; return f(...a); }; });
await G(guest, () => { const g = window.__game; g.netFire('proj', g.camera.position, g.camera.position.clone().set(0, 0.3, -1), 'rocket', 'rocket'); });
await wait(600); check('guest shots replayed on host', await G(host, () => window.__ghosts === 1));
// guest reaches the exit: the squad advances together
await G(guest, () => { const g = window.__game; g.player.pos.copy(g.exitPos); g.player.vel.set(0, 0, 0); });
await wait(4000);
await wait(9000);
const text = async p => (await p.locator('body').innerText());
check('both get the debrief', /Debrief/i.test(await text(host)) && /Debrief/i.test(await text(guest)));
check('guest waits for host', /Waiting for the host/i.test(await text(guest)));
for (const p of [host, guest]) await G(p, () => { window.__game = undefined; });
await click(host, /Next operation/);
for (const p of [host, guest]) await p.waitForFunction(() => window.__game, null, { timeout: 90000 }).catch(() => {});
await wait(2500);
const lv = p => G(p, () => window.__game && [window.__game.levelNum, window.__game.net?.remotes.size]);
check('both moved to level 2 together', JSON.stringify(await lv(host)) === '[2,1]' && JSON.stringify(await lv(guest)) === '[2,1]', JSON.stringify([await lv(host), await lv(guest)]));
// host leaves: the guest is returned to the title
await host.evaluate(() => [...document.querySelectorAll('button')].length); await host.close({ runBeforeUnload: true }); await guest.waitForTimeout(12000);
console.log('after', (await guest.locator('body').innerText()).slice(0, 300).replace(/\n/g, ' | '));
check('guest handles host leaving', /Multiplayer/i.test(await guest.locator('body').innerText()) && !/Operation 02/.test(await guest.locator('body').innerText()));
console.log('failures', fails); console.log([...new Set(t.errors)].slice(0, 10).join('\n'));
await t.close();
