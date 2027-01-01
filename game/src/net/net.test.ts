import { describe, expect, it } from 'vitest';
import { CODE_ALPHABET, CODE_LENGTH, isRoomCode, makeRoomCode, normaliseRoomCode, roomChannel } from './code';
import { ClockSync, InterpBuffer, INTERP_DELAY, MAX_EXTRAPOLATION, type Kin } from './interp';
import {
  lerpAngle, packCaptain, packFoes, packHulls, readPacket, unpackCaptain, unpackFoes, unpackHulls,
  type CaptainNet, type FoeNet, type HullNet,
} from './pack';

describe('room codes', () => {
  it('are 6 characters from an alphabet without look-alikes', () => {
    expect(CODE_LENGTH).toBe(6);
    for (const bad of ['0', 'O', '1', 'I', 'L']) expect(CODE_ALPHABET.includes(bad)).toBe(false);
    for (let i = 0; i < 500; i++) {
      const c = makeRoomCode();
      expect(c).toHaveLength(6);
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
      expect(isRoomCode(c)).toBe(true);
    }
  });

  it('spread over the whole alphabet (no bias to the first letters)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) for (const ch of makeRoomCode()) seen.add(ch);
    expect(seen.size).toBe(CODE_ALPHABET.length);
  });

  it('are deterministic for a given random source, and never index past the alphabet', () => {
    expect(makeRoomCode(() => 0)).toBe('AAAAAA');
    expect(makeRoomCode(() => 0.999999999)).toBe('999999');
  });

  it('forgive case, spaces and dashes, and refuse the rest', () => {
    expect(normaliseRoomCode(' k7q-x2m ')).toBe('K7QX2M');
    expect(normaliseRoomCode('k7q x2m')).toBe('K7QX2M');
    expect(normaliseRoomCode('K7QX2')).toBeNull();
    expect(normaliseRoomCode('K7QX2MM')).toBeNull();
    expect(normaliseRoomCode('K0QX2M')).toBeNull();
    expect(normaliseRoomCode('KIQX2M')).toBeNull();
    expect(roomChannel('K7QX2M')).toBe('pirates-room-K7QX2M');
  });
});

describe('packing', () => {
  const cap: CaptainNet = {
    mode: 'land',
    ship: { cls: 'frigate', x: 1234.56, z: -987.65, heading: 2.5, speed: 7.34, sail: 2, hull: 812.4, maxHull: 900, anchored: true, sinking: false, onFire: true },
    body: {
      x: 12.345, y: 3.21, z: -45.678, yaw: -1.234, vx: 3.3, vz: -0.51, clip: 'slashB', progress: 0.42,
      aiming: false, blocking: true, pistol: false, carrying: false, swimming: false, airborne: true, alive: true, hp: 73.6, maxHp: 120,
    },
  };

  it('round-trips a captain within the quantisation', () => {
    const a = packCaptain(cap);
    expect(a.every((n) => Number.isInteger(n))).toBe(true);
    const b = unpackCaptain(JSON.parse(JSON.stringify(a)))!;
    expect(b.mode).toBe('land');
    expect(b.ship!.cls).toBe('frigate');
    expect(b.ship!.x).toBeCloseTo(1234.6, 1);
    expect(b.ship!.z).toBeCloseTo(-987.6, 0);
    expect(b.ship!.heading).toBeCloseTo(2.5, 3);
    expect(b.ship!.speed).toBeCloseTo(7.3, 1);
    expect(b.ship!.hull).toBe(812);
    expect(b.ship!.anchored).toBe(true);
    expect(b.ship!.onFire).toBe(true);
    expect(b.ship!.sinking).toBe(false);
    expect(b.body!.x).toBeCloseTo(12.35, 2);
    expect(b.body!.z).toBeCloseTo(-45.68, 2);
    expect(b.body!.yaw).toBeCloseTo(-1.234, 3);
    expect(b.body!.clip).toBe('slashB');
    expect(b.body!.progress).toBeCloseTo(0.42, 2);
    expect(b.body!.blocking).toBe(true);
    expect(b.body!.airborne).toBe(true);
    expect(b.body!.alive).toBe(true);
    expect(b.body!.hp).toBe(74);
  });

  it('keeps a captain packet small', () => {
    expect(JSON.stringify(packCaptain(cap)).length).toBeLessThan(110);
  });

  it('packs a captain with neither ship nor body', () => {
    const b = unpackCaptain(packCaptain({ mode: 'lobby', ship: null, body: null }))!;
    expect(b).toEqual({ mode: 'lobby', ship: null, body: null });
  });

  it('wraps angles into -pi..pi', () => {
    const b = unpackCaptain(packCaptain({ ...cap, ship: { ...cap.ship!, heading: 7 } }))!;
    expect(b.ship!.heading).toBeCloseTo(7 - Math.PI * 2, 3);
  });

  it('round-trips enemies on foot and ships', () => {
    const foes: FoeNet[] = [
      { id: 3, kind: 'officer', level: 4, x: -3.2, y: 1.11, z: 8.9, yaw: 0.3, vx: 1.5, vz: 0, hp: 140.2, maxHp: 212, clip: 'heavy', progress: 0.5, upper: 1, dead: false, op: true, fighting: true },
      { id: 9, kind: 'rival', level: 1, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hp: 0, maxHp: 55, clip: null, progress: 0, upper: 0, dead: true, op: false, fighting: false },
    ];
    const f = unpackFoes(packFoes(foes));
    expect(f).toHaveLength(2);
    expect(f[0]).toMatchObject({ id: 3, kind: 'officer', level: 4, hp: 140, maxHp: 212, clip: 'heavy', upper: 1, dead: false, op: true, fighting: true });
    expect(f[0].x).toBeCloseTo(-3.2, 2);
    expect(f[1]).toMatchObject({ id: 9, kind: 'rival', dead: true, clip: null });
    const ships: HullNet[] = [{ id: 7, cls: 'manowar', faction: 'navy', level: 5, x: 4000.04, z: -12, heading: -3, speed: 9.87, sail: 3, hull: 1500, maxHull: 2400, sails: 0.753, surrendered: false, sinking: true, op: true, onFire: false }];
    const s = unpackHulls(packHulls(ships));
    expect(s[0]).toMatchObject({ id: 7, cls: 'manowar', faction: 'navy', level: 5, sail: 3, hull: 1500, maxHull: 2400, sinking: true, op: true, surrendered: false });
    expect(s[0].sails).toBeCloseTo(0.75, 2);
    expect(s[0].x).toBeCloseTo(4000, 1);
  });

  it('refuses malformed packets', () => {
    expect(readPacket(null)).toBeNull();
    expect(readPacket({ f: 1, ts: 0 })).toBeNull();
    expect(readPacket({ f: 'a', ts: 0, c: ['x'] })).toBeNull();
    expect(readPacket({ f: 'a', ts: 0, c: [1, Infinity] })).toBeNull();
    expect(readPacket({ f: 'a', ts: 0, w: { l: [], s: 'x' } })).toBeNull();
    expect(readPacket({ f: 'a', ts: 0, e: new Array(65).fill({ t: 'pf' }) })).toBeNull();
    const ok = readPacket({ f: 'a', ts: 5, c: [1, 2], w: { l: [], s: [], op: 'marooned' }, e: [{ t: 'pf' }, 'junk', { nope: 1 }] });
    expect(ok).toEqual({ f: 'a', ts: 5, c: [1, 2], w: { l: [], s: [], op: 'marooned' }, e: [{ t: 'pf' }] });
  });

  it('checks every field of every event', () => {
    const p = readPacket({ f: 'a', ts: 1, e: [
      { t: 'h', e: 3, d: 125, k: 1 },
      { t: 'h', e: 3, d: 'lots', k: 1 },
      { t: 'h', e: 3, d: NaN, k: 1 },
      { t: 'h', e: 3, d: 99999, k: 1 },
      { t: 'sh', s: 4, p: [10, -20, 300], a: 0, w: 100, r: 0 },
      { t: 'sh', s: 4, p: [10, -20], a: 0, w: 100, r: 0 },
      { t: 'd', to: 'b', e: 1, d: 110, k: 0, extra: 'dropped' },
      { t: 'evil' },
    ] })!;
    expect(p.e).toEqual([
      { t: 'h', e: 3, d: 125, k: 1 },
      { t: 'sh', s: 4, p: [10, -20, 300], a: 0, w: 100, r: 0 },
      { t: 'd', to: 'b', e: 1, d: 110, k: 0 },
    ]);
  });
});

