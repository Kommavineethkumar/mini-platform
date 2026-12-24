// Several found things held at once in the launcher (⌘K): which ones, how a range grows and shrinks, and what stays when the
// person types a new search. Pure; Picks.tsx draws it and groupActions.ts says what can be done with them.
//
// Only what a search found in an app can be picked (a tab, a note, a file, a task, …), never a command. A picked thing is
// held as it was found, so it stays when the list shows other things; the same thing found again brings its newer facts.
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { MORE_KINDS } from "./moreKinds";

/** The most that can be held at once. */
export const PICKS_MAX = 50;
const FOUND: ReadonlySet<string> = new Set(["tab", "bookmark", "teampage", "history", "recent", "chat", "note", "file", "folder", "task", "recipe", "bot", ...MORE_KINDS]);

/** The found thing a row stands for, or null for a row that is something else (a command, an app, a setting, one line of a file). */
export function foundOf(it: PaletteItem | undefined): CrossHit | null {
  if (!it || !FOUND.has(it.kind)) return null;
  const h = it.data as Partial<CrossHit> | undefined;
  return h && typeof h.id === "string" && typeof h.appId === "string" && h.kind === it.kind && !h.phrase ? (h as CrossHit) : null;
}

/** A range being drawn with Shift: where it began, where it is now, and what was held before it. */
interface Span { anchor: string; lead: string; base: readonly CrossHit[] }
export interface Picks { held: readonly CrossHit[]; span: Span | null }
export const NO_PICKS: Picks = { held: [], span: null };

/** The list as the picking sees it: a found thing on its row, null for any other row. */
export type Rows = readonly (CrossHit | null)[];

export const isPicked = (p: Picks, id: string | undefined): boolean => !!id && p.held.some((h) => h.id === id);

/** `held` with `more` after it, each thing once and never more than `PICKS_MAX`. */
function joined(held: readonly CrossHit[], more: readonly CrossHit[]): CrossHit[] {
  const ids = new Set(held.map((h) => h.id)), out = [...held];
  for (const h of more) if (out.length < PICKS_MAX && !ids.has(h.id)) { ids.add(h.id); out.push(h); }
  return out;
}

export function drop(p: Picks, id: string): Picks {
  return isPicked(p, id) ? { held: p.held.filter((h) => h.id !== id), span: null } : p;
}

/** Pick it, or let it go. Past the limit it stays as it was (the same object back). */
export function toggle(p: Picks, h: CrossHit): Picks {
  if (isPicked(p, h.id)) return drop(p, h.id);
  return p.held.length >= PICKS_MAX ? p : { held: [...p.held, h], span: null };
}

/** Everything found in the list, beside what was held. */
export function pickAll(p: Picks, rows: Rows): Picks {
  const held = joined(p.held, rows.filter((r): r is CrossHit => !!r));
  return held.length === p.held.length ? p : { held, span: null };
}

/** The range from where it began to row `to`. A range that ended on `at` goes on; from any other row a new one begins there. */
export function spanTo(p: Picks, rows: Rows, at: number, to: number): Picks {
  const from = rows[at], end = rows[to];
  if (!from || !end) return p;
  const began = p.span?.lead === from.id ? rows.findIndex((r) => r?.id === p.span?.anchor) : -1;
  const base = began >= 0 && p.span ? p.span.base : p.held, a = began >= 0 ? began : at;
  const range = rows.slice(Math.min(a, to), Math.max(a, to) + 1).filter((r): r is CrossHit => !!r);
  return { held: joined(base, range), span: { anchor: rows[a]?.id ?? from.id, lead: end.id, base } };
}

/** Shift with an arrow: the row now selected and the next found thing that way, rows of any other kind stepped over. Null when
 *  the selected row cannot be picked. */
export function extend(p: Picks, rows: Rows, at: number, dir: 1 | -1): { picks: Picks; at: number } | null {
  if (!rows[at]) return null;
  let to = at + dir;
  while (rows[to] === null) to += dir;
  if (!rows[to]) to = at;
  return { picks: spanTo(p, rows, at, to), at: to };
}

/** What is held, as the newest search found it: a task moved since is held where it is now. A row that says less (a thing opened
 *  before, listed by its name only) takes nothing away. The same object back when nothing is newer. */
export function refreshed(p: Picks, rows: Rows): Picks {
  if (!p.held.length) return p;
  const now = new Map(rows.flatMap((r) => (r ? [[r.id, r] as const] : [])));
  let changed = false;
  const held = p.held.map((h) => {
    const n = now.get(h.id);
    if (!n || n === h || (h.facts && !n.facts)) return h;
    changed = true;
    return n;
  });
  return changed ? { ...p, held } : p;
}

/** Is this move only the list moving under a pointer at rest (the strip of picked things coming in, results arriving, a scroll)? The
 *  browser sends one then too, with no movement in it, and it must not take the selection off the row the keyboard is on. */
export const pointerRests = (e: Pick<MouseEvent, "isTrusted" | "movementX" | "movementY">): boolean => e.isTrusted && e.movementX === 0 && e.movementY === 0;
