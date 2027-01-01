// Face rig for the Quaternius base bodies, which have no face bones: finds the eyes, the lip line and the mouth corners
// in the head mesh and adds nine small bones under the head, with skin weights painted by distance to each feature.
//   eye_l, eye_r     eyeballs (look-at, darts)          lid_l, lid_r   upper lids (blinks, squints), pivot in the eye
//   brow_l, brow_r   brows (anger, pain, surprise)      jaw            lower lip, chin and jaw (speech, pain, shouts)
//   lip_l, lip_r     mouth corners (grin, grimace)
// Every new bone rests with the model's own axes (no rotation), so the runtime can rotate them about plain X / Y / Z.
import * as THREE from 'three';

export const FACE_BONES = ['eye_l', 'eye_r', 'lid_l', 'lid_r', 'brow_l', 'brow_r', 'jaw', 'lip_l', 'lip_r'];

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Face landmarks from the eyes mesh and the body's midline (bind space, metres). */
export function faceLandmarks(eyes, sex) {
  const L = [0, 0, 0, 0], R = [0, 0, 0, 0];
  let rad = 0;
  for (let i = 0; i < eyes.position.length; i += 3) {
    const t = eyes.position[i] > 0 ? L : R;
    for (let c = 0; c < 3; c++) t[c] += eyes.position[i + c];
    t[3]++;
  }
  const eyeL = new THREE.Vector3(L[0] / L[3], L[1] / L[3], L[2] / L[3]), eyeR = new THREE.Vector3(R[0] / R[3], R[1] / R[3], R[2] / R[3]);
  for (let i = 0; i < eyes.position.length; i += 3) {
    const c = eyes.position[i] > 0 ? eyeL : eyeR;
    rad = Math.max(rad, Math.hypot(eyes.position[i] - c.x, eyes.position[i + 1] - c.y));
  }
  const eyeY = eyeL.y, eyeZ = eyeL.z;
  // The lip line and the front of the lips, measured on the two Quaternius heads (their nose, lips and chin are too
  // close together on the midline for a reliable automatic search): where the upper and lower lips part.
  const { mouthY, lipZ } = sex === 'female' ? { mouthY: 1.5600, lipZ: 0.0548 } : { mouthY: 1.6271, lipZ: 0.0956 };
  const cornerX = eyeL.x * (sex === 'female' ? 0.9 : 0.98);
  return { eyeL, eyeR, rad, eyeY, eyeZ, mouthY, lipZ, cornerX };
}

/** Where each face bone sits (bind space). */
function bonePositions(f) {
  const { eyeL, eyeR, eyeY, eyeZ, mouthY, lipZ, cornerX } = f;
  return {
    eye_l: eyeL.clone(), eye_r: eyeR.clone(), lid_l: eyeL.clone(), lid_r: eyeR.clone(),
    brow_l: new THREE.Vector3(eyeL.x, eyeY + 0.022, eyeZ + 0.02), brow_r: new THREE.Vector3(eyeR.x, eyeY + 0.022, eyeZ + 0.02),
    // The jaw hinges in front of the ears, a little under the eyes.
    jaw: new THREE.Vector3(0, eyeY - 0.03, eyeZ - 0.07),
    lip_l: new THREE.Vector3(cornerX, mouthY, lipZ - 0.02), lip_r: new THREE.Vector3(-cornerX, mouthY, lipZ - 0.02),
  };
}