describe('interpolation', () => {
  const k = (x: number, vx = 0, yaw = 0): Kin => ({ x, y: 0, z: 0, yaw, vx, vz: 0 });
  const out: Kin = k(0);

  it('interpolates between the two states around the draw time', () => {
    const b = new InterpBuffer();
    b.push(0, k(0, 10));
    b.push(100, k(1, 10));
    b.push(200, k(2, 10));
    expect(b.sample(150, out)).toBe('interp');
    expect(out.x).toBeCloseTo(1.5);
    expect(b.sample(100, out)).toBe('interp');
    expect(out.x).toBeCloseTo(1);
  });

  it('takes the short way round for angles', () => {
    expect(lerpAngle(3.0, -3.0, 0.5)).toBeCloseTo(Math.PI, 2);
    const b = new InterpBuffer();
    b.push(0, k(0, 0, 3.0));
    b.push(100, k(0, 0, -3.0));
    b.sample(50, out);
    expect(Math.abs(Math.abs(out.yaw) - Math.PI)).toBeLessThan(0.02);
  });

  it('dead-reckons past the newest state, then waits', () => {
    const b = new InterpBuffer();
    b.push(0, k(0, 10));
    b.push(100, k(1, 10));
    expect(b.sample(200, out)).toBe('extrap');
    expect(out.x).toBeCloseTo(2);
    expect(b.sample(100 + MAX_EXTRAPOLATION + 500, out)).toBe('hold');
    expect(out.x).toBeCloseTo(1 + (10 * MAX_EXTRAPOLATION) / 1000);
  });

  it('ignores states that arrive late or twice', () => {
    const b = new InterpBuffer();
    b.push(100, k(1));
    b.push(50, k(99));
    b.push(100, k(99));
    expect(b.size).toBe(1);
    b.sample(100, out);
    expect(out.x).toBe(1);
  });

  it('holds the oldest state before the history starts, and reports empty', () => {
    const b = new InterpBuffer();
    expect(b.sample(0, out)).toBe('empty');
    b.push(100, k(5));
    b.push(200, k(6));
    expect(b.sample(0, out)).toBe('hold');
    expect(out.x).toBe(5);
  });

  it('maps the sender clock with the fastest packet, ignoring a lag spike', () => {
    const c = new ClockSync();
    expect(c.ready).toBe(false);
    c.observe(1000, 5040); // 40 ms in flight (offset 4040)
    c.observe(1100, 5130); // 30 ms: the new best
    c.observe(1200, 5500); // a 300 ms spike
    const rt = c.renderTime(5600);
    // 5600 - 4030 - delay, plus at most a small upward drift from the spike.
    expect(rt).toBeGreaterThan(5600 - 4030 - INTERP_DELAY - 2);
    expect(rt).toBeLessThanOrEqual(5600 - 4030 - INTERP_DELAY);
  });
});
