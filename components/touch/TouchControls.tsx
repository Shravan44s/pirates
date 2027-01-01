'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Action } from '@game/core/input';
import { bridge, hudStore } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { useSettings, settingsStore } from '@/components/game/settings';
import { useHud, useTouchUi } from '@/components/game/useHud';
import { point } from '@/components/view/fullscreen';

/**
 * On-screen controls for phones and tablets. Left thumb: a floating stick (it appears where the thumb lands in the lower
 * left). Right thumb: the action buttons, and a drag anywhere that is not a button turns the camera. A finger that starts on
 * a button can also drag to look, so one thumb can fire and aim. Everything writes to the engine's Input through
 * `bridge.input` (set by the game at boot): setVirtualMove, setVirtual, pressVirtual, addLook.
 *
 * Positions are in layer coordinates (see components/view/fullscreen.ts `point`), so they stay right when the game layer is
 * turned a quarter on an upright phone.
 */

const LOOK = 0.0052; // radians per pixel of drag at look speed 1
const REACH = 52; // design units from centre to full deflection

type Mode = 'sea' | 'land';
export interface Pad {
  id: string;
  action: Action;
  icon: string;
  label: string;
  /** Centre, in design units from the lower right corner. */
  x: number;
  y: number;
  d: number;
  /** Held (true) or a single press (false). */
  hold?: boolean;
  /** Tap toggles it on and off (block). */
  toggle?: boolean;
}

export const LAND: Pad[] = [
  { id: 'attack', action: 'fire', icon: 'cutlass', label: 'Attack', x: 86, y: 86, d: 94, hold: true },
  { id: 'jump', action: 'jump', icon: 'jump', label: 'Jump', x: 202, y: 60, d: 62 },
  { id: 'dodge', action: 'dodge', icon: 'dodge', label: 'Dodge', x: 180, y: 164, d: 60 },
  { id: 'block', action: 'aim', icon: 'block', label: 'Block', x: 80, y: 206, d: 60, hold: true },
  { id: 'reload', action: 'reload', icon: 'reload', label: 'Reload', x: 272, y: 150, d: 52 },
  { id: 'pistol', action: 'weapon2', icon: 'pistol', label: 'Pistol', x: 250, y: 240, d: 52 },
  { id: 'bomb', action: 'throw', icon: 'bomb', label: 'Grenade', x: 156, y: 262, d: 50, hold: true },
  { id: 'longgun', action: 'weapon3', icon: 'pistol', label: 'Musket', x: 330, y: 214, d: 52 },
];
export const SEA: Pad[] = [
  { id: 'fireRight', action: 'fireRight', icon: 'cannon', label: 'Starboard', x: 84, y: 88, d: 80 },
  { id: 'fireLeft', action: 'fireLeft', icon: 'cannon', label: 'Port', x: 192, y: 60, d: 72 },
  { id: 'sailUp', action: 'sailUp', icon: 'sailUp', label: 'Sails up', x: 74, y: 198, d: 54 },
  { id: 'sailDown', action: 'sailDown', icon: 'sailDown', label: 'Sails down', x: 152, y: 176, d: 54 },
  { id: 'anchor', action: 'anchor', icon: 'anchor', label: 'Anchor', x: 228, y: 150, d: 48 },
  { id: 'spyglass', action: 'spyglass', icon: 'spyglass', label: 'Spyglass', x: 206, y: 240, d: 46, hold: true },
  { id: 'ammo', action: 'ammoNext', icon: 'round', label: 'Shot', x: 128, y: 262, d: 44 },
];

const input = () => bridge.input;

export function TouchControls() {
  const mode = useHud((s) => s.mode);
  const menu = useHud((s) => s.menu);
  const touchUi = useTouchUi();
  const kind: Mode | null = mode === 'sea' ? 'sea' : mode === 'land' || mode === 'boarding' ? 'land' : null;
  const show = !!kind && !menu && touchUi;
  return <AnimatePresence>{show && <Controls key={kind} mode={kind!} />}</AnimatePresence>;
}

