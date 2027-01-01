/**
 * Character lineup: every variant side by side on sand in warm late-afternoon light, slowly turning.
 *   ?anim=<clip>     play a clip on everyone (default idle; walk/jog/sprint move them on the spot at the gait speed)
 *   ?v=<variant>     only that variant (several seeds)      ?n=<count> how many per variant (default 1)
 *   ?spin=0          stop the turntable                     ?close=1 camera on the upper bodies, close=face on the face
 *   ?gear=<slot>     show a gear slot on everyone (swordHand, pistolHand, shovelHand, lanternHand, bombHand)
 *   ?upper=<clip>    hold an upper-body clip (pistolAim, swordIdle, carry)
 *   ?figures=1       background figures instead: helmsman, sailors at the rail, a night watchman, townsfolk talking
 *   ?post=0          no post-processing (grade, bloom, AO)     ?w=<weather> clear|cloudy|fog|rain|storm
 *   ?expr=<face>     hold an expression (angry, pain, grin, shout, dead, blink)   ?say=<seconds> talk
 *   ?walkby=1        walk them in a circle (secondary motion: sway, lean)
 *   ?island=<id>     stand them on a real island beach (with the ocean) instead of the sand plane; ?land=<index>
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Weather } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { Islands } from '@game/world/islands';
import { loadCharacterAssets } from '@game/land/assets';
import { Character } from '@game/land/character';
import { CLIPS, GAITS, type ClipName } from '@game/land/clips';
import { dress, template, VARIANTS, type Variant } from '@game/land/variants';
import type { GearSlotName } from '@game/land/gear';
import { sandGround } from '@game/land/dev/benchGround';
import { createCrewFigure, type CrewPose } from '@game/land/crew';
import type { Expression } from '@game/land/face';

export default async function pirate(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('t') ?? 16.3));
  if (params.get('w')) env.setWeather(params.get('w') as Weather, 0);
  // Where the lineup stands: the origin of the sand plane, or a landing beach of a real island.
  const origin = new THREE.Vector3(), facing = new THREE.Vector3(0, 0, 1);
  let groundAt = (_x: number, _z: number) => 0;
  let islands: Islands | null = null;
  const islandId = params.get('island');
  if (islandId) {
    const ocean = engine.add(new Ocean(engine.scene, engine));
    islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
    const sb = islands.seabed;
    if (sb && ocean.setSeabed) ocean.setSeabed(sb.texture, sb.minX, sb.minZ, sb.size);
    const info = islands.list.find((x) => x.id === islandId) ?? islands.list[0];
    const landing = info.landings[Math.min(info.landings.length - 1, Number(params.get('land') ?? 0))];
    origin.copy(landing.pos).addScaledVector(landing.inland, 7);
    facing.copy(landing.inland).negate().setY(0).normalize();
    const isl = islands;
    groundAt = (x, z) => isl.groundHeight(x, z);
    isl.warm(origin.x, origin.z);
  } else engine.scene.add(sandGround(60));
  if (params.get('post') !== '0') engine.add(new Post(engine));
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
  // Lineup frame: x along the row, z towards the camera (the sea on an island).
  const across = new THREE.Vector3(facing.z, 0, -facing.x);
  const placeAt = (out: THREE.Vector3, x: number, z: number) => {
    out.copy(origin).addScaledVector(across, x).addScaledVector(facing, z);
    out.y = groundAt(out.x, out.z);
    return out;
  };
  const baseYaw = Math.atan2(facing.x, facing.z);
  let i = 0;
  const total = list.length * per;
  for (const v of list) for (let k = 0; k < per; k++) {
    const { outfit, look } = dress(v, `${v}-${k}`);
    const c = new Character(template(assets, outfit), look);
    placeAt(c.root.position, (i - (total - 1) / 2) * spacing, 0);
    c.ground = groundAt;
    engine.scene.add(c.root);
    chars.push(c);
    i++;
  }
  const gear = params.get('gear') as GearSlotName | null;
  const upper = params.get('upper') as ClipName | null;
  const gait = GAITS[anim];
  const expr = params.get('expr') as Expression | null, say = Number(params.get('say') ?? 0);
  for (const c of chars) {
    if (expr) c.face.express(expr, 1e6);
    if (say) c.face.say(say);
    if (gear) { c.setGear(gear, true); if (gear === 'swordHand') c.setGear('swordHip', false); if (gear === 'pistolHand') c.setGear('pistolHip', false); if (gear === 'shovelHand') c.setGear('shovelBack', false); }
    if (upper) c.setUpper(upper);
    if (gait) c.speed = gait.speed;
    else if (anim !== 'idle' && (CLIPS as readonly string[]).includes(anim)) c.play(anim, { fade: 0.01 });
  }
  const spin = params.get('spin') !== '0';
  const yaw = Number(params.get('yaw') ?? 0);
  const faceCam = params.get('close') === 'face';
  const close = params.get('close') === '1' || faceCam;
  const width = total * spacing;
  engine.camera.fov = faceCam ? 22 : close ? 30 : 38;
  const eye = chars[0]?.eyeHeight ?? 1.65;
  const camDist = faceCam ? 1.05 : close ? 3.2 : Math.max(4.5, width * 1.05);
  placeAt(engine.camera.position, 0, camDist);
  engine.camera.position.y = Math.max(engine.camera.position.y, origin.y) + (faceCam ? eye - 0.01 : close ? 1.6 : 1.5);
  const look = placeAt(new THREE.Vector3(), 0, 0);
  look.y = origin.y + (faceCam ? eye - 0.06 : close ? 1.5 : 1.0);
  engine.camera.lookAt(look);
  engine.camera.updateProjectionMatrix();
  if (islands) { const isl = islands; engine.add({ update: () => isl.update(engine.camera.position) }); }
  let time = 0;
  let posed = false;
  const walkby = params.get('walkby') === '1';
  const homes = chars.map((c) => c.root.position.clone());
  const runSpeed = Number(params.get('speed') ?? 4.5), R = 2.2;
  engine.add({
    update: (dt) => {
      time += dt;
      for (const c of chars) {
        if (walkby) {
          // Round a circle: the turn and the speed show the lean and the swing of coats and hair.
          const k = chars.indexOf(c), a = (time * runSpeed) / R + k * 1.3;
          c.root.position.set(homes[k].x + Math.sin(a) * R, 0, homes[k].z + Math.cos(a) * R - R);
          c.root.position.y = groundAt(c.root.position.x, c.root.position.z);
          c.root.rotation.y = a + Math.PI / 2;
          c.speed = runSpeed;
        } else c.root.rotation.y = baseYaw + yaw + (spin ? Math.sin(time * 0.35) * 0.9 : 0);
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
