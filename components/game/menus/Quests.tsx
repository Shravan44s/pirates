'use client';

import { motion } from 'motion/react';
import { ACTS } from '@game/story/data';
import { commands, type Quest } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { TreasureParchment } from '../TreasureParchment';
import { resume, useHud, openMenu } from '../useHud';
import { RewardChips } from '../hud/Overlays';
import { glide } from '../hud/Bits';
import { Backdrop, MenuScreen } from './Frame';

const KIND: Record<Quest['kind'], { icon: string; label: string }> = {
  story: { icon: 'star', label: 'Main quest' }, bounty: { icon: 'skull', label: 'Bounty' }, rescue: { icon: 'crew', label: 'Rescue' },
  delivery: { icon: 'chest', label: 'Delivery' }, fragments: { icon: 'map', label: 'Map fragments' }, legend: { icon: 'diamond', label: 'Legendary hunt' },
  daily: { icon: 'flag', label: 'Daily job' },
};

function Danger({ n }: { n: number }) {
  return (
    <span className="flex items-center gap-0.5" aria-label={`Danger ${n} of 5`} title={`Danger ${n} of 5`}>
      {Array.from({ length: 5 }, (_, i) => <span key={i} className={i < n ? 'text-coral' : 'text-white/15'}><Icon name="skull" size={13} /></span>)}
    </span>
  );
}

function Progress({ p }: { p: NonNullable<Quest['progress']> }) {
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-gold" style={{ width: `${(p.done / Math.max(1, p.of)) * 100}%` }} /></span>
      <span className="num text-[12px] font-bold text-parchment/70">{p.done}/{p.of}</span>
    </span>
  );
}

/** The chapter the story is in: number, title, the boss waiting at its end and what finishing it unlocks. */
function ChapterCard() {
  const c = useHud((s) => s.chapter);
  if (!c) return null;
  const act = ACTS.find((a) => a.n === c.n);
  return (
    <div className="relative mb-5 overflow-hidden rounded-xl bg-gradient-to-r from-[#3a2410]/80 via-[#1a1410]/70 to-transparent p-5 ring-1 ring-gold/25 gsm:p-6">
      <span className="headline pointer-events-none absolute -right-2 -top-6 text-[140px] text-gold/10">{c.n}</span>
      <p className="engraved-label text-[12px] text-gold-bright">Chapter {c.n} of {ACTS.length}</p>
      <h3 className="headline mt-1 text-[clamp(2rem,4cqw,3rem)] text-parchment">{c.title}</h3>
      <p className="mt-1 text-[14px] text-parchment/70">{c.sub}</p>
      {act && (
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-parchment/65">
          <span className="flex items-center gap-1.5"><span className="text-coral"><Icon name="skull" size={14} /></span>Boss: <b className="text-parchment">{act.boss}</b></span>
          <span className="flex items-center gap-1.5"><span className="text-gold-bright"><Icon name="lock" size={14} /></span>Unlocks: <b className="text-parchment">{act.unlock}</b></span>
        </div>
      )}
      <div className="mt-4 flex gap-1.5">
        {ACTS.map((a) => <span key={a.n} className={`h-1 flex-1 rounded-full ${a.n < c.n ? 'bg-gold' : a.n === c.n ? 'bg-gold/50' : 'bg-white/10'}`} />)}
      </div>
    </div>
  );
}

