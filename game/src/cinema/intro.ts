/**
 * The opening cinematic (about 40 s, skippable), played on "Set sail" for a new game. It tells the story in six shots:
 *   1. a storm at sea: Admiral Hale's man-o'-war ploughs through the swell, lightning overhead
 *   2. Hale on his poop deck gives the order
 *   3. title card: The Drowned Crown
 *   4. sunrise over the Gilded Reach: Gull's Rest, the volcano of Ashfall on the horizon
 *   5. a push-in on your battered sloop at anchor off Gull's Rest
 *   6. the crew on deck, speaking the 'marooned' lines; then the camera glides into the ship camera and a hint appears
 * Everything on screen is the real world: the islands, the sea, ships staged without AI and dressed crew figures.
 */
import * as THREE from 'three/webgpu';
import { STORY } from '../game/operations';
import type { Ship } from '../sea/ship';
import type { Action } from '../core/input';
import { hud } from '../ui-bridge/store';
import { orbit } from './path';
import type { Sequence, Shot } from './director';
import { deckAt, deckFigure, onShip, saveSky, setSky, shipFrame, stageShip, type Actor, type CinemaWorld } from './world';

export interface IntroOptions {
  /** The player's ship, at anchor off Gull's Rest. */
  ship: Ship;
  /** The captain's look seed (the same the land player uses). */
  captainSeed?: string | number;
  /** First hint once control is handed over. */
  hint?: { text: string; actions?: Action[] };
  /** Put the clock and weather back afterwards (default true). False leaves a clear sunrise. */
  restoreSky?: boolean;
}

/** Where the storm happens: open water south-east of Fort Sovereign, far from any island. */
const STORM_AT = new THREE.Vector3(700, 0, -2700);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const maroonedLines = () => STORY.find((o) => o.id === 'marooned')?.intro ?? [];

