/**
 * Mock mode (/play?mockhud=1): fills the HUD store with rich sample data and plays the game's side of the commands, without
 * booting the engine, so every screen can be seen and screenshot at every size.
 *   Query: &mode=sea|land|port|title|loading|dead|boarding|cutscene  &menu=map|pause|shipyard|operations|settings|captain
 *          &device=keyboard|gamepad|touch  &bar=0 (hide the dev toolbar)  &still=1 (no animation, for stable screenshots)
 *   Keys (when no menu is open): 1 loading, 2 title, 3 sea, 4 land, 5 port, 6 dead, 7 cutscene, 8 boarding.
 */
import { AMMO, SHIPS, UPGRADES, type AmmoId, type ShipClass, type UpgradeTrack } from '@game/story/data';
import { commands, hud, hudStore, type Command, type HudState, type Menu, type Mode, type Quest } from '@game/ui-bridge/store';
import { sampleTreasureMap } from './sampleMap';

const OPS: NonNullable<HudState['operations']> = [
  { id: 'op-wreck', title: 'The Gull\u2019s Rest Wreck', blurb: 'Old Nan swears the Marigold went down with her pay chest. Dig where the mast points at low tide.', island: 'gulls-rest', danger: 1, reward: '1,200 gold', status: 'done', kind: 'hunt' },
  { id: 'op-convoy', title: 'Silver Convoy', blurb: 'Three Armada merchantmen and a brig escort, bound for Fort Sovereign at dawn. Take the silver.', island: 'fort-sovereign', danger: 3, reward: '4,800 gold + 2 jewels', status: 'available', kind: 'raid' },
  { id: 'op-fog', title: 'Fog over the Key', blurb: 'Smugglers hide a map fragment in the stilt village. Slip in under the fog or shoot your way out.', island: 'smugglers-key', danger: 2, reward: 'Map fragment + 900 gold', status: 'active', kind: 'hunt' },
  { id: 'op-bounty', title: 'Bounty: Black Corwin', blurb: 'A turncoat captain selling our routes to Hale. Sink his sloop, bring back his hat.', island: 'bonewater', danger: 3, reward: '3,500 gold', status: 'available', kind: 'bounty' },
  { id: 'op-ash', title: 'Ash and Embers', blurb: 'A relic of the Crown lies in the caldera. The volcano is waking.', island: 'ashfall', danger: 4, reward: 'Relic + 1 diamond', status: 'available', kind: 'salvage' },
  { id: 'op-eye', title: 'The Eye of the Storm', blurb: 'Only a full map and a Man-o\u2019-War will see you through the hurricane.', island: 'storms-eye', danger: 5, reward: 'The Drowned Crown', status: 'locked', kind: 'siege' },
];

