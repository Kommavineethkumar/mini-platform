// Small choices kept on this device: the last sticky colour, whether the overview and the speaker notes are shown. In Mini an
// app's page has no local storage of its own (its frame is sandboxed), so they live in the app's storage (`mini.kv`): read once
// at start and held here, so reading one never waits, and written through when one changes. Without `mini.kv` they fall back to
// local storage, and without that to this visit only.
import type { Kv } from "@mini/sdk";

type ChoiceStore = Pick<Kv, "get" | "set" | "delete">;

let store: ChoiceStore | undefined;
/** What is known: read at start, or chosen since. A choice made here is never replaced by a read that answers later. */
const held = new Map<string, string | null>();
const watchers = new Set<() => void>();
/** Writes go out one after another, so the last choice is the one kept. */
let writing: Promise<unknown> = Promise.resolve();

/** The choice kept under `key`, or null when there is none. */
export function readChoice(key: string): string | null {
  const known = held.get(key);
  if (known !== undefined) return known;
  if (store) return null;
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

/** Keep `value` under `key`; null forgets it. */
export function keepChoice(key: string, value: string | null): void {
  const kv = store;
  if (kv) {
    held.set(key, value);
    writing = writing.then(() => (value === null ? kv.delete(key) : kv.set(key, value))).catch(() => { /* kept for this visit only */ });
    return;
  }
  try {
    if (value === null) globalThis.localStorage.removeItem(key);
    else globalThis.localStorage.setItem(key, value);
  } catch { held.set(key, value); }
}

/** Read `keys` from the app's own storage and use it from here on. What was chosen before it answered stays, and is kept there. */
export async function startChoices(kv: ChoiceStore, keys: readonly string[]): Promise<void> {
  const early = [...held];
  store = kv;
  for (const [key, value] of early) keepChoice(key, value);
  await Promise.all(keys.map(async (key) => {
    const was = await Promise.resolve(kv.get(key)).catch(() => undefined);
    if (store === kv && !held.has(key)) held.set(key, typeof was === "string" ? was : null);
  }));
  for (const tell of [...watchers]) tell();
}

/** Call `tell` when the choices kept from before are in; returns the way to stop. */
export function onChoices(tell: () => void): () => void {
  watchers.add(tell);
  return () => { watchers.delete(tell); };
}

/** For tests: as when the page was opened. */
export function forgetChoices(): void {
  store = undefined;
  held.clear();
  watchers.clear();
  writing = Promise.resolve();
}
