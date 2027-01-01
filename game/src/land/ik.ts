/** Small inverse-kinematics helpers that work on three.js bones in world space after the mixer has posed them. */
import * as THREE from 'three/webgpu';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _ab = new THREE.Vector3(), _ac = new THREE.Vector3(), _at = new THREE.Vector3(), _bc = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _axis = new THREE.Vector3();

/** Rotates `bone` (in world space) by `q`, keeping its children's local transforms. */
export function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(_qw);
  bone.parent!.getWorldQuaternion(_qp);
  _qw.premultiply(q);
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

/**
 * Two-bone IK: turns `upper` and `mid` so that `end` reaches `target` (or as close as the limb allows), keeping the
 * joint bending the way it already bends. `weight` blends from the animated pose (0) to the solution (1).
 */
export function solveTwoBone(upper: THREE.Object3D, mid: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, weight = 1) {
  if (weight <= 0) return;
  upper.getWorldPosition(_a);
  mid.getWorldPosition(_b);
  end.getWorldPosition(_c);
  _t.copy(target);
  const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
  const want = THREE.MathUtils.clamp(_a.distanceTo(_t), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
  // 1) Bend the middle joint so the limb is the right length.
  _ab.subVectors(_b, _a).normalize();
  _bc.subVectors(_c, _b).normalize();
  const midNow = Math.acos(THREE.MathUtils.clamp(_ab.dot(_bc), -1, 1));
  const cosMid = THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - want * want) / (2 * l1 * l2), -1, 1);
  const midWant = Math.PI - Math.acos(cosMid);
  _axis.crossVectors(_ab, _bc);
  if (_axis.lengthSq() < 1e-10) _axis.set(1, 0, 0).applyQuaternion(upper.getWorldQuaternion(_qw));
  _axis.normalize();
  _q.setFromAxisAngle(_axis, (midWant - midNow) * weight);
  rotateWorld(mid, _q);
  // 2) Swing the upper bone so the end points at the target.
  end.getWorldPosition(_c);
  _ac.subVectors(_c, _a).normalize();
  _at.subVectors(_t, _a).normalize();
  _q.setFromUnitVectors(_ac, _at);
  _q.slerp(_qw.identity(), 1 - weight);
  rotateWorld(upper, _q);
}

/** Turns `bone` so its world orientation moves towards facing `dir` around `up`-limited angles (head look-at). */
export function aimBone(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, amount: number) {
  _q.setFromUnitVectors(from, to);
  _q.slerp(_qw.identity(), 1 - amount);
  rotateWorld(bone, _q);
}
