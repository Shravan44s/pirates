import { describe, expect, it } from 'vitest';
import { cycle, pick, pickWeapon, slotOf, slotViews, type LoadoutState } from './loadout';

const base: LoadoutState = { weapon: 'cutlass', owned: ['cutlass', 'pistol'] };

describe('loadout slots', () => {
  it('maps the number keys to the bar in order', () => {
    expect(['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5'].map(slotOf)).toEqual(['cutlass', 'pistol', 'bomb', 'shovel', 'longgun']);
    expect(slotOf('fire')).toBeNull();
  });

  it('takes out the powder bomb on 3 once one is ready (the old bug: 3 gave the cutlass)', () => {
    expect(pick({ ...base, bomb: 1 }, 'bomb')).toEqual({ weapon: 'bomb' });
    expect(pick(base, 'bomb')).toEqual({ refuse: expect.stringContaining('No powder bombs') });
    expect(pick({ ...base, bomb: 0.4, bombIn: 2.2 }, 'bomb')).toEqual({ refuse: 'Next powder bomb in 3 s' });
  });

  it('takes out the shovel on 4 and puts an item away on its own key', () => {
    expect(pick(base, 'shovel')).toEqual({ weapon: 'shovel' });
    expect(pick({ ...base, weapon: 'shovel' }, 'shovel')).toEqual({ weapon: 'cutlass' });
    expect(pick({ ...base, weapon: 'pistol' }, 'pistol')).toEqual({ weapon: 'cutlass' });
    expect(pick({ ...base, weapon: 'bomb', bomb: 1 }, 'bomb')).toEqual({ weapon: 'cutlass' });
  });

  it('swaps long guns on 5 and refuses when none is owned', () => {
    const both: LoadoutState = { ...base, owned: ['cutlass', 'pistol', 'musket', 'blunderbuss'] };
    expect(pick(base, 'longgun')).toEqual({ refuse: expect.stringContaining('No musket') });
    expect(pick(both, 'longgun')).toEqual({ weapon: 'musket' });
    expect(pick({ ...both, weapon: 'musket' }, 'longgun')).toEqual({ weapon: 'blunderbuss' });
    expect(pick({ ...both, weapon: 'blunderbuss' }, 'longgun')).toEqual({ weapon: 'cutlass' });
    expect(pickWeapon(both, 'blunderbuss')).toEqual({ weapon: 'blunderbuss' });
    expect(pickWeapon(base, 'blunderbuss')).toEqual({ refuse: expect.stringContaining('No blunderbuss') });
  });

  it('refuses everything with the chest in hand or while swimming', () => {
    expect(pick({ ...base, carrying: true }, 'pistol')).toEqual({ refuse: expect.stringContaining('chest') });
    expect(pickWeapon({ ...base, swimming: true }, 'shovel')).toEqual({ refuse: 'Not while swimming' });
    expect(cycle({ ...base, carrying: true }, 1)).toBeNull();
  });

  it('cycles past a bomb that is not ready', () => {
    expect(cycle({ ...base, weapon: 'pistol' }, 1)).toBe('shovel');
    expect(cycle({ ...base, weapon: 'pistol', bomb: 1 }, 1)).toBe('bomb');
    expect(cycle({ ...base, weapon: 'shovel' }, 1)).toBe('cutlass');
    expect(cycle(base, -1)).toBe('shovel');
  });

  it('shows why a slot cannot be used', () => {
    const v = slotViews({ ...base, bomb: 0.5, bombIn: 4 });
    expect(v.map((s) => s.status)).toEqual(['ready', 'ready', 'charging', 'ready', 'locked']);
    expect(v[2].charge).toBe(0.5);
    expect(v[0].active).toBe(true);
    const full = slotViews({ ...base, carrying: true });
    expect(full[1]).toMatchObject({ status: 'blocked', reason: expect.stringContaining('chest') });
    expect(full[4].status).toBe('locked');
  });
});
