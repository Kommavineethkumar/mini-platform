// Settings › General › Changes, the pure half: what is kept of a change, how the list is kept short, and how it is read. Only switches and
// choices are ever here. A setting that takes typed text or holds a secret is never read for this list, so nothing has to be taken out.
import { sameDay } from "../common/format";
import type { Value } from "./changedModel";

/** One setting as it was last seen. `shown` is its value in words, `app` the app whose own setting it is. */
export interface Seen { value: Value; shown: string; title: string; section: string; row: string; app?: string }
export type SeenAll = Readonly<Record<string, Seen>>;

export interface Change {
  /** The change's own id. */
  key: string;
  /** The setting's id (changedModel.ts), `lab:<id>`, or `app:<app>/<key>`. */
  id: string;
  at: number;
  title: string; section: string; row: string; app?: string;
  from: Value; to: Value; was: string; now: string;
  /** Changed while this window was closed: `at` is when it was noticed. */
  noticed?: true;
}
export interface History { seen: SeenAll; list: readonly Change[] }

export const EMPTY_HISTORY: History = { seen: {}, list: [] };
export const KEEP_DAYS = 90;
export const KEEP_CHANGES = 300;
/** Changes of one setting this close together are one change: a slider dragged, a choice tried and taken back. */
export const SAME_CHANGE_MS = 5000;

/**
 * `seen` as it is now, against what was kept. `now` holds the settings whose value is known: one that is not in it keeps what it had, since
 * an app that is away or an offline host has changed nothing. A setting seen for the first time is only noted, not a change.
 */
export function takeIn(h: History, now: SeenAll, at: number, noticed = false): History {
  const seen: Record<string, Seen> = { ...h.seen };
  let list = h.list, moved = false;
  for (const [id, s] of Object.entries(now)) {
    const before = seen[id];
    if (before && before.value === s.value && before.shown === s.shown && before.title === s.title) continue;
    seen[id] = s;
    moved = true;
    if (!before || before.value === s.value) continue;
    list = add(list, { key: `${at.toString(36)}-${id}`, id, at, title: s.title, section: s.section, row: s.row, ...(s.app ? { app: s.app } : {}), from: before.value, to: s.value, was: before.shown, now: s.shown, ...(noticed ? { noticed: true as const } : {}) });
  }
  const kept = prune(list, at);
  return moved || kept.length !== h.list.length ? { seen, list: kept } : h;
}

/** Newest first. */
function add(list: readonly Change[], c: Change): readonly Change[] {
  const i = list.findIndex((x) => x.id === c.id), last = list[i];
  if (!last || c.noticed || last.noticed || c.at - last.at > SAME_CHANGE_MS) return [c, ...list];
  const rest = list.filter((_, n) => n !== i);
  return last.from === c.to ? rest : [{ ...c, from: last.from, was: last.was }, ...rest];
}
const prune = (list: readonly Change[], now: number): readonly Change[] => list.filter((c, i) => i < KEEP_CHANGES && now - c.at < KEEP_DAYS * 86_400_000);

const isValue = (v: unknown): v is Value => typeof v === "string" || typeof v === "number" || typeof v === "boolean";
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= 400;
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const placed = (o: Record<string, unknown>) => isText(o.title) && isText(o.section) && isText(o.row) && (o.app === undefined || isText(o.app));

/** What was kept, with anything malformed left out. */
export function readHistory(text: string | null): History {
  let v: unknown;
  try { v = JSON.parse(text ?? "null"); } catch { return EMPTY_HISTORY; }
  const o = obj(v), seen: Record<string, Seen> = {};
  if (!o) return EMPTY_HISTORY;
  for (const [id, s] of Object.entries(obj(o.seen) ?? {})) { const x = obj(s); if (x && isValue(x.value) && isText(x.shown) && placed(x)) seen[id] = x as unknown as Seen; }
  const list = (Array.isArray(o.list) ? o.list : []).filter((c): c is Change => {
    const x = obj(c);
    return !!x && isText(x.key) && isText(x.id) && typeof x.at === "number" && placed(x) && isValue(x.from) && isValue(x.to) && isText(x.was) && isText(x.now);
  });
  return { seen, list };
}

// ---------------------------------------------------------------- reading it

/** What the list is narrowed to: everything, a section of Settings, or one app (`app:<id>`). */
export const EVERYTHING = "";
export const appScope = (id: string): string => `app:${id}`;
export const scopeOf = (c: Pick<Change, "section" | "app">): string => (c.app ? appScope(c.app) : c.section);

export function narrowTo(list: readonly Change[], scope: string, words: string, placeOf: (c: Change) => string): readonly Change[] {
  const typed = words.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((c) => (!scope || scopeOf(c) === scope) && typed.every((w) => `${c.title} ${c.was} ${c.now} ${placeOf(c)}`.toLowerCase().includes(w)));
}

/** The list in days, newest first. */
export function byDay(list: readonly Change[]): { at: number; changes: Change[] }[] {
  const days: { at: number; changes: Change[] }[] = [];
  for (const c of list) { const d = days[days.length - 1]; if (d && sameDay(d.at, c.at)) d.changes.push(c); else days.push({ at: c.at, changes: [c] }); }
  return days;
}
