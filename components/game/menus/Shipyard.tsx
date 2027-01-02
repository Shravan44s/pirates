'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { AMMO, SHIPS, UNLOCK_TRACKS, UPGRADES, WEAPONS, weaponAt, type AmmoId, type ShipClass, type UpgradeTrack, type WeaponId } from '@game/story/data';
import { commands } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { resume, useHud, useHudShallow } from '../useHud';
import { Wallet } from '../hud/Panels';
import { Caption, glide } from '../hud/Bits';
import { Cost, MenuScreen } from './Frame';

type Purse = { gold: number; jewels: number; diamonds: number };
const canPay = (w: Purse, c: { gold: number; jewels?: number; diamonds?: number }) => w.gold >= c.gold && w.jewels >= (c.jewels ?? 0) && w.diamonds >= (c.diamonds ?? 0);

const MAX = {
  hull: Math.max(...Object.values(SHIPS).map((s) => s.hull)),
  speed: Math.max(...Object.values(SHIPS).map((s) => s.speed)),
  guns: Math.max(...Object.values(SHIPS).map((s) => s.gunsPerSide)),
  crew: Math.max(...Object.values(SHIPS).map((s) => s.crew)),
  cargo: Math.max(...Object.values(SHIPS).map((s) => s.cargo)),
};

const TRACK_ICON: Record<UpgradeTrack, string> = { hull: 'ship', sails: 'sailUp', cannons: 'cannon', crew: 'crew', blade: 'cutlass', pistol: 'pistol', vitality: 'heart',
  musket: 'musket', blunderbuss: 'blunderbuss', grenades: 'bomb', cargo: 'chest', figurehead: 'star', gear: 'user' };

const SHIP_TRACKS: UpgradeTrack[] = ['hull', 'sails', 'cannons', 'crew', 'cargo', 'figurehead'];
const CAPTAIN_TRACKS: UpgradeTrack[] = ['vitality', 'gear'];
const WEAPON_ORDER: WeaponId[] = ['cutlass', 'pistol', 'musket', 'blunderbuss', 'grenade'];

/** What is still missing to buy something, or a plain "You can afford this". */
function Afford({ wallet, cost }: { wallet: Purse; cost: { gold: number; jewels?: number; diamonds?: number } }) {
  const miss = [
    [cost.gold - wallet.gold, 'gold'], [(cost.jewels ?? 0) - wallet.jewels, 'jewels'], [(cost.diamonds ?? 0) - wallet.diamonds, 'diamonds'],
  ].filter(([n]) => (n as number) > 0) as [number, string][];
  return miss.length ? (
    <span className="text-[11px] font-semibold text-[#ff9a8a]">Need {miss.map(([n, w]) => `${n.toLocaleString('en-US')} ${w}`).join(' + ')}</span>
  ) : (
    <span className="flex items-center gap-1 text-[11px] font-bold text-jewel"><Icon name="check" size={13} /> You can afford this</span>
  );
}
const TRACK_EFFECT: Record<UpgradeTrack, string> = {
  hull: '+15% hull per level', sails: '+5% speed, +8% turning', cannons: '−10% reload, +10% damage', crew: '+20% crew: faster reload and repair',
  blade: '+15% sword damage', pistol: '+1 shot and faster reload', vitality: '+20 health per level',
  musket: 'Long-range shot; then +damage, faster reload', blunderbuss: 'Close-range spread; then +damage, faster reload',
  grenades: 'Throwable blast; then +damage, more grenades', cargo: '+25% hold per level', figurehead: '+8% crew morale per level',
  gear: 'Tougher, faster captain',
};

