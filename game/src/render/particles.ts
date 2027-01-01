/**
 * CPU-simulated particle pools drawn as instanced camera-facing quads (one draw call per layer; works on WebGL2).
 *   'smoke' layer: alpha-blended, sorted back to front, lit by the sun and sky through a normal-mapped puff texture
 *     (volumetric look), optional heat glow (fireballs cooling into smoke), soft against geometry (depth fade).
 *   'glow' layer: additive HDR light (flash, flame, sparks, embers, glints), optionally stretched along velocity.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, cameraFar, cameraNear, cameraPosition, cameraWorldMatrix, clamp, cos, dot, exp, float, floor, instancedBufferAttribute,
  length, mix, mod, normalize, perspectiveDepthToViewZ, positionGeometry, positionView, pow, sin,
  texture, uv, vec2, vec3, vec4, viewportDepthTexture,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { U, keepGBuffer } from './shared';

export type LayerKind = 'smoke' | 'glow';

/** Everything a particle can be spawned with. Unset fields take the defaults in `spawn`. */
export interface Spawn {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life: number;
  size: number;
  /** Size at the end of life (default = size). */
  size1?: number;
  rot?: number; rotV?: number;
  r: number; g: number; b: number;
  alpha?: number;
  frame: number;
  /** Fraction of speed lost per second (air drag). */
  drag?: number;
  /** m/s^2 downwards; negative rises (hot smoke). */
  grav?: number;
  /** 0..1 how much it drifts with the wind. */
  wind?: number;
  /** Fraction of life spent fading in. */
  fadeIn?: number;
  /** Smoke: emissive heat at birth (fire glow), cooling over `heatLife` of the life. Glow: brightness multiplier. */
  heat?: number;
  heatLife?: number;
  /** Glow: stretch along velocity (seconds of motion blur). */
  stretch?: number;
  /** Bounce/settle on the water plane (y = floorY) instead of falling through. */
  floorY?: number;
}

const FIELDS = ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'age', 'life', 's0', 's1', 'rot', 'rotV', 'r', 'g', 'b', 'a', 'frame', 'drag', 'grav', 'wind', 'fadeIn', 'heat', 'heatLife', 'stretch', 'floorY'] as const;
type Field = (typeof FIELDS)[number];

const MAX_SORT = 8192;

export class ParticleLayer {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  count = 0;
  private readonly f: Record<Field, Float32Array>;
  private readonly aA: THREE.InstancedBufferAttribute;
  private readonly aB: THREE.InstancedBufferAttribute;
  private readonly aC: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly keys: Uint32Array;
  private readonly kind: LayerKind;
  readonly atlas: THREE.Texture;

  constructor(kind: LayerKind, capacity: number, atlas: THREE.Texture, soft: boolean) {
    this.kind = kind;
    this.atlas = atlas;
    this.capacity = Math.min(capacity, MAX_SORT);
    const n = this.capacity;
    this.f = Object.fromEntries(FIELDS.map((k) => [k, new Float32Array(n)])) as Record<Field, Float32Array>;
    this.keys = new Uint32Array(n);
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    const mk = () => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aA = mk(); this.aB = mk(); this.aC = mk();
    g.setAttribute('iA', this.aA); g.setAttribute('iB', this.aB); g.setAttribute('iC', this.aC);
    g.instanceCount = 0;
    this.geometry = g;
    const m = kind === 'smoke' ? this.smokeMaterial(atlas, soft) : this.glowMaterial(atlas, soft);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = `vfx-${kind}`;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = kind === 'smoke' ? 10 : 11;
    this.mesh.visible = false;
  }

  // ------------------------------------------------------------------ materials

  private billboard(stretchable: boolean) {
    const A = instancedBufferAttribute(this.aA) as unknown as Node<'vec4'>;
    const C = instancedBufferAttribute(this.aC) as unknown as Node<'vec4'>;
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
    const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const q = positionGeometry.xy;
    const center = A.xyz, size = A.w;
    // smoke: C.x = rotation. glow: C.x = screen angle of the velocity, C.y = extra length along it (both from the CPU)
    const c = cos(C.x), s = sin(C.x);
    const r2 = right.mul(c).add(up.mul(s)), u2 = up.mul(c).sub(right.mul(s));
    const stretch = stretchable ? C.y : float(0);
    return { pos: center.add(r2.mul(q.x.mul(size))).add(u2.mul(q.y.mul(size.add(stretch)))), right: r2, up: u2, center };
  }

  private frameUV(frame: Node<'float'>) {
    const col = mod(frame, 4), row = floor(frame.div(4));
    return vec2(col, row).add(uv().mul(0.96).add(0.02)).div(4);
  }

