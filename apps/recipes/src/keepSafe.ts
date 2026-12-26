// What a run's record may keep. The history is shown with secrets left out, but it is also read by whoever may list routines (an
// agent, another app), so what looks like a password or a key is left out before it is stored, and before a long answer is cut:
// a key cut in half is no longer known for one. The steps after it still got the real thing while the run went on.
import type { RunRecord } from "./core";
import { hidesValue, maskSecrets, secretKey, secretPair } from "./readable";

const HIDDEN = "(hidden)";
/** About twice what is kept of an answer (core.ts `slimOutput`), so that nothing is read for long that is then cut away. */
const TEXT_MOST = 4_000, ALL_MOST = 40_000;

/** A step's answer without its secrets, by their look or by the name of their field. */
export function safeOutput(v: unknown): unknown {
  let left = ALL_MOST;
  const walk = (x: unknown, key: string, depth: number): unknown => {
    if (key && secretKey(key) && hidesValue(key, x)) return HIDDEN;
    if (typeof x === "string") {
      if (left <= 0) return "…";
      left -= Math.min(x.length, TEXT_MOST);
      return maskSecrets(x.length > TEXT_MOST ? `${x.slice(0, TEXT_MOST)}…` : x);
    }
    if (typeof x !== "object" || x === null || depth > 20) return x;
    if (Array.isArray(x)) return x.map((i) => walk(i, key, depth + 1));
    const o = x as Record<string, unknown>, pair = secretPair(o);
    return Object.fromEntries(Object.entries(o).map(([k, i]) => [k, pair && k === "value" && hidesValue("password", i) ? HIDDEN : walk(i, k, depth + 1)]));
  };
  return walk(v, "", 0);
}

/** Would any of this be left out, by the look of it or by the name of its field? Then what a person typed is not kept at all. */
export const holdsSecret = (name: string, v: string): boolean => (!!name && secretKey(name) && hidesValue(name, v)) || maskSecrets(v) !== v;

/** The words of a run without its secrets. Its steps' answers go through `safeOutput`. */
export function safeWords<T extends RunRecord>(run: T): T {
  return {
    ...run, summary: maskSecrets(run.summary), ...(run.list ? { list: { ...run.list, name: maskSecrets(run.list.name) } } : {}),
    ...(run.text ? { text: maskSecrets(run.text) } : {}), ...(run.error ? { error: maskSecrets(run.error) } : {}), ...(run.prompt ? { prompt: maskSecrets(run.prompt) } : {}),
    // What it was, only to see that it is another one now: one with a secret in it is not kept.
    ...(run.fail?.value && maskSecrets(run.fail.value) !== run.fail.value ? { fail: { ...run.fail, value: maskSecrets(run.fail.value) } } : {}),
    steps: run.steps.map((s) => (s.error || s.note ? { ...s, ...(s.error ? { error: maskSecrets(s.error) } : {}), ...(s.note ? { note: maskSecrets(s.note) } : {}) } : s)),
  };
}
