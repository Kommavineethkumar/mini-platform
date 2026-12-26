// The Canvas command registry: what the command menu lists. A feature adds its commands here (`commands.register`),
// and the menu finds them by fuzzy search, shows the three used last first, and leaves out what cannot run now
// (a command that needs a selection is listed only while there is one). No DOM and no Preact in this file.
import type { Doc, ShapeId } from "./model";

/** What a command may look at to decide whether it applies, and what it is handed when it runs. */
export interface CommandContext {
  /** The selected shapes, in selection order. */
  selection: readonly ShapeId[];
  /** The board cannot be changed (view-only access, a board still opening, or none). */
  readOnly: boolean;
  /** The shapes on the board. */
  doc: Doc;
  /** A presentation is running. */
  presenting: boolean;
}

export interface Command<C = CommandContext> {
  /** Stable and unique, `feature.verb`: it is what Recent remembers. */
  id: string;
  label: string;
  /** A hint only, in the platform's spelling (`Mod+Shift+E`, `Delete`, `V`): the menu shows it, the feature binds the key. */
  shortcut?: string;
  /** Other words people would type for it. */
  keywords?: readonly string[];
  /** Left out of the menu when this says no. Absent means always. */
  enabled?: (ctx: C) => boolean;
  /** One of many alike: it is found by what is typed (or used last), and does not fill the list that shows before that. */
  searched?: boolean;
  run: (ctx: C) => void | Promise<void>;
}

export interface Registry<C = CommandContext> {
  /** Adds a command, or replaces the one with the same id in its place. Returns what takes it out again. */
  register(command: Command<C>): () => void;
  /** Every command, in the order they were first registered. */
  list(): Command<C>[];
  /** The ones that apply now. An `enabled` that throws counts as no. */
  available(ctx: C): Command<C>[];
  /** Called after every change to the list. Returns what stops it. */
  subscribe(fn: () => void): () => void;
}

