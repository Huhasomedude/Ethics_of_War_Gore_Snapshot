import { useEffect, useRef, useState } from 'react';
import { Ship } from '../game/ship';
import type { ShipHud } from '../game/ship';
import { loadAssets } from '../game/assets';
import { PLANETS } from '../game/data';
import type { PlanetId } from '../game/data';
import { isUnlocked } from '../game/save';
import type { SaveData } from '../game/save';
import { audio } from '../game/audio';

export default function ShipView({ save, onSelect, onBack }: { save: SaveData; onSelect: (id: PlanetId) => void; onBack: () => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<ShipHud | null>(null);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef({ save, onSelect }); ref.current = { save, onSelect };

  useEffect(() => {
    let ship: Ship | null = null; let gone = false;
    audio.init();
    loadAssets(k => !gone && setProgress(k)).then(() => {
      if (gone) return;
      ship = new Ship(mount.current!, {
        sens: ref.current.save.settings.sens, fov: ref.current.save.settings.fov,
        unlocked: id => isUnlocked(ref.current.save, id), onTravel: id => ref.current.onSelect(id), onHud: setHud,
      });
      if (ref.current.save.dev) (window as unknown as { __ship?: Ship }).__ship = ship; // dev-mode console access
      setReady(true);
    }).catch(e => { console.error(e); setError(String(e)); });
    return () => { gone = true; ship?.dispose(); };
  }, []);

  return (
    <div className="absolute inset-0 bg-black">
      <div ref={mount} className="absolute inset-0" />
      {!ready && <div className="absolute inset-0 flex items-center justify-center font-tech text-cyan-200">{error || `Powering up the ship… ${Math.round(progress * 100)}%`}</div>}
      {hud?.seated && hud.markers.map(m => (
        <div key={m.id} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-center font-hud" style={{ left: m.x, top: m.y, opacity: m.visible ? 1 : 0.55 }}>
          <div className="mx-auto h-3 w-3 rotate-45 border-2" style={{ borderColor: m.locked ? '#778' : PLANETS[m.id].css }} />
          <div className="mt-1 whitespace-nowrap text-[13px] font-bold uppercase tracking-widest text-white" style={{ textShadow: '0 0 6px #000' }}>{m.locked && '🔒 '}{PLANETS[m.id].name}</div>
          <div className="text-[11px] text-cyan-200/80">{m.dist} km</div>
        </div>
      ))}
      {ready && !hud?.seated && <div className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80" />}
      {hud?.prompt && <div className={`ui-panel ui-clip-sm pointer-events-none absolute bottom-24 left-1/2 -translate-x-1/2 px-5 py-2 font-tech text-sm uppercase ${hud.locked ? 'text-red-300' : 'text-cyan-100'}`}>{hud.prompt}</div>}
      <div className="pointer-events-none absolute left-4 top-4 font-hud text-[13px] text-white/70">
        <div className="font-tech text-base font-black uppercase text-cyan-200">{hud?.seated ? 'Cockpit' : 'Aboard ship'}</div>
        {hud?.seated ? <>Mouse steer · W/S throttle · A/D bank · Shift boost<br />E descend · Space leave seat<br />Velocity {hud.speed}</> : <>Click to capture mouse · WASD walk · E use<br />Walk forward to the pilot seat</>}
      </div>
      <button onClick={onBack} className="ui-btn ui-clip-sm absolute right-4 top-4 text-[10px]">← Title</button>
    </div>
  );
}
