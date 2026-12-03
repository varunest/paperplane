import { describe, it, expect, afterEach } from 'vitest';
import { on, emit, clear, events } from '../../src/core/events.js';

afterEach(() => clear());

describe('events', () => {
  it('delivers payloads and unsubscribes', () => {
    const got = [];
    const off = on('run:contact', (p) => got.push(p.severity));
    emit('run:contact', { severity: 'soft' });
    off();
    emit('run:contact', { severity: 'hard' });
    expect(got).toEqual(['soft']);
  });

  it('a throwing listener does not stop others', () => {
    let hit = false;
    const orig = console.error;
    console.error = () => {};
    events.on('ui:again', () => { throw new Error('x'); });
    events.on('ui:again', () => { hit = true; });
    events.emit('ui:again');
    console.error = orig;
    expect(hit).toBe(true);
  });
});
