/**
 * A sea battle already raging between the Iron Armada and rival pirates, which the player can sail into.
 *   const b = naval.spawnBattle(center, { navy: 3, pirates: 2, level: 2 });
 *   b.on((e) => { if (e.type === 'end') ... });   // 'sunk' | 'surrendered' | 'joined' | 'end'
 * The pirates are under truce: they leave the player alone unless the player's side hits them. The battle ends when
 * one side is all sunk, sinking, struck or gone; `winner` is the faction still fighting.
 */
import type * as THREE from 'three/webgpu';
import type { Ship } from './ship';

export type BattleEvent =
  | { type: 'sunk'; ship: Ship; byPlayer: boolean }
  | { type: 'surrendered'; ship: Ship }
  /** The player's side traded shots with one of the battle's ships. */
  | { type: 'joined'; ship: Ship }
  | { type: 'end'; winner: 'navy' | 'pirate' | 'none' };

export interface BattleOptions {
  navy: number;
  pirates: number;
  /** Difficulty 1..5. */
  level?: number;
  /** Rival pirates leave the player alone until hit (default true). */
  truce?: boolean;
}

export class Battle {
  joined = false;
  over = false;
  winner: 'navy' | 'pirate' | 'none' | null = null;
  private readonly listeners = new Set<(e: BattleEvent) => void>();
  private readonly seen = new Map<Ship, 'sinking' | 'struck'>();

  constructor(readonly center: THREE.Vector3, readonly navy: Ship[], readonly pirates: Ship[]) {}

  get ships() { return [...this.navy, ...this.pirates]; }

  /** Listen to the battle's events; returns an unsubscribe function. */
  on(fn: (e: BattleEvent) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  /** Ships of one side still fighting. */
  fighting(side: 'navy' | 'pirate') {
    return (side === 'navy' ? this.navy : this.pirates).filter((s) => s.alive && !s.surrendered && !s.boarded && s.model.root.parent);
  }

  private emit(e: BattleEvent) { for (const f of this.listeners) f(e); }

  /** Called by the naval system every step. */
  tick() {
    if (this.over) return;
    for (const s of this.ships) {
      const was = this.seen.get(s);
      if (!was && (s.sinking || s.sunk)) { this.seen.set(s, 'sinking'); this.emit({ type: 'sunk', ship: s, byPlayer: s.lastAttacker?.faction === 'player' }); }
      else if (!was && s.surrendered) { this.seen.set(s, 'struck'); this.emit({ type: 'surrendered', ship: s }); }
      else if (was === 'struck' && s.sinking) { this.seen.set(s, 'sinking'); this.emit({ type: 'sunk', ship: s, byPlayer: s.lastAttacker?.faction === 'player' }); }
      if (!this.joined && (s.lastAttacker?.faction === 'player' || s.playerCredit > 0)) {
        this.joined = true;
        this.emit({ type: 'joined', ship: s });
      }
    }
    const n = this.fighting('navy').length, p = this.fighting('pirate').length;
    if (n === 0 || p === 0) {
      this.over = true;
      this.winner = n ? 'navy' : p ? 'pirate' : 'none';
      this.emit({ type: 'end', winner: this.winner });
    }
  }
}