const QUESTS: Quest[] = [
  { id: 'q-main', kind: 'story', title: 'Fire and Silver', blurb: 'Isolde says the Armada moves its silver past Ashfall at dawn.', next: 'Sink the convoy escort', target: { x: 420, z: -1240, label: 'Off Ashfall' }, progress: { done: 1, of: 3 }, reward: { gold: 600, jewels: 0, diamonds: 0, xp: 400 }, danger: 3, state: 'active' },
  { id: 'q-bounty', kind: 'bounty', title: 'Black Corwin', blurb: 'A turncoat captain selling our routes to Hale.', next: 'Find his sloop near Bonewater', target: { x: -1600, z: -950, label: 'Bonewater Shoals' }, reward: { gold: 450, jewels: 0, diamonds: 0, xp: 220 }, danger: 3, state: 'active' },
  { id: 'q-frag', kind: 'fragments', title: 'The Torn Chart', blurb: 'Three pieces of an old king’s map, scattered over the Key.', next: 'Dig up the fragments', progress: { done: 2, of: 3 }, reward: { gold: 500, jewels: 1, diamonds: 0, xp: 260 }, danger: 2, state: 'active' },
  { id: 'q-done', kind: 'rescue', title: 'Old Nan’s Boy', blurb: 'Pressed into the Armada. Bring him home.', next: '', reward: { gold: 400, jewels: 0, diamonds: 0, xp: 200 }, danger: 2, state: 'done' },
];
const BOARD: Quest[] = [
  { id: 'b1', kind: 'delivery', title: 'Rum for the Key', blurb: 'Twelve casks to the stilt village before the fog lifts.', next: 'Carry the casks to Smuggler’s Key', reward: { gold: 350, jewels: 0, diamonds: 0, xp: 160 }, danger: 2, state: 'offered' },
  { id: 'b2', kind: 'bounty', title: 'The Gull Reaver', blurb: 'A pirate brig raiding fishing boats off Gull’s Rest.', next: 'Sink the Gull Reaver', reward: { gold: 450, jewels: 0, diamonds: 0, xp: 220 }, danger: 3, state: 'offered' },
  { id: 'b3', kind: 'legend', title: 'The Ghost of Bonewater', blurb: 'A wreck that walks at night, and its captain’s hoard.', next: 'Find the wreck at low tide', reward: { gold: 2500, jewels: 3, diamonds: 1, xp: 900 }, danger: 5, state: 'offered' },
  { id: 'b4', kind: 'daily', title: 'Powder Run', blurb: 'The cove is short of powder. Bring some back from anywhere.', next: 'Loot 5 powder kegs', reward: { gold: 300, jewels: 1, diamonds: 0, xp: 150 }, danger: 1, state: 'active' },
  { id: 'b5', kind: 'rescue', title: 'Chained at Ashfall', blurb: 'Three of Tamsin’s apprentices in an Armada stockade.', next: 'Free the prisoners at Ashfall', reward: { gold: 400, jewels: 0, diamonds: 0, xp: 200 }, danger: 4, state: 'offered' },
];

function sample(): Partial<HudState> {
  return {
    mode: 'sea',
    menu: null,
    loading: { progress: 0.62, label: 'Raising the islands' },
    device: 'keyboard',
    player: { hp: 74, maxHp: 120, stamina: 0.7, weapon: 'cutlass', ammo: 1, maxAmmo: 2, reloading: false, carrying: false },
    ship: { name: 'Sea Wren', hull: 142, maxHull: 180, sails: 0.86, sailLevel: 2, speedKnots: 9.4, heading: 0.6, leftReady: 1, rightReady: 0.45, ammo: 'round', crew: 14, maxCrew: 16, onFire: false, anchored: false },
    wind: { dir: 1.2, speed: 7.5 },
    wallet: { gold: 12480, jewels: 7, diamonds: 2 },
    compass: 0.6,
    objective: { title: 'Raid the Silver Convoy', detail: 'Intercept the merchantmen south of Fort Sovereign before dawn.', x: 420, z: -1240 },
    prompt: null,
    toasts: [],
    subtitle: null,
    markers: [
      { id: 'me', kind: 'player', x: -120, z: -380, heading: 0.6 },
      { id: 'e1', kind: 'enemyShip', x: 160, z: -620, heading: 3.6, label: 'Armada brig' },
      { id: 'e2', kind: 'enemyShip', x: 420, z: -1240, heading: 2.9 },
      { id: 'm1', kind: 'merchant', x: -460, z: -120, heading: 1.2 },
      { id: 'obj', kind: 'objective', x: 420, z: -1240 },
      { id: 'port', kind: 'port', x: -950, z: 750 },
      { id: 'dig', kind: 'dig', x: 60, z: 90 },
    ],
    boss: null,
    notoriety: 2.4,
    timeOfDay: 17.5,
    weather: 'clear',
    aiming: false,
    fade: 0,
    cinematic: false,
    stats: { fps: 60, backend: 'WebGPU', tier: 'high' },
    owned: { ships: ['sloop', 'brigantine'], ship: 'brigantine', upgrades: { hull: 2, sails: 1, cannons: 3, crew: 1, blade: 2, pistol: 0, vitality: 1, musket: 1, blunderbuss: 0, grenades: 0, cargo: 0, figurehead: 0, gear: 0 }, ammo: ['round', 'chain'] },
    operations: OPS,
    captain: {
      name: 'Anne Marlowe',
      rank: 'Sea Wolf',
      stats: [
        { label: 'Ships sunk', value: '23' },
        { label: 'Treasures dug', value: '11' },
        { label: 'Map fragments', value: '2 / 5' },
        { label: 'Days at sea', value: '41' },
        { label: 'Bounty on you', value: '6,500' },
        { label: 'Crew lost', value: '9' },
      ],
    },
    hasSave: true,
    quests: QUESTS,
    tracked: 'q-main',
    board: BOARD,
    rank: { rank: 7, title: 'Quartermaster', xp: 6900, from: 6050, next: 8440, reward: '+1 crew ashore' },
    chapter: { n: 3, title: 'Fire and Silver', sub: 'Strike at the Armada’s purse.' },
    treasureMap: sampleTreasureMap(false),
    death: { cause: 'Cut down by an Armada officer on the beach at Ashfall.', wait: 3 },
  };
}

