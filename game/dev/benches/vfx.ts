/**
 * Every particle effect on a wooden deck by the sea. Params:
 *   fx=<VfxKind>|fire|smoke|torch   show only that effect (repeats); default cycles through all of them
 *   tod=<hour>  weather=<state>  wind=<m/s> (default 3)  post=0  atlas=1 (show the generated textures)
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { VfxKind, Weather } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { Vfx } from '@game/render/vfx';
import { U } from '@game/render/shared';
import { texture, vec3 } from 'three/tsl';

const KINDS: VfxKind[] = ['muzzle', 'cannonSmoke', 'splash', 'bigSplash', 'spray', 'explosion', 'splinters', 'sparks', 'dirt', 'sand', 'dust', 'coins', 'hit', 'ember'];

/** Planks with a little grain, so the soft particle edges and lighting have something to sit on. */
function deckTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    const l = 70 + ((i * 37) % 30);
    g.fillStyle = `rgb(${l + 40},${l + 12},${l - 20})`;
    g.fillRect(0, i * 32, 256, 31);
    g.fillStyle = 'rgba(30,18,8,0.9)';
    g.fillRect(0, i * 32 + 31, 256, 1);
    for (let k = 0; k < 40; k++) {
      g.fillStyle = `rgba(40,25,10,${0.05 + (k % 5) * 0.02})`;
      g.fillRect((k * 53 + i * 17) % 256, i * 32 + ((k * 7) % 30), 30 + (k % 40), 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
}

export default async function vfxBench(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('tod') ?? 15.5));
  env.setWeather((params.get('weather') ?? 'clear') as Weather, 0);
  const ocean = engine.add(new Ocean(engine.scene, engine));
  // a light breeze by default so the smoke stays in frame (wind=<m/s> to change)
  const wind = Number(params.get('wind') ?? 3);
  engine.add({ update: () => { env.windSpeed = wind; U.windSpeed.value = wind; } });
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  vfx.ocean = ocean;
  const post = params.get('post') === '0' ? null : engine.add(new Post(engine));

  const deck = new THREE.Mesh(new THREE.BoxGeometry(14, 0.5, 14), new THREE.MeshStandardNodeMaterial({ map: deckTexture(), roughness: 0.8 }));
  deck.position.set(0, 1.75, 0);
  deck.receiveShadow = deck.castShadow = true;
  engine.scene.add(deck);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.1, 20), new THREE.MeshStandardNodeMaterial({ color: 0x6b4a2a, roughness: 0.75 }));
  barrel.position.set(-3, 2.55, -2);
  barrel.castShadow = barrel.receiveShadow = true;
  engine.scene.add(barrel);
  const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2.4, 16).rotateZ(Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.8 }));
  cannon.position.set(4.5, 2.4, 0);
  cannon.castShadow = true;
  engine.scene.add(cannon);

  if (params.get('atlas') === '1') {
    // debug view of the generated particle textures: smoke density (left) and glow (right)
    const show = (tex: THREE.Texture, x: number, alpha: boolean) => {
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = alpha ? vec3(texture(tex).a) : texture(tex).rgb;
      const p = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), m);
      p.position.set(x, 6, 0);
      p.lookAt(-9, 6.5, 13);
      engine.scene.add(p);
    };
    show(vfx.smoke.atlas, -3.5, true);
    show(vfx.glow.atlas, 3.5, false);
  }
  const only = params.get('fx');
  const deckTop = new THREE.Vector3(0, 2.0, 0);
  const seaPos = new THREE.Vector3(0, 0, 14);
  const muzzle = new THREE.Vector3(5.8, 2.4, 0);
  const dirX = new THREE.Vector3(1, 0.05, 0);
  let handle: { stop(): void } | null = null;
  const fire = (k: string) => {
    handle?.stop();
    handle = null;
    if (k === 'fire' || k === 'smoke' || k === 'torch') { handle = vfx.attach(k, barrel, new THREE.Vector3(0, 0.6, 0), k === 'torch' ? 1 : 0.8); return; }
    const kind = k as VfxKind;
    if (kind === 'muzzle') { vfx.emit('muzzle', muzzle, { dir: dirX, scale: 1 }); vfx.shake(0.3); return; }
    if (kind === 'cannonSmoke') { vfx.emit('cannonSmoke', muzzle, { dir: dirX }); return; }
    if (kind === 'splash' || kind === 'bigSplash') { seaPos.y = ocean.heightAt(seaPos.x, seaPos.z); vfx.emit(kind, seaPos); return; }
    if (kind === 'spray') { vfx.emit('spray', new THREE.Vector3(0, 1, 8), { velocity: new THREE.Vector3(0, 2, 6) }); return; }
    if (kind === 'explosion') { vfx.emit('explosion', new THREE.Vector3(2, 2.2, 4), { scale: 1 }); return; }
    vfx.emit(kind, deckTop, { dir: new THREE.Vector3(0.3, 1, 0.2) });
  };

  const list: string[] = only ? [only] : [...KINDS, 'fire', 'torch', 'smoke'];
  let i = 0, t = 0;
  const period = only ? (only === 'cannonSmoke' || only === 'explosion' ? 6 : 2.5) : 3;
  fire(list[0]);
  engine.add({
    update: (dt) => {
      t += dt;
      if (t > period) {
        t = 0;
        i = (i + 1) % list.length;
        if (!(only && (only === 'fire' || only === 'smoke' || only === 'torch'))) fire(list[i]);
      }
    },
  });
  const camPos = new THREE.Vector3(-5.5, 5, 9);
  engine.camera.position.copy(camPos);
  engine.camera.lookAt(1.5, 3, 1.5);
  return { env, ocean, vfx, post, fire };
}
