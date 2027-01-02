/**
 * The opening cinematic (about 57 s; Esc, Space, Enter or a tap skips it), played on "Set sail" for a new game.
 *   storm      a night squall: the Armada flagship runs down a pirate brigantine, lightning overhead
 *   chase      the Kestrel, the captain's ship, flees with the flagship looming out of the rain behind her
 *   hale       Admiral Hale on his quarterdeck: the Reach belongs to the King... "Run out the guns!"
 *   broadside  low along the flagship's hull as her guns ripple from bow to stern
 *   hits       the two ships abreast: shot smashes into the Kestrel, fire, her mainmast goes by the board
 *   deck       on the Kestrel's quarterdeck, the captain at the wheel, Rook shouting to abandon ship
 *   wreck      she goes down burning as the flagship sails on; lightning, a white flash...
 *   title      ...and the title over the wreck: The Drowned Crown
 *   reach      a slow dissolve to sunrise over the Gilded Reach: gulls, Gull's Rest, Ashfall on the horizon
 *   sloop      the survivors' sloop at anchor in the bay
 *   crew       Rook and Mags on deck (the 'marooned' lines)
 *   handover   over the captain's shoulder at the wheel and up into the sailing camera
 * Everything on screen is the real world: islands, sea, weather, ships staged without AI firing real broadsides, and
 * dressed crew figures that act their lines. Setup stages it all and renders every view once behind the black opening,
 * so no shot compiles shaders or streams islands while it is on screen.
 */
import * as THREE from 'three/webgpu';
import { STORY } from '../game/operations';
import type { Ship } from '../sea/ship';
import type { Action } from '../core/input';
import type { CrewPose } from '../land/crew';
import type { Variant } from '../land/variants';
import { hud } from '../ui-bridge/store';
import { orbit } from './path';
import type { Sequence, Shot } from './director';
import { gulls, type Flock } from './gulls';
import {
  deckAt, deckFigure, flatFrame, helmZ, keepStation, onShip, resetLightning, saveSky, setSky, shipFrame, shipPoint, stageShip,
  strikeToward, warmVfx, warmView, type Actor, type CinemaWorld,
} from './world';

export interface IntroOptions {
  /** The player's ship, at anchor off Gull's Rest. */
  ship: Ship;
  /** The captain's look seed (the same the land player uses). */
  captainSeed?: string | number;
  /** First hint once control is handed over. */
  hint?: { text: string; actions?: Action[] };
  /** Put the clock and weather back afterwards (default true). False keeps the clear sunrise the film ends on. */
  restoreSky?: boolean;
}

/** Where the storm happens: open water west of Gull's Rest, out of sight of every island in the squall. */
const STORM_AT = new THREE.Vector3(-500, 0, -900);
/** The Kestrel's station off the flagship's port bow (flagship frame: +x port, +z ahead). */
const KESTREL_AT = new THREE.Vector3(75, 0, 18);
/** Sunrise: the hour of the dawn shots. */
export const DAWN = 6.35;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const maroonedLines = () => STORY.find((o) => o.id === 'marooned')?.intro ?? [];

