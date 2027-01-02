/**
 * A treasure hunt with a map: the map shows the island, its landmarks, the clue and a circle (25-40 m) somewhere around
 * the chest, never centred on it. Inside the circle a hot/cold gauge warms as the captain nears the spot; interact (or
 * attack with the shovel in hand) makes a test scoop, and where the blade bites says how close it is. A scoop within
 * 2.5 m of the chest hits wood, and digging (dig.ts) takes over from there: keep holding interact.
 *
 *   land.hunt.start({ site, island, title: 'The Gull's Rest hoard' });
 *   land.hunt.onFound = (siteId) => ...;   // the chest was opened
 *
 * HUD: hud.treasureMap (the map, `found` once opened), hud.hunt (heat 0..1 + label, only inside the circle), the
 * 'Search' hold prompt through land's prompt.
 */
import * as THREE from 'three/webgpu';
import { Rng, clamp } from '../core/math';
import type { AudioAPI, DigSite, IslandInfo, VfxAPI } from '../core/types';
import type { Engine } from '../core/engine';
import { hud } from '../ui-bridge/store';
import type { GroundFn } from './character';
import type { Dig, Prompt } from './dig';
import type { Player } from './player';
import { STANCE } from './shovel';

export interface HuntOptions {
  site: DigSite;
  island: IslandInfo;
  /** The map's title, e.g. "Hale's pay chest". */
  title?: string;
  /** The circle's radius in metres (default 25..40 by the island's size). */
  radius?: number;
  /** Overrides the site's own clue. */
  clue?: string;
}

const FIND = 2.5;

export interface HuntServices {
  engine: Engine;
  vfx: VfxAPI;
  audio: AudioAPI;
  ground: GroundFn;
  dig: Dig;
  player: () => Player | null;
}

export class Hunt {
  /** The chest was opened. */
  onFound: ((siteId: string) => void) | null = null;
  site: DigSite | null = null;
  /** The map's circle (world metres). */
  readonly circle = { x: 0, z: 0, r: 0 };
  prompt: Prompt = null;
  /** Searches made, and the last one's verdict (for tests). */
  searches = 0;
  lastVerdict = '';

  private found = false;
  /** A test scoop is under way. */
  private probing = false;
  private inside = false;
  private shownHeat = '';

  constructor(private s: HuntServices) {}

  get active() { return this.site !== null && !this.found; }
  /** Whether the search has turned up the chest (digging may start). */
  get revealed() { return !!this.site && !this.s.dig.hidden; }

  start(o: HuntOptions) {
    this.stop();
    const { site, island } = o;
    this.site = site;
    this.found = false;
    this.searches = 0;
    this.s.dig.begin(site);
    this.s.dig.hidden = true;
    // The circle is drawn around a point offset from the chest, so the chest is never at its centre.
    const rng = new Rng(`hunt-${site.id}`);
    const r = o.radius ?? clamp(island.radius * 0.18, 25, 40);
    const a = rng.range(0, Math.PI * 2), off = rng.range(0.3, 0.62) * r;
    this.circle.x = site.pos.x + Math.cos(a) * off;
    this.circle.z = site.pos.z + Math.sin(a) * off;
    this.circle.r = r;
    hud.set({
      treasureMap: {
        island: island.name,
        title: o.title ?? `Treasure of ${island.name}`,
        clue: o.clue ?? site.clue,
        landmarks: (island.landmarks ?? []).map((l) => ({ name: l.name, x: l.pos.x, z: l.pos.z })),
        x: this.circle.x, z: this.circle.z, radius: r,
        outline: outline(island, this.s.ground),
        found: false,
      },
      hunt: null,
    });
  }

  /** Puts the map away (leaving the island). */
  stop() {
    this.probing = false;
    this.site = null;
    this.prompt = null;
    this.inside = false;
    this.shownHeat = '';
    hud.set({ hunt: null, treasureMap: null });
  }