function StatBar({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  return (
    <div className="grid grid-cols-[62px_1fr_38px] items-center gap-2">
      <Caption className="text-[9px]">{label}</Caption>
      <div className="h-1.5 overflow-hidden rounded-full bg-black/40">
        <motion.div initial={{ width: 0 }} animate={{ width: `${(value / max) * 100}%` }} transition={{ duration: 0.9, ease: glide }} className="h-full rounded-full bg-gradient-to-r from-brass to-gold-bright" />
      </div>
      <span className="num text-right text-[11px] font-bold text-parchment/75">{text}</span>
    </div>
  );
}

/** A side view of each ship class, drawn from its mast count and length. */
function ShipSilhouette({ id }: { id: ShipClass }) {
  const s = SHIPS[id];
  const L = 60 + (s.length / 50) * 120, x0 = 100 - L / 2;
  const masts = Array.from({ length: s.masts }, (_, i) => (s.masts === 1 ? 100 : x0 + L * (0.28 + (0.46 / (s.masts - 1)) * i)));
  const h = 34 + s.length * 0.9;
  return (
    <svg viewBox="0 0 200 110" className="h-full w-full">
      <path d={`M${x0 - 14} 76 L${x0 + 6} 78 L${x0 + L - 4} 78 L${x0 + L + 4} 66 L${x0 + L + 2} 84 C ${x0 + L - 10} 96 ${x0 + 10} 98 ${x0 + 2} 88 Z`} fill="#2b1d12" stroke="#e8b64c" strokeWidth="1.2" />
      <path d={`M${x0 + 6} 78 L${x0 - 24} 64`} stroke="#e8b64c" strokeWidth="1.4" />
      {masts.map((mx, i) => {
        const top = 78 - h * (i === Math.floor(s.masts / 2) || s.masts === 1 ? 1 : 0.86);
        const w = 10 + s.length * 0.36;
        return (
          <g key={i}>
            <path d={`M${mx} 78 V${top}`} stroke="#e8b64c" strokeWidth="1.4" />
            {[0, 1, 2].slice(0, s.length > 30 ? 3 : 2).map((k) => {
              const y1 = top + 4 + k * ((78 - top - 10) / (s.length > 30 ? 3 : 2)), y2 = y1 + (78 - top - 14) / (s.length > 30 ? 3 : 2);
              const ww = w * (1 - k * -0.08);
              return <path key={k} d={`M${mx - ww / 2} ${y1} H${mx + ww / 2} Q${mx + ww / 2 + 3} ${(y1 + y2) / 2} ${mx + ww / 2} ${y2} H${mx - ww / 2} Q${mx - ww / 2 - 3} ${(y1 + y2) / 2} ${mx - ww / 2} ${y1}Z`} fill="rgba(241,228,198,.9)" stroke="#8a6a3a" strokeWidth=".6" />;
            })}
          </g>
        );
      })}
      <path d="M0 90 C 40 86 60 94 100 90 S 160 86 200 90" stroke="#2a8a8f" strokeWidth="1.2" fill="none" opacity=".7" />
    </svg>
  );
}

function Ships({ wallet }: { wallet: Purse }) {
  const owned = useHud((s) => s.owned);
  return (
    <div className="grid gap-3 gsm:grid-cols-2 gxl:grid-cols-3">
      {(Object.keys(SHIPS) as ShipClass[]).map((id, i) => {
        const s = SHIPS[id];
        const has = owned ? owned.ships.includes(id) : s.price === 0;
        const using = owned ? owned.ship === id : s.price === 0;
        const afford = wallet.gold >= s.price;
        return (
          <motion.article
            key={id}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: glide, delay: i * 0.05 }}
            className={`glass relative flex flex-col overflow-hidden rounded-[22px] p-4 ${using ? 'ring-1 ring-gold/70' : ''}`}
          >
            <div className="relative -mx-2 -mt-1 h-24 short:h-16 rounded-xl bg-gradient-to-b from-[#123540]/60 to-transparent">
              <ShipSilhouette id={id} />
              {using && <span className="engraved-label absolute right-2 top-2 rounded-full bg-gold px-2.5 py-1 text-[9px] font-bold text-ink">In use</span>}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <h3 className="font-display text-[26px] leading-none text-parchment">{s.name}</h3>
              <span className="text-[11px] text-parchment/50">{s.masts} {s.masts === 1 ? 'mast' : 'masts'} · {s.length} m</span>
            </div>
            <p className="mt-1 text-[12.5px] leading-snug text-parchment/65">{s.blurb}</p>
            <div className="mb-4 mt-3 flex flex-col gap-1.5">
              <StatBar label="Hull" value={s.hull} max={MAX.hull} text={`${s.hull}`} />
              <StatBar label="Speed" value={s.speed} max={MAX.speed} text={`${Math.round(s.speed * 1.944)}kn`} />
              <StatBar label="Turning" value={s.turn} max={1} text={`${Math.round(s.turn * 100)}`} />
              <StatBar label="Guns" value={s.gunsPerSide} max={MAX.guns} text={`${s.gunsPerSide}×2`} />
              <StatBar label="Crew" value={s.crew} max={MAX.crew} text={`${s.crew}`} />
              <StatBar label="Hold" value={s.cargo} max={MAX.cargo} text={`${s.cargo}`} />
            </div>
            <div className="mt-auto flex min-h-[52px] items-center justify-between gap-3 border-t border-white/[0.07] pt-3 thumb:min-h-[57px]">
              {has ? (
                <span className="flex items-center gap-1.5 text-[12px] font-bold text-jewel"><Icon name="check" size={15} /> Owned</span>
              ) : (
                <Cost gold={s.price} wallet={wallet} />
              )}
              {using ? null : has ? (
                <button onClick={() => commands.emit({ type: 'selectShip', id })} className="btn-ghost px-4 py-2 text-[10px] thumb:min-h-11">Take the helm</button>
              ) : (
                <button disabled={!afford} onClick={() => commands.emit({ type: 'buyShip', id })} className="btn-gold px-5 py-2 text-[11px] disabled:pointer-events-none disabled:opacity-35 disabled:grayscale thumb:min-h-11">Buy</button>
              )}
            </div>
          </motion.article>
        );
      })}
    </div>
  );
}

