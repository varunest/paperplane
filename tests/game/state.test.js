import { describe, it, expect } from 'vitest';
import { nextState, initialState } from '../../src/game/state.js';
import { APPROACH_START } from '../../src/core/config.js';

const S = (name, extra = {}) => ({ name, deliveredThisRun: false, ...extra });

describe('nextState', () => {
  it('starts at title', () => {
    expect(initialState()).toEqual({ name: 'title', deliveredThisRun: false });
  });

  it('title + click -> launch', () => {
    expect(nextState(S('title'), 'click', {}).name).toBe('launch');
  });

  it('launch + handover -> flight', () => {
    expect(nextState(S('launch'), 'handover', {}).name).toBe('flight');
  });

  it('flight + end -> ending', () => {
    expect(nextState(S('flight'), 'end', {}).name).toBe('ending');
  });

  it('flight + approach (s >= APPROACH_START, alive) -> approach', () => {
    expect(nextState(S('flight'), 'approach', { s: APPROACH_START, alive: true }).name).toBe('approach');
    expect(nextState(S('flight'), 'approach', { s: APPROACH_START - 1, alive: true }).name).toBe('flight');
    expect(nextState(S('flight'), 'approach', { s: APPROACH_START + 5, alive: false }).name).toBe('flight');
  });

  it('approach + delivered -> delivered -> note', () => {
    const d = nextState(S('approach'), 'delivered', {});
    expect(d.name).toBe('delivered');
    expect(d.deliveredThisRun).toBe(true);
    expect(nextState(d, 'note', {}).name).toBe('note');
  });

  it('note + keep -> flight with deliveredThisRun true', () => {
    const f = nextState(S('note', { deliveredThisRun: true }), 'keep', {});
    expect(f).toEqual({ name: 'flight', deliveredThisRun: true });
  });

  it('note + again -> title', () => {
    expect(nextState(S('note', { deliveredThisRun: true }), 'again', {})).toEqual(initialState());
  });

  it('flight + approach after delivery stays in flight (Review Focus 4)', () => {
    const st = S('flight', { deliveredThisRun: true });
    expect(nextState(st, 'approach', { s: 2400, alive: true }).name).toBe('flight');
    // ctx flag works too
    expect(nextState(S('flight'), 'approach', { s: 2400, alive: true, deliveredThisRun: true }).name).toBe('flight');
  });

  it('ending + again -> title', () => {
    expect(nextState(S('ending'), 'again', {})).toEqual(initialState());
  });

  it('a crash during approach still ends the run', () => {
    expect(nextState(S('approach'), 'end', {}).name).toBe('ending');
  });

  it('a new run clears deliveredThisRun', () => {
    const l = nextState(S('title', { deliveredThisRun: true }), 'click', {});
    expect(l.deliveredThisRun).toBe(false);
  });

  it('ignores events that do not apply and is pure', () => {
    const st = Object.freeze(S('title'));
    expect(nextState(st, 'end', {})).toBe(st);
    expect(nextState(S('ending'), 'click', {}).name).toBe('ending');
    expect(nextState(S('flight'), 'delivered', {}).name).toBe('flight');
    const f = Object.freeze(S('flight'));
    const next = nextState(f, 'end', {});
    expect(next).not.toBe(f);
    expect(f.name).toBe('flight');
  });
});
