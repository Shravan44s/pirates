/**
 * The lookout: calls shoals under the bow (depth under 4 m within 60 m ahead), reports running aground on a reef, warns
 * when a fort's guns can reach the ship and when a rival captain comes hunting, and keeps the boss bar (hud.boss) for
 * the nearest rival captain. Each warning goes to `onHazard`, or onto hud.hazard for a few seconds when that is unset.
 */
import { hud } from '../ui-bridge/store';
import { FORT_RANGE, type Fort } from './fort';
import type { NavalContext, Ship } from './ship';

export type HazardKind = 'reef' | 'fort' | 'rival';

export class Lookout {
  onHazard?: (kind: HazardKind, text: string) => void;
  private lookoutT = 0;
  private shoalT = 0;
  private scrapeT = 0;
  private hazardClear: ReturnType<typeof setTimeout> | null = null;
  private readonly warned = new WeakSet<object>();
  private bossHud = false;

  constructor(private ctx: NavalContext) {}

  /** Hurdles: the lookout calls shoals under the bow, the ship scrapes a reef, fort guns and rival captains. */
  tick(dt: number, p: Ship, ships: readonly Ship[], forts: readonly Fort[]) {
    this.shoalT -= dt;
    this.scrapeT -= dt;
    if (p.aground && Math.abs(p.speed) > 1 && this.scrapeT <= 0) {
      this.scrapeT = 4;
      this.hazard('reef', 'Aground on the reef! Hard over and get off her');
    }
    this.lookoutT -= dt;
    if (this.lookoutT > 0) return;
    this.lookoutT = 0.3;
    const { islands } = this.ctx;
    if (this.shoalT <= 0 && p.speed > 3 && !p.aground) {
      // Sample a fan ahead of the bow out to 60 m.
      let shoal = false;
      for (let r = 15; r <= 60 && !shoal; r += 9) {
        for (const off of [-0.25, 0, 0.25]) {
          const a = p.heading + off;
          if (islands.depthAt(p.position.x + Math.sin(a) * r, p.position.z + Math.cos(a) * r) < 4) { shoal = true; break; }
        }
      }
      if (shoal) {
        this.shoalT = 8;
        this.ctx.audio.play('ship_bell', { pos: p.position, volume: 0.9 });
        this.hazard('reef', 'Shoals ahead! Bear away!');
      }
    }
    for (const f of forts) {
      if (!f.alive || this.warned.has(f)) continue;
      if (f.position.distanceTo(p.position) < FORT_RANGE + 60) { this.warned.add(f); this.hazard('fort', `${f.name}: her guns can reach you!`); }
    }
    let boss: Ship | null = null;
    for (const s of ships) {
      if (!s.boss || !s.alive || s.surrendered) continue;
      const d = s.position.distanceTo(p.position);
      if (d < 700) boss = s;
      if (d < 600 && !this.warned.has(s)) { this.warned.add(s); this.hazard('rival', `${s.name} is hunting you!`); this.ctx.audio.play('drum_alert'); }
    }
    if (boss) { hud.set({ boss: { name: boss.name, hp: Math.round(boss.hull), maxHp: boss.maxHull } }); this.bossHud = true; }
    else if (this.bossHud) { hud.set({ boss: null }); this.bossHud = false; }
  }

  hazard(kind: HazardKind, text: string) {
    if (this.onHazard) { this.onHazard(kind, text); return; }
    hud.set({ hazard: { kind, text } });
    if (this.hazardClear) clearTimeout(this.hazardClear);
    this.hazardClear = setTimeout(() => { if (hud.get().hazard?.text === text) hud.set({ hazard: null }); }, 3500);
  }
}