  /** 0 where the quad touches scene geometry, 1 once `range` metres in front of it. */
  private softness(range: Node<'float'>) {
    const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar);
    return clamp(positionView.z.sub(sceneZ).div(range), 0, 1);
  }

  private smokeMaterial(atlas: THREE.Texture, soft: boolean) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.mrtNode = keepGBuffer();
    m.name = 'vfx-smoke';
    const bb = this.billboard(false);
    m.positionNode = bb.pos;
    const B = instancedBufferAttribute(this.aB) as unknown as Node<'vec4'>;
    const C = instancedBufferAttribute(this.aC) as unknown as Node<'vec4'>;
    const A = instancedBufferAttribute(this.aA) as unknown as Node<'vec4'>;
    const tex = texture(atlas);
    m.colorNode = Fn(() => {
      const t = tex.sample(this.frameUV(C.y));
      const nx = t.x.mul(2).sub(1), ny = t.y.mul(2).sub(1);
      const nz = float(1).sub(nx.mul(nx)).sub(ny.mul(ny)).max(0).sqrt();
      const toCam = normalize(cameraPosition.sub(bb.center));
      const n = normalize(bb.right.mul(nx).add(bb.up.mul(ny)).add(toCam.mul(nz)));
      const L = U.sunDir;
      const sun = U.sunColor as unknown as Node<'vec3'>;
      const amb = U.ambient as unknown as Node<'vec3'>;
      const dens = t.w.mul(B.w);
      // wrapped diffuse: thick smoke stays lit on the shadow side by light bouncing inside it
      const diffuse = clamp(dot(n, L).mul(0.7).add(0.3), 0, 1).mul(mix(float(1), float(0.3), t.w));
      // light shining through thin edges when looking towards the sun
      const through = pow(clamp(dot(toCam.negate(), L), 0, 1), 5).mul(float(1).sub(t.w)).mul(1.4);
      const skyLit = amb.mul(n.y.mul(0.35).add(0.75));
      const albedo = B.xyz;
      const lit = albedo.mul(skyLit.add(sun.mul(diffuse.add(through)).mul(0.62))).add(vec3(0.7, 0.75, 0.9).mul(U.lightning.mul(albedo)));
      // fire inside the smoke: hot cores glow white-yellow, cooler edges deep orange
      const heat = C.z.mul(t.w.mul(t.w));
      const fire = mix(vec3(1.0, 0.2, 0.015), vec3(2.6, 0.95, 0.14), clamp(heat.sub(0.5), 0, 1)).mul(heat).mul(1.2);
      const fade = soft ? this.softness(A.w.mul(0.35)) : float(1);
      // burning puffs are dark soot lit from inside, not grey smoke with red added (which reads pink)
      const soot = float(1).sub(clamp(C.z, 0, 1).mul(0.85));
      return vec4(lit.mul(soot).add(fire), clamp(dens.mul(fade), 0, 1));
    })() as unknown as Node<'vec4'>;
    return m;
  }

  private glowMaterial(atlas: THREE.Texture, soft: boolean) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    m.mrtNode = keepGBuffer();
    m.name = 'vfx-glow';
    m.fog = false;
    const bb = this.billboard(true);
    m.positionNode = bb.pos;
    const A = instancedBufferAttribute(this.aA) as unknown as Node<'vec4'>;
    const B = instancedBufferAttribute(this.aB) as unknown as Node<'vec4'>;
    const C = instancedBufferAttribute(this.aC) as unknown as Node<'vec4'>;
    const tex = texture(atlas);
    m.colorNode = Fn(() => {
      const b = tex.sample(this.frameUV(C.w)).x;
      const d = length(bb.center.sub(cameraPosition));
      const k = d.mul(U.fogDensity);
      const fogT = exp(k.mul(k).mul(-3));
      const fade = soft ? this.softness(A.w.mul(0.25)) : float(1);
      return vec4(B.xyz.mul(b.mul(B.w).mul(fogT).mul(fade)), 1);
    })() as unknown as Node<'vec4'>;
    return m;
  }

  // ------------------------------------------------------------------ simulation

  spawn(p: Spawn) {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    const f = this.f;
    f.px[i] = p.x; f.py[i] = p.y; f.pz[i] = p.z;
    f.vx[i] = p.vx ?? 0; f.vy[i] = p.vy ?? 0; f.vz[i] = p.vz ?? 0;
    f.age[i] = 0; f.life[i] = p.life;
    f.s0[i] = p.size; f.s1[i] = p.size1 ?? p.size;
    f.rot[i] = p.rot ?? 0; f.rotV[i] = p.rotV ?? 0;
    f.r[i] = p.r; f.g[i] = p.g; f.b[i] = p.b; f.a[i] = p.alpha ?? 1;
    f.frame[i] = p.frame;
    f.drag[i] = p.drag ?? 0; f.grav[i] = p.grav ?? 0; f.wind[i] = p.wind ?? 0;
    f.fadeIn[i] = p.fadeIn ?? 0.08;
    f.heat[i] = p.heat ?? 0; f.heatLife[i] = p.heatLife ?? 0.3;
    f.stretch[i] = p.stretch ?? 0;
    f.floorY[i] = p.floorY ?? -1e9;
    return i;
  }

  private kill(i: number) {
    const j = --this.count;
    if (i === j) return;
    for (const k of FIELDS) this.f[k][i] = this.f[k][j];
  }

  /** Simulate and upload. `wx, wz` wind velocity (m/s). */
  update(dt: number, wx: number, wz: number, camera: THREE.Camera) {
    const f = this.f;
    for (let i = 0; i < this.count; i++) {
      f.age[i] += dt;
      if (f.age[i] >= f.life[i]) { this.kill(i); i--; continue; }
      const drag = Math.exp(-f.drag[i] * dt);
      const w = f.wind[i] * (1 - drag);
      f.vx[i] = f.vx[i] * drag + wx * w;
      f.vz[i] = f.vz[i] * drag + wz * w;
      f.vy[i] = f.vy[i] * drag - f.grav[i] * dt;
      f.px[i] += f.vx[i] * dt;
      f.py[i] += f.vy[i] * dt;
      f.pz[i] += f.vz[i] * dt;
      if (f.py[i] < f.floorY[i]) { f.py[i] = f.floorY[i]; f.vy[i] = 0; f.vx[i] *= 0.9; f.vz[i] *= 0.9; }
      f.rot[i] += f.rotV[i] * dt;
    }
    const n = this.count;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    const order = this.order(camera);
    const A = this.aA.array as Float32Array, B = this.aB.array as Float32Array, C = this.aC.array as Float32Array;
    const smoke = this.kind === 'smoke';
    const e = camera.matrixWorld.elements; // columns: 0-2 camera right, 4-6 camera up
    for (let o = 0; o < n; o++) {
      const i = order ? order[o] & 8191 : o;
      const t = f.age[i] / f.life[i];
      // fade in quickly, out smoothly over the second half
      const fin = f.fadeIn[i] > 0 ? Math.min(1, t / f.fadeIn[i]) : 1;
      const fout = t < 0.45 ? 1 : 1 - (t - 0.45) / 0.55;
      const size = f.s0[i] + (f.s1[i] - f.s0[i]) * (1 - (1 - t) * (1 - t));
      const k = o * 4;
      A[k] = f.px[i]; A[k + 1] = f.py[i]; A[k + 2] = f.pz[i]; A[k + 3] = size;
      B[k] = f.r[i]; B[k + 1] = f.g[i]; B[k + 2] = f.b[i]; B[k + 3] = f.a[i] * fin * fout * fout;
      if (smoke) {
        const hl = f.heatLife[i];
        const h = t < hl ? 1 - t / hl : 0;
        C[k] = f.rot[i]; C[k + 1] = f.frame[i]; C[k + 2] = f.heat[i] * h * h; C[k + 3] = 0;
      } else {
        // project the velocity onto the screen: the quad turns to face along it and stretches by speed * stretch
        const st = f.stretch[i];
        if (st > 0) {
          const vr = e[0] * f.vx[i] + e[1] * f.vy[i] + e[2] * f.vz[i];
          const vu = e[4] * f.vx[i] + e[5] * f.vy[i] + e[6] * f.vz[i];
          C[k] = Math.atan2(vu, vr) - Math.PI / 2;
          C[k + 1] = Math.hypot(vr, vu) * st;
        } else { C[k] = 0; C[k + 1] = 0; }
        C[k + 2] = 0; C[k + 3] = f.frame[i];
        B[k + 3] *= f.heat[i] || 1;
      }
    }
    for (const a of [this.aA, this.aB, this.aC]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 4);
      a.needsUpdate = true;
    }
  }

  /** Back-to-front order for alpha blending (additive layers do not need it). */
  private order(camera: THREE.Camera) {
    if (this.kind !== 'smoke') return null;
    const f = this.f, keys = this.keys, n = this.count;
    const e = camera.matrixWorldInverse.elements;
    for (let i = 0; i < n; i++) {
      const z = -(e[2] * f.px[i] + e[6] * f.py[i] + e[10] * f.pz[i] + e[14]); // view depth
      const q = Math.min(524287, Math.max(0, Math.round(z * 64)));
      keys[i] = ((524287 - q) << 13) | i; // far first
    }
    const view = keys.subarray(0, n);
    view.sort();
    return view;
  }

  clear() {
    this.count = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose() {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