export function introSequence(w: CinemaWorld, o: IntroOptions): Sequence {
  const { env, naval, islands, engine } = w;
  const restore = saveSky(env);
  const actors: Actor[] = [];
  let hale: Ship | null = null;
  let haleFig: Actor | null = null;
  const sloop = o.ship;
  const lines = maroonedLines();
  const strike = () => env.lightning.strike(engine.camera, env.onLightning);
  const gulls = islands.list.find((i) => i.id === 'gulls-rest') ?? islands.list[0];

  const storm = () => setSky(env, 17.6, 'storm');
  const dawn = () => setSky(env, 6.35, 'clear');
  const setup = async () => {
    storm();
    // Wind on her quarter so every sail draws.
    const heading = Math.atan2(env.windDir.x, env.windDir.y) - 0.7;
    hale = stageShip(w, 'manowar', 'navy', STORM_AT, heading, 3, 7, 5);
    hale.name = 'Iron Sovereign';
    islands.warm(STORM_AT.x, STORM_AT.z);
    haleFig = await deckFigure(w, hale, 'officer', 'foldArms', V(xH, deckAt(hale, zH), zH), Math.PI / 2 - 0.35, 'admiral-hale');
    actors.push(haleFig);
    for (const [x, z, pose, seed] of [[3.8, 4, 'rail', 1], [-3.6, -6, 'railCall', 2], [2.6, -12, 'idle', 3]] as const) {
      actors.push(await deckFigure(w, hale, 'marine', pose, V(x, deckAt(hale, z), z), x > 0 ? Math.PI / 2 : -Math.PI / 2, `intro-marine-${seed}`));
    }
    // Your crew on the sloop: Rook at the rail, Mags by the mast, the captain at the helm.
    const sL = sloop.design.L;
    actors.push(await deckFigure(w, sloop, 'crew', 'rail', V(1.7, deckAt(sloop, -1), -1), Math.PI / 2, 'rook'));
    actors.push(await deckFigure(w, sloop, 'crewF', 'foldArms', V(-1.2, deckAt(sloop, 0.6), 0.6), -0.4, 'mags'));
    actors.push(await deckFigure(w, sloop, 'captain', 'helm', V(0, deckAt(sloop, -sL * 0.38), -sL * 0.38), 0, o.captainSeed ?? 'captain'));
    islands.warm(gulls.center.x, gulls.center.z);
  };

  const teardown = () => {
    for (const a of actors) a.dispose();
    actors.length = 0;
    if (hale) naval.remove(hale);
    hale = null;
    if (o.restoreSky !== false) restore();
    else setSky(env, 7, 'clear');
    if (o.hint) {
      const h = o.hint;
      hud.set({ hint: h });
      setTimeout(() => { if (hud.get().hint === h) hud.set({ hint: null }); }, 12000);
    }
  };

  // The man-o'-war is created in setup(), so shots reach her through these.
  const H = () => hale!;
  const haleOrigin = () => H().model.root.position;
  const haleYaw = () => shipFrame(H()).yaw();
  const haleFace = () => haleFig!.fig.root.getWorldPosition(_face).add(_up);

  const sunrise = V(gulls.center.x, 0, gulls.center.z);
  // Hale stands at the starboard rail of the quarterdeck, turned inboard: the camera looks up at him against the storm.
  const zH = -9.5, xH = -4.2;
  const dH = () => deckAt(H(), zH);
  const sL = sloop.design.L;
  const dS = deckAt(sloop, 0);

  const shots: Shot[] = [
    {
      name: 'storm',
      duration: 7,
      fadeIn: true,
      enter: storm,
      frame: { origin: haleOrigin, yaw: haleYaw },
      // Low on the water off her lee bow; she surges past as the camera drifts aft and rises a little.
      cam: [V(34, 2.5, 50), V(48, 4, 18), V(62, 6, -16)],
      target: haleOrigin,
      targetOffset: V(0, 14, 0),
      lookDamp: 2.5,
      fov: [38, 34],
      handheld: 0.9,
      roll: [0.05, -0.03],
      lines: [{ at: 1.4, speaker: 'Admiral Edric Hale', line: 'Every island in the Reach. Every coin buried in its sand.', dur: 5 }],
      tick: (t) => { if ((t > 0.6 && t < 0.64) || (t > 4.4 && t < 4.44)) strike(); },
    },
    {
      name: 'hale',
      duration: 6.5,
      enter: storm,
      frame: { origin: haleOrigin, rotation: () => H().model.root.quaternion },
      // On the poop deck, a slow push towards the admiral's face, the rigging and the storm behind him.
      cam: () => [V(xH + 4.6, dH() + 1.05, zH + 2.6), V(xH + 2.6, dH() + 1.25, zH + 1.2)],
      target: haleFace,
      lookDamp: 4,
      fov: [30, 24],
      focus: 'target',
      handheld: 0.55,
      roll: -0.02,
      lines: [
        { at: 0.3, speaker: 'Admiral Edric Hale', line: 'They belong to the King. And somewhere out there lies the Drowned Crown.', dur: 3.2 },
        { at: 3.6, speaker: 'Admiral Edric Hale', line: 'Find it. Then hang every pirate in the Reach.', dur: 2.6 },
      ],
      fadeOut: 0.6,
      tick: (t) => { if ((t > 0.5 && t < 0.54) || (t > 3.4 && t < 3.44)) strike(); },
    },
    {
      name: 'title',
      duration: 5.5,
      fadeIn: true,
      enter: storm,
      frame: { origin: haleOrigin, yaw: haleYaw },
      // Far astern and low: the Armada's flagship sails away into the rain under the title.
      cam: [V(-30, 3, -150), V(-24, 5, -128)],
      target: haleOrigin,
      targetOffset: V(0, 18, 0),
      lookDamp: 3,
      fov: 32,
      handheld: 0.6,
      caption: { title: 'The Drowned Crown', sub: 'A tale of the Gilded Reach', at: 0.7, until: 4.8 },
      fadeOut: 0.8,
      tick: (t) => { if (t > 2.2 && t < 2.24) strike(); },
    },
    {
      name: 'reach',
      duration: 8.5,
      fadeIn: true,
      enter: dawn,
      // Sunrise: a long crane over Gull's Rest towards the sun, Ashfall's cone on the horizon.
      cam: orbit(sunrise, -2.2, -1.55, 520, 330, 190, 75, 6),
      look: [V(sunrise.x + 260, 10, sunrise.z - 60), V(sunrise.x + 160, 18, sunrise.z - 30)],
      ease: 'gentle',
      fov: [42, 46],
      caption: { title: 'The Gilded Reach', sub: 'Eight islands. A thousand buried fortunes.', at: 0.8, until: 4.2 },
      lines: [{ at: 4.6, speaker: 'Quartermaster Rook', line: 'The old pirate kings buried their gold across the Reach. The greatest hoard of all was never found.', dur: 3.9 }],
    },
    {
      name: 'sloop',
      duration: 7.5,
      enter: dawn,
      frame: shipFrame(sloop),
      // Low over the water, backlit, pushing in on the little sloop riding at anchor.
      cam: [V(-46, 2.2, 70), V(-26, 3.2, 38), V(-14, 4.2, 20)],
      target: onShip(sloop, V(0, 5, 0)),
      lookDamp: 3,
      fov: [34, 40],
      handheld: 0.25,
      lines: lines[0] ? [{ at: 1.2, speaker: lines[0][0], line: lines[0][1], dur: 5.6 }] : [],
    },
    {
      name: 'crew',
      duration: 5,
      enter: dawn,
      frame: shipFrame(sloop),
      // Just off the port rail: Rook close in the foreground, Mags beyond him, the mast to one side.
      cam: [V(4.6, dS + 1.5, -4.2), V(3.9, dS + 1.6, -3.3)],
      target: onShip(sloop, V(-0.2, dS + 1.45, 0.2)),
      lookDamp: 3,
      fov: [38, 33],
      focus: 'target',
      handheld: 0.3,
      lines: lines[1] ? [{ at: 0.3, speaker: lines[1][0], line: lines[1][1], dur: 4.6 }] : [],
    },
    {
      name: 'handover',
      duration: 4.5,
      enter: dawn,
      frame: shipFrame(sloop),
      // Over the captain's shoulder at the helm, then up and back into the sailing camera's place behind the ship.
      cam: [V(-0.7, dS + 2, -sL * 0.5 - 1.2), V(-1, dS + 4.5, -15), V(0, 15.5, -38)],
      look: [V(0.1, dS + 1.5, 0), V(0, 5, 4), V(0, 6.6, 0)],
      ease: 'gentle',
      fov: [40, 60],
      handheld: 0.2,
    },
  ];
  return { shots, skippable: true, setup, teardown, blendOut: 2 };
}

const _face = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1.65, 0);
