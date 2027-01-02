/** Entry point the website calls. Builds the engine, every system and the game flow; returns a cleanup function. */
import { Engine } from './core/engine';
import { Audio } from './core/audio';
import { Environment } from './render/environment';
import { Ocean } from './render/ocean';
import { Post } from './render/post';
import { Cinema } from './cinema/cinema';
import { Vfx } from './render/vfx';
import { Islands } from './world/islands';
import { Naval } from './sea/naval';
import { Land } from './land/land';
import { Game } from './game/game';
import { Coop } from './net/coop';
import { LocalTransport, SupabaseTransport } from './net/transport';
import { cloud } from './game/cloud';
import { getBrowserClient } from '../../lib/supabase/client';
import { bridge, commands, hud } from './ui-bridge/store';

const step = (progress: number, label: string) => hud.set({ loading: { progress, label } });

export async function boot(canvas: HTMLCanvasElement) {
  hud.set({ mode: 'loading' });
  step(0.05, 'Waking the ship\u2019s boy');
  const engine = await Engine.create({ canvas });
  bridge.input = engine.input;

  step(0.15, 'Painting the sky');
  const env = engine.add(new Environment(engine.scene, engine));
  const ocean = engine.add(new Ocean(engine.scene, engine));
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  vfx.ocean = ocean;
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  env.onLightning = (d: number) => audio.play('thunder', { volume: Math.max(0.25, 1 - d / 3000) });

  step(0.3, 'Raising the islands');
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  const sb = islands.seabed;
  if (sb && ocean.setSeabed) ocean.setSeabed(sb.texture, sb.minX, sb.minZ, sb.size);

  step(0.45, 'Rigging the fleet');
  const naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
  const land = engine.add(new Land({ engine, env, vfx, audio, islands, ocean }));
  // Co-op: rooms over Supabase Realtime in the site, or between tabs of this browser without it.
  const coop = engine.add(new Coop({
    transport: () => { const c = getBrowserClient(); return c ? new SupabaseTransport(c) : new LocalTransport(); },
    name: () => cloud.state.profile.captainName || 'Captain',
  }));
  coop.attach({ engine, islands, land, naval });
  await land.load((p) => step(0.45 + p * 0.4, 'Mustering the crew'));

  step(0.9, 'Reading the charts');
  const post = engine.add(new Post(engine));
  naval.post = post;
  // Cutscenes borrow the camera from whichever system has it and hand it back to the same one.
  let owner: 'sea' | 'land' | null = null;
  const cinema = new Cinema({
    engine, env, ocean, islands, naval, vfx, audio, land, post,
    take: () => {
      owner = naval.camera.enabled ? 'sea' : 'land';
      naval.setControlsEnabled(false);
      naval.camera.disable();
      land.setCameraActive(false);
    },
    give: () => {
      if (owner === 'sea') { naval.camera.enable(); naval.setControlsEnabled(true); }
      else if (owner === 'land') land.setCameraActive(true);
      owner = null;
    },
  });
  const game = new Game({ engine, env, post, audio, islands, naval, land, coop, cinema });
  engine.add(game);
  await game.init();
  engine.start();
  // Test handle for automated play-throughs (development builds only).
  if (process.env.NODE_ENV !== 'production') Object.assign(window, { __game: { game, engine, naval, land, islands, env, hud, commands, coop, cinema } });

  return () => {
    game.dispose();
    bridge.input = null;
    engine.dispose();
  };
}
