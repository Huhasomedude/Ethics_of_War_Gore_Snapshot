# Ethics of War

Original Ethics of War: Solar System FPS. Imported from https://github.com/Huhasomedude/EoW_OG.

```bash
npm install
npm run dev      # or: npm run build  (single-file dist/index.html)
```

* **3D assets:** see [`models/README.md`](models/README.md).
* **Audio:** the recordings were not in the repository. See [`src/assets/audio/README.md`](src/assets/audio/README.md).

## Multiplayer model

* **Co-op:** the host owns enemies, shared pickups, drops and level completion. Guests report their own hits.
  Weapon pickups are per player. A fallen player reboots beside a team-mate after five seconds.
* **Arena:** shooters report damage to the victim. Pickups are shared and respawn.
* Levels are generated from the host's inventory and difficulty, so every client builds the same map.
* Code: `src/game/net.ts` (connections) and `src/game/netsync.ts` (world state).
* The host leaving ends the match. Clients are trusted (no anti-cheat).

## Tests

Two-tab multiplayer tests with a stand-in for PeerJS:

```bash
npx playwright install chromium
npm run build && node tests/mp.mjs && node tests/arena.mjs
```
