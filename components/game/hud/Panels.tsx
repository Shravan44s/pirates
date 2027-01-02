'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AMMO } from '@game/story/data';
import { commands, type Ammo, type Weapon } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { ActionGlyph } from '@/components/ui/Glyph';
import { useHud, useHudShallow } from '../useHud';
import { Bar, Caption, CountUp, Ring, SPRING } from './Bits';

const AMMO_ORDER: Ammo[] = ['round', 'chain', 'grape', 'fire'];
const AMMO_COLOR: Record<Ammo, string> = { round: '#d9c8a2', chain: '#a8e6ff', grape: '#e8c14a', fire: '#ff8a3d' };

/** One broadside: a ring that fills while the guns reload, bright when ready. */
function Broadside({ side, ready, device }: { side: 'port' | 'starboard'; ready: number; device: 'keyboard' | 'gamepad' | 'touch' }) {
  const ok = ready >= 1;
  return (
    <div className="flex flex-col items-center gap-1">
      <Ring value={ready} size={48} stroke={3.5} color={ok ? 'var(--color-gold)' : 'rgba(232,182,76,.55)'}>
        <motion.span animate={{ scale: ok ? 1 : 0.86, opacity: ok ? 1 : 0.5 }} transition={SPRING} className={ok ? 'text-gold-bright' : 'text-parchment'}>
          <Icon name="cannon" size={22} className={side === 'port' ? '-scale-x-100' : ''} />
        </motion.span>
      </Ring>
      <div className="flex items-center gap-1">
        {device !== 'touch' && <ActionGlyph action={side === 'port' ? 'fireLeft' : 'fireRight'} device={device} size={18} />}
        <Caption className="text-[9px]">{side === 'port' ? 'Port' : 'Stbd'}</Caption>
      </div>
    </div>
  );
}

