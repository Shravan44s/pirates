// Every clip the game plays, retargeted onto the male body rig and written to one meshopt-compressed GLB.
// Clip names are the game's names (see game/src/land/clips.ts); the source clip is in the comment.
import * as THREE from 'three';
import { Document } from '@gltf-transform/core';
import { CORE, FINGERS, gait, solveLeg } from './retarget.mjs';

const V = THREE.Vector3;
/** Every clip is raised by the boot sole, so soles (not bare heels) touch the ground. */
export const SOLE = 0.012;

/**
 * R1: UAL1 retargeter (Rigify names), R2: UAL2 retargeter (same names). `rig` is the target (male) rig.
 * Returns { name: { duration, poses: [world poses], loop } }.
 */
export function buildClips(R1, R2, rig) {
  const foot = rig.by.foot_l.p, ball = rig.by.ball_l.p;
  const heel = new V(foot.x, 0, foot.z - 0.075).sub(foot).applyQuaternion(rig.by.foot_l.q.clone().invert());
  heel.zRest = -0.075;
  const base = { heel, start: 0, srcCenter: -0.1, ballZ: ball.z - foot.z };
  const L = (clip) => ({ ...clip, loop: true });
  return {
    // Locomotion: foot-locked cycles with a known ground speed (extras.gaits).
    idle: L(R1.bake('Idle_Loop', { loop: true })),
    walk: L(gait(R1, 'Walk_Loop', { ...base, contact: 0.55, duty: 0.55, stride: 1.5, speed: 1.6, bob: 0.9, lift: 0.8, reach: 1.0, center: -0.09, srcCenter: -0.06 })),
    jog: L(gait(R1, 'Jog_Fwd_Loop', { ...base, start: 0.03, contact: 0.155, duty: 0.24, stride: 3.0, speed: 4.0, bob: 0.4, lift: 0.8, reach: 0.7, center: -0.07, arms: 0.8, spine: 0.8, hips: 0.75, raise: 0.03 })),
    sprint: L(gait(R1, 'Sprint_Loop', { ...base, start: 0.03, contact: 0.17, duty: 0.19, stride: 4.2, speed: 6.6, bob: 0.6, lift: 0.95, reach: 0.95, center: -0.09, spine: 0.9, hips: 0.9, raise: 0.01 })),
    march: L(gait(R1, 'Walk_Formal_Loop', { ...base, contact: 0.55, duty: 0.55, stride: 1.5, speed: 1.5, bob: 0.8, lift: 0.8, reach: 1.0, center: -0.09, srcCenter: -0.06 })),
    carry: L(gait(R2, 'Walk_Carry_Loop', { ...base, contact: 0.55, duty: 0.56, stride: 1.2, speed: 1.2, bob: 0.8, lift: 0.75, reach: 0.9, center: -0.09, srcCenter: -0.06 })),
    jumpStart: R1.bake('Jump_Start', { from: 0.17, to: 0.75 }),
    fall: L(R1.bake('Jump_Loop', { loop: true, fps: 15 })),
    land: R1.bake('Jump_Land', { to: 0.9 }),
    roll: R1.bake('Roll', { from: 0.05, to: 1.0 }),
    swim: L(R1.bake('Swim_Fwd_Loop', { loop: true })),
    swimIdle: L(R1.bake('Swim_Idle_Loop', { loop: true, fps: 15 })),
    // Pistol (upper-body layer while moving).
    pistolIdle: L(R1.bake('Pistol_Idle_Loop', { loop: true, fps: 15 })),
    pistolAim: R1.bake('Pistol_Aim_Neutral', { frames: 2 }),
    pistolAimUp: R1.bake('Pistol_Aim_Up', { frames: 2 }),
    pistolAimDown: R1.bake('Pistol_Aim_Down', { frames: 2 }),
    pistolShoot: R1.bake('Pistol_Shoot'),
    pistolReload: R1.bake('Pistol_Reload'),
    // Cutlass.
    swordIdle: L(R1.bake('Sword_Idle', { loop: true })),
    slashA: R2.bake('Sword_Regular_A'),
    slashARec: R2.bake('Sword_Regular_A_Rec'),
    slashB: R2.bake('Sword_Regular_B'),
    slashBRec: R2.bake('Sword_Regular_B_Rec'),
    slashC: R2.bake('Sword_Regular_C'),
    heavy: R1.bake('Sword_Attack'),
    block: R2.bake('Sword_Block'),
    kick: R2.bake('Melee_Hook'),
    kickRec: R2.bake('Melee_Hook_Rec'),
    throw: R2.bake('OverhandThrow'),
    // Reactions.
    hitChest: R1.bake('Hit_Chest'),
    hitHead: R1.bake('Hit_Head'),
    knockback: R2.bake('Hit_Knockback'),
    getUp: R2.bake('LayToIdle'),
    death: R1.bake('Death01'),
    // Treasure.
    dig: L(R2.bake('Farm_Harvest', { loop: true })),
    chop: L(R2.bake('TreeChopping_Loop', { loop: true })),
    plant: R2.bake('Farm_PlantSeed'),
    chestOpen: R2.bake('Chest_Open'),
    pickup: R1.bake('PickUp_Table'),
    interact: R1.bake('Interact'),
    cheer: R2.bake('Yes'),
    // Crew and townsfolk idles.
    drive: L(R1.bake('Driving_Loop', { loop: true, fps: 15 })),
    rail: L(R2.bake('Idle_Rail_Loop', { loop: true, fps: 15 })),
    railCall: L(R2.bake('Idle_Rail_Call', { loop: true, fps: 15 })),
    foldArms: L(R2.bake('Idle_FoldArms_Loop', { loop: true, fps: 15 })),
    lantern: L(R2.bake('Idle_Lantern_Loop', { loop: true, fps: 15 })),
    torch: L(R1.bake('Idle_Torch_Loop', { loop: true, fps: 15 })),
    talk: L(R1.bake('Idle_Talking_Loop', { loop: true, fps: 15 })),
    sit: L(R1.bake('Sitting_Idle_Loop', { loop: true, fps: 15 })),
    drink: R2.bake('Consume'),
    dance: L(R1.bake('Dance_Loop', { loop: true })),
    fix: L(R1.bake('Fixing_Kneeling', { loop: true, fps: 15 })),
  };
}

