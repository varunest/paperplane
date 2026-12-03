// Wall-clock checks in unit tests must stay green when the suite runs files in
// parallel on a busy machine. They measure after a warm-up, take the median of
// several runs, and compare against the budget times TIMING_SLACK (4 by default,
// so they only catch real regressions: a step that is several times too slow).
// For the strict budgets run: PERF_STRICT=1 npx vitest run tests/world/detail
export const TIMING_SLACK = process.env.PERF_STRICT ? 1 : 4;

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