export function introSequence(w: CinemaWorld, o: IntroOptions): Sequence {
  const { env, naval, islands, engine, audio, vfx } = w;
  const restore = saveSky(env);
  const sloop = o.ship;
  const lines = maroonedLines();
  const gullsRest = islands.list.find((i) => i.id === 'gulls-rest') ?? islands.list[0];

  let cancelled = false;
  let hale: Ship | null = null, kestrel: Ship | null = null;
  let stopStation: (() => void) | null = null;
  let flock: Flock | null = null;
  const actors: Actor[] = [];
  const cast: Partial<Record<'hale' | 'captain' | 'rook' | 'mags' | 'hand', Actor>> = {};
  const extras: Actor[] = [];

  const H = () => hale!, K = () => kestrel!;
  const haleOrigin = () => H().model.root.position;
  const kestrelOrigin = () => K().model.root.position;
  const storm = () => setSky(env, 17.9, 'storm');
  const dawn = () => setSky(env, DAWN, 'clear');
  const music = (m: Parameters<NonNullable<typeof audio>['music']>[0]) => audio?.music(m);
  const sound = (name: string, volume = 1, pos?: THREE.Vector3) => audio?.play(name, { volume, pos });

  // Hale stands at the starboard rail of his quarterdeck, turned inboard towards the prey on his port side.
  const zH = -9.5, xH = -4.2;
  const sHelm = helmZ(sloop), dS = deckAt(sloop, 0);
  const haleFace = () => cast.hale!.fig.root.getWorldPosition(_face).add(_up);
  const rookFace = () => cast.rook!.fig.root.getWorldPosition(_face2).add(_up);
  /** A point far beyond `p` as seen from the camera: where a lightning bolt reads behind it. */
  const beyond = (p: THREE.Vector3) => _far.copy(p).sub(engine.camera.position).setY(0).multiplyScalar(30).add(p);
  const strike = (at: () => THREE.Vector3, offset = 0) => strikeToward(w, beyond(at()), offset);

  /** Puts an actor on a ship's deck (ship space), facing `yaw`, in a pose. */
  const place = (a: Actor | undefined, s: Ship, x: number, z: number, yaw: number, pose?: CrewPose) => {
    if (!a) return;
    s.model.root.add(a.fig.root);
    a.fig.root.position.set(x, deckAt(s, z), z);
    a.fig.root.rotation.y = yaw;
    if (pose) a.pose(pose);
  };
  // The captain, Rook and Mags fight the Kestrel, then wake on the sloop: the same figures move between the ships.
  const onKestrel = () => {
    const k = K(), hz = helmZ(k);
    place(cast.captain, k, 0, hz - 0.55, 0, 'helm');
    // Rook and Mags at the foot of the quarterdeck, turned aft towards the wheel.
    place(cast.rook, k, 1.5, hz + 2.6, Math.PI + 0.45, 'idle');
    place(cast.mags, k, -1.9, hz + 4.2, Math.PI - 0.38, 'fix');
    place(cast.hand, k, 1.5, 6.5, Math.PI / 2, 'railCall');
  };
  const onSloop = () => {
    place(cast.rook, sloop, 1.7, -1, Math.PI / 2, 'rail');
    place(cast.mags, sloop, -1.2, 0.6, Math.PI - 0.35, 'foldArms');
    place(cast.captain, sloop, 0, sHelm - 0.55, 0, 'helm');
    cast.rook?.look(null);
    cast.hand?.fig.root.removeFromParent();
  };

  const setup = async () => {
    storm();
    // Both ships run with the wind on the quarter so every sail draws; the Kestrel keeps station off the flagship's bow.
    const heading = Math.atan2(env.windDir.x, env.windDir.y) - 0.7;
    hale = stageShip(w, 'manowar', 'navy', STORM_AT, heading, 3, 7, 5);
    hale.name = 'Iron Sovereign';
    const kAt = STORM_AT.clone().add(KESTREL_AT.clone().applyAxisAngle(_yAxis, heading));
    kestrel = stageShip(w, 'brigantine', 'pirate', kAt, heading, 3, 7, 3);
    kestrel.name = 'Kestrel';
    // She takes a beating for the camera but stays afloat until the script sinks her.
    kestrel.damageTakenMul = 0.1;
    stopStation = keepStation(w, kestrel, hale, KESTREL_AT);
    islands.warm(STORM_AT.x, STORM_AT.z);
    flock = gulls(engine, { center: () => _gc.copy(sloop.model.root.position), count: 11, radius: [9, 34], height: [9, 24], seed: 3 });

    const figure = (ship: Ship, variant: Variant, pose: CrewPose, x: number, z: number, yaw: number, seed: string | number) =>
      deckFigure(w, ship, variant, pose, V(x, deckAt(ship, z), z), yaw, seed);
    const all = await Promise.all([
      figure(hale, 'officer', 'foldArms', xH, zH, Math.PI / 2 - 0.35, 'admiral-hale'),
      figure(hale, 'marine', 'rail', 3.8, 4, Math.PI / 2, 'intro-marine-1'),
      figure(hale, 'marine', 'railCall', -3.6, -6, -Math.PI / 2, 'intro-marine-2'),
      figure(hale, 'marine', 'idle', 2.6, -12, Math.PI / 2, 'intro-marine-3'),
      figure(kestrel, 'captain', 'helm', 0, 0, 0, o.captainSeed ?? 'captain'),
      figure(kestrel, 'crew', 'railCall', 0, 0, 0, 'rook'),
      figure(kestrel, 'crewF', 'fix', 0, 0, 0, 'mags'),
      figure(kestrel, 'crew', 'railCall', 0, 0, 0, 'kestrel-hand'),
    ]);
    if (cancelled) { for (const a of all) a.dispose(); return; }
    actors.push(...all);
    [cast.hale, , , , cast.captain, cast.rook, cast.mags, cast.hand] = all;
    // Everyone who stays behind with the storm: the flagship's people and the Kestrel's hand.
    extras.push(all[0], all[1], all[2], all[3], all[7]);
    cast.hale!.look(() => _kl.copy(kestrelOrigin()).setY(6));
    onKestrel();

    // Warm-up behind the black screen: every view of the film once, dawn first, then the storm it opens on.
    const kHelm = () => helmZ(K());
    const steps: (() => unknown)[] = [
      () => { dawn(); onSloop(); flock!.group.visible = true; },
      () => warmView(w, reachCam()[0], V(gullsRest.center.x + 260, 10, gullsRest.center.z - 60), 42),
      () => warmView(w, shipPoint(sloop, V(-26, 3.2, 38)), onShip(sloop, V(0, 5, 0))(), 36),
      () => warmView(w, shipPoint(sloop, V(4.2, dS + 1.55, -3.8)), onShip(sloop, V(-0.2, dS + 1.45, 0.2))(), 36),
      () => { storm(); onKestrel(); flock!.group.visible = false; },
      () => warmView(w, shipPoint(H(), V(-40, 15, -70)), shipPoint(H(), V(14, 12, 6)), 40),
      () => { warmVfx(w, STORM_AT); strikeToward(w, null); },
      () => warmView(w, shipPoint(K(), V(22, 3, 42)), shipPoint(K(), V(-30, 8, -14)), 40),
      () => warmView(w, shipPoint(H(), V(40, 4, 112)), shipPoint(H(), V(36, 8, 12)), 38),
      () => warmView(w, shipPoint(H(), V(xH + 4.4, deckAt(H(), zH) + 1.05, zH + 2.4)), haleFace(), 30),
      () => warmView(w, shipPoint(K(), V(0.8, deckAt(K(), kHelm()) + 1.74, kHelm() - 2.2)), rookFace(), 40),
    ];
    for (const step of steps) {
      if (cancelled) return;
      await step();
    }
  };

  const teardown = (skipped: boolean) => {
    cancelled = true;
    stopStation?.();
    for (const a of actors) a.dispose();
    actors.length = 0;
    flock?.dispose();
    flock = null;
    if (hale) naval.remove(hale);
    if (kestrel) naval.remove(kestrel);
    hale = kestrel = null;
    resetLightning(env);
    if (o.restoreSky !== false) restore();
    // The film ends on a clear sunrise; a skip may have left the storm up (the fade to black hides the change).
    else if (skipped || env.weather !== 'clear') dawn();
    if (o.hint) {
      const h = o.hint;
      hud.set({ hint: h });
      setTimeout(() => { if (hud.get().hint === h) hud.set({ hint: null }); }, 12000);
    }
  };

  const sunrise = V(gullsRest.center.x, 0, gullsRest.center.z);
  const reachCam = () => orbit(sunrise, -2.2, -1.55, 520, 330, 190, 75, 6);

  /** Fires the flagship's port broadside at the Kestrel (the real guns: flashes, smoke, shot, splinters). */
  const broadside = () => {
    const h = H(), k = K();
    h.reload.left = 0;
    const d = Math.hypot(k.position.x - h.position.x, k.position.z - h.position.z);
    naval.gunnery.fireBroadside(h, 'left', naval.gunnery.elevationFor(d, 1.5) ?? 0.03, 0, k, 1);
  };
  /** A shot striking the Kestrel on cue (ship space), in case the real ones fly wide of the lens. */
  const smash = (x: number, y: number, z: number, zone: 'hull' | 'rig' = 'hull') => {
    const k = K();
    const local = V(x, y, z);
    k.hit(local, k.worldPoint(local, new THREE.Vector3()), 'round', 14, zone, H());
  };

  const shots: Shot[] = [
    {
      name: 'storm',
      duration: 5.5,
      fadeIn: true,
      enter: () => music('tension'),
      frame: shipFrame(H),
      // From high off the flagship's starboard quarter, craning down along her side: the Kestrel flees off her bow.
      cam: () => [V(-40, 15, -70), V(-50, 9, -46), V(-60, 6, -24)],
      look: () => [V(14, 12, 6), V(9, 12, 4), V(5, 13, 2)],
      lookDamp: 2.5,
      fov: [40, 38],
      handheld: 0.7,
      roll: [0.04, -0.02],
      lines: [{ at: 1, speaker: 'Admiral Edric Hale', line: 'Every island in the Reach. Every coin buried in its sand.', dur: 4.2, onShow: () => cast.hale?.say('Every island in the Reach. Every coin buried in its sand.') }],
      tick: (t) => {
        if (t > 0.5 && t < 0.54) strike(kestrelOrigin, 0.12);
        if (t > 3.9 && t < 3.94) strike(haleOrigin, -0.2);
      },
    },
    {
      name: 'chase',
      duration: 4.2,
      frame: shipFrame(K),
      // Low off the Kestrel's port bow, looking back: she surges at the lens, the flagship looming through the rain.
      cam: () => [V(24, 2.6, 46), V(19, 3.4, 34)],
      look: () => [V(-30, 8, -14), V(-26, 8, -10)],
      lookDamp: 3,
      fov: [40, 38],
      handheld: 0.85,
      roll: [-0.05, -0.02],
      lines: [{ at: 0.4, speaker: 'Quartermaster Rook', line: "The Armada flagship! She's run us down, Captain!", dur: 3.2, onShow: () => cast.rook?.say("The Armada flagship! She's run us down, Captain!", 'shout') }],
      tick: (t) => { if (t > 2.6 && t < 2.64) strike(haleOrigin, 0.1); },
    },
    {
      name: 'hale',
      duration: 4.8,
      frame: { origin: haleOrigin, rotation: () => H().model.root.quaternion },
      // On the quarterdeck, a slow push towards the admiral's face, the rigging and the storm behind him.
      cam: () => { const d = deckAt(H(), zH); return [V(xH + 4.4, d + 1.05, zH + 2.4), V(xH + 2.7, d + 1.2, zH + 1.3)]; },
      target: haleFace,
      lookDamp: 4,
      fov: [30, 24],
      focus: 'target',
      handheld: 0.5,
      roll: -0.02,
      lines: [
        { at: 0.3, speaker: 'Admiral Edric Hale', line: 'They belong to the King. And somewhere out there lies the Drowned Crown.', dur: 2.9, onShow: () => cast.hale?.say('They belong to the King. And somewhere out there lies the Drowned Crown.') },
        {
          at: 3.3, speaker: 'Admiral Edric Hale', line: 'Run out the guns!', dur: 1.5,
          onShow: () => { cast.hale?.pose('railCall'); cast.hale?.say('Run out the guns!', 'shout'); sound('drum_alert', 0.8); },
        },
      ],
      tick: (t) => { if (t > 0.45 && t < 0.49) strike(haleFace, 0.25); },
    },
    {
      name: 'broadside',
      duration: 3.3,
      enter: () => music('battle'),
      frame: shipFrame(H),
      // Low on the water ahead of her port bow, looking aft along three decks of guns as they fire in a ripple.
      cam: () => [V(10, 2.6, 40), V(11, 3.2, 30)],
      look: () => [V(2, 5, -10), V(2, 5.5, -16)],
      lookDamp: 3,
      fov: [46, 42],
      handheld: 0.6,
      roll: [0.03, 0.05],
      lines: [{ at: 0.05, speaker: 'Admiral Edric Hale', line: 'Fire!', dur: 1, onShow: () => cast.hale?.say('Fire!', 'shout') }],
      tick: (t) => { if (t > 0.3 && t < 0.34) broadside(); },
    },
    {
      name: 'hits',
      duration: 4.8,
      frame: shipFrame(H),
      // Wide and low, ahead of the two ships and between them: shot flies across the gap and smashes into the Kestrel.
      cam: () => [V(40, 4, 112), V(38, 5, 100)],
      look: () => [V(36, 8, 12), V(36, 8, 14)],
      lookDamp: 2,
      fov: [38, 36],
      handheld: 0.5,
      lines: [{ at: 1.1, speaker: 'Bosun Mags', line: "We're holed below the waterline!", dur: 2.4, onShow: () => cast.mags?.say("We're holed below the waterline!", 'shout') }],
      tick: (t) => {
        if (t > 0.6 && t < 0.64) broadside();
        if (t > 1 && t < 1.04) smash(-3, 2.2, -5);
        if (t > 1.5 && t < 1.54) { smash(-3.2, 2.8, 3); K().ignite(V(0.5, deckAt(K(), -7) + 0.3, -7)); }
        // The rigging goes: her mainmast falls while the fire takes hold.
        if (t > 2.2 && t < 2.24) { K().sails = 0.25; smash(0, 12, -2.6, 'rig'); }
        if (t > 3.7 && t < 3.74) strike(haleOrigin, -0.15);
      },
    },
    {
      name: 'deck',
      duration: 3.6,
      frame: { origin: kestrelOrigin, rotation: () => K().model.root.quaternion },
      // Over the captain's shoulder at the wheel: Rook turns and bellows the order, the deck burning round them.
      cam: () => { const hz = helmZ(K()), d = deckAt(K(), hz); return [V(0.8, d + 1.74, hz - 2.2), V(0.68, d + 1.7, hz - 1.8)]; },
      target: rookFace,
      lookDamp: 5,
      fov: [40, 36],
      focus: 'target',
      handheld: 0.9,
      roll: [0.05, -0.04],
      enter: () => { cast.rook?.pose('talk'); cast.rook?.look(() => cast.captain!.fig.root.getWorldPosition(_face3).add(_up)); },
      lines: [
        { at: 0.2, speaker: 'Quartermaster Rook', line: "She's breaking up! Abandon ship!", dur: 2, onShow: () => cast.rook?.say("She's breaking up! Abandon ship!", 'shout') },
        { at: 2.2, speaker: 'Bosun Mags', line: 'To the sloop, Captain! Now!', dur: 1.4, onShow: () => { cast.mags?.pose('talk'); cast.mags?.say('To the sloop, Captain! Now!', 'shout'); } },
      ],
      tick: (t) => {
        const k = K();
        if (t > 0.8 && t < 0.84) { vfx.emit('splinters', k.worldPoint(V(-1.2, deckAt(k, -3) + 1, -3), new THREE.Vector3()), { scale: 1.3 }); sound('wood_crack', 0.9); }
        if (t > 1.7 && t < 1.74) { vfx.emit('explosion', k.worldPoint(V(0.8, deckAt(k, 5) + 0.6, 5), new THREE.Vector3()), { scale: 0.7 }); sound('explosion', 0.7); vfx.shake?.(0.35); }
      },
    },
    {
      name: 'wreck',
      duration: 3.8,
      frame: flatFrame(K),
      // Low on the water off her port bow: she goes down burning while the flagship sails past through the smoke.
      cam: () => [V(34, 2.2, 32), V(30, 2.6, 24)],
      look: () => [V(-22, 6, -6), V(-24, 5, -8)],
      lookDamp: 2.5,
      fov: [40, 38],
      handheld: 0.55,
      enter: () => {
        const k = K();
        stopStation?.();
        stopStation = null;
        // Both masts go and she starts to sink (explosion, fires, the big splash).
        k.sails = 0.05;
        k.hull = 0;
      },
      lines: [{ at: 0.5, speaker: 'Admiral Edric Hale', line: 'Leave them to the sharks. Find me that Crown.', dur: 2.8, onShow: () => cast.hale?.say('Leave them to the sharks. Find me that Crown.') }],
      flash: [{ at: 3.62, amount: 0.9 }],
      tick: (t) => { if (t > 3.55 && t < 3.59) strike(kestrelOrigin, 0.05); },
    },
    {
      name: 'title',
      duration: 5,
      enter: () => music('title'),
      frame: flatFrame(K),
      // A flash cut to the wreck burning in the foreground, the flagship sailing away into the rain under the title.
      cam: () => [V(30, 2, -26), V(27, 2.4, -20)],
      target: haleOrigin,
      targetOffset: V(0, 16, 0),
      lookDamp: 2.5,
      fov: 34,
      handheld: 0.5,
      flash: [{ at: 0, amount: 0.85 }],
      caption: { title: 'The Drowned Crown', sub: 'A tale of the Gilded Reach', at: 0.5, until: 4.6 },
      tick: (t) => { if (t > 2.7 && t < 2.74) strike(haleOrigin, 0.2); },
    },
    {
      name: 'reach',
      duration: 7.3,
      // The long dissolve from the storm to sunrise hides the change of sky.
      dissolve: 2,
      enter: () => {
        dawn();
        onSloop();
        // The battle is over, far away: the ships (and the smoke) leave the world with the storm.
        stopStation?.();
        stopStation = null;
        for (const a of extras) { a.dispose(); actors.splice(actors.indexOf(a), 1); }
        extras.length = 0;
        if (hale) naval.remove(hale);
        if (kestrel) naval.remove(kestrel);
        hale = kestrel = null;
        if (flock) flock.group.visible = true;
        music('calm');
      },
      // Sunrise: a long crane over Gull's Rest towards the sun, Ashfall's cone on the horizon.
      cam: reachCam(),
      look: [V(sunrise.x + 260, 10, sunrise.z - 60), V(sunrise.x + 160, 18, sunrise.z - 30)],
      ease: 'gentle',
      fov: [42, 46],
      caption: { title: 'The Gilded Reach', sub: 'Eight islands. A thousand buried fortunes.', at: 1.4, until: 4.5 },
      lines: [{ at: 4.5, speaker: 'Quartermaster Rook', line: 'The old pirate kings buried their gold across the Reach. The greatest hoard of all was never found.', dur: 3.2 }],
      tick: (t) => { if ((t > 0.6 && t < 0.64) || (t > 3.4 && t < 3.44) || (t > 6.2 && t < 6.24)) sound('gull', 0.55); },
    },
    {
      name: 'sloop',
      duration: 5.8,
      dissolve: 1,
      frame: shipFrame(sloop),
      // Low over the water, backlit, pushing in on the little sloop riding at anchor, gulls wheeling round her mast.
      cam: [V(-46, 2.2, 70), V(-26, 3.2, 38), V(-14, 4.2, 20)],
      target: onShip(sloop, V(0, 5, 0)),
      lookDamp: 3,
      fov: [34, 40],
      handheld: 0.25,
      lines: lines[0] ? [{ at: 1, speaker: lines[0][0], line: lines[0][1], dur: 4.6, onShow: () => cast.rook?.say(lines[0][1]) }] : [],
      tick: (t) => {
        if (t > 0.3 && t < 0.34) sound('ship_bell', 0.3);
        if (t > 2.6 && t < 2.64) sound('gull', 0.7);
      },
    },
    {
      name: 'crew',
      duration: 5.5,
      frame: shipFrame(sloop),
      // Just off the port rail: Rook close in the foreground, Mags beyond him turning to the captain at the wheel.
      cam: [V(4.6, dS + 1.5, -4.2), V(3.9, dS + 1.6, -3.3)],
      target: onShip(sloop, V(-0.2, dS + 1.45, 0.2)),
      lookDamp: 3,
      fov: [38, 33],
      focus: 'target',
      handheld: 0.3,
      enter: () => {
        cast.rook?.look(() => cast.mags!.fig.root.getWorldPosition(_face2).add(_up));
        cast.mags?.look(() => cast.captain!.fig.root.getWorldPosition(_face3).add(_up));
      },
      lines: lines[1] ? [{
        at: 0.3, speaker: lines[1][0], line: lines[1][1], dur: 4.6,
        onShow: () => { cast.mags?.pose('talk'); cast.mags?.say(lines[1][1]); },
      }] : [],
    },
    {
      name: 'handover',
      duration: 4.5,
      frame: shipFrame(sloop),
      enter: () => { cast.rook?.look(null); cast.mags?.look(null); cast.mags?.pose('foldArms'); },
      // Over the captain's shoulder at the helm, then up and back into the sailing camera's place behind the ship.
      cam: [V(-1.6, dS + 2.2, sHelm - 1.9), V(-1.4, dS + 4.6, -15), V(0, 15.5, -38)],
      look: [V(0.1, dS + 1.5, 1), V(0, 5, 4), V(0, 6.6, 0)],
      ease: 'gentle',
      fov: [40, 60],
      handheld: 0.2,
    },
  ];
  return { shots, skippable: true, setup, teardown, blendOut: 2 };
}

const _face = new THREE.Vector3(), _face2 = new THREE.Vector3(), _face3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1.62, 0);
const _far = new THREE.Vector3(), _gc = new THREE.Vector3(), _kl = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