/** Per-mode extras so each screen shows its parts. */
function enter(mode: Mode) {
  const base: Partial<HudState> = { mode, menu: null, boss: null, prompt: null, subtitle: null, cinematic: false, fade: 0, hunt: null, hint: null, caption: null };
  if (mode === 'land') Object.assign(base, { hunt: { heat: 0.72, label: 'Hot' }, hint: { text: 'Walk into the circle and follow the heat', actions: ['map'] }, prompt: { text: 'Dig', action: 'interact', hold: true, progress: 0.4 }, objective: { title: 'Find the Marigold\u2019s chest', detail: 'Follow the broken mast inland. The compass warms as you near.', x: 60, z: 90 } });
  if (mode === 'sea') Object.assign(base, { objective: sample().objective });
  if (mode === 'boarding') Object.assign(base, { boss: { name: 'Captain Corwin Black', hp: 340, maxHp: 500 }, prompt: null });
  if (mode === 'port') Object.assign(base, { prompt: { text: 'Talk to the shipwright', action: 'interact' }, objective: { title: 'Refit at Blackwater', detail: 'Spend your gold before the next operation.' } });
  if (mode === 'cutscene') Object.assign(base, { cinematic: true, caption: { title: 'Fort Sovereign', sub: 'The Armada’s pride' }, subtitle: { speaker: 'Isolde Ravenscar', line: 'Hale wants the Crown for his king. I want it for myself. For now, that makes us friends.' } });
  if (mode === 'loading') Object.assign(base, { loading: { progress: 0.18, label: 'Charting the seas' } });
  hud.set(base);
}

const pay = (c: { gold: number; jewels?: number; diamonds?: number }) => {
  const w = hud.get().wallet;
  if (w.gold < c.gold || w.jewels < (c.jewels ?? 0) || w.diamonds < (c.diamonds ?? 0)) return false;
  hud.set({ wallet: { gold: w.gold - c.gold, jewels: w.jewels - (c.jewels ?? 0), diamonds: w.diamonds - (c.diamonds ?? 0) } });
  return true;
};

