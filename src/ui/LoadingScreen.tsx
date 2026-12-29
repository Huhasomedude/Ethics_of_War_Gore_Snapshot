import { PLANETS } from '../game/data';
import type { PlanetId } from '../game/data';
import { ARENAS } from '../game/arena';

// Real in-game captures of one level per planet (see models/scripts/capture_loading.mjs)
const VIEWS = import.meta.glob('../assets/loading/*.jpg', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const viewOf = (p: PlanetId) => VIEWS[`../assets/loading/${p}.jpg`];

const TIPS: Record<PlanetId, string> = {
  earth: 'Look for walls that don’t quite match. Press E.',
  moon: 'Low gravity: jumps carry far. Keep your momentum and keep moving.',
  mars: 'Cover matters. Enforcer Mech rockets splash around corners.',
  jupiter: 'Mind the edges — knockback will carry you off the skybridges.',
  saturn: 'Ring constructs hit hard and move slowly. Give yourself room.',
  uranus: 'Frost bolts slow you. Strafe early.',
  neptune: 'Blinking enemies reappear near you. Watch your back.',
  pluto: 'Save Vector Cells for the Sun-Eater.',
};

export default function LoadingScreen({ planet, level, arena, progress }: { planet: PlanetId; level: number; arena?: boolean; progress: number }) {
  const P = PLANETS[planet];
  const view = viewOf(planet);
  return (
    <div className="absolute inset-0 z-40 overflow-hidden bg-black" role="status" aria-label="Loading">
      {view
        ? <img src={view} alt={`View of ${P.name}`} className="loading-pan absolute inset-0 h-full w-full object-cover" />
        : <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 60% 40%, ${P.css}55, #02030a 70%)` }} />}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/25 to-black/50" />
      <div className="ui-hazard absolute left-0 right-0 top-0 h-1.5" />
      <div className="absolute bottom-0 left-0 right-0 p-6 md:p-10">
        <div className="ui-label" style={{ color: P.css }}>{arena ? 'Free-for-all arena' : `Operation ${String(level).padStart(2, '0')} / ${P.levels}`} · {P.subtitle}</div>
        <div className="font-tech text-5xl font-black uppercase tracking-[0.12em] text-white md:text-7xl" style={{ textShadow: `0 0 30px ${P.css}88` }}>{P.name}</div>
        <div className="font-tech mt-1 text-lg font-bold uppercase tracking-[0.2em] text-white/80">{arena ? ARENAS[planet].name : P.levelNames[level - 1]}</div>
        <div className="mt-3 max-w-2xl font-hud text-[17px] leading-snug text-white/70">{P.situation}</div>
        <div className="mt-5 flex items-center gap-4">
          <div className="ui-bar flex-1"><div style={{ width: `${Math.round(progress * 100)}%`, background: P.css, transition: 'width 200ms' }} /></div>
          <div className="font-tech w-16 text-right text-xs tracking-[0.2em] text-white/70">{Math.round(progress * 100)}%</div>
        </div>
        <div className="mt-2 font-hud text-sm text-amber-200/80">Tip: {TIPS[planet]}</div>
      </div>
    </div>
  );
}