  /** Dig reports a chest opened. */
  chestOpened(siteId: string) {
    if (!this.site || this.site.id !== siteId || this.found) return;
    this.found = true;
    this.prompt = null;
    const m = hud.get().treasureMap;
    hud.set({ hunt: null, treasureMap: m ? { ...m, found: true } : null });
    this.onFound?.(siteId);
  }

  fixed() {
    this.prompt = null;
    const p = this.s.player(), site = this.site;
    if (!p || !site || this.found) return;
    const input = this.s.engine.input;
    const inCircle = Math.hypot(p.pos.x - this.circle.x, p.pos.z - this.circle.z) < this.circle.r + 2;
    const d = Math.hypot(p.pos.x - site.pos.x, p.pos.z - site.pos.z);
    if (inCircle !== this.inside) { this.inside = inCircle; if (!inCircle) { this.shownHeat = ''; hud.set({ hunt: null }); } }
    if (inCircle || this.revealed) this.showHeat(d);
    if (this.revealed || !inCircle || !p.alive || p.carrying || p.isSwimming) return;
    const canStart = !p.locked && p.action === 'free';
    if (this.probing || canStart) this.prompt = { text: 'Search', action: 'interact', hold: true, progress: this.probing ? p.rig.progress : 0 };
    // Held, the scoops go on one after another.
    if (!this.probing && canStart && input.down('interact')) this.search(p);
    if (this.probing) input.consume('interact');
  }

  /** Attack with the shovel in hand inside the circle: search. True if it took the job. */
  useShovel() {
    const p = this.s.player();
    if (!p || !this.site || this.found || this.revealed || this.probing) return false;
    if (Math.hypot(p.pos.x - this.circle.x, p.pos.z - this.circle.z) >= this.circle.r + 2) return false;
    this.search(p);
    return this.probing;
  }

  private showHeat(d: number) {
    const heat = clamp(1 - (d - FIND) / (this.circle.r * 1.3), 0, 1);
    const label = d < FIND || this.revealed ? 'Dig here!' : d < 8 ? 'Hot' : d < 18 ? 'Warm' : 'Cold';
    const key = `${label}:${Math.round(heat * 40)}`;
    if (key === this.shownHeat) return;
    this.shownHeat = key;
    hud.set({ hunt: { heat: this.revealed ? 1 : Math.round(heat * 100) / 100, label } });
  }

  /** A test scoop just in front of him: where the blade bites tells how close the chest is. */
  private search(p: Player) {
    const at = new THREE.Vector3(p.pos.x + Math.sin(p.yaw) * STANCE, 0, p.pos.z + Math.cos(p.yaw) * STANCE);
    at.y = this.s.ground(at.x, at.z);
    this.probing = p.scoop(at, 'test', {
      bite: (tip) => this.probe(tip),
      end: () => { this.probing = false; },
    });
  }

  /** The blade goes in: how close is it? */
  private probe(at: THREE.Vector3) {
    const site = this.site;
    if (!site || this.found) return;
    this.searches++;
    const d = Math.hypot(at.x - site.pos.x, at.z - site.pos.z);
    if (d < FIND) {
      this.lastVerdict = 'The shovel hits wood!';
      this.s.audio.play('chest_open', { pos: at, volume: 0.35, rate: 1.6 });
      // Keep holding interact: the dig begins when this scoop is out.
      this.s.dig.reveal();
    } else this.lastVerdict = d < 6 ? 'Loose sand... it must be very close!' : d < 14 ? 'Just sand... but warmer.' : 'Just sand...';
    hud.toast(this.lastVerdict, d < FIND ? 'loot' : 'info', 2200);
  }
}

/** The coastline as a closed polygon: from the centre outwards along 64 bearings, the last point above the water. */
function outline(island: IslandInfo, ground: GroundFn) {
  const pts: { x: number; z: number }[] = [];
  const c = island.center, max = island.radius * 1.8;
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2, sx = Math.sin(a), sz = Math.cos(a);
    let last = 0;
    for (let r = 0; r <= max; r += 3) if (ground(c.x + sx * r, c.z + sz * r) > 0.1) last = r;
    pts.push({ x: Math.round(c.x + sx * last), z: Math.round(c.z + sz * last) });
  }
  return pts;
}