function handle(c: Command) {
  const s = hud.get();
  const owned = s.owned!;
  switch (c.type) {
    case 'menu': hud.set({ menu: c.menu as Menu }); break;
    case 'resume': hud.set({ menu: null }); break;
    case 'start': case 'newGame': fadeTo('sea'); break;
    case 'respawn': fadeTo('land'); break;
    case 'quitToTitle': fadeTo('title'); break;
    case 'selectAmmo': hud.patch('ship', { ammo: c.ammo }); break;
    case 'selectWeapon': hud.patch('player', { weapon: c.weapon }); break;
    case 'buyShip': {
      const sp = SHIPS[c.id as ShipClass];
      if (sp && pay({ gold: sp.price })) { hud.set({ owned: { ...owned, ships: [...owned.ships, sp.id] } }); hud.toast(`The ${sp.name} is yours`, 'loot'); }
      break;
    }
    case 'selectShip': {
      const sp = SHIPS[c.id as ShipClass];
      hud.set({ owned: { ...owned, ship: sp.id } });
      hud.patch('ship', { maxHull: sp.hull, hull: sp.hull, maxCrew: sp.crew, crew: sp.crew });
      hud.toast(`You take the helm of the ${sp.name}`, 'info');
      break;
    }
    case 'buyUpgrade': {
      const t = c.id as UpgradeTrack, lv = owned.upgrades[t], next = UPGRADES[t].levels[lv];
      if (next && pay(next)) { hud.set({ owned: { ...owned, upgrades: { ...owned.upgrades, [t]: lv + 1 } } }); hud.toast(`${UPGRADES[t].name}: ${next.label}`, 'loot'); }
      break;
    }
    case 'buyAmmo': {
      const a = c.ammo as AmmoId;
      if (pay({ gold: AMMO[a].price })) { hud.set({ owned: { ...owned, ammo: [...owned.ammo, a] } }); hud.toast(`${AMMO[a].name} stowed in the hold`, 'loot'); }
      break;
    }
    case 'startOperation': {
      hud.set({ operations: s.operations?.map((o) => (o.id === c.id ? { ...o, status: 'active' } : o.status === 'active' ? { ...o, status: 'available' } : o)), menu: null });
      const op = s.operations?.find((o) => o.id === c.id);
      if (op) hud.toast(`Operation: ${op.title}`, 'story', 4000);
      break;
    }
    case 'setCourse': {
      hud.set({ markers: [...s.markers.filter((m) => m.id !== 'course'), { id: 'course', kind: 'objective', x: c.x, z: c.z }] });
      hud.toast('Course set', 'info', 2000);
      break;
    }
    case 'trackQuest': hud.set({ tracked: c.id }); break;
    case 'abandonQuest': hud.set({ quests: s.quests?.filter((q) => q.id !== c.id) }); break;
    case 'acceptQuest': {
      const q = s.board?.find((b) => b.id === c.id);
      if (q) {
        hud.set({ board: s.board?.map((b) => (b.id === c.id ? { ...b, state: 'active' } : b)), quests: [...(s.quests ?? []), { ...q, state: 'active' }] });
        hud.toast(`Quest accepted: ${q.title}`, 'story');
      }
      break;
    }
    case 'skipCutscene': fadeTo('sea'); break;
    case 'fastTravel': hud.set({ menu: null }); hud.toast('Sailing through the night\u2026', 'story'); break;
    default: break;
  }
}

function fadeTo(mode: Mode) {
  hud.set({ fade: 1, menu: null });
  setTimeout(() => { enter(mode); hud.set({ fade: 1 }); setTimeout(() => hud.set({ fade: 0 }), 120); }, 450);
}

const LOOT = ['+400 gold: Gold bar', '+150 gold, +1 jewel: Jewelry', '+300 gold, +1 diamond', '+120 gold: Pieces of eight'];