export function createRegistry<C = CommandContext>(): Registry<C> {
  const byId = new Map<string, Command<C>>();
  const listeners = new Set<() => void>();
  const changed = () => { for (const fn of [...listeners]) fn(); };
  return {
    register(command) {
      byId.set(command.id, command);
      changed();
      return () => { if (byId.get(command.id) === command) { byId.delete(command.id); changed(); } };
    },
    list: () => [...byId.values()],
    available: (ctx) => [...byId.values()].filter((c) => { try { return !c.enabled || c.enabled(ctx); } catch { return false; } }),
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** The Canvas's one registry. `commands.register({ id, label, run })` from any feature; the menu follows it live. */
export const commands: Registry<CommandContext> = createRegistry<CommandContext>();

/** `enabled` for a command that acts on the selection. */
export const needsSelection = (ctx: Pick<CommandContext, "selection">): boolean => ctx.selection.length > 0;
/** `enabled` for a command that changes the board's selected shapes. */
export const needsEditableSelection = (ctx: Pick<CommandContext, "selection" | "readOnly">): boolean => !ctx.readOnly && ctx.selection.length > 0;
/** `enabled` for a command that changes the board. */
export const needsEditable = (ctx: Pick<CommandContext, "readOnly">): boolean => !ctx.readOnly;

const fold = (s: string): string => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const isBreak = (ch: string | undefined): boolean => ch === undefined || /[\s\-_/.:,()]/.test(ch);

/**
 * How well `query` matches `text`, or null when it does not: every character of the query must appear in the text, in
 * order (spaces in the query are free). Higher is better. A run of neighbouring characters, a hit at the start of a
 * word and a hit at the very start count for more; characters skipped between hits count against. An empty query
 * matches everything with 0.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = fold(query).replace(/\s+/g, ""), t = fold(text);
  if (!q) return 0;
  if (q.length > t.length) return null;
  // best[j]: the best score of the query so far with its last character on t[j].
  let best: (number | null)[] = [];
  for (let i = 0; i < q.length; i++) {
    const next: (number | null)[] = new Array<number | null>(t.length).fill(null);
    // The best of best[0..j-2], each less the gap up to j, kept as we go so the whole match is O(q·t).
    let carried: number | null = null;
    for (let j = 0; j < t.length; j++) {
      if (i > 0 && j >= 2) {
        const far = best[j - 2];
        carried = carried === null ? null : carried - 1;
        if (far !== null && far !== undefined && (carried === null || far - 1 > carried)) carried = far - 1;
      }
      if (t[j] !== q[i]) continue;
      const here = 10 + (isBreak(t[j - 1]) ? 8 : 0) + (j === 0 ? 4 : 0);
      if (i === 0) { next[j] = here - Math.min(j, 6) * 0.5; continue; }
      const near = j >= 1 ? best[j - 1] : null;
      const run = near === null || near === undefined ? null : near + here + 6;
      const jump = carried === null ? null : carried + here;
      next[j] = run === null ? jump : jump === null ? run : Math.max(run, jump);
    }
    best = next;
  }
  let top: number | null = null;
  for (const s of best) if (s !== null && (top === null || s > top)) top = s;
  return top === null ? null : top - (t.length - q.length) * 0.05;
}

/** How many commands Recent keeps. */
export const RECENT_MAX = 3;

/** The recents after `id` was run: it first, no repeats, no more than `max`. */
export function pushRecent(recents: readonly string[], id: string, max = RECENT_MAX): string[] {
  return [id, ...recents.filter((r) => r !== id)].slice(0, Math.max(0, max));
}

/** Recents as read back from storage: the ids of a well-formed list, anything else is none. */
export function readRecents(stored: unknown, max = RECENT_MAX): string[] {
  if (!Array.isArray(stored)) return [];
  const out: string[] = [];
  for (const v of stored) if (typeof v === "string" && v && v.length <= 120 && !out.includes(v)) out.push(v);
  return out.slice(0, Math.max(0, max));
}

/** A row of the menu. `about`: it is about what is selected; `starts`: the first of its part of the list. */
export interface MenuRow<C = CommandContext> { command: Command<C>; recent: boolean; about?: boolean; starts?: boolean }

/** Which of these apply only because something is selected: gone from the list as soon as nothing is. */
export function aboutSelection(registry: Registry<CommandContext>, ctx: CommandContext): ReadonlySet<string> {
  if (!ctx.selection.length) return new Set();
  const without = new Set(registry.available({ ...ctx, selection: [] }).map((c) => c.id));
  return new Set(registry.available(ctx).filter((c) => !without.has(c.id)).map((c) => c.id));
}

/**
 * The rows of the menu for what was typed. Nothing typed: the recently used commands that apply now, newest first,
 * then those about what is selected (`about`), then the rest as registered. Something typed: the matches, best first; among equals a recent one leads, then the
 * order of registration. Labels are matched first, keywords count for a little less.
 */
export function menuRows<C>(available: readonly Command<C>[], query: string, recents: readonly string[] = [], about: ReadonlySet<string> = new Set()): MenuRow<C>[] {
  const age = (c: Command<C>): number => { const i = recents.indexOf(c.id); return i < 0 || i >= RECENT_MAX ? -1 : i; };
  if (!query.trim()) {
    const recent = available.filter((c) => age(c) >= 0).sort((a, b) => age(a) - age(b));
    const rest = available.filter((c) => age(c) < 0 && !c.searched);
    const parts: MenuRow<C>[][] = [
      recent.map((command) => ({ command, recent: true })),
      rest.filter((c) => about.has(c.id)).map((command) => ({ command, recent: false, about: true })),
      rest.filter((c) => !about.has(c.id)).map((command) => ({ command, recent: false })),
    ];
    return parts.filter((p) => p.length).flatMap((p, i) => p.map((row, j) => (i > 0 && j === 0 ? { ...row, starts: true } : row)));
  }
  const hits: { command: Command<C>; score: number; at: number; late: boolean }[] = [];
  available.forEach((command, at) => {
    let score = fuzzyScore(query, command.label);
    // One of many alike that only another word leads to comes after everything else, so Enter never takes it by surprise.
    const late = !!command.searched && score === null;
    for (const k of command.keywords ?? []) {
      const s = fuzzyScore(query, k);
      if (s !== null && (score === null || s - 3 > score)) score = s - 3;
    }
    if (score !== null) hits.push({ command, score, at, late });
  });
  hits.sort((a, b) => Number(a.late) - Number(b.late) || b.score - a.score || (age(b.command) >= 0 ? 1 : 0) - (age(a.command) >= 0 ? 1 : 0) || a.at - b.at);
  return hits.map(({ command }) => ({ command, recent: age(command) >= 0 }));
}