function QuestRow({ q, tracked, i }: { q: Quest; tracked: boolean; i: number }) {
  const k = KIND[q.kind];
  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: glide, delay: i * 0.04 }}
      className={`glass relative flex flex-col gap-3 rounded-xl p-4 gsm:flex-row gsm:items-center gsm:gap-5 gsm:p-5 ${tracked ? 'ring-1 ring-gold/70' : ''}`}
    >
      {tracked && <span className="absolute inset-y-3 left-0 w-[3px] rounded-full bg-gold" />}
      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-lg ring-1 ${q.kind === 'story' ? 'bg-gold/15 text-gold-bright ring-gold/40' : 'bg-white/[0.05] text-parchment/80 ring-white/10'}`}><Icon name={k.icon} size={24} /></span>
      <div className="min-w-0 flex-1">
        <p className="engraved-label flex flex-wrap items-center gap-x-3 text-[11px] text-parchment/55">{k.label}<Danger n={q.danger} />{q.state === 'done' && <span className="text-jewel">Done</span>}</p>
        <h3 className="mt-0.5 font-engraved text-[19px] font-bold uppercase tracking-[0.06em] text-parchment">{q.title}</h3>
        <p className="text-[13px] leading-snug text-parchment/60">{q.blurb}</p>
        {q.state !== 'done' && <p className="mt-2 flex items-center gap-2 text-[14px] font-semibold text-gold-bright"><Icon name="chevron" size={14} />{q.next}{q.target && <span className="font-normal text-parchment/50">· {q.target.label}</span>}</p>}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
          {q.progress && <Progress p={q.progress} />}
          <RewardChips reward={q.reward} size="sm" />
        </div>
      </div>
      {q.state === 'active' && (
        <div className="flex shrink-0 gap-2 gsm:flex-col">
          {tracked ? (
            <span className="engraved-label flex h-9 items-center justify-center gap-1.5 rounded px-4 text-[12px] text-gold-bright"><Icon name="compass" size={14} /> Tracking</span>
          ) : (
            <button onClick={() => commands.emit({ type: 'trackQuest', id: q.id })} className="btn-gold h-9 px-5 text-[12px] thumb:min-h-11">Track</button>
          )}
          {q.kind !== 'story' && <button onClick={() => commands.emit({ type: 'abandonQuest', id: q.id })} className="btn-ghost h-9 px-4 text-[11px] text-parchment/70 thumb:min-h-11">Abandon</button>}
        </div>
      )}
    </motion.article>
  );
}

/** The quest log (menu 'quests', J): the chapter, then the main quest and the side tasks. */
export function QuestsMenu() {
  const quests = useHud((s) => s.quests) ?? [];
  const tracked = useHud((s) => s.tracked);
  const main = quests.filter((q) => q.kind === 'story');
  const side = quests.filter((q) => q.kind !== 'story');
  const firstActive = quests.find((q) => q.state === 'active')?.id;
  return (
    <MenuScreen title="Quest log" kicker="Tasks and story" onClose={resume} wide={false} closeKeys={QUEST_KEYS}>
      <ChapterCard />
      {!quests.length && <p className="py-10 text-center text-parchment/60">No quests yet. Visit a port&apos;s job board.</p>}
      {[['Main quest', main], ['Side quests', side]].map(([label, list]) =>
        (list as Quest[]).length ? (
          <section key={label as string} className="mb-6">
            <h3 className="engraved-label mb-2.5 text-[12px] text-parchment/55">{label as string}</h3>
            <div className="flex flex-col gap-2.5">
              {(list as Quest[]).map((q, i) => <QuestRow key={q.id} q={q} i={i} tracked={(tracked ?? firstActive) === q.id} />)}
            </div>
          </section>
        ) : null,
      )}
    </MenuScreen>
  );
}

/** The port's job board (menu 'board'): tasks pinned up for anyone with a ship and a blade. */
export function BoardMenu() {
  const board = useHud((s) => s.board) ?? [];
  const chapter = useHud((s) => s.chapter);
  return (
    <MenuScreen title="Job board" kicker="Notices pinned in the tavern" onClose={resume} right={<button onClick={() => openMenu('quests')} className="btn-ghost h-10 px-4 text-[12px] thumb:min-h-11"><Icon name="scroll" size={15} /> Quest log</button>}>
      {!board.length && <p className="py-10 text-center text-parchment/60">{(chapter?.n ?? 1) === 1 ? 'No jobs yet: finish your first quest, Marooned, and the tavern will have work for you.' : 'The board is bare. Come back tomorrow.'}</p>}
      <div className="grid gap-3 gsm:grid-cols-2 gxl:grid-cols-3">
        {board.map((q, i) => {
          const k = KIND[q.kind];
          const taken = q.state !== 'offered';
          return (
            <motion.article
              key={q.id}
              initial={{ opacity: 0, y: 18, rotate: i % 2 ? 0.8 : -0.8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: glide, delay: i * 0.05 }}
              className="parchment relative flex flex-col rounded-md p-5"
            >
              <span className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full bg-[#5a3a1a] shadow-[inset_0_-1px_2px_rgba(0,0,0,.5)]" />
              <p className="engraved-label mt-2 flex items-center justify-between text-[11px] text-[#6b4a22]"><span className="flex items-center gap-1.5"><Icon name={k.icon} size={14} />{k.label}</span><span className="flex gap-0.5 text-[#8a2414]">{Array.from({ length: q.danger }, (_, d) => <Icon key={d} name="skull" size={12} />)}</span></p>
              <h3 className="mt-2 font-[family-name:var(--font-fell)] text-[26px] leading-tight text-[#2b1d0e]">{q.title}</h3>
              <p className="mt-1.5 text-[13.5px] leading-snug text-[#4a3216]">{q.blurb}</p>
              <p className="mt-2 text-[13px] font-semibold text-[#6b2a14]">{q.next}</p>
              <div className="mt-auto pt-4">
                <div className="[&_span.rounded]:bg-[#2b1d0e]/85"><RewardChips reward={q.reward} size="sm" /></div>
                <button
                  disabled={taken}
                  onClick={() => commands.emit({ type: 'acceptQuest', id: q.id })}
                  className="mt-4 w-full rounded bg-[#2b1d0e] py-2.5 thumb:min-h-11 font-engraved text-[14px] font-bold uppercase tracking-[0.16em] text-gold-bright transition hover:bg-[#3e2a14] disabled:bg-transparent disabled:text-[#2b6b3a] disabled:ring-1 disabled:ring-[#2b6b3a]/60"
                >
                  {taken ? 'Accepted' : 'Accept'}
                </button>
              </div>
            </motion.article>
          );
        })}
      </div>
    </MenuScreen>
  );
}

const TREASURE_KEYS = ['KeyM'];
const QUEST_KEYS = ['KeyJ'];

/** The treasure map screen (menu 'treasure', M while ashore): the parchment, big, over a dark table. */
export function TreasureMapMenu() {
  const map = useHud((s) => s.treasureMap);
  const me = useHud((s) => s.markers.find((m) => m.kind === 'player'));
  return (
    <Backdrop onClose={resume} tone="warm" closeKeys={TREASURE_KEYS}>
      <div className="hud-edge relative flex h-full flex-col items-center justify-center gap-3">
        {map ? (
          <motion.div initial={{ opacity: 0, y: 40, rotate: -4, scale: 0.92 }} animate={{ opacity: 1, y: 0, rotate: -1, scale: 1 }} exit={{ opacity: 0, y: 30 }} transition={{ type: 'spring', stiffness: 120, damping: 18 }} className="w-full max-w-[min(1000px,calc((100cqh-110px)*1.39))] drop-shadow-[0_30px_60px_rgba(0,0,0,.75)]">
            <TreasureParchment map={map} you={me ? { x: me.x, z: me.z, heading: me.heading } : undefined} className="h-auto w-full" />
          </motion.div>
        ) : (
          <p className="text-parchment/70">You are not carrying a treasure map.</p>
        )}
        <div className="flex items-center gap-3">
          <button onClick={() => openMenu('map')} className="btn-ghost h-10 px-5 text-[12px] thumb:min-h-11"><Icon name="map" size={15} /> Sea chart</button>
          <button onClick={resume} className="btn-gold h-10 px-6 text-[12px] thumb:min-h-11">Close</button>
        </div>
      </div>
    </Backdrop>
  );
}
