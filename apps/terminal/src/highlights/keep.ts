// The person's highlights in this app's storage, in the order they are tried. Every change is made on what is stored now, so two windows do
// not undo each other; a row this version cannot read stays as it is, and a store it cannot read is never written over.
import { withUnread } from "../unread";
import { RULES_MAX, full, readRule, type Rule } from "./model";

export const HIGHLIGHTS_KEY = "highlights/v1";
export interface Store { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }

export function readKept(raw: unknown): Rule[] {
  if (raw === undefined || raw === null) return [];
  const rows = (raw as { rules?: unknown }).rules;
  if (typeof raw !== "object" || !Array.isArray(rows)) throw new Error("Your highlights could not be read. Nothing was changed, and what was kept is still there.");
  const out: Rule[] = [];
  for (const row of rows) { const r = readRule(row); if (r && out.length < RULES_MAX && !out.some((x) => x.id === r.id)) out.push(r); }
  return out;
}

/** Read, change, write. Resolves to what is kept now. */
export async function changeKept(store: Store, change: (now: Rule[]) => Rule[]): Promise<Rule[]> {
  const raw = await store.get(HIGHLIGHTS_KEY), next = change(readKept(raw));
  if (full(next.length)) throw new Error(`Terminal keeps up to ${RULES_MAX} highlights. Delete one first.`);
  await store.set(HIGHLIGHTS_KEY, { v: 1, rules: withUnread(next, (raw as { rules?: unknown } | undefined)?.rules, (row) => readRule(row) !== null, "Your highlights") });
  return next;
}

/** Which profile each open terminal was started from: the host does not know, and a rule can be for some profiles only. */
export const STARTED_KEY = "highlights/started/v1";
const STARTED_MAX = 100;
export type Started = Record<string, string>;
export function readStarted(raw: unknown): Started {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length <= 80 && e[0].length <= 80).slice(-STARTED_MAX));
}
export const withStarted = (was: Started, id: string, profile: string): Started => { const { [id]: _, ...rest } = was; return Object.fromEntries([...Object.entries(rest), [id, profile]].slice(-STARTED_MAX)); };
