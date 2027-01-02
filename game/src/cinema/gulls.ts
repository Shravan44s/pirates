/**
 * A small flock of gulls for the cutscenes: each bird wheels round a point on a slow banked circle, flaps a few beats
 * and glides. Three instanced meshes (bodies and the two wings) posed on the CPU, so a flock costs three draw calls.
 *
 *   const flock = gulls(w.engine, { center: () => ship.position, count: 9, radius: [14, 40], height: [12, 30] });
 *   ...
 *   flock.dispose();
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import { Rng } from '../core/math';

export interface GullOptions {
  /** What they circle (world); a function follows something moving (a ship). */
  center: THREE.Vector3 | (() => THREE.Vector3);
  count?: number;
  /** Circle radius range (m). */
  radius?: [number, number];
  /** Height range above the centre (m). */
  height?: [number, number];
  seed?: number;
}

export interface Flock {
  readonly group: THREE.Group;
  dispose(): void;
}

const WING_GREY = new THREE.Color(0.8, 0.82, 0.85), TIP = new THREE.Color(0.12, 0.12, 0.13), BODY = new THREE.Color(0.93, 0.93, 0.92);

/** One wing along +x (span 0.8 m), a light grey inner wing and a black tip; the right wing mirrors it. */
function wingGeometry(side: 1 | -1) {
  const p = [[0, 0.03, 0.09], [0, 0.03, -0.13], [0.34 * side, 0.05, 0.11], [0.34 * side, 0.05, -0.1], [0.8 * side, 0.02, -0.07]];
  const idx = [0, 1, 3, 0, 3, 2, 2, 3, 4];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3));
  const cols = [WING_GREY, WING_GREY, WING_GREY, WING_GREY, TIP].flatMap((c) => [c.r, c.g, c.b]);
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(side > 0 ? idx : idx.map((_, i) => idx[i - (i % 3) + 2 - (i % 3)]));
  g.computeVertexNormals();
  return g;
}

function bodyGeometry() {
  const g = new THREE.SphereGeometry(1, 8, 6);
  g.scale(0.075, 0.065, 0.27);
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [BODY.r, BODY.g, BODY.b]).flat(), 3));
  return g;
}

interface Bird { r: number; h: number; w: number; a: number; bob: number; flap: number; glide: number; beat: number; size: number }

/** One material for every flock, never disposed: its shaders compile once (see warmGulls) and stay compiled. */
let shared: THREE.MeshStandardNodeMaterial | null = null;
const material = () => (shared ??= new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }));

/** Draws a flock far under the sea for a few frames and removes it: the gull shaders are ready before any scene. */
export function warmGulls(engine: Engine, frames = 3) {
  const f = gulls(engine, { center: new THREE.Vector3(0, -2000, 0), count: 1 });
  let k = frames;
  // Removed after the frame (not while the engine walks its list of systems).
  const tick = { update: () => { if (--k === 0) queueMicrotask(() => { engine.remove(tick); f.dispose(); }); } };
  engine.add(tick);
}

export function gulls(engine: Engine, o: GullOptions): Flock {
  const n = o.count ?? 8;
  const rng = new Rng(o.seed ?? 7);
  const mat = material();
  const mk = (g: THREE.BufferGeometry) => {
    const m = new THREE.InstancedMesh(g, mat, n);
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return m;
  };
  const body = mk(bodyGeometry()), left = mk(wingGeometry(1)), right = mk(wingGeometry(-1));
  const group = new THREE.Group();
  group.name = 'gulls';
  group.add(body, left, right);
  engine.scene.add(group);
  const [r0, r1] = o.radius ?? [12, 36], [h0, h1] = o.height ?? [10, 28];
  const birds: Bird[] = Array.from({ length: n }, () => ({
    r: rng.range(r0, r1), h: rng.range(h0, h1), w: (rng.chance(0.5) ? 1 : -1) * rng.range(0.22, 0.42), a: rng.range(0, Math.PI * 2),
    bob: rng.range(0, 6), flap: rng.range(0, 2), glide: 0, beat: rng.range(2.4, 3.2), size: rng.range(0.85, 1.1),
  }));
  const c = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
  const s = new THREE.Vector3(), m = new THREE.Matrix4(), wq = new THREE.Quaternion(), wm = new THREE.Matrix4(), z = new THREE.Vector3(0, 0, 1);
  let t = 0;
  const tick = {
    update: (dt: number) => {
      t += dt;
      c.copy(typeof o.center === 'function' ? o.center() : o.center);
      birds.forEach((b, i) => {
        b.a += (b.w * dt * 20) / b.r;
        // Flap a few beats, then glide with the wings held in a shallow V.
        if (b.flap > 0) { b.flap -= dt; if (b.flap <= 0) b.glide = rng.range(1.2, 3.5); } else if ((b.glide -= dt) <= 0) b.flap = rng.range(0.8, 2);
        const wing = b.flap > 0 ? Math.sin(t * b.beat * Math.PI * 2 + i) * 0.62 + 0.12 : 0.16 + Math.sin(t * 1.7 + i) * 0.04;
        p.set(c.x + Math.cos(b.a) * b.r, c.y + b.h + Math.sin(t * 0.5 + b.bob) * 1.4, c.z + Math.sin(b.a) * b.r);
        // Heading along the circle, banked into the turn.
        const yaw = Math.atan2(-Math.sin(b.a) * Math.sign(b.w), Math.cos(b.a) * Math.sign(b.w));
        e.set(Math.cos(t * 0.5 + b.bob) * 0.08, yaw, Math.sign(b.w) * 0.32);
        q.setFromEuler(e);
        s.setScalar(b.size);
        m.compose(p, q, s);
        body.setMatrixAt(i, m);
        left.setMatrixAt(i, wm.multiplyMatrices(m, wm.makeRotationFromQuaternion(wq.setFromAxisAngle(z, wing))));
        right.setMatrixAt(i, wm.multiplyMatrices(m, wm.makeRotationFromQuaternion(wq.setFromAxisAngle(z, -wing))));
      });
      body.instanceMatrix.needsUpdate = left.instanceMatrix.needsUpdate = right.instanceMatrix.needsUpdate = true;
    },
  };
  tick.update(0);
  engine.add(tick);
  return {
    group,
    dispose: () => {
      engine.remove(tick);
      group.removeFromParent();
      for (const mesh of [body, left, right]) { mesh.geometry.dispose(); mesh.dispose(); }
    },
  };
}
