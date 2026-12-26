// The person's own themes and which of them is in use, in this app's storage. Every change is made on what is stored now, so two
// windows do not undo each other; a row this version cannot read stays as it is, and a store it cannot read is never written over.
import { withUnread } from "../unread";
import { OWN_MAX, readTheme, type Theme } from "./model";
import type { Picks } from "./registry";

export const THEMES_KEY = "themes/v1";
export interface Kept { own: Theme[]; picks: Partial<Picks> }
export interface Store { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }

export function readKept(raw: unknown): Kept {
  if (raw === undefined || raw === null) return { own: [], picks: {} };
  const o = raw as { own?: unknown; picks?: { light?: unknown; dark?: unknown } };
  if (typeof raw !== "object" || !Array.isArray(o.own)) throw new Error("Your themes could not be read. Nothing was changed, and what was kept is still there.");
  const own: Theme[] = [];
  for (const row of o.own) { const t = readTheme(row); if (t && own.length < OWN_MAX && !own.some((x) => x.id === t.id)) own.push(t); }
  const id = (v: unknown) => (typeof v === "string" ? v : undefined);
  const light = id(o.picks?.light), dark = id(o.picks?.dark);
  return { own, picks: { ...(light ? { light } : {}), ...(dark ? { dark } : {}) } };
}

/** Read, change, write. Resolves to what is kept now. */
export async function changeKept(store: Store, change: (now: Kept) => Kept): Promise<Kept> {
  const raw = await store.get(THEMES_KEY);
  const next = change(readKept(raw));
  if (next.own.length > OWN_MAX) throw new Error(`Terminal keeps up to ${OWN_MAX} themes of your own. Delete one first.`);
  await store.set(THEMES_KEY, { v: 1, own: withUnread(next.own, (raw as { own?: unknown } | undefined)?.own, (row) => readTheme(row) !== null, "Your themes"), picks: next.picks });
  return next;
}
