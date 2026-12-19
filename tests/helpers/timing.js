// Time budgets are not checked in the normal test run: wall-clock times on shared
// CI machines vary too much, and a slow runner used to block deploys. The timed
// code still runs, so the tests still catch errors and hangs. To check the budgets
// on your own machine: PERF_STRICT=1 npx vitest run tests/world/detail
export const PERF_STRICT = !!process.env.PERF_STRICT;

/** Checks a measured time against its budget (ms), only when PERF_STRICT is set. */
export function expectWithinBudget(expect, ms, budget) {
  if (PERF_STRICT) expect(ms).toBeLessThan(budget);
  else expect(Number.isFinite(ms)).toBe(true);
}

/** Median wall time (ms) of fn() over `runs` runs, after `warm` untimed runs. */
export function medianMs(fn, { warm = 3, runs = 9 } = {}) {
  for (let i = 0; i < warm; i++) fn();
  const t = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  return t[Math.floor(t.length / 2)];
}

/** Median over `runs` runs of a per-run measurement fn() => ms (e.g. the worst step of a generator). */
export function medianOf(fn, { warm = 2, runs = 7 } = {}) {
  for (let i = 0; i < warm; i++) fn();
  const t = [];
  for (let i = 0; i < runs; i++) t.push(fn());
  t.sort((a, b) => a - b);
  return t[Math.floor(t.length / 2)];
}
