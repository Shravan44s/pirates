/**
 * Test ground for the character benches (the real islands come from world/islands.ts): a sand plane, and a rolling
 * heightfield with a slope, a ledge and a shallow pool, with a matching Rapier heightfield collider.
 */
import * as THREE from 'three/webgpu';
import { color, mix, mx_noise_float, positionWorld, smoothstep, float } from 'three/tsl';
import type { Physics } from '../../core/physics';

function sandMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const n = mx_noise_float(positionWorld.xz.mul(0.35)).mul(0.5).add(mx_noise_float(positionWorld.xz.mul(3.1)).mul(0.25)).add(0.5);
  const wet = smoothstep(0.35, -0.1, positionWorld.y);
  const dry = mix(color(0xcfb489), color(0xe4cfa6), n);
  m.colorNode = mix(dry, color(0x8a7656), wet);
  m.roughnessNode = mix(float(0.95), float(0.45), wet);
  m.metalnessNode = float(0);
  return m;
}

export function sandGround(size: number) {
  const g = new THREE.PlaneGeometry(size, size, 1, 1);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, sandMaterial());
  mesh.receiveShadow = true;
  return mesh;
}

/** Height function of the test island: a dune slope rising to the north, a ledge and a dip below sea level. */
export function testHeight(x: number, z: number) {
  const slope = THREE.MathUtils.smoothstep(z, 4, 26) * 7.5;
  const dunes = Math.sin(x * 0.21) * 0.35 + Math.cos(z * 0.17 + x * 0.05) * 0.3;
  const pool = -2.6 * Math.exp(-((x + 14) ** 2 + (z + 10) ** 2) / 60);
  const ledge = THREE.MathUtils.smoothstep(x, 10, 10.6) * THREE.MathUtils.smoothstep(z, -8, -7.5) * (1 - THREE.MathUtils.smoothstep(z, 2, 2.5)) * 0.35;
  return 0.6 + slope + dunes + pool + ledge;
}

/** Visible terrain + Rapier heightfield over [-half, half]^2. */
export function testTerrain(physics: Physics, half = 40, res = 80) {
  const n = res + 1, size = half * 2;
  const geo = new THREE.PlaneGeometry(size, size, res, res);
  geo.rotateX(-Math.PI / 2);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, testHeight(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, sandMaterial());
  mesh.receiveShadow = true;
  // Rapier heightfield: column-major heights, nrows x ncols samples over `scale`.
  const R = physics.R;
  const heights = new Float32Array(n * n);
  for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) heights[c * n + r] = testHeight(-half + (c / res) * size, -half + (r / res) * size);
  const body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
  physics.world.createCollider(R.ColliderDesc.heightfield(res, res, heights, { x: size, y: 1, z: size }), body);
  return { mesh, height: testHeight };
}
