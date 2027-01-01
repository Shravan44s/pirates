/**
 * Bench runner: http://127.0.0.1:<port>/dev/?m=<bench>[&q=low|medium|high|ultra][&gl=1][&hud=0]
 * A bench is game/dev/benches/<name>.ts exporting `default async (engine, params) => void | BenchHandle`.
 * Sets window.__engine, window.__ready (true once the first frames are drawn) and window.__bench (the handle).
 */
import { Engine } from '@game/core/engine';

export interface BenchHandle { [k: string]: unknown }
type Bench = (engine: Engine, params: URLSearchParams) => Promise<BenchHandle | void>;

const w = window as unknown as Record<string, unknown>;
const params = new URLSearchParams(location.search);
const benches = import.meta.glob<{ default: Bench }>('./benches/*.ts');

async function main() {
  const name = params.get('m') ?? 'sandbox';
  const load = benches[`./benches/${name}.ts`];
  if (!load) throw new Error(`No bench "${name}". Have: ${Object.keys(benches).join(', ')}`);
  const engine = await Engine.create({ canvas: document.getElementById('c') as HTMLCanvasElement });
  w.__engine = engine;
  const hud = document.getElementById('hud')!;
  if (params.get('hud') !== '0') engine.onStats = (s) => { hud.textContent = `${s.backend} ${engine.quality.tier}  ${s.fps} fps  ${s.frameMs.toFixed(1)} ms\n${s.drawCalls} draws  ${(s.triangles / 1000).toFixed(0)}k tris  pr ${s.pixelRatio.toFixed(2)}`; };
  const handle = await (await load()).default(engine, params);
  w.__bench = handle ?? {};
  engine.start();
  let n = 0;
  const wait = () => (++n > 3 ? (w.__ready = true) : requestAnimationFrame(wait));
  requestAnimationFrame(wait);
}

main().catch((e) => {
  console.error(e);
  w.__error = String(e?.stack ?? e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f66;position:fixed;inset:40px;white-space:pre-wrap">${String(e?.stack ?? e)}</pre>`);
});
