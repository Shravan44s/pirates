// Builds the pirate characters and their animations into public/assets/characters/.
//
//   node tools/build-characters.mjs [--only anims|bodies]
//
// Sources (all CC0 by Quaternius, in assets-src/, never committed):
//   ubc/Male.glb, ubc/Female.glb                  Universal Base Characters
//   outfits/*.gltf + T_Peasant_* / T_Ranger_*     Modular Character Outfits (Fantasy)
//   ual1/AnimationLibrary_Godot_Standard.glb      Universal Animation Library (Rigify rig, retargeted)
//   ual2/UAL2_Standard.glb                        Universal Animation Library 2 (same bone names, different rest pose)
// Outputs:
//   anims.glb                      every clip on the 65-bone rig (meshopt, quaternion filter)
//   male.glb, female.glb           body + hair + face + eyes + 13 outfit parts, one skin (meshopt)
//   outfit_color/orm/normal.webp   the outfit atlas both bodies share
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { readGltf, readRig } from './characters/io.mjs';
import { Retargeter, RIGIFY, SAME } from './characters/retarget.mjs';
import { buildClips, clipsDocument } from './characters/anims.mjs';
import { characterDocument, outfitAtlas, readCharacter } from './characters/bodies.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'assets-src');
const OUT = path.join(ROOT, 'public/assets/characters');
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? null : process.argv[i + 1]; };
const only = arg('only');

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/** Meshopt-compresses a document (quaternion / octahedral filters) and writes it. */
async function write(doc, file) {
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  if (doc.getRoot().listTextures().length) doc.createExtension(EXTTextureWebP).setRequired(true);
  const bytes = await io.writeBinary(doc);
  fs.writeFileSync(path.join(OUT, file), bytes);
  console.log(`${file}: ${(bytes.length / 1024).toFixed(0)} KB`);
}

if (!only || only === 'anims') {
  const male = readRig(readGltf(path.join(SRC, 'ubc/Male.glb')));
  const ual1 = readGltf(path.join(SRC, 'ual1/AnimationLibrary_Godot_Standard.glb'));
  const ual2 = readGltf(path.join(SRC, 'ual2/UAL2_Standard.glb'));
  const R1 = new Retargeter(ual1, readRig(ual1), male, RIGIFY);
  const R2 = new Retargeter(ual2, readRig(ual2), male, SAME);
  const clips = buildClips(R1, R2, male);
  await write(clipsDocument(clips, male), 'anims.glb');
}

if (!only || only === 'bodies') {
  for (const sex of ['male', 'female']) {
    const c = readCharacter(SRC, sex);
    await write(await characterDocument(c, sharp, sex), `${sex}.glb`);
  }
  const atlas = await outfitAtlas(sharp, SRC);
  for (const [k, buf] of Object.entries(atlas)) {
    fs.writeFileSync(path.join(OUT, `outfit_${k}.webp`), buf);
    console.log(`outfit_${k}.webp: ${(buf.length / 1024).toFixed(0)} KB`);
  }
}