/** Face-bone weights of one vertex: { bone: weight }. `kind` = skin | eyes | face (brows + lashes). */
function faceWeights(p, f, kind) {
  const { eyeL, eyeR, rad, eyeY, eyeZ, mouthY, lipZ, cornerX } = f;
  const side = p.x >= 0 ? 'l' : 'r', eye = p.x >= 0 ? eyeL : eyeR;
  const w = {};
  if (kind === 'eyes') { w[`eye_${side}`] = 1; return w; }
  const d = p.distanceTo(eye);
  // Upper lid: the skin wrapped over the top of the eyeball, fading out towards the brow.
  const above = smooth(eyeY - 0.004, eyeY + 0.0015, p.y), inFront = smooth(eye.z - 0.012, eye.z - 0.002, p.z);
  if (kind === 'face') {
    if (p.y > eyeY + 0.012) w[`brow_${side}`] = 1;
    else w[`lid_${side}`] = above * smooth(rad + 0.02, rad + 0.008, d);
    return w;
  }
  const lid = above * inFront * smooth(rad + 0.012, rad + 0.0035, d);
  if (lid > 0.01) w[`lid_${side}`] = lid;
  // Brow: an ellipse over each eye.
  const bx = (Math.abs(p.x) - Math.abs(eye.x)) / 0.026, by = (p.y - (eyeY + 0.021)) / 0.011, bz = smooth(eyeZ - 0.01, eyeZ + 0.01, p.z);
  const brow = Math.exp(-(bx * bx + by * by)) * bz * (1 - lid);
  if (brow > 0.02) w[`brow_${side}`] = brow;
  // Jaw: below the lip line at the front, with a wider, softer edge past the mouth corners, fading out towards the ears.
  const ax = Math.abs(p.x), wide = smooth(cornerX * 0.8, cornerX * 1.4, ax);
  const below = (1 - wide) * smooth(mouthY + 0.0006, mouthY - 0.0012, p.y) + wide * smooth(mouthY + 0.006, mouthY - 0.028, p.y);
  const fwd = smooth(eyeZ - 0.095, eyeZ - 0.045, p.z), low = smooth(eyeY - 0.135, eyeY - 0.105, p.y);
  const jaw = below * fwd * low;
  // Mouth corners, not on the lids or brows.
  const lc = new THREE.Vector3(p.x >= 0 ? cornerX : -cornerX, mouthY, lipZ - 0.016);
  const dc = p.distanceTo(lc);
  const lip = Math.exp(-(dc * dc) / (0.011 * 0.011)) * smooth(lipZ - 0.045, lipZ - 0.02, p.z);
  if (lip > 0.02) w[`lip_${side}`] = lip * 0.9;
  if (jaw > 0.01) w.jaw = jaw * (1 - (w[`lip_${side}`] ?? 0) * 0.5);
  return w;
}

/** Folds face weights into a vertex's four influences; only vertices already mostly on the head are touched. */
function reweight(m, jointOf, f, kind, headIndex) {
  const p = new THREE.Vector3();
  for (let v = 0; v < m.position.length / 3; v++) {
    let head = 0;
    for (let k = 0; k < 4; k++) if (m.joints[v * 4 + k] === headIndex) head += m.weights[v * 4 + k] / 255;
    if (head < 0.5) continue;
    p.fromArray(m.position, v * 3);
    const fw = faceWeights(p, f, kind);
    let sum = 0;
    for (const k in fw) sum += fw[k];
    if (sum < 0.01) continue;
    if (sum > 1) for (const k in fw) fw[k] /= sum;
    sum = Math.min(1, sum);
    // Existing influences scaled down, face bones added; keep the four largest.
    const list = [];
    for (let k = 0; k < 4; k++) if (m.weights[v * 4 + k] > 0) list.push([m.joints[v * 4 + k], (m.weights[v * 4 + k] / 255) * (1 - sum)]);
    for (const k in fw) list.push([jointOf[k], fw[k]]);
    list.sort((a, b) => b[1] - a[1]);
    const top = list.slice(0, 4), total = top.reduce((s, e) => s + e[1], 0) || 1;
    const bytes = top.map((e) => Math.round((e[1] / total) * 255));
    bytes[0] += 255 - bytes.reduce((s, b) => s + b, 0);
    for (let k = 0; k < 4; k++) {
      m.joints[v * 4 + k] = top[k] ? top[k][0] : 0;
      m.weights[v * 4 + k] = top[k] ? bytes[k] : 0;
    }
  }
}

/**
 * Adds the face bones to a character read by readCharacter (rig, inverse bind matrices, skin weights of the body, the
 * eyes and the brows/lashes mesh). Returns the landmarks, which also go into the GLB for the shaders.
 */
export function addFaceRig(c, sex) {
  const f = faceLandmarks(c.eyes, sex);
  const head = c.rig.by.Head, headIndex = c.rig.joints.indexOf(head);
  const pos = bonePositions(f), jointOf = {};
  const ibm = Array.from(c.ibm);
  const headInv = head.q.clone().invert();
  for (const name of FACE_BONES) {
    const p = pos[name];
    const b = { name, parent: head, t: p.clone().sub(head.p).applyQuaternion(headInv), r: headInv.clone(), q: new THREE.Quaternion(), p };
    c.rig.bones.push(b);
    c.rig.by[name] = b;
    jointOf[name] = c.rig.joints.length;
    c.rig.joints.push(b);
    ibm.push(...new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z).elements);
  }
  c.ibm = Float32Array.from(ibm);
  reweight(c.body, jointOf, f, 'skin', headIndex);
  reweight(c.face, jointOf, f, 'face', headIndex);
  reweight(c.eyes, jointOf, f, 'eyes', headIndex);
  return f;
}
