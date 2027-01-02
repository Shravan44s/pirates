'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { commands, type CoopHud, type CoopPlayer } from '@game/ui-bridge/store';
import { normaliseRoomCode } from '@game/net/code';
import { useHud } from '@/components/game/useHud';
import { CodeInput } from './CodeInput';
import { PingBars } from './CoopHud';

const NAME_KEY = 'pirates:coop-name';

/** The room code from an invite link (/play?room=K7QX2M), if any. */
export function inviteCode(): string | null {
  if (typeof location === 'undefined') return null;
  return normaliseRoomCode(new URLSearchParams(location.search).get('room') ?? '');
}

/**
 * Play with friends: start a crew (you get a code to share) or join one with a friend's code, then wait in the lobby
 * until everyone is ready and the host sets sail. Works with a thumb on a phone and with a mouse.
 * Reads hud.coop; talks to the game with the coop* commands.
 */
export function CoopLobby({ onClose }: { onClose: () => void }) {
  const coop = useHud((s) => s.coop);
  const phase = coop?.phase ?? 'off';
  const [tab, setTab] = useState<'choose' | 'join'>(() => (inviteCode() ? 'join' : 'choose'));
  const [code, setCode] = useState(() => inviteCode() ?? '');
  const [name, setName] = useState('');

  useEffect(() => { setName(localStorage.getItem(NAME_KEY) ?? ''); }, []);
  // Once the crew sets sail, the lobby gets out of the way.
  useEffect(() => { if (phase === 'playing') onClose(); }, [phase, onClose]);

  const captain = name.trim() || 'Captain';
  const saveName = (v: string) => { setName(v); localStorage.setItem(NAME_KEY, v.slice(0, 20)); };
  const create = () => commands.emit({ type: 'coopCreate', name: captain });
  const join = (c = code) => { if (normaliseRoomCode(c)) commands.emit({ type: 'coopJoin', code: c, name: captain }); };
  const leave = () => { commands.emit({ type: 'coopLeave' }); setTab('choose'); };
  const inRoom = phase === 'lobby' || phase === 'connecting';

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="pointer-events-auto fixed inset-0 z-50 grid place-items-center bg-black/60 p-[max(12px,var(--sa-t))] backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget && !inRoom) onClose(); }}
    >
      <motion.div
        initial={{ y: 24, scale: 0.98 }} animate={{ y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        className="glass relative max-h-full w-[min(560px,100%)] overflow-y-auto rounded-3xl p-[clamp(18px,4cqw,32px)] text-parchment"
        style={{ zoom: 'var(--ui-z, 1)' }}
        role="dialog" aria-modal="true" aria-labelledby="coop-title"
      >
        <button onClick={inRoom ? leave : onClose} className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full text-2xl text-parchment/60 hover:bg-white/10 hover:text-parchment" aria-label={inRoom ? 'Leave the crew' : 'Close'}>×</button>
        <p className="engraved-label text-[11px] tracking-[0.35em] text-gold-bright/80">Co-op · 2 to 4 captains</p>
        <h2 id="coop-title" className="mt-1 font-display text-[clamp(2.2rem,8cqw,3.2rem)] leading-none text-gilt">Sail with friends</h2>

        <AnimatePresence mode="wait">
          {inRoom && coop ? (
            <Lobby key="lobby" coop={coop} onLeave={leave} />
          ) : tab === 'join' ? (
            <motion.div key="join" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="mt-6">
              <NameField name={name} onName={saveName} />
              <p className="mb-3 mt-6 text-center text-[15px] text-parchment/75">Enter your friend’s room code</p>
              <CodeInput value={code} onChange={setCode} onDone={(c) => join(c)} autoFocus />
              <ErrorLine coop={coop} />
              <div className="mt-7 flex flex-col gap-3 gsm:flex-row-reverse">
                <button disabled={code.length !== 6} onClick={() => join()} className="btn-gold min-h-14 flex-1 text-[16px] disabled:opacity-40 disabled:grayscale">Join the crew</button>
                <button onClick={() => setTab('choose')} className="btn-ghost min-h-14 flex-1 text-[15px]">Back</button>
              </div>
            </motion.div>
          ) : (
            <motion.div key="choose" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }} className="mt-6">
              <NameField name={name} onName={saveName} />
              <div className="mt-6 grid gap-3 gsm:grid-cols-2">
                <BigChoice title="Start a crew" blurb="Get a code and share it with up to 3 friends." onClick={create} gold />
                <BigChoice title="Join a crew" blurb="Got a code from a friend? Type it in." onClick={() => setTab('join')} />
              </div>
              <ErrorLine coop={coop} />
              <p className="mt-5 text-balance text-center text-[13px] leading-relaxed text-parchment/50">Everyone keeps their own ship, upgrades and treasure. Fight the Armada together: every captain near a sinking prize gets their share.</p>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

function NameField({ name, onName }: { name: string; onName: (v: string) => void }) {
  return (
    <label className="block">
      <span className="engraved-label text-[11px] tracking-[0.25em] text-parchment/60">Your captain’s name</span>
      <input
        value={name}
        onChange={(e) => onName(e.currentTarget.value.slice(0, 20))}
        placeholder="Captain"
        maxLength={20}
        autoComplete="nickname"
        className="mt-2 h-14 w-full rounded-xl border border-white/15 bg-black/40 px-4 text-[18px] text-parchment outline-none placeholder:text-parchment/30 focus:border-gold/70"
      />
    </label>
  );
}

function BigChoice({ title, blurb, onClick, gold }: { title: string; blurb: string; onClick: () => void; gold?: boolean }) {
  return (
    <button onClick={onClick} className={`group min-h-[120px] rounded-2xl border p-5 text-left transition active:scale-[.98] ${gold ? 'border-gold/60 bg-gradient-to-b from-gold/20 to-gold/5 hover:from-gold/30' : 'border-white/15 bg-white/5 hover:bg-white/10'}`}>
      <span className="block font-display text-[30px] leading-none text-gold-bright">{title}</span>
      <span className="mt-2 block text-balance text-[14px] leading-snug text-parchment/70">{blurb}</span>
    </button>
  );
}

function ErrorLine({ coop }: { coop: CoopHud | undefined }) {
  if (coop?.phase !== 'error' || !coop.error) return null;
  return <p role="alert" className="mt-4 rounded-xl border border-blood/50 bg-blood/15 px-4 py-3 text-center text-[14px] text-[#ffb4a8]">{coop.error}</p>;
}

function Lobby({ coop, onLeave }: { coop: CoopHud; onLeave: () => void }) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const others = coop.players.filter((p) => !p.me);
  const allReady = others.length > 0 && others.every((p) => p.ready);
  const copy = async (what: 'code' | 'link') => {
    const text = what === 'code' ? coop.code ?? '' : coop.link ?? '';
    try {
      if (what === 'link' && navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Sail with me in Pirates', text: `Join my crew with code ${coop.code}`, url: text });
      else await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch { /* share sheet closed */ }
  };

  if (coop.phase === 'connecting') {
    return (
      <motion.div key="connecting" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="grid place-items-center py-14">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-gold/20 border-t-gold" />
        <p className="mt-5 text-[16px] text-parchment/75">Hailing the crew…</p>
        <button onClick={onLeave} className="btn-ghost mt-6 min-h-12 px-8">Cancel</button>
      </motion.div>
    );
  }

  return (
    <motion.div key="room" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-5">
      <div className="rounded-2xl border border-gold/30 bg-black/35 p-4 text-center">
        <p className="engraved-label pl-[0.3em] text-[11px] tracking-[0.3em] text-parchment/60">Room code</p>
        <p className="num mt-1 select-all font-display text-[clamp(2.6rem,12cqw,3.6rem)] leading-none tracking-[0.18em] text-gold-bright pl-[0.18em]" aria-live="polite">{coop.code}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button onClick={() => void copy('code')} className="btn-ghost min-h-11 px-5 text-[14px]">{copied === 'code' ? 'Copied!' : 'Copy code'}</button>
          <button onClick={() => void copy('link')} className="btn-ghost min-h-11 px-5 text-[14px]">{copied === 'link' ? 'Link copied!' : 'Share invite link'}</button>
        </div>
        {coop.transport === 'local' && <p className="mt-3 text-[12px] text-ember/90">Offline harbour: only other tabs of this browser can join.</p>}
      </div>

      <ul className="mt-5 space-y-2" aria-label="Crew">
        {coop.players.map((p) => <PlayerRow key={p.id} p={p} />)}
        {Array.from({ length: Math.max(0, 4 - coop.players.length) }).map((_, i) => (
          <li key={`empty-${i}`} className="flex min-h-14 items-center rounded-xl border border-dashed border-white/10 px-4 text-[14px] text-parchment/30">Waiting for a captain…</li>
        ))}
      </ul>

      <div className="mt-6 flex flex-col gap-3 gsm:flex-row-reverse">
        {coop.host ? (
          <button onClick={() => commands.emit({ type: 'coopStart' })} disabled={!others.length} className="btn-gold min-h-14 flex-1 text-[16px] disabled:opacity-40 disabled:grayscale">
            {!others.length ? 'Waiting for your crew' : allReady ? 'Set sail together' : 'Set sail (not all ready)'}
          </button>
        ) : (
          <button onClick={() => commands.emit({ type: 'coopReady' })} className={`${coop.ready ? 'btn-ghost' : 'btn-gold'} min-h-14 flex-1 text-[16px]`}>
            {coop.ready ? 'Ready! (tap to wait)' : 'I’m ready'}
          </button>
        )}
        <button onClick={onLeave} className="btn-ghost min-h-14 flex-1 text-[15px]">Leave</button>
      </div>
      {!coop.host && <p className="mt-3 text-center text-[13px] text-parchment/50">The host sets sail when the crew is ready.</p>}
    </motion.div>
  );
}

function PlayerRow({ p }: { p: CoopPlayer }) {
  return (
    <li className="flex min-h-14 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4">
      <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: p.colour, boxShadow: `0 0 10px ${p.colour}` }} />
      <span className="min-w-0 flex-1 truncate text-[16px] text-parchment">
        {p.name}{p.me && <span className="text-parchment/45"> (you)</span>}
      </span>
      {p.host && <span className="rounded-full bg-gold/20 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-gold-bright">Host</span>}
      {!p.host && <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider ${p.ready ? 'bg-jewel/20 text-jewel' : 'bg-white/10 text-parchment/50'}`}>{p.ready ? 'Ready' : 'Not ready'}</span>}
      {!p.me && <PingBars ping={p.ping} />}
    </li>
  );
}
