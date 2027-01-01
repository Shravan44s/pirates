/**
 * What makes a land fight readable, drawn as camera-facing quads in one instanced draw call:
 *   bars     a small health bar over everyone in a fight, coloured by side (Armada red, rival orange, crew green);
 *   glints   a star flash on a blade or a muzzle: the telegraph before an attack (gold = parry it, red = dodge it);
 *   chevron  the gold marker over the opponent the captain's attacks lock on to;
 *   tracers  the bright streak of a ball in flight.
 * Fill it between begin() and end() every frame.
 */
import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, cameraWorldMatrix, clamp, cross, exp, float, instancedBufferAttribute, length, max, normalize,
  positionGeometry, select, uv, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { keepGBuffer } from '../render/shared';

const CAP = 160;
export const MARK = { bar: 0, glint: 1, chevron: 2, tracer: 3 } as const;

export const SIDE_COLOR = {
  navy: new THREE.Color(0.95, 0.16, 0.1),
  rival: new THREE.Color(1.0, 0.58, 0.1),
  crew: new THREE.Color(0.35, 0.95, 0.4),
  officer: new THREE.Color(1.0, 0.1, 0.35),
} as const;

export class CombatMarks {
  readonly mesh: THREE.Mesh;
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly c: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  private n = 0;

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    const mk = () => new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.a = mk(); this.b = mk(); this.c = mk();
    g.setAttribute('mA', this.a); g.setAttribute('mB', this.b); g.setAttribute('mC', this.c);
    g.instanceCount = 0;
    this.geo = g;
    this.mesh = new THREE.Mesh(g, this.material());
    this.mesh.name = 'combat-marks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }

  /**
   * mA: centre (or tracer start) + kind; mB: colour + value (bar fill / brightness / fade); mC: tracer end + size.
   */
  private material() {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.mrtNode = keepGBuffer();
    m.fog = false;
    m.name = 'combat-marks';
    const A = instancedBufferAttribute(this.a) as unknown as Node<'vec4'>;
    const B = instancedBufferAttribute(this.b) as unknown as Node<'vec4'>;
    const C = instancedBufferAttribute(this.c) as unknown as Node<'vec4'>;
    const kind = A.w, size = C.w;
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
    const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const q = positionGeometry.xy;
    // Bars are wide and thin; the others square.
    const h = select(kind.lessThan(0.5), size.mul(0.14), size);
    const bill = A.xyz.add(right.mul(q.x.mul(size))).add(up.mul(q.y.mul(h)));
    // Tracers: a ribbon from A to C that always faces the camera.
    const along = C.xyz.sub(A.xyz);
    const mid = A.xyz.add(along.mul(q.y.add(0.5)));
    const side = normalize(cross(along, cameraPosition.sub(mid)));
    const ribbon = mid.add(side.mul(q.x.mul(size)));
    m.positionNode = select(kind.greaterThan(2.5), ribbon, bill);

    const p = uv();
    const col = B.xyz, val = B.w;
    // Bar: fill on the left up to `val`, a dark track after it, a thin dark frame.
    const frame = p.x.lessThan(0.025).or(p.x.greaterThan(0.975)).or(p.y.lessThan(0.16)).or(p.y.greaterThan(0.84));
    const filled = p.x.lessThan(val);
    const barRGB = select(frame, vec3(0.02, 0.02, 0.02), select(filled, col.mul(1.6), vec3(0.08, 0.07, 0.06)));
    const bar = vec4(barRGB, select(frame, float(0.8), select(filled, float(0.95), float(0.6))));
    // Glint: a four-point star with a hot core.
    const d = p.sub(0.5).mul(2);
    const ax = abs(d.x), ay = abs(d.y);
    const star = exp(ax.mul(-22)).mul(exp(ay.mul(-2.5))).add(exp(ay.mul(-22)).mul(exp(ax.mul(-2.5)))).add(exp(length(d).mul(-7)).mul(1.5));
    const gl = clamp(star, 0, 1).mul(val);
    const glint = vec4(col.mul(gl).mul(3.2), gl);
    // Chevron: a downward-pointing arrowhead.
    const cy = p.y, cx = abs(p.x.sub(0.5));
    const inside = cy.greaterThan(0.18).and(cx.lessThan(cy.sub(0.18).mul(0.62))).and(cx.greaterThan(cy.sub(0.62).mul(0.62)));
    const chev = vec4(col.mul(2.2), select(inside, val, float(0)));
    // Tracer: bright core fading to the sides and towards the start.
    const core = exp(abs(q.x).mul(-9)).mul(p.y.mul(0.7).add(0.3)).mul(val);
    const tracer = vec4(col.mul(5), core);
    const out = select(kind.lessThan(0.5), bar, select(kind.lessThan(1.5), glint, select(kind.lessThan(2.5), chev, tracer)));
    m.colorNode = vec4(out.xyz, max(out.w, 0));
    return m;
  }

  begin() { this.n = 0; }

  private put(kind: number, x: number, y: number, z: number, col: THREE.Color, val: number, size: number, ex = 0, ey = 0, ez = 0) {
    if (this.n >= CAP) return;
    const i = this.n++ * 4;
    const A = this.a.array as Float32Array, B = this.b.array as Float32Array, C = this.c.array as Float32Array;
    A[i] = x; A[i + 1] = y; A[i + 2] = z; A[i + 3] = kind;
    B[i] = col.r; B[i + 1] = col.g; B[i + 2] = col.b; B[i + 3] = val;
    C[i] = ex; C[i + 1] = ey; C[i + 2] = ez; C[i + 3] = size;
  }

  bar(p: THREE.Vector3, col: THREE.Color, fill: number, width = 0.62) { this.put(MARK.bar, p.x, p.y, p.z, col, fill, width); }
  glint(p: THREE.Vector3, col: THREE.Color, brightness: number, size = 0.5) { this.put(MARK.glint, p.x, p.y, p.z, col, brightness, size); }
  chevron(p: THREE.Vector3, col: THREE.Color, alpha = 1, size = 0.26) { this.put(MARK.chevron, p.x, p.y, p.z, col, alpha, size); }
  tracer(a: THREE.Vector3, b: THREE.Vector3, col: THREE.Color, fade: number, width = 0.035) { this.put(MARK.tracer, a.x, a.y, a.z, col, fade, width, b.x, b.y, b.z); }

  end() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const at of [this.a, this.b, this.c]) { at.clearUpdateRanges(); at.addUpdateRange(0, this.n * 4); at.needsUpdate = true; }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
