'use client';

import { motion } from 'motion/react';
import { commands } from '@game/ui-bridge/store';
import type { ResolutionChoice } from '@game/core/resolution';
import { Icon } from '@/components/ui/Icon';
import { DEFAULT_SETTINGS, resetSettings, setSetting, useSettings, type QualityChoice, type Settings } from '../settings';
import { openMenu, resume, useHud, useHudShallow, useTouchUi } from '../useHud';
import { Caption, glide } from '../hud/Bits';
import { Backdrop, GlideGroup, MenuList, MenuScreen } from './Frame';

const WEATHER: Record<string, string> = { clear: 'Clear skies', cloudy: 'Overcast', fog: 'Fog', rain: 'Rain', storm: 'Storm' };
const clock = (t: number) => `${String(Math.floor(t) % 24).padStart(2, '0')}:${String(Math.floor((t % 1) * 60)).padStart(2, '0')}`;

const PAUSE_KEYS = ['KeyP'];

export function PauseMenu({ onGuide }: { onGuide: () => void }) {
  const touch = useTouchUi();
  const info = useHudShallow((s) => ({ objective: s.objective, time: s.timeOfDay, weather: s.weather, notoriety: s.notoriety, ship: s.ship.name, mode: s.mode }));
  return (
    <Backdrop onClose={resume} closeKeys={PAUSE_KEYS}>
      <div className="hud-edge relative mx-auto flex h-full max-w-[1200px] items-center" style={{ zoom: 'var(--ui-z, 1)' }}>
        <div className="grid w-full items-center gap-10 gmd:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <motion.p initial={{ opacity: 0, letterSpacing: '0.5em' }} animate={{ opacity: 1, letterSpacing: '0.3em' }} transition={{ duration: 1, ease: glide }} className="engraved-label pl-7 text-[11px] text-gold/80 short:hidden">
              The Drowned Crown
            </motion.p>
            <motion.h2 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: glide }} className="mb-3 pl-7 font-display text-[52px] leading-none text-gilt gsm:mb-5 gsm:text-[72px] short:mb-1 short:text-[40px] gsm:short:mb-1 gsm:short:text-[40px]">
              Paused
            </motion.h2>
            <MenuList
              items={[
                { id: 'resume', label: 'Resume', hint: touch ? undefined : 'Esc', onSelect: resume },
                { id: 'map', label: 'Chart', onSelect: () => openMenu('map') },
                { id: 'captain', label: 'Captain', onSelect: () => openMenu('captain') },
                { id: 'settings', label: 'Settings', onSelect: () => openMenu('settings') },
                { id: 'guide', label: 'Controls', onSelect: onGuide },
                { id: 'quit', label: 'Quit to title', onSelect: () => commands.emit({ type: 'quitToTitle' }) },
              ]}
            />
          </div>
          <motion.aside
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.8, ease: glide, delay: 0.15 }}
            className="glass hidden rounded-[26px] p-6 gmd:block short:p-4"
          >
            {info.objective ? (
              <>
                <Caption className="text-gold/85">Current objective</Caption>
                <p className="mt-1 font-engraved text-xl font-bold text-parchment">{info.objective.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-parchment/65">{info.objective.detail}</p>
              </>
            ) : (
              <p className="font-engraved text-lg text-parchment/70">No orders. The sea is yours.</p>
            )}
            <div className="my-5 h-px bg-gradient-to-r from-gold/40 to-transparent" />
            <dl className="grid grid-cols-2 gap-4 text-sm">
              <div><Caption>Ship</Caption><dd className="mt-0.5 font-semibold text-parchment">{info.ship}</dd></div>
              <div><Caption>Time</Caption><dd className="num mt-0.5 font-semibold text-parchment">{clock(info.time)}</dd></div>
              <div><Caption>Weather</Caption><dd className="mt-0.5 font-semibold text-parchment">{WEATHER[info.weather] ?? info.weather}</dd></div>
              <div>
                <Caption>Notoriety</Caption>
                <dd className="mt-1 flex gap-0.5 text-gold">
                  {Array.from({ length: 5 }, (_, i) => (
                    <Icon key={i} name="skull" size={15} className={i < Math.round(info.notoriety) ? '' : 'opacity-25'} />
                  ))}
                </dd>
              </div>
            </dl>
          </motion.aside>
        </div>
      </div>
    </Backdrop>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center gap-4 border-b border-white/[0.06] py-2.5 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold text-parchment">{label}</p>
        {hint && <p className="text-[12px] text-parchment/45">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

function Slider({ k, min, max, step, fmt }: { k: keyof Settings; min: number; max: number; step: number; fmt: (v: number) => string }) {
  const v = useSettings((s) => s[k] as number);
  return (
    <div className="flex w-[min(260px,42cqw)] items-center gap-3">
      <input
        type="range"
        className="slider thumb:h-11"
        min={min}
        max={max}
        step={step}
        value={v}
        style={{ ['--v' as string]: `${((v - min) / (max - min)) * 100}%` }}
        onChange={(e) => setSetting(k, Number(e.target.value) as never)}
        aria-label={String(k)}
      />
      <span className="num w-11 text-right text-[12px] font-bold text-parchment/75">{fmt(v)}</span>
    </div>
  );
}

function Toggle({ k }: { k: keyof Settings }) {
  const v = useSettings((s) => s[k] as boolean);
  return (
    // The knob slides by x (a layout animation would overshoot inside the menus' zoom); the switch takes taps a little
    // outside itself.
    <button role="switch" aria-checked={v} aria-label={String(k)} onClick={() => setSetting(k, !v as never)} className={`hit-slop relative h-7 w-12 rounded-full transition-colors duration-300 [--slop:-8px] ${v ? 'bg-gold' : 'bg-white/15'}`}>
      <motion.span initial={false} animate={{ x: v ? 20 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 32 }} className="absolute left-1 top-1 h-5 w-5 rounded-full bg-parchment shadow" />
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { id: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <GlideGroup on={value} className="flex flex-wrap justify-end gap-1 rounded-full bg-black/35 p-1 ring-1 ring-white/5">
      {options.map((o) => (
        <button key={o.id} data-on={value === o.id} onClick={() => onChange(o.id)} className={`relative min-h-8 rounded-full px-3 py-1.5 text-[12px] font-bold leading-none transition-colors duration-200 thumb:min-h-10 thumb:px-3.5 ${value === o.id ? 'text-ink' : 'text-parchment/65 hover:text-parchment'}`}>
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </GlideGroup>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="glass rounded-[22px] px-5 py-3">
      <h3 className="engraved-label pb-1 pt-2 text-[11px] font-bold text-gold/90">{title}</h3>
      {children}
    </section>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const mult = (v: number) => `${v.toFixed(1)}×`;

/** What the Resolution row says under its label: the choice, then what is drawn right now. */
function resolutionHint(choice: ResolutionChoice, w?: number, h?: number, scale?: number) {
  const what = choice === 'auto' ? 'Auto: as sharp as your screen and frame rate allow, up to 4K' : choice === 'native' ? "Native: every pixel your screen has" : 'Caps the pixels drawn; lower is faster';
  if (!w || !h) return what;
  const scene = scale !== undefined && scale < 0.995 ? `, scene at ${Math.round(scale * 100)}% and upscaled` : '';
  return `${what}. Now ${w} × ${h}${scene}`;
}

export function SettingsMenu() {
  const quality = useSettings((s) => s.quality);
  const resolution = useSettings((s) => s.resolution);
  const stats = useHudShallow((s) => ({ w: s.stats.width, h: s.stats.height, scale: s.stats.scale }));
  const from = useHud((s) => s.mode);
  const back = () => (from === 'title' ? openMenu(null) : openMenu('pause'));
  return (
    <MenuScreen
      title="Settings"
      kicker="Options"
      onBack={back}
      wide={false}
      right={<button onClick={resetSettings} className="btn-ghost px-4 py-2 text-[10px] thumb:min-h-10">Reset</button>}
    >
      <div className="flex flex-col gap-4">
        <Section title="Graphics">
          <Row label="Quality" hint="Auto picks the best your device can hold at a steady frame rate">
            <Segmented<QualityChoice>
              id="quality"
              value={quality}
              onChange={(v) => setSetting('quality', v)}
              options={[{ id: 'auto', label: 'Auto' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Med' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' }]}
            />
          </Row>
          <Row label="Resolution" hint={resolutionHint(resolution, stats.w, stats.h, stats.scale)}>
            <Segmented<ResolutionChoice>
              id="resolution"
              value={resolution}
              onChange={(v) => setSetting('resolution', v)}
              options={[{ id: 'auto', label: 'Auto' }, { id: '1080p', label: '1080p' }, { id: '1440p', label: '1440p' }, { id: '4k', label: '4K' }, { id: 'native', label: 'Native' }]}
            />
          </Row>
          <Row label="Show frame rate"><Toggle k="showFps" /></Row>
        </Section>
        <Section title="Audio">
          <Row label="Master"><Slider k="master" min={0} max={1} step={0.05} fmt={pct} /></Row>
          <Row label="Music"><Slider k="music" min={0} max={1} step={0.05} fmt={pct} /></Row>
          <Row label="Effects"><Slider k="sfx" min={0} max={1} step={0.05} fmt={pct} /></Row>
        </Section>
        <Section title="Controls">
          <Row label="Mouse & gamepad look speed"><Slider k="mouseSens" min={0.2} max={3} step={0.1} fmt={mult} /></Row>
          <Row label="Touch look speed"><Slider k="touchSens" min={0.2} max={3} step={0.1} fmt={mult} /></Row>
          <Row label="Invert vertical look"><Toggle k="invertY" /></Row>
          <Row label="Touch button size" hint="Sizes the on-screen controls on phones and tablets"><Slider k="buttonSize" min={0.7} max={1.4} step={0.05} fmt={mult} /></Row>
        </Section>
        <Section title="Interface">
          <Row label="Fade the HUD when idle at sea"><Toggle k="autoHide" /></Row>
          <Row label="Subtitles"><Toggle k="subtitles" /></Row>
        </Section>
        <p className="px-2 pb-2 text-center text-[11px] text-parchment/35">Saved on this device. Defaults: quality {DEFAULT_SETTINGS.quality}, resolution {DEFAULT_SETTINGS.resolution}, look speed {DEFAULT_SETTINGS.mouseSens}×.</p>
      </div>
    </MenuScreen>
  );
}

export function CaptainMenu() {
  const c = useHud((s) => s.captain);
  const notoriety = useHud((s) => s.notoriety);
  const ship = useHud((s) => s.ship.name);
  const wallet = useHudShallow((s) => ({ ...s.wallet }));
  const back = () => openMenu('pause');
  return (
    <MenuScreen title={c?.name ?? 'Captain'} kicker={c?.rank ?? 'Quartermaster'} onBack={back} wide={false}>
      <div className="grid gap-4 gsm:grid-cols-[220px_1fr]">
        <div className="parchment relative flex flex-col items-center rounded-[22px] p-5 text-center">
          <img src="/emblem.svg" alt="" className="h-28 w-28 drop-shadow-lg" />
          <p className="mt-3 font-display text-3xl text-[#2b1d0e]">{c?.name ?? 'Nameless'}</p>
          <p className="engraved-label mt-1 text-[10px] font-bold text-[#6b4a22]">{c?.rank ?? 'Quartermaster'}</p>
          <div className="mt-3 flex gap-0.5 text-[#8a2b1d]">
            {Array.from({ length: 5 }, (_, i) => <Icon key={i} name="skull" size={16} className={i < Math.round(notoriety) ? '' : 'opacity-25'} />)}
          </div>
          <p className="mt-1 text-[11px] text-[#6b4a22]">Notoriety</p>
        </div>
        <div className="glass rounded-[22px] p-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 gsm:grid-cols-3">
            <Stat label="Flagship" value={ship} />
            <Stat label="Gold" value={wallet.gold.toLocaleString('en-US')} />
            <Stat label="Jewels · Diamonds" value={`${wallet.jewels} · ${wallet.diamonds}`} />
            {(c?.stats ?? []).map((s) => <Stat key={s.label} label={s.label} value={s.value} />)}
          </dl>
          {!c && <p className="mt-6 text-sm text-parchment/50">Your legend is still unwritten.</p>}
        </div>
      </div>
    </MenuScreen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Caption>{label}</Caption>
      <dd className="num mt-0.5 font-engraved text-lg font-bold text-parchment">{value}</dd>
    </div>
  );
}
