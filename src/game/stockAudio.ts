// The recordings live in src/assets/audio. They are picked up by name when present; any that
// are missing fall back to the built-in synth, so the game always builds.
const FILES = import.meta.glob('../assets/audio/*.{wav,ogg,mp3}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/**
 * Stock recordings bundled with the game (decoded locally; the synth engine is
 * only a fallback while a clip is loading or if decoding fails).
 *
 * - revolver / chaingun / scatter: real firearm recordings from Tabasco's
 *   "Gunshot Sounds" (OpenGameArt, CC BY 3.0 Vincent Sevedge).
 * - powerline: BB/air-rifle shot + compressed-air burst + pneumatic punch
 *   (Stepper321 CC0, rubberduck CC0, Lachim CC0).
 * - pump: manual air-pump stroke ("Air Pump Manual 01", 2imitk, CC BY 3.0).
 * - scatterPump: real pump-action shotgun slide rack (zer0_sol, CC0).
 * - thumper: 40mm M203/M320 grenade launcher firing (LeMudCrab CC0, qubodup CC0).
 * - launch: RPG rocket launcher firing & propellant rush + ignition thump
 *   (klangfabrik CC0, qubodup CC0).
 * - explosion / explosionLow: layered modern explosion recordings
 *   (qubodup CC0, FlashTrauma CC0).
 * - rivet / rail / vector / vectorCharge / door: Kenney "Sci-Fi Sounds" (CC0).
 * - arcSpark / arcLoop: BMacZero Tesla generator recordings (CC0).
 */
export const STOCK_SAMPLES: Record<string, string> = Object.fromEntries(
  Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, ''), url]),
);

export const STOCK_AUDIO_CREDITS = [
  'Firearm recordings: Tabasco / Vincent Sevedge, CC BY 3.0 (OpenGameArt "Gunshot Sounds")',
  'Manual air pump: 2imitk, CC BY 3.0 (Freesound "Air Pump Manual 01")',
  'Airgun / BB gun, shotgun rack, 40mm launcher, RPG launch & explosions: Stepper321, Lachim, rubberduck, zer0_sol, LeMudCrab, qubodup, klangfabrik, FlashTrauma (CC0)',
  'Sci-fi weapon & door layers: Kenney, CC0 ("Sci-Fi Sounds")',
  'Aurora Arc Tesla-coil recordings: BMacZero, CC0 (OpenGameArt)',
];