function Upgrades({ wallet, tracks }: { wallet: Purse; tracks: UpgradeTrack[] }) {
  const levels = useHud((s) => s.owned?.upgrades);
  return (
    <div className="grid gap-3 gmd:grid-cols-2">
      {tracks.map((t, i) => {
        const u = UPGRADES[t];
        const lv = levels?.[t] ?? 0;
        const next = u.levels[lv];
        const afford = next ? canPay(wallet, next) : false;
        return (
          <motion.article key={t} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: glide, delay: i * 0.04 }} className="glass flex items-center gap-4 rounded-[20px] p-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gold/10 text-gold-bright ring-1 ring-gold/30"><Icon name={TRACK_ICON[t]} size={24} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="truncate font-engraved text-[15px] font-bold text-parchment">{u.name}</h3>
                <div className="flex shrink-0 gap-1">
                  {u.levels.map((_, k) => (
                    <motion.span key={k} animate={{ backgroundColor: k < lv ? '#e8b64c' : 'rgba(241,228,198,.14)' }} className="h-2 w-4 rounded-sm" />
                  ))}
                </div>
              </div>
              <p className="text-[11.5px] text-parchment/50">{TRACK_EFFECT[t]}</p>
              <div className="mt-2 flex items-center justify-between gap-2">
                {next ? (
                  <>
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-parchment/85">{next.label}</p>
                      <Cost gold={next.gold} jewels={next.jewels} diamonds={next.diamonds} wallet={wallet} size={12} />
                      <Afford wallet={wallet} cost={next} />
                    </div>
                    <button disabled={!afford} onClick={() => commands.emit({ type: 'buyUpgrade', id: t })} className="btn-gold shrink-0 px-4 py-2 text-[10px] disabled:pointer-events-none disabled:opacity-35 disabled:grayscale thumb:min-h-11">
                      Level {lv + 1}
                    </button>
                  </>
                ) : (
                  <p className="flex items-center gap-1.5 text-[12px] font-bold text-gold"><Icon name="star" size={14} /> Mastered: {u.levels[4].label}</p>
                )}
              </div>
            </div>
          </motion.article>
        );
      })}
    </div>
  );
}

