/**
 * Character lineup: every variant side by side on sand in warm late-afternoon light, slowly turning.
 *   ?anim=<clip>     play a clip on everyone (default idle; walk/jog/sprint move them on the spot at the gait speed)
 *   ?v=<variant>     only that variant (several seeds)      ?n=<count> how many per variant (default 1)
 *   ?spin=0          stop the turntable                     ?close=1 camera on the faces
 *   ?gear=<slot>     show a gear slot on everyone (swordHand, pistolHand, shovelHand, lanternHand, bombHand)
 *   ?upper=<clip>    hold an upper-body clip (pistolAim, swordIdle, carry)
 *   ?figures=1       background figures instead: helmsman, sailors at the rail, a night watchman, townsfolk talking
 */
import type { Engine } from '@game/core/engine';
import { Environment } from '@game/render/environment';
import { loadCharacterAssets } from '@game/land/assets';
import { Character } from '@game/land/character';
import { CLIPS, GAITS, type ClipName } from '@game/land/clips';
import { dress, template, VARIANTS, type Variant } from '@game/land/variants';
import type { GearSlotName } from '@game/land/gear';
import { sandGround } from '@game/land/dev/benchGround';
import { createCrewFigure, type CrewPose } from '@game/land/crew';

export default async function pirate(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('t') ?? 16.3));
  engine.scene.add(sandGround(60));
  const assets = await loadCharacterAssets();
  if (params.get('figures') === '1') {
    const list: [Variant, CrewPose, boolean][] = [['crew', 'helm', false], ['crew', 'rail', false], ['crewF', 'railCall', false], ['crew', 'lantern', true], ['townsman', 'talk', false], ['townswoman', 'foldArms', false], ['crew', 'drink', false], ['marine', 'idle', false]];
    const figs = await Promise.all(list.map(([v, p, lantern], i) => createCrewFigure(v, p, { seed: i + 11, lantern, camera: engine.camera })));
    figs.forEach((f, i) => { f.root.position.set((i - (figs.length - 1) / 2) * 1.3, 0, 0); engine.scene.add(f.root); engine.add(f); });
    engine.camera.position.set(0, 1.5, 9.5);
    engine.camera.lookAt(0, 1, 0);
    return { env, figs };
  }
  const anim = (params.get('anim') ?? 'idle') as ClipName;
  const only = params.get('v') as Variant | null;
  const per = Number(params.get('n') ?? (only ? 5 : 1));
  const list: Variant[] = only ? [only] : VARIANTS;
  const chars: Character[] = [];
  const spacing = 1.25;
  let i = 0;
  const total = list.length * per;
  for (const v of list) for (let k = 0; k < per; k++) {
    const { outfit, look } = dress(v, `${v}-${k}`);
    const c = new Character(template(assets, outfit), look);
    c.root.position.set((i - (total - 1) / 2) * spacing, 0, 0);
    c.ground = () => 0;
    engine.scene.add(c.root);
    chars.push(c);
    i++;
  }
  const gear = params.get('gear') as GearSlotName | null;
  const upper = params.get('upper') as ClipName | null;
  const gait = GAITS[anim];
  for (const c of chars) {
    if (gear) { c.setGear(gear, true); if (gear === 'swordHand') c.setGear('swordHip', false); if (gear === 'pistolHand') c.setGear('pistolHip', false); if (gear === 'shovelHand') c.setGear('shovelBack', false); }
    if (upper) c.setUpper(upper);
    if (gait) c.speed = gait.speed;
    else if (anim !== 'idle' && (CLIPS as readonly string[]).includes(anim)) c.play(anim, { fade: 0.01 });
  }
  const spin = params.get('spin') !== '0';
  const yaw = Number(params.get('yaw') ?? 0);
  const close = params.get('close') === '1';
  const width = total * spacing;
  engine.camera.fov = close ? 30 : 38;
  engine.camera.position.set(0, close ? 1.6 : 1.5, close ? 3.2 : Math.max(4.5, width * 1.05));
  engine.camera.lookAt(0, close ? 1.5 : 1.0, 0);
  engine.camera.updateProjectionMatrix();
  let time = 0;
  let posed = false;
  engine.add({
    update: (dt) => {
      time += dt;
      for (const c of chars) {
        c.root.rotation.y = yaw + (spin ? Math.sin(time * 0.35) * 0.9 : 0);
        c.cameraDistance = c.root.position.distanceTo(engine.camera.position);
        // Loop one-shots so the clip keeps playing for screenshots.
        if (!posed && !gait && anim !== 'idle' && !c.isPlaying(anim)) c.play(anim, { fade: 0.2 });
        c.update(dt);
      }
    },
  });
  /** Freeze everyone on a clip at a time (seconds) with the gear it needs: for screenshots. */
  const pose = (clip: ClipName, at: number, slot?: GearSlotName) => {
    posed = true;
    for (const c of chars) {
      for (const g of ['swordHand', 'pistolHand', 'shovelHand', 'lanternHand', 'bombHand'] as GearSlotName[]) c.setGear(g, g === slot);
      c.setGear('swordHip', slot !== 'swordHand'); c.setGear('pistolHip', slot !== 'pistolHand'); c.setGear('shovelBack', false);
      c.speed = 0;
      c.play(clip, { speed: 0, from: at, fade: 0.001 });
      for (let k = 0; k < 4; k++) c.update(0.05);
    }
  };
  return { env, chars, assets, pose, setTime: (h: number) => env.setTimeOfDay(h) };
}
