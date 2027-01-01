// Moves mocap clips from the animation libraries' skeletons onto the character rig, and rebuilds walk cycles so feet
// stay planted. Adapted from the owner's Shift-back build-hero-clips.mjs. Used by build-characters.mjs.
import * as THREE from 'three';

const V = THREE.Vector3, Q = THREE.Quaternion, UP = new V(0, 1, 0);
export const FPS = 30;

/** Bones the clips move. The runtime relies on this order (parents first). */
export const CORE = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r',
];
export const FINGERS = ['l', 'r'].flatMap((s) => ['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((f) => [1, 2, 3].map((i) => `${f}_0${i}_${s}`)));

/** UAL1 (Rigify) bone names for each target bone. UAL2 uses the target's own names. */
export const RIGIFY = { pelvis: 'DEF-hips', spine_01: 'DEF-spine.001', spine_02: 'DEF-spine.002', spine_03: 'DEF-spine.003', neck_01: 'DEF-neck', Head: 'DEF-head' };
for (const [s, S] of [['l', 'L'], ['r', 'R']]) {
  const limb = { clavicle: 'shoulder', upperarm: 'upper_arm', lowerarm: 'forearm', hand: 'hand', thigh: 'thigh', calf: 'shin', foot: 'foot', ball: 'toe' };
  for (const [a, b] of Object.entries(limb)) RIGIFY[`${a}_${s}`] = `DEF-${b}.${S}`;
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) for (let i = 1; i <= 3; i++) RIGIFY[`${f}_0${i}_${s}`] = `DEF-${f === 'thumb' ? '' : 'f_'}${f}.0${i}.${S}`;
}
const other = (name) => (name.endsWith('_l') ? name.slice(0, -1) + 'r' : name.endsWith('_r') ? name.slice(0, -1) + 'l' : name);

function sampler(g, name) {
  const anim = g.json.animations.find((a) => a.name === name), tracks = {};
  if (!anim) throw new Error(`clip not found: ${name}`);
  let duration = 0;
  for (const c of anim.channels) {
    const s = anim.samplers[c.sampler], t = g.acc(s.input).data, v = g.acc(s.output);
    duration = Math.max(duration, t[t.length - 1]);
    (tracks[g.json.nodes[c.target.node].name] ??= {})[c.target.path] = { t, v: v.data, n: v.n, step: s.interpolation === 'STEP' };
  }
  const at = (k, time) => {
    const { t, v, n } = k;
    let i = 0;
    while (i < t.length - 2 && t[i + 1] <= time) i++;
    const j = Math.min(i + 1, t.length - 1), f = k.step || t[j] === t[i] ? 0 : THREE.MathUtils.clamp((time - t[i]) / (t[j] - t[i]), 0, 1);
    const a = v.slice(i * n, i * n + n), b = v.slice(j * n, j * n + n);
    return n === 4 ? new Q(...a).slerp(new Q(...b), f) : new V(...a).lerp(new V(...b), f);
  };
  return { duration, tracks, at };
}

/** Retargets by world-space rotation: each target bone turns from its rest pose exactly as the source bone does. */
export class Retargeter {
  constructor(library, source, target, names = RIGIFY) {
    const SOURCE = names;
    Object.assign(this, { library, source, target, SOURCE });
    const S = source.by, T = target.by, leg = (R, a, b, c) => R[a].p.distanceTo(R[b].p) + R[b].p.distanceTo(R[c].p);
    this.scale = leg(T, 'thigh_l', 'calf_l', 'foot_l') / leg(S, SOURCE.thigh_l, SOURCE.calf_l, SOURCE.foot_l);
    // Rest poses differ by a few degrees. Limbs copy the source's direction exactly; spine and feet keep their own rest shape.
    this.align = {};
    for (const [t, s] of Object.entries(SOURCE)) {
      const limb = /upperarm|lowerarm|thigh|calf/.test(t);
      this.align[t] = limb ? new Q().setFromUnitVectors(UP.clone().applyQuaternion(T[t].q), UP.clone().applyQuaternion(S[s].q)) : new Q();
    }
    this.lift = T.foot_l.p.y - S[SOURCE.foot_l].p.y * this.scale;
  }

  /** Target pose at a moment: world rotations and positions by bone name. */
  pose(clip, time, mirror = false) {
    const world = {}, S = this.source.by, T = this.target.by;
    for (const b of this.source.bones) {
      const k = clip.tracks[b.name] ?? {}, p = k.translation ? clip.at(k.translation, time) : b.t.clone(), r = k.rotation ? clip.at(k.rotation, time) : b.r;
      // Root motion (the skeleton root sliding across the floor) is taken out and kept aside, so every clip plays in
      // place and the game moves the character by `this.rootMotion` instead.
      if (!b.parent) { this.rootMotion = new V(p.x, 0, p.z).multiplyScalar(this.scale); p.x = b.t.x; p.z = b.t.z; }
      const P = b.parent ? world[b.parent.name] : { p: new V(), q: new Q() };
      world[b.name] = { p: p.applyQuaternion(P.q).add(P.p), q: P.q.clone().multiply(r) };
    }
    const SOURCE = this.SOURCE;
    const turn = (t) => {
      const s = SOURCE[mirror ? other(t) : t], d = world[s].q.clone().multiply(S[s].q.clone().invert());
      return mirror ? new Q(d.x, -d.y, -d.z, d.w) : d;
    };
    const out = {};
    const put = (name, q) => {
      const b = T[name], P = out[b.parent.name] ?? { p: b.parent.p.clone(), q: b.parent.q.clone() };
      out[name] = { q, p: b.t.clone().applyQuaternion(P.q).add(P.p) };
    };
    for (const name of [...CORE, ...FINGERS]) put(name, turn(name).multiply(this.align[name]).multiply(T[name].q));
    // The pelvis is placed so the middle of the hip joints matches the source, scaled by leg length.
    const mid = world[SOURCE.thigh_l].p.clone().add(world[SOURCE.thigh_r].p).multiplyScalar(0.5 * this.scale);
    if (mirror) mid.x *= -1;
    mid.y += this.lift;
    const now = out.thigh_l.p.clone().add(out.thigh_r.p).multiplyScalar(0.5), shift = mid.sub(now);
    for (const k in out) out[k].p.add(shift);
    return out;
  }

  /** World pose -> local rotations plus pelvis position. */
  local(pose) {
    const T = this.target.by, rot = {};
    for (const name in pose) {
      const P = pose[T[name].parent.name];
      rot[name] = (P ? P.q : T[name].parent.q).clone().invert().multiply(pose[name].q).normalize();
    }
    return { rot, hips: pose.pelvis.p.clone() };
  }

  /**
   * Samples a clip at 30 fps. `from`/`to` cut it (seconds), `start` rotates a loop so it begins at that time,
   * `loop` keeps the last frame equal to the first.
   */
  bake(name, o = {}) {
    const clip = sampler(this.library, name), from = o.from ?? 0, to = o.to ?? clip.duration, length = to - from;
    const frames = o.frames ?? Math.max(2, Math.round(length * (o.fps ?? FPS)) + 1), poses = [], root = [];
    for (let i = 0; i < frames; i++) {
      let t = from + (length * i) / (frames - 1);
      if (o.start) t = from + ((t - from + o.start) % length);
      poses.push(this.pose(clip, t, o.mirror));
      root.push(this.rootMotion.z);
    }
    if (o.loop) poses[frames - 1] = poses[0];
    // Forward distance travelled since the first frame (metres), per frame; null when the clip stays in place.
    const travel = root.map((z) => z - root[0]);
    return { duration: length, poses, travel: Math.max(...travel.map(Math.abs)) > 0.02 ? travel : null };
  }
}

/** Turns thigh and calf so the ankle reaches `target`, keeping the knee on its own side. `foot` sets the foot's world rotation. */
export function solveLeg(rig, pose, s, target, foot) {
  const T = rig.by, thigh = pose[`thigh_${s}`], calf = pose[`calf_${s}`], ankle = pose[`foot_${s}`], ball = pose[`ball_${s}`];
  const a = T[`calf_${s}`].t.length(), b = T[`foot_${s}`].t.length(), to = target.clone().sub(thigh.p), d = Math.min(to.length(), (a + b) * 0.998);
  const dir = to.normalize(), knee = calf.p.clone().sub(thigh.p), pole = knee.addScaledVector(dir, -knee.dot(dir)).normalize();
  const cos = (a * a + d * d - b * b) / (2 * a * d), mid = thigh.p.clone().addScaledVector(dir, a * cos).addScaledVector(pole, a * Math.sqrt(Math.max(0, 1 - cos * cos)));
  const end = thigh.p.clone().addScaledVector(dir, d), aim = (bone, from, to2) => bone.q.premultiply(new Q().setFromUnitVectors(UP.clone().applyQuaternion(bone.q), to2.clone().sub(from).normalize()));
  aim(thigh, thigh.p, mid);
  calf.p.copy(mid);
  aim(calf, mid, end);
  const toe = ankle.q.clone().invert().multiply(ball.q);
  ankle.p.copy(end);
  if (foot) ankle.q.copy(foot);
  ball.q.copy(ankle.q).multiply(toe);
  ball.p.copy(T[`ball_${s}`].t).applyQuaternion(ankle.q).add(end);
}

const smooth = (t) => t * t * (3 - 2 * t);
const average = (a, b, w = 0.5) => Object.fromEntries(Object.keys(a).map((k) => [k, { q: a[k].q.clone().slerp(b[k].q, w), p: a[k].p.clone().lerp(b[k].p, w) }]));

/** Recomputes joint positions from world rotations (after rotations were averaged or eased). */
export function rebuild(rig, pose, hips) {
  for (const name of [...CORE, ...FINGERS]) {
    const b = rig.by[name];
    pose[name].p = name === 'pelvis' ? hips.clone() : b.t.clone().applyQuaternion(pose[b.parent.name].q).add(pose[b.parent.name].p);
  }
  return pose;
}

/**
 * Rebuilds a walk or run cycle for a chosen stride. The library's cycles are long, floaty leaps; played at game speeds they
 * skate or look like slow motion. Here each foot is put on a straight line that moves back at exactly the ground's speed while
 * it carries weight, and the legs are solved to match. Phase 0 is the left foot landing, 0.5 the right.
 */
export function gait(R, name, o) {
  const clip = sampler(R.library, name), rig = R.target, N = o.frames ?? 32, FINE = 128;
  const at = (phase) => (((phase % 1) + 1) % 1) * clip.duration;
  // Warped time: the source spends `o.contact` of a cycle on each foot, we want `o.duty`.
  const warp = (q) => {
    const h = Math.floor(q * 2) / 2, u = q - h, k0 = o.contact / o.duty, k1 = (0.5 - o.contact) / (0.5 - o.duty), m = 0.045;
    if (u < o.duty - m) return h + u * k0;
    if (u > o.duty + m) return h + o.contact + (u - o.duty) * k1;
    const t = (u - o.duty + m) / (2 * m), a = (o.duty - m) * k0, b = o.contact + m * k1;
    return h + a + (b - a) * (t + (t * (1 - t) * ((1 - 2 * t) * ((k0 - k1) * m)) ) / (b - a));
  };
  const raw = Array.from({ length: FINE }, (_, i) => {
    const q = i / FINE, t = warp(q) + o.start, a = R.pose(clip, at(t)), b = R.pose(clip, at(t + 0.5), true), p = average(a, b);
    return rebuild(rig, p, a.pelvis.p.clone().lerp(b.pelvis.p, 0.5));
  });
  // Calmer arms, spine and hips: pull each local rotation towards its average over the cycle.
  const loc = raw.map((p) => R.local(p)), calm = (n) => (/arm|hand|clav/.test(n) ? o.arms : /spine|neck|Head/.test(n) ? o.spine : n === 'pelvis' ? o.hips : 1);
  for (const n of CORE) {
    const k = calm(n) ?? 1;
    if (k === 1) continue;
    const mean = new Q(0, 0, 0, 0);
    for (const l of loc) { const q = l.rot[n], s = q.dot(loc[0].rot[n]) < 0 ? -1 : 1; mean.set(mean.x + q.x * s, mean.y + q.y * s, mean.z + q.z * s, mean.w + q.w * s); }
    mean.normalize();
    for (const l of loc) l.rot[n] = mean.clone().slerp(l.rot[n], k);
  }
  const meanY = loc.reduce((s, l) => s + l.hips.y, 0) / FINE;
  const heel = o.heel, ballRest = rig.by.ball_l.p.y, line = o.stride * o.duty, soles = { l: [], r: [] };
  /** Lowest point of the sole when the ankle is at height 0: heel, ball and tip of the toes. */
  const lowest = (s, foot, toe) => {
    const B = rig.by[`ball_${s}`].t.clone().applyQuaternion(foot), under = (z) => B.y + new V(0, -ballRest, z).applyQuaternion(toe.clone().multiply(rig.by[`ball_${s}`].q.clone().invert())).y;
    return Math.min(heel.clone().applyQuaternion(foot).y, under(0), under(0.075));
  };
  const poses = loc.map((l) => {
    const p = {};
    for (const n of [...CORE, ...FINGERS]) p[n] = { q: (p[rig.by[n].parent.name]?.q ?? rig.by[n].parent.q).clone().multiply(l.rot[n]), p: new V() };
    return rebuild(rig, p, new V(l.hips.x * (o.sway ?? 1), meanY + (l.hips.y - meanY) * o.bob + (o.raise ?? 0), l.hips.z + (o.lead ?? 0)));
  });
  for (const s of ['l', 'r']) {
    const off = s === 'l' ? 0 : 0.5, path = [], held = [];
    for (let i = 0; i < FINE; i++) {
      const q = (i / FINE - off + 1) % 1, src = raw[i][`foot_${s}`], ball = raw[i][`ball_${s}`], foot = src.q.clone(), mid = o.center;
      const x = src.p.x * (o.width ?? 1);
      if (q <= o.duty) {
        // Weight on the heel while the toes are up, on the ball of the foot once the heel lifts.
        const tip = ball.p.y - (src.p.y - (rig.by[`foot_${s}`].p.y - ballRest)), onHeel = smooth(THREE.MathUtils.clamp(tip / 0.05, 0, 1));
        const ref = mid + line / 2 - o.stride * q, B = rig.by[`ball_${s}`].t.clone().applyQuaternion(foot), H = heel.clone().applyQuaternion(foot);
        const byBall = new V(x, ballRest, ref + (o.ballZ ?? 0.143)).sub(new V(0, B.y, B.z)), byHeel = new V(x, 0, ref + heel.zRest).sub(new V(0, H.y, H.z));
        held[i] = byBall.lerp(byHeel, onHeel);
        held[i].y = -lowest(s, foot, ball.q);
      }
      path[i] = new V(x, ballRest + (src.p.y - ballRest) * o.lift, mid + (src.p.z - (o.srcCenter ?? 0)) * o.reach);
    }
    const i0 = Math.round(off * FINE), span = Math.floor(o.duty * FINE), first = held[i0].clone().sub(path[i0]), lastI = (i0 + span) % FINE, last = held[lastI].clone().sub(path[lastI]);
    const out = path.map((p, i) => {
      if (held[i]) return held[i];
      const u = ((i - i0 + FINE) % FINE - span) / (FINE - span);
      return p.clone().add(last.clone().lerp(first, smooth(u)));
    });
    // Round off the corners where swing meets ground, without moving the part that carries weight.
    for (let pass = 0; pass < 3; pass++) {
      const copy = out.map((v) => v.clone());
      out.forEach((v, i) => { if (!held[i]) v.copy(copy[(i + FINE - 1) % FINE]).add(copy[(i + 1) % FINE]).multiplyScalar(0.25).addScaledVector(copy[i], 0.5); });
    }
    // Never scuff: a little daylight under the swinging foot, none where it lands or leaves.
    out.forEach((v, i) => {
      if (held[i]) return;
      const u = ((i - i0 + FINE) % FINE - span) / (FINE - span), low = v.y + lowest(s, raw[i][`foot_${s}`].q, raw[i][`ball_${s}`].q), gap = 0.022 * Math.sin(Math.PI * u);
      if (low < gap) v.y += gap - low;
    });
    soles[s] = out;
  }
  // Lower the hips where a leg would have to be dead straight, spread softly over the neighbouring frames.
  const len = rig.by.calf_l.t.length() + rig.by.foot_l.t.length();
  let drop = poses.map((p, i) => Math.max(0, ...['l', 'r'].map((s) => {
    const hip = p[`thigh_${s}`].p, a = soles[s][i], flat = Math.hypot(a.x - hip.x, a.z - hip.z);
    return hip.y - a.y - Math.sqrt(Math.max(0, (len * 0.988) ** 2 - flat * flat));
  })));
  const need = drop;
  for (let pass = 0; pass < 24; pass++) drop = drop.map((v, i) => Math.max(need[i], (drop[(i + FINE - 1) % FINE] + v * 2 + drop[(i + 1) % FINE]) / 4));
  const reach = [];
  poses.forEach((p, i) => {
    for (const n in p) p[n].p.y -= drop[i];
    for (const s of ['l', 'r']) {
      reach.push(soles[s][i].distanceTo(p[`thigh_${s}`].p) / len);
      solveLeg(rig, p, s, soles[s][i], raw[i][`foot_${s}`].q);
    }
  });
  const pick = Array.from({ length: N + 1 }, (_, i) => poses[Math.round((i / N) * FINE) % FINE]);
  return { duration: o.stride / o.speed, poses: pick, info: { stride: o.stride, duty: o.duty, speed: o.speed }, reach: Math.max(...reach), drop: Math.max(...drop) };
}

/** Name map for libraries that already use the target's bone names (UAL2). */
export const SAME = Object.fromEntries([...CORE, ...FINGERS].map((n) => [n, n]));