/** Hand weapons: what each does at the level you own, what the next level gives, and the price. */
function Weapons({ wallet }: { wallet: Purse }) {
  const levels = useHud((s) => s.owned?.upgrades);
  const max = { damage: weaponAt('grenade', 5).damage, range: weaponAt('musket', 5).range, reload: WEAPONS.musket.reload };
  return (
    <div className="grid gap-3 gmd:grid-cols-2 gxl:grid-cols-3">
      {WEAPON_ORDER.map((id, i) => {
        const w = WEAPONS[id], t = w.track, u = UPGRADES[t];
        const locked = UNLOCK_TRACKS.includes(t);
        const lv = levels?.[t] ?? 0;
        const owned = !locked || lv > 0;
        const at = weaponAt(id, locked ? Math.max(1, lv) : lv + 1);
        const next = u.levels[lv];
        const afford = next ? canPay(wallet, next) : false;
        return (
          <motion.article key={id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: glide, delay: i * 0.05 }} className={`glass relative flex flex-col rounded-[14px] p-4 ${owned ? '' : 'opacity-95'}`}>
            <div className="flex items-start gap-3">
              <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-xl ring-1 ${owned ? 'bg-gold/10 text-gold-bright ring-gold/30' : 'bg-white/[0.04] text-parchment/40 ring-white/10'}`}><Icon name={TRACK_ICON[t]} size={30} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate font-engraved text-[17px] font-bold uppercase tracking-[0.08em] text-parchment">{w.name}</h3>
                  {owned ? (
                    <div className="flex shrink-0 gap-1">{u.levels.map((_, k) => <span key={k} className={`h-2 w-4 rounded-sm ${k < lv ? 'bg-gold' : 'bg-parchment/15'}`} />)}</div>
                  ) : (
                    <span className="engraved-label flex items-center gap-1 rounded bg-black/50 px-2 py-0.5 text-[10px] text-parchment/70"><Icon name="lock" size={11} /> Locked</span>
                  )}
                </div>
                <p className="text-[12px] text-parchment/55">{w.blurb}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-col gap-1.5">
              <StatBar label="Damage" value={at.damage} max={max.damage} text={`${Math.round(at.damage)}${w.shots > 1 ? `×${w.shots}` : ''}`} />
              <StatBar label="Range" value={at.range} max={max.range} text={`${Math.round(at.range)} m`} />
              <StatBar label="Reload" value={at.reload ? max.reload - at.reload + 0.3 : max.reload} max={max.reload} text={at.reload ? `${at.reload.toFixed(1)} s` : 'None'} />
            </div>
            <div className="mt-auto flex items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
              {next ? (
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-semibold text-parchment/85">{owned ? next.label : `Buy: ${next.label}`}</p>
                  <Cost gold={next.gold} jewels={next.jewels} diamonds={next.diamonds} wallet={wallet} size={12} />
                  <Afford wallet={wallet} cost={next} />
                </div>
              ) : <p className="flex items-center gap-1.5 text-[12px] font-bold text-gold"><Icon name="star" size={14} /> Mastered</p>}
              {next && (
                <button disabled={!afford} onClick={() => commands.emit({ type: 'buyUpgrade', id: t })} className="btn-gold shrink-0 px-4 py-2 text-[11px] disabled:pointer-events-none disabled:opacity-35 disabled:grayscale thumb:min-h-11">
                  {owned ? `Level ${lv + 1}` : 'Buy'}
                </button>
              )}
            </div>
          </motion.article>
        );
      })}
    </div>
  );
}

function AmmoTab({ wallet }: { wallet: Purse }) {
  const owned = useHud((s) => s.owned?.ammo);
  const loaded = useHud((s) => s.ship.ammo);
  const COLOR: Record<AmmoId, string> = { round: '#d9c8a2', chain: '#a8e6ff', grape: '#e8c14a', fire: '#ff8a3d' };
  return (
    <div className="grid gap-3 gsm:grid-cols-2 gxl:grid-cols-4">
      {(Object.keys(AMMO) as AmmoId[]).map((a, i) => {
        const x = AMMO[a];
        const has = owned ? owned.includes(a) : x.price === 0;
        const on = loaded === a;
        return (
          <motion.article key={a} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: glide, delay: i * 0.05 }} className={`glass flex flex-col rounded-[20px] p-4 ${on ? 'ring-1 ring-gold/70' : ''}`}>
            <span className="grid h-14 w-14 place-items-center rounded-full bg-black/40 ring-1 ring-white/10" style={{ color: COLOR[a] }}><Icon name={a} size={30} /></span>
            <h3 className="mt-3 font-engraved text-[16px] font-bold text-parchment">{x.name}</h3>
            <p className="text-[12px] text-parchment/55">{x.blurb}</p>
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-parchment/60">
              <span>Hull <b className="num text-parchment/85">{x.hull}×</b></span>
              <span>Sails <b className="num text-parchment/85">{x.sails}×</b></span>
              <span>Crew <b className="num text-parchment/85">{x.crew}×</b></span>
              <span>Fire <b className="num text-parchment/85">{x.fire ? 'Yes' : 'No'}</b></span>
            </div>
            <div className="mt-auto flex items-center justify-between gap-2 pt-4">
              {has ? <span className="flex items-center gap-1.5 text-[12px] font-bold text-jewel"><Icon name="check" size={14} /> Owned</span> : <Cost gold={x.price} wallet={wallet} />}
              {has ? (
                on ? <span className="engraved-label text-[10px] font-bold text-gold">Loaded</span> : <button onClick={() => commands.emit({ type: 'selectAmmo', ammo: a })} className="btn-ghost px-4 py-2 text-[10px] thumb:min-h-11">Load</button>
              ) : (
                <button disabled={wallet.gold < x.price} onClick={() => commands.emit({ type: 'buyAmmo', ammo: a })} className="btn-gold px-4 py-2 text-[10px] disabled:pointer-events-none disabled:opacity-35 disabled:grayscale thumb:min-h-11">Buy</button>
              )}
            </div>
          </motion.article>
        );
      })}
    </div>
  );
}

export function ShipyardMenu() {
  const [tab, setTab] = useState('ships');
  const wallet = useHudShallow((s) => ({ ...s.wallet }));
  return (
    <MenuScreen
      title="Shipyard & outfitter"
      kicker="Blackwater Cove"
      onClose={resume}
      tabs={[{ id: 'ships', label: 'Ships' }, { id: 'upgrades', label: 'Ship upgrades' }, { id: 'weapons', label: 'Weapons' }, { id: 'captain', label: 'Captain' }, { id: 'ammo', label: 'Ammo' }]}
      tab={tab}
      onTab={setTab}
      right={<Wallet compact />}
    >
      <motion.div key={tab} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.45, ease: glide }}>
        {tab === 'ships' && <Ships wallet={wallet} />}
        {tab === 'upgrades' && <Upgrades wallet={wallet} tracks={SHIP_TRACKS} />}
        {tab === 'weapons' && <Weapons wallet={wallet} />}
        {tab === 'captain' && <Upgrades wallet={wallet} tracks={CAPTAIN_TRACKS} />}
        {tab === 'ammo' && <AmmoTab wallet={wallet} />}
      </motion.div>
    </MenuScreen>
  );
}