function Controls({ mode }: { mode: Mode }) {
  const root = useRef<HTMLDivElement>(null);
  const stick = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const size = useSettings((s) => s.buttonSize);
  const [u, setU] = useState(1);
  const [down, setDown] = useState<Record<string, boolean>>({});
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const prompt = useHud((s) => s.prompt);
  const left = useHud((s) => s.ship.leftReady);
  const right = useHud((s) => s.ship.rightReady);
  const ammo = useHud((s) => s.ship.ammo);
  const anchored = useHud((s) => s.ship.anchored);
  const weapon = useHud((s) => s.player.weapon);
  const owned = useHud((s) => s.player.weapons);
  const hasGrenades = useHud((s) => s.player.grenade !== undefined);
  const longGun = owned?.find((w) => w === 'musket' || w === 'blunderbuss');
  // Only the weapons the captain owns get a button.
  const pads = mode === 'sea' ? SEA : LAND.filter((p) => (p.id !== 'longgun' || longGun) && (p.id !== 'bomb' || hasGrenades))
    .map((p) => (p.id === 'longgun' && longGun === 'blunderbuss' && !owned?.includes('musket') ? { ...p, label: 'Blunderbuss' } : p));
  const uRef = useRef(u);
  uRef.current = u;

  // One design unit in pixels: scales with the short side of the layer and the player's button size.
  useEffect(() => {
    const el = root.current!;
    const fit = () => setU(Math.max(0.78, Math.min(1.35, Math.min(el.clientWidth, el.clientHeight) / 400)) * size);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  // Pointer tracking lives in refs so a fast thumb never waits for React.
  const st = useRef({
    move: { id: -1, ox: 0, oy: 0 },
    looks: new Map<number, { x: number; y: number }>(),
    held: new Map<number, Pad>(),
    sprint: false,
  });

  useEffect(() => {
    const s = st.current;
    const el = root.current!;
    // In layer coordinates the controls layer starts at 0,0: it fills the game root.
    const origin = () => ({ w: el.clientWidth, h: el.clientHeight });
    const placeStick = (x: number, y: number, dx: number, dy: number) => {
      if (stick.current) stick.current.style.transform = `translate3d(${x}px,${y}px,0)`;
      if (knob.current) knob.current.style.transform = `translate3d(${dx}px,${dy}px,0)`;
    };
    const endStick = () => {
      s.move.id = -1;
      input()?.setVirtualMove(0, 0);
      if (s.sprint) input()?.setVirtual('sprint', false);
      s.sprint = false;
      stick.current?.classList.remove('on', 'run');
      if (stick.current) stick.current.style.transform = '';
      if (knob.current) knob.current.style.transform = '';
    };

    const onZoneDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      const p = point(e);
      const { w, h } = origin();
      if (s.move.id < 0 && p.x < w * 0.42 && p.y > h * 0.3) {
        s.move = { id: e.pointerId, ox: p.x, oy: p.y };
        stick.current?.classList.add('on');
        placeStick(p.x, p.y, 0, 0);
      } else s.looks.set(e.pointerId, p);
    };
    const onMove = (e: PointerEvent) => {
      const p = point(e);
      const l = s.looks.get(e.pointerId);
      if (l) {
        const inp = input();
        if (inp) {
          const k = (LOOK * settingsStore.getState().touchSens) / (inp.sensitivity || 1);
          inp.addLook((p.x - l.x) * k, (p.y - l.y) * k);
        }
        l.x = p.x;
        l.y = p.y;
      }
      if (e.pointerId !== s.move.id) return;
      const R = REACH * uRef.current;
      let dx = p.x - s.move.ox, dy = p.y - s.move.oy;
      let d = Math.hypot(dx, dy);
      // The base follows a thumb that wanders past the rim, so turning back is always a short way.
      if (d > R * 1.25) {
        const k = 1 - (R * 1.25) / d;
        s.move.ox += dx * k;
        s.move.oy += dy * k;
        dx *= 1 - k;
        dy *= 1 - k;
        d = R * 1.25;
      }
      const dead = 5 * uRef.current;
      const len = d < dead ? 0 : Math.min(1, (d - dead) / (R - dead));
      input()?.setVirtualMove(d ? (dx / d) * len : 0, d ? (-dy / d) * len : 0);
      const run = mode === 'land' && d > R * 1.1;
      if (run !== s.sprint) {
        s.sprint = run;
        input()?.setVirtual('sprint', run);
        stick.current?.classList.toggle('run', run);
      }
      placeStick(s.move.ox, s.move.oy, Math.max(-R, Math.min(R, dx)), Math.max(-R, Math.min(R, dy)));
    };
    const onUp = (e: PointerEvent) => {
      s.looks.delete(e.pointerId);
      const pad = s.held.get(e.pointerId);
      if (pad) {
        s.held.delete(e.pointerId);
        if (![...s.held.values()].some((o) => o.action === pad.action)) {
          if (pad.hold) input()?.setVirtual(pad.action, false);
        }
        setDown((v) => ({ ...v, [pad.id]: false }));
      }
      if (e.pointerId === s.move.id) endStick();
    };
    const letGo = () => {
      for (const pad of s.held.values()) if (pad.hold) input()?.setVirtual(pad.action, false);
      s.held.clear();
      s.looks.clear();
      endStick();
      setDown({});
    };
    const zone = el.querySelector<HTMLElement>('[data-zone]')!;
    zone.addEventListener('pointerdown', onZoneDown, { passive: false });
    addEventListener('pointermove', onMove, { passive: true });
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('blur', letGo);
    return () => {
      letGo();
      zone.removeEventListener('pointerdown', onZoneDown);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('blur', letGo);
    };
  }, [mode]);

  const press = (e: React.PointerEvent, pad: Pad) => {
    e.preventDefault();
    e.stopPropagation();
    const s = st.current;
    s.looks.set(e.pointerId, point(e)); // a thumb on a button can still turn the camera
    navigator.vibrate?.(8);
    const inp = input();
    if (pad.id === 'block' && pad.toggle) {
      const on = !toggled[pad.id];
      setToggled((v) => ({ ...v, [pad.id]: on }));
      inp?.setVirtual(pad.action, on);
      return;
    }
    if (pad.id === 'pistol') {
      // Pistol swaps between the blade and the flintlock.
      inp?.pressVirtual(weapon === 'pistol' ? 'weapon1' : 'weapon2');
    } else if (pad.hold) inp?.setVirtual(pad.action, true);
    else inp?.pressVirtual(pad.action);
    s.held.set(e.pointerId, pad);
    setDown((v) => ({ ...v, [pad.id]: true }));
  };

  const interactPad: Pad = { id: 'interact', action: prompt?.action ?? 'interact', icon: 'hand', label: prompt?.text ?? 'Interact', x: mode === 'land' ? 312 : 300, y: mode === 'land' ? 78 : 80, d: 66, hold: true };

  return (
    <motion.div
      ref={root}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.4 }}
      className="absolute inset-0 z-20 select-none"
      style={{ ['--u' as string]: `${u}px` }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div data-zone className="absolute inset-0 touch-none" />

      {/* stick: a ghost at rest, then it jumps under the thumb */}
      <div
        ref={stick}
        className="touch-stick pointer-events-none absolute left-0 top-0"
      >
        <div className="absolute rounded-full border-2 border-parchment/60 bg-black/25 backdrop-blur-[2px]" style={{ width: REACH * 2 * u, height: REACH * 2 * u, left: -REACH * u, top: -REACH * u }} />
        <div ref={knob} className="knob absolute rounded-full bg-parchment shadow-[0_0_0_2px_rgba(0,0,0,.55),0_4px_12px_rgba(0,0,0,.5)]" style={{ width: 46 * u, height: 46 * u, left: -23 * u, top: -23 * u }} />
      </div>
      <StickRest u={u} stickRef={stick} />

      {pads.map((p) => {
        const wait = p.action === 'fireLeft' ? left : p.action === 'fireRight' ? right : 1;
        const on = !!down[p.id] || !!toggled[p.id] || (p.id === 'anchor' && anchored) || (p.id === 'pistol' && weapon === 'pistol');
        const icon = p.id === 'ammo' ? ammo : p.icon;
        return <PadButton key={p.id} pad={p} u={u} on={on} wait={wait} icon={icon} flip={p.id === 'fireLeft'} onDown={(e) => press(e, p)} />;
      })}
      <AnimatePresence>
        {(mode === 'land' || mode === 'sea' || mode === 'port') && prompt && (
          <motion.div key="interact" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ type: 'spring', stiffness: 400, damping: 24 }}>
            <PadButton pad={interactPad} u={u} on={!!down.interact} wait={prompt.hold ? prompt.progress ?? 0 : 1} icon="hand" onDown={(e) => press(e, interactPad)} label={`${prompt.hold ? 'Hold · ' : ''}${prompt.text}`} gold />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** Where the stick will appear, shown faintly until the thumb comes down. */
function StickRest({ u, stickRef }: { u: number; stickRef: React.RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const el = stickRef.current;
    if (!el) return;
    const mo = new MutationObserver(() => setActive(el.classList.contains('on')));
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, [stickRef]);
  return (
    <div
      className={`pointer-events-none absolute rounded-full border-2 border-dashed border-parchment/30 transition-opacity duration-300 ${active ? 'opacity-0' : 'opacity-100'}`}
      style={{ width: REACH * 2 * u, height: REACH * 2 * u, left: `calc(max(18px, var(--sa-l)) + ${36 * u}px)`, bottom: `calc(max(14px, var(--sa-b)) + ${30 * u}px)` }}
    >
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-parchment/25" style={{ width: 46 * u, height: 46 * u }} />
    </div>
  );
}

function PadButton({ pad, u, on, wait, icon, flip, onDown, label, gold }: {
  pad: Pad; u: number; on: boolean; wait: number; icon: string; flip?: boolean; onDown: (e: React.PointerEvent) => void; label?: string; gold?: boolean;
}) {
  const d = pad.d * u;
  const ready = wait >= 1;
  return (
    <div
      role="button"
      aria-label={label ?? pad.label}
      onPointerDown={onDown}
      className="absolute grid touch-none place-items-center rounded-full transition-[transform,background-color,color] duration-150"
      style={{
        width: d,
        height: d,
        right: `calc(max(16px, var(--sa-r)) + ${(pad.x - pad.d / 2) * u}px)`,
        bottom: `calc(max(12px, var(--sa-b)) + ${(pad.y - pad.d / 2) * u}px)`,
        transform: on ? 'scale(0.92)' : 'scale(1)',
        background: on ? 'linear-gradient(180deg,#f8dc8e,#e8b64c)' : gold ? 'rgba(60,40,10,.55)' : 'rgba(10,14,18,.42)',
        color: on ? '#1a1205' : gold ? '#f8dc8e' : '#f1e4c6',
        boxShadow: `inset 0 0 0 ${1.5 * u}px ${gold ? 'rgba(232,182,76,.85)' : 'rgba(241,228,198,.55)'}, 0 4px 14px rgba(0,0,0,.35)`,
        backdropFilter: 'blur(3px)',
        WebkitBackdropFilter: 'blur(3px)',
      }}
    >
      {/* a larger invisible target: thumbs land beside buttons as often as on them */}
      <span className="absolute rounded-full" style={{ inset: -6 * u }} />
      {/* cooldown / hold ring */}
      {wait < 1 && (
        <span
          className="absolute inset-0 rounded-full"
          style={{
            background: `conic-gradient(var(--color-gold) ${wait * 360}deg, rgba(0,0,0,.35) 0)`,
            mask: 'radial-gradient(closest-side, transparent 86%, #000 88%)',
            WebkitMask: 'radial-gradient(closest-side, transparent 86%, #000 88%)',
          }}
        />
      )}
      <span style={{ opacity: ready || on ? 1 : 0.45 }} className={flip ? '-scale-x-100' : ''}>
        <Icon name={icon} size={d * 0.46} strokeWidth={1.9} />
      </span>
      {label && (
        <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-2.5 py-0.5 font-engraved text-[13px] font-bold uppercase tracking-[0.12em] text-gold-bright">{label}</span>
      )}
      {pad.id === 'fireLeft' || pad.id === 'fireRight' ? (
        <span className="absolute -bottom-4 font-engraved text-[9px] font-bold tracking-wider text-parchment/70 [text-shadow:0_1px_4px_#000]">{pad.id === 'fireLeft' ? 'PORT' : 'STBD'}</span>
      ) : null}
    </div>
  );
}

/** For the engine: true while the touch layer is showing (so it can skip pointer lock). */
export const touchActive = () => hudStore.getState().device === 'touch';
