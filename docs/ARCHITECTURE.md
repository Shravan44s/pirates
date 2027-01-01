# Pirates: how the code fits together

A 3D pirate adventure in the browser (phone + laptop). Sail the Gilded Reach, fight ships, land on islands, dig up treasure,
fight on land, upgrade your ship. Story: *The Drowned Crown* (see `docs/PLAN.md`).

Stack: Next.js 16.5 + React 19.3 (site and interface), three.js r188 `WebGPURenderer` with TSL shaders (WebGPU first,
automatic WebGL2 fallback), Rapier 0.21 (SIMD), Zustand (game to UI bridge), Supabase (accounts, saves, economy), Vercel.

## Folders and owners

| Path | What | Owner |
| --- | --- | --- |
| `app/`, `components/`, `lib/`, `public/` (icons, manifest) | Website, menus, HUD, touch controls, fullscreen, PWA | UI agent |
| `supabase/` | Tables, RLS, reward/purchase functions, tests | Backend (UI agent) |
| `game/src/core/` | Engine, loop, input, quality, physics, shared types | Lead (audio agent owns `core/audio*`) |
| `game/src/render/` | Sky, time of day, weather, ocean, post-processing, particles (VFX) | Sea & sky agent |
| `game/src/sea/` | Ship models, sails, sailing physics, cannons, naval combat, enemy ships | Ships agent |
| `game/src/world/` | Island terrain, texturing, vegetation, props, forts, dig sites | Islands agent |
| `game/src/land/`, `tools/build-characters.mjs` | Pirate characters, animation, on-foot control, digging, melee and pistol, land enemies | Characters agent |
| `game/src/game/`, `game/src/boot.ts`, `game/src/story/` | Game flow, modes (sea/land/port), operations, economy, saving | Lead |
| `game/src/ui-bridge/store.ts` | HUD state + commands (the only shape the UI and game share) | Lead (add optional fields only) |
| `game/dev/benches/` | One test scene per part: `sea.ts`, `ship.ts`, `island.ts`, `pirate.ts`, ... | Each agent its own |
| `public/assets/<area>/` | Built, compressed game assets (GLB, textures, audio) | Each agent its own area |
| `assets-src/` (git-ignored) | Raw CC0 source art: `ubc/` bodies, `outfits/` clothes, `ual1/` + `ual2/` animations | read-only |

## Contracts

`game/src/core/types.ts` defines every service: `EnvironmentAPI`, `OceanAPI`, `VfxAPI`, `AudioAPI`, `IslandsAPI`, `Tickable`,
`Quality`. **Build exactly what they say.** If one is missing something, add an optional member; never change or remove one.
Each service has a placeholder implementation already (`render/environment.ts`, `render/ocean.ts`, `render/vfx.ts`,
`core/audio.ts`, `world/islands.ts`) so every part can be built and tested before the others exist. The owner replaces it
with the real one, keeping the class name and constructor shape `(scene: THREE.Scene, ...extra)`.

Game data (ship classes, upgrades, prices, ammo, loot values, the island map) lives in `game/src/story/data.ts`. Use it; don't
copy numbers.

## Conventions

- Metres, seconds, radians. Y up. Sea level y = 0. Yaw 0 faces +Z and grows towards +X: forward = `(sin(yaw), 0, cos(yaw))`.
- Import three from `'three/webgpu'`, nodes from `'three/tsl'`, addons from `'three/addons/...'`. Never import `'three'`.
- Materials are node materials (`MeshStandardNodeMaterial`, `MeshPhysicalNodeMaterial`, `SpriteNodeMaterial`...). Custom shading
  is TSL (`colorNode`, `positionNode`, `normalNode`, `emissiveNode`, `Fn(...)`). **No `ShaderMaterial`, no GLSL, no
  `onBeforeCompile`**: the WebGPU renderer can't run them. The same TSL runs on WebGPU and on the WebGL2 fallback.
  Compute shaders only work on WebGPU: anything that uses them needs a non-compute path for WebGL2.
- `fixed(dt)` (60 Hz) for movement, rules, physics forces. `update(dt, alpha)` per frame for visuals; interpolate moving
  visuals with `alpha`. Smooth with `damp()` from `core/math.ts`, never a per-frame `lerp(a, b, 0.1)`.
- Read input through `engine.input` actions (`down`, `consume`, `axis.move`, `look`), never keys. Touch and gamepad go
  through the same place.
- Randomness that shapes the world comes from a seeded `Rng` (`core/math.ts`), so a seed always gives the same world.
- Allocate in constructors, not in `fixed`/`update`. Reuse module-level scratch vectors.
- Lights: the sun (`DirectionalLight`, cascaded shadows) and one hemisphere/ambient light. Avoid point/spot lights; never add
  lights after the scene is built (every material recompiles and the game stutters). Fake lamps, windows, muzzle flashes
  and fire with emissive materials + bloom + particles.
- Named exports, no `any`, no unused code. Comments say why, in plain English. Keep files under about 700 lines.
- No new npm packages without saying so in your report (everything planned is installed: three, rapier, zustand, motion,
  supabase, zod, tailwind, gltf-transform, meshoptimizer, sharp, playwright, vitest, pglite).

## The look

Grounded, cinematic realism with a slightly heightened grade: warm golden sunlight, deep turquoise shallows over white sand,
dark teal deep water, lush greens, weathered wood, brass and rope. Physically based materials (roughness/metalness). Big
readable silhouettes first, then secondary shapes and small details on everything (rivets, rope coils, barnacles, moss,
wear on edges). Fog and atmosphere eat the distance. Nothing should look like default grey boxes.

Textures: generate in code (canvas/TSL noise) or use CC0 scans from Poly Haven (`https://api.polyhaven.com`, CC0). 1K on
phones, 2K max anywhere, WebP or KTX2, compressed. Every third-party asset gets a line in `docs/CREDITS.md`
(name, author, license, URL).

## Budgets

| | Phone (low/medium) | Laptop (high) | Gaming PC (ultra) |
| --- | --- | --- | --- |
| Frame rate | 30 fps | 60 fps | 60+ fps |
| Draw calls | 150 | 350 | 500 |
| Triangles | 400k | 1.5M | 3M |

Multiply instance and particle counts by `engine.quality.density`. Merge or instance anything repeated. First playable
download about 25 MB; each island's detail streams when the ship approaches. GLBs are meshopt-compressed
(`@gltf-transform`), textures WebP/KTX2.

## Testing without a person

```
npm run bench                     # Vite bench server, http://127.0.0.1:5190/dev/?m=<bench>  (PORT=5191 npm run bench for another)
node tools/shot.mjs --m sea --t 1,4 --p "q=high&fixedres" --out shots/sea --port 5190
npx tsc --noEmit                  # type-check everything
npx next build                    # the website (lead only; it writes .next/)
```

`tools/shot.mjs` drives the installed Google Chrome headless on real WebGPU (add `--gl` for the WebGL2 fallback, `--size
390x844 --touch` for a phone). It prints backend, fps, draw calls, triangles and console errors for each screenshot. **Look at
your screenshots** (Read the JPG) and iterate until it looks right. `--eval "<js>"` runs code in the page after load:
`window.__engine` is the engine, `window.__bench` is what your bench returned.

A bench is `game/dev/benches/<name>.ts` exporting `default async (engine, params) => handle`. Query params:
`q=low|medium|high|ultra`, `gl=1`, `fixedres` (turns off adaptive resolution), `hud=0`, plus your own.
