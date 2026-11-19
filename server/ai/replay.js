// Cached work should feel like live work: the same steps, at a natural pace. Nothing is fetched
// or paid for during a replay. Under `node --test` the pauses are skipped so tests stay fast.
export const pacing = () => !process.env.NODE_TEST_CONTEXT && process.env.REPLAY_PACING !== '0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits about `ms` (plus or minus 20%) so a cached answer arrives like a fresh one.
export async function pace(ms) {
  if (pacing() && ms > 0) await sleep(ms * (0.8 + Math.random() * 0.4));
}

// Makes a step take at least `ms` since `startedAt`, showing `labels` one after another meanwhile.
export async function atLeast(startedAt, ms, labels = [], onStep = () => {}) {
  if (!pacing()) return;
  const left = ms - (Date.now() - startedAt);
  if (left <= 0) return;
  const each = left / Math.max(1, labels.length);
  for (const label of labels) { onStep({ label }); await sleep(each); }
  if (!labels.length) await sleep(left);
}