export function ShipPanel({ compact = false }: { compact?: boolean }) {
  const s = useHudShallow((h) => ({
    name: h.ship.name, hull: h.ship.hull, maxHull: h.ship.maxHull, sails: h.ship.sails, level: h.ship.sailLevel, kn: h.ship.speedKnots,
    left: h.ship.leftReady, right: h.ship.rightReady, ammo: h.ship.ammo, crew: h.ship.crew, maxCrew: h.ship.maxCrew, fire: h.ship.onFire, anchored: h.ship.anchored,
  }));
  const device = useHud((h) => h.device);
  const ownedAmmo = useHud((h) => h.owned?.ammo);

  return (
    <div className={`hud-panel relative flex items-center gap-3 rounded-2xl ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
      {!compact && <Broadside side="port" ready={s.left} device={device} />}
      <div className={compact ? 'w-[150px]' : 'w-[min(230px,30cqw)] min-w-[170px]'}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate font-engraved text-[12px] font-bold tracking-[0.12em] text-parchment/90">{s.name}</span>
          <span className="flex items-baseline gap-1">
            <span className="num font-sans text-[22px] font-extrabold leading-none text-parchment">{s.kn.toFixed(1)}</span>
            <span className="text-[10px] font-bold text-parchment/50">KN</span>
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          {[1, 2, 3].map((l) => (
            <motion.span
              key={l}
              animate={{ opacity: s.level >= l ? 1 : 0.22, scaleY: s.level >= l ? 1 : 0.7 }}
              transition={SPRING}
              className="h-2 flex-1 origin-bottom rounded-[3px] bg-gradient-to-b from-parchment to-vellum"
            />
          ))}
          <AnimatePresence>
            {s.anchored && (
              <motion.span initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} className="ml-1 text-foam" title="Anchored">
                <Icon name="anchor" size={14} />
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="mt-2 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1.5">
          <Caption className="text-[9px]">Hull</Caption>
          <Bar value={s.hull} max={s.maxHull} color="linear-gradient(90deg,#8c2a1e,#e0574a)" glow="rgba(224,87,74,.5)" />
          <span className="num text-[10px] font-bold text-parchment/70">{Math.round(s.hull)}</span>
          <Caption className="text-[9px]">Sails</Caption>
          <Bar value={s.sails} max={1} color="linear-gradient(90deg,#b9a47a,#f1e4c6)" height={4} />
          <span className="num text-[10px] font-bold text-parchment/70">{Math.round(s.sails * 100)}%</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-parchment/55">
          <span className="flex items-center gap-1"><Icon name="crew" size={12} /> <span className="num">{s.crew}/{s.maxCrew}</span></span>
          <AnimatePresence>
            {s.fire && (
              <motion.span initial={{ opacity: 0 }} animate={{ opacity: [1, 0.5, 1] }} exit={{ opacity: 0 }} transition={{ repeat: Infinity, duration: 1 }} className="flex items-center gap-1 font-bold text-ember">
                <Icon name="fire" size={12} /> On fire
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>
      {!compact && <Broadside side="starboard" ready={s.right} device={device} />}
      {/* ammo */}
      <div className={`ml-0.5 flex-col gap-1 border-l border-gold/15 pl-3 ${compact ? 'hidden' : 'flex'}`}>
        {AMMO_ORDER.map((a) => {
          const locked = ownedAmmo ? !ownedAmmo.includes(a) : a !== 'round';
          const on = s.ammo === a;
          return (
            <button
              key={a}
              disabled={locked}
              onClick={() => commands.emit({ type: 'selectAmmo', ammo: a })}
              title={AMMO[a].name}
              className={`relative grid h-[26px] w-[26px] place-items-center rounded-full transition-colors ${on ? 'bg-gold/20 ring-1 ring-gold' : 'hover:bg-white/5'} ${locked ? 'opacity-25' : ''}`}
              style={{ color: AMMO_COLOR[a] }}
            >
              <Icon name={a} size={15} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

const WEAPONS: { id: Weapon; icon: string; key: string }[] = [
  { id: 'cutlass', icon: 'cutlass', key: '1' },
  { id: 'pistol', icon: 'pistol', key: '2' },
  { id: 'bomb', icon: 'bomb', key: '3' },
  { id: 'shovel', icon: 'shovel', key: '' },
];

export function PlayerPanel({ compact = false }: { compact?: boolean }) {
  const p = useHudShallow((h) => ({ ...h.player }));
  const device = useHud((h) => h.device);
  return (
    <div className={`hud-panel flex items-center gap-3.5 rounded-2xl ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
      <Ring value={p.weapon === 'pistol' ? (p.reloading ? 0.35 : p.ammo / Math.max(1, p.maxAmmo)) : 1} size={compact ? 44 : 54} stroke={3} color={p.reloading ? 'var(--color-ember)' : 'var(--color-gold)'}>
        <AnimatePresence mode="popLayout">
          <motion.span key={p.weapon} initial={{ opacity: 0, rotate: -40, scale: 0.6 }} animate={{ opacity: 1, rotate: 0, scale: 1 }} exit={{ opacity: 0, rotate: 40, scale: 0.6 }} transition={SPRING} className="text-gold-bright">
            <Icon name={WEAPONS.find((w) => w.id === p.weapon)?.icon ?? 'cutlass'} size={26} />
          </motion.span>
        </AnimatePresence>
        {p.weapon === 'pistol' || p.weapon === 'bomb' ? (
          <span className="num absolute -bottom-1 -right-1 rounded-full bg-ink px-1.5 text-[10px] font-extrabold text-parchment ring-1 ring-gold/40">
            {p.reloading ? '…' : `${p.ammo}`}
          </span>
        ) : null}
      </Ring>
      <div className={compact ? 'w-[150px]' : 'w-[min(230px,30cqw)] min-w-[170px]'}>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-blood"><Icon name="heart" size={13} /><Caption className="text-[9px] text-parchment/70">Health</Caption></span>
          <span className="num text-[11px] font-bold text-parchment/80">{Math.round(p.hp)}<span className="text-parchment/40">/{p.maxHp}</span></span>
        </div>
        <Bar className="mt-1" value={p.hp} max={p.maxHp} color="linear-gradient(90deg,#7d1f16,#e0574a)" glow="rgba(224,87,74,.55)" height={8} />
        <Bar className="mt-1.5" value={p.stamina} max={1} color="linear-gradient(90deg,#2a8a8f,#bfe6e2)" height={4} danger={0.15} />
        <div className={`mt-2 items-center gap-1.5 ${compact ? 'hidden' : 'flex'}`}>
          {WEAPONS.map((w) => (
            <button
              key={w.id}
              onClick={() => commands.emit({ type: 'selectWeapon', weapon: w.id })}
              className={`relative grid h-7 w-7 place-items-center rounded-full transition-colors ${p.weapon === w.id ? 'bg-gold/20 text-gold-bright ring-1 ring-gold' : 'text-parchment/60 hover:bg-white/5'}`}
              title={w.id}
            >
              <Icon name={w.icon} size={15} />
              {device === 'keyboard' && w.key && <span className="absolute -right-0.5 -top-1 text-[8px] font-bold text-parchment/50">{w.key}</span>}
            </button>
          ))}
          <AnimatePresence>
            {p.carrying && (
              <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="ml-auto flex items-center gap-1 text-[10px] font-bold text-gold">
                <Icon name="chest" size={13} /> Carrying
              </motion.span>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

const CURRENCY = [
  { k: 'gold' as const, icon: 'coin', color: 'text-gold-bright', glow: 'rgba(232,182,76,.8)' },
  { k: 'jewels' as const, icon: 'jewel', color: 'text-jewel', glow: 'rgba(79,209,165,.8)' },
  { k: 'diamonds' as const, icon: 'diamond', color: 'text-diamond', glow: 'rgba(168,230,255,.8)' },
];

/** Gold, jewels and diamonds. A coin pops when its count goes up. */
export function Wallet({ compact = false }: { compact?: boolean }) {
  const w = useHudShallow((h) => ({ ...h.wallet }));
  return (
    <div className={`glass-soft flex items-center rounded-full ${compact ? 'gap-2.5 px-3 py-1.5' : 'gap-4 px-4 py-2'}`}>
      {CURRENCY.map((c) => (
        <WalletItem key={c.k} value={w[c.k]} icon={c.icon} color={c.color} glow={c.glow} />
      ))}
    </div>
  );
}

function WalletItem({ value, icon, color, glow }: { value: number; icon: string; color: string; glow: string }) {
  const prev = useRef(value);
  const [pop, setPop] = useState(0);
  useEffect(() => {
    if (value > prev.current) setPop((p) => p + 1);
    prev.current = value;
  }, [value]);
  return (
    <span className="flex items-center gap-1.5">
      <motion.span
        key={pop}
        initial={pop ? { scale: 1.6, filter: `drop-shadow(0 0 8px ${glow})` } : false}
        animate={{ scale: 1, filter: 'drop-shadow(0 0 0px transparent)' }}
        transition={{ type: 'spring', stiffness: 300, damping: 14 }}
        className={color}
      >
        <Icon name={icon} size={16} />
      </motion.span>
      <CountUp value={value} className="text-[13px] font-extrabold text-parchment" />
    </span>
  );
}