export function startMock() {
  const q = new URLSearchParams(location.search);
  // Screenshot scripts set extra states (co-op rooms, target bars, long quest lines) through this.
  Object.assign(window, { __hud: hud });
  hud.set(sample());
  enter((q.get('mode') as Mode) || 'sea');
  if (q.get('menu')) hud.set({ menu: q.get('menu') as Menu });
  if (q.get('device')) hud.set({ device: q.get('device') as HudState['device'] });
  const cel = q.get('celebrate');
  if (cel) celebrate(cel as 'rank' | 'chapter' | 'quest', 600000);
  if (q.get('hazard')) hud.set({ hazard: { kind: 'escape', text: 'The fort is raising the alarm. Get to your boat', timer: 95 } });
  if (q.get('toasts') === '1') {
    hud.toast('+400 gold: Gold bar', 'loot', 60000);
    hud.toast('Armada brig sighted off the port bow', 'warn', 60000);
    hud.toast('Isolde Ravenscar joins the crew', 'story', 60000);
  }
  const off = commands.on(handle);
  const still = q.get('still') === '1';
  const modes: Mode[] = ['loading', 'title', 'sea', 'land', 'port', 'dead', 'cutscene', 'boarding'];
  const key = (e: KeyboardEvent) => {
    if (hud.get().menu || e.repeat) return;
    const n = Number(e.key);
    if (n >= 1 && n <= 8) fadeTo(modes[n - 1]);
    if (e.code === 'KeyM') hud.set({ menu: 'map' });
    if (e.code === 'KeyJ') hud.set({ menu: 'quests' });
    if (e.code === 'Escape') hud.set({ menu: 'pause' });
  };
  addEventListener('keydown', key);

  let t = 0;
  let lootAt = 6;
  const tick = still ? 0 : window.setInterval(() => {
    t += 0.1;
    const s = hudStore.getState();
    if (s.mode === 'loading') {
      const p = Math.min(1, s.loading.progress + 0.006);
      hud.patch('loading', { progress: p, label: p < 0.4 ? 'Charting the seas' : p < 0.75 ? 'Raising the islands' : 'Rigging the sails' });
      return;
    }
    const yaw = s.compass + Math.sin(t * 0.35) * 0.012 + 0.004;
    const me = s.markers.find((m) => m.kind === 'player')!;
    const speed = s.mode === 'sea' ? 9 + Math.sin(t * 0.4) * 1.6 : 0;
    const k = s.mode === 'sea' ? 0.9 : 0.25;
    hud.set({
      compass: yaw,
      markers: s.markers.map((m) => {
        if (m.kind === 'player') return { ...m, heading: yaw, x: me.x + Math.sin(yaw) * k, z: me.z + Math.cos(yaw) * k };
        if (m.kind === 'enemyShip' || m.kind === 'merchant') return { ...m, heading: (m.heading ?? 0) + 0.004, x: m.x + Math.sin(m.heading ?? 0) * 0.6, z: m.z + Math.cos(m.heading ?? 0) * 0.6 };
        return m;
      }),
    });
    if (s.mode === 'sea') {
      hud.patch('ship', { speedKnots: speed, heading: yaw, rightReady: Math.min(1, s.ship.rightReady + 0.02), leftReady: s.ship.leftReady >= 1 && Math.random() < 0.01 ? 0 : Math.min(1, s.ship.leftReady + 0.02) });
    }
    if (s.mode === 'land' && s.prompt?.hold) hud.set({ prompt: { ...s.prompt, progress: ((s.prompt.progress ?? 0) + 0.02) % 1.05 } });
    if (s.boss) hud.set({ boss: { ...s.boss, hp: Math.max(40, s.boss.hp - 1.5) } });
    if (t > lootAt && (s.mode === 'sea' || s.mode === 'land')) {
      lootAt = t + 7 + Math.random() * 5;
      const gain = [400, 150, 300, 120][Math.floor(Math.random() * 4)];
      hud.patch('wallet', { gold: s.wallet.gold + gain });
      hud.toast(LOOT[Math.floor(Math.random() * LOOT.length)], 'loot');
    }
  }, 100);

  return () => {
    off();
    removeEventListener('keydown', key);
    clearInterval(tick);
  };
}

/** Shows a celebration card for a while, as the game does. */
export function celebrate(kind: 'rank' | 'chapter' | 'quest', ms = 5200) {
  const c = {
    rank: { kind, title: 'First Mate', sub: 'Rank 8 · +1 crew follows you ashore' },
    chapter: { kind, title: 'Fire and Silver', sub: 'Chapter 3 complete · Grenades and fire shot unlocked', reward: { gold: 1500, jewels: 2, diamonds: 0, xp: 800 } },
    quest: { kind, title: 'Black Corwin', sub: 'Bounty collected', reward: { gold: 450, jewels: 0, diamonds: 0, xp: 220 } },
  }[kind];
  hud.set({ celebrate: c });
  setTimeout(() => hud.set({ celebrate: null }), ms);
}

export const MOCK_MODES = ['loading', 'title', 'sea', 'land', 'port', 'boarding', 'cutscene', 'dead'] as const;
export const MOCK_MENUS: Exclude<Menu, null | 'inventory'>[] = ['pause', 'map', 'treasure', 'quests', 'board', 'shipyard', 'operations', 'settings', 'captain'];
export { fadeTo as mockFadeTo };
