# Pirates: handover

Read `docs/ARCHITECTURE.md` first (folders, owners, contracts, conventions, budgets, testing), then `docs/PLAN.md`
(the game design). Game data: `game/src/story/data.ts`. Service contracts: `game/src/core/types.ts`.

## Commands

```
npm install
npm run bench          # engine benches (Vite), http://127.0.0.1:5190/dev/?m=sandbox
npm run dev            # website, http://localhost:3300 (the game is at /play)
npx tsc --noEmit
node tools/shot.mjs --m <bench> --t 1,4 --p "fixedres" --port 5190   # headless Chrome screenshots + stats
```

## Rules that are easy to break

- This Next.js (16.5) has breaking changes from older versions: read `node_modules/next/dist/docs/` before writing
  site code. `proxy.ts` replaces `middleware.ts`.
- Import three from `'three/webgpu'` and `'three/tsl'`; node materials and TSL only (no GLSL / ShaderMaterial).
- Rules and movement in `fixed(dt)`, visuals in `update(dt, alpha)`. Read input through `engine.input` actions.
- The disk of this machine is almost full: keep generated files small, delete temp files, never commit raw source art
  (`assets-src/` is git-ignored). Built assets go in `public/assets/<area>/`.
- Every third-party asset is CC0 or otherwise free for commercial use, and gets a line in `docs/CREDITS.md`.
- Saves and rewards are checked by the database (`supabase/migrations`): prices and rewards there must match
  `game/src/story/data.ts`.