/** Recomputes a world pose's legs so both ankles stay where they were after the hips move (used by crouches). */
export function keepFeet(rig, pose, moveHips) {
  const feet = ['l', 'r'].map((s) => ({ s, at: pose[`foot_${s}`].p.clone(), q: pose[`foot_${s}`].q.clone() }));
  moveHips(pose);
  for (const f of feet) solveLeg(rig, pose, f.s, f.at, f.q);
}

/**
 * Writes the clips into a glTF document holding only the skeleton (same node names and rest pose as the bodies)
 * and the animations. Rotations are local to each bone's parent; the pelvis also gets a translation track (in root space).
 */
export function clipsDocument(clips, rig) {
  const doc = new Document(), buffer = doc.createBuffer();
  const nodes = {};
  const armature = doc.createNode('Armature');
  for (const b of rig.bones) {
    const n = doc.createNode(b.name).setTranslation(b.t.toArray()).setRotation(b.r.toArray());
    nodes[b.name] = n;
    (b.parent ? nodes[b.parent.name] : armature).addChild(n);
  }
  doc.createScene('Scene').addChild(armature);
  const names = [...CORE, ...FINGERS], rootQ = rig.by.root.q, rootInv = rootQ.clone().invert();
  const gaits = {}, travel = {};
  const timeline = new Map();
  const times = (n, duration) => {
    const k = `${n}:${duration.toFixed(5)}`;
    if (!timeline.has(k)) timeline.set(k, doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(new Float32Array(Array.from({ length: n }, (_, i) => (i / Math.max(1, n - 1)) * duration))));
    return timeline.get(k);
  };
  for (const [name, c] of Object.entries(clips)) {
    const anim = doc.createAnimation(name);
    const frames = c.poses.length, input = times(frames, c.duration);
    const add = (node, path, data, type) => {
      const output = doc.createAccessor().setType(type).setBuffer(buffer).setArray(data);
      const s = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(s));
    };
    const hips = new Float32Array(frames * 3);
    c.poses.forEach((p, f) => {
      const h = p.pelvis.p.clone();
      h.y += SOLE;
      h.applyQuaternion(rootInv);
      hips.set([h.x, h.y, h.z], f * 3);
    });
    add(nodes.pelvis, 'translation', hips, 'VEC3');
    for (const n of names) {
      const arr = new Float32Array(frames * 4);
      let last = null;
      // Fingers that never move are left to the rest pose (saves a track).
      let moves = false;
      c.poses.forEach((p, f) => {
        const parent = rig.by[n].parent.name;
        const q = (p[parent] ? p[parent].q : rig.by[parent].q).clone().invert().multiply(p[n].q).normalize();
        if (last && q.dot(last) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        if (last && q.angleTo(last) > 1e-3) moves = true;
        arr.set([q.x, q.y, q.z, q.w], f * 4);
        last = q;
      });
      if (!moves && FINGERS.includes(n) && rig.by[n].r.angleTo(new THREE.Quaternion(...arr.subarray(0, 4))) < 0.02) continue;
      add(nodes[n], 'rotation', arr, 'VEC4');
    }
    if (c.info) gaits[name] = c.info;
    if (c.travel) travel[name] = c.travel.map((z) => Math.round(z * 1000) / 1000);
    anim.setExtras({ loop: !!c.loop });
  }
  doc.getRoot().listScenes()[0].setExtras({ gaits, travel, sole: SOLE });
  return doc;
}
