'use client';
import { motion } from 'motion/react';
import { slotViews, type SlotView } from '@game/land/loadout';
import { commands } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { useHud, useHudShallow } from '../useHud';
import { Ring } from './Bits';

/** Slot size in CSS px. On touch 56: still 44 px on screen at the smallest HUD zoom (0.8). */
const SIZE = { touch: 56, desk: 28 };
const SHAKE = [0, -5, 5, -3, 3, 0];

/**
 * The captain's hand items ashore, in the order of land/loadout.ts (the rules the game switches with): 1 cutlass,
 * 2 flintlock, 3 powder bomb, 4 shovel, 5 musket or blunderbuss. A click or a tap takes one out. One that cannot be used
 * now says why: a lock (not bought yet), a filling ring (the next bomb), greyed (hands full), a tooltip, and a shake
 * when it is asked for anyway.
 */
export function WeaponBar({ compact = false }: { compact?: boolean }) {
  const p = useHudShallow((h) => ({
    weapon: h.player.weapon, weapons: h.player.weapons, grenade: h.player.grenade, bombIn: h.player.bombIn,
    carrying: h.player.carrying, swimming: h.player.swimming, refused: h.player.refused,
  }));
  const keys = useHud((h) => h.device) === 'keyboard';
  const slots = slotViews({
    weapon: p.weapon, owned: p.weapons ?? ['cutlass', 'pistol'], bomb: p.grenade, bombIn: p.bombIn, carrying: p.carrying, swimming: p.swimming,
  });
  const size = compact ? SIZE.touch : SIZE.desk;
  return (
    <div role="toolbar" aria-label="Hand items" className="pointer-events-auto flex items-center gap-1">
      {slots.map((s) => (
        <Slot key={s.id} s={s} size={size} showKey={keys} shake={p.refused?.weapon === s.weapon ? p.refused.n : 0} />
      ))}
    </div>
  );
}

function Slot({ s, size, showKey, shake }: { s: SlotView; size: number; showKey: boolean; shake: number }) {
  const dim = s.status === 'locked' || s.status === 'blocked';
  const icon = <Icon name={s.weapon} size={Math.round(size * 0.54)} />;
  const tip = s.reason ? `${s.name}: ${s.reason}` : showKey ? `${s.name} (${s.key})` : s.name;
  return (
    <button
      type="button"
      title={tip}
      aria-label={tip}
      aria-pressed={s.active}
      onClick={() => commands.emit({ type: 'selectWeapon', weapon: s.weapon })}
      className={`relative grid shrink-0 place-items-center rounded-full transition-colors ${
        s.active ? 'bg-gold/20 text-gold-bright ring-1 ring-gold' : dim ? 'text-parchment/30 hover:bg-white/5' : 'text-parchment/70 hover:bg-white/5'
      }`}
      style={{ width: size, height: size }}
    >
      {/* A new key replays the shake each time the game refuses this item. */}
      <motion.span key={shake} className="grid place-items-center" animate={{ x: shake ? SHAKE : 0 }} transition={{ duration: 0.4 }}>
        {s.status === 'charging' ? <Ring value={s.charge} size={size} stroke={2} color="var(--color-ember)">{icon}</Ring> : icon}
      </motion.span>
      {s.status === 'locked' && (
        <span className="absolute -bottom-0.5 -right-0.5 grid place-items-center rounded-full bg-ink p-[2px] text-parchment/70 ring-1 ring-gold/30">
          <Icon name="lock" size={Math.max(8, Math.round(size * 0.26))} />
        </span>
      )}
      {showKey && <span className="num absolute -right-0.5 -top-1 text-[8px] font-bold text-parchment/50">{s.key}</span>}
    </button>
  );
}
