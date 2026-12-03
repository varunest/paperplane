// Game state machine. Pure: nextState never mutates its input.
//
//   title --click--> launch --handover--> flight --end--> ending --again--> title
//   flight --approach (s >= APPROACH_START, alive, not yet delivered)--> approach
//   approach --delivered--> delivered --note--> note --again--> title
//                                                    --keep--> flight (deliveredThisRun stays true)
//   approach --end--> ending   (a crash during the final approach still ends the run)
//
// State shape: {name, deliveredThisRun:boolean}.
// Events: 'click' | 'handover' | 'end' | 'approach' | 'delivered' | 'note' | 'keep' | 'again'.
// ctx: {s?:number, alive?:boolean, deliveredThisRun?:boolean}. Either the state's or
// ctx's deliveredThisRun blocks re-entering approach after "keep flying".
import { APPROACH_START } from '../core/config.js';

export const STATES = ['title', 'launch', 'flight', 'approach', 'delivered', 'note', 'ending'];

export function initialState() {
  return { name: 'title', deliveredThisRun: false };
}

const to = (state, name, extra) => ({ ...state, name, ...extra });

export function nextState(state, event, ctx = {}) {
  switch (state.name) {
    case 'title':
      if (event === 'click') return to(state, 'launch', { deliveredThisRun: false });
      break;
    case 'launch':
      if (event === 'handover') return to(state, 'flight');
      break;
    case 'flight':
      if (event === 'end') return to(state, 'ending');
      if (event === 'approach') {
        const delivered = state.deliveredThisRun || ctx.deliveredThisRun;
        const s = ctx.s ?? -Infinity;
        if (!delivered && ctx.alive !== false && s >= APPROACH_START) return to(state, 'approach');
      }
      break;
    case 'approach':
      if (event === 'delivered') return to(state, 'delivered', { deliveredThisRun: true });
      if (event === 'end') return to(state, 'ending');
      break;
    case 'delivered':
      if (event === 'note') return to(state, 'note');
      break;
    case 'note':
      if (event === 'keep') return to(state, 'flight', { deliveredThisRun: true });
      if (event === 'again') return initialState();
      break;
    case 'ending':
      if (event === 'again') return initialState();
      break;
  }
  return state;
}
