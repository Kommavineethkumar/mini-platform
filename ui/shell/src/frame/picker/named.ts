// Where the person's own things, and after them the team's, stand in the launcher's list: open tabs, files, notes, chats, events, sessions, PDFs and what apps found. The list is grouped by kind,
// and theirs are the last kinds, so one that is named by what was typed would stand under every command that matches a little.
// Pure.
import { KIND_TITLE, titleMatch, type PaletteItem, type PaletteKind } from "../../state/rank";
import type { PaletteGroup } from "../palette/bar";

/** The kinds that move up, in this order when they are named equally well, and how many rows of each. */
const LIFTED: ReadonlyMap<PaletteKind, number> = new Map([["tab", 5], ["recent", 3], ["note", 3], ["file", 3], ["document", 3], ["event", 3], ["live", 3], ["notebook", 3], ["chat", 3], ["thing", 3], ["teampage", 3], ["shared", 4]]);
const FIRST: ReadonlySet<string> = new Set(["calc", "quicklink"]);
export const namedGroupKey = (kind: PaletteKind): string => `${kind}:named`;

const refOf = (i: PaletteItem): string | undefined => (i.data as { ref?: string } | undefined)?.ref;
/** A row that adds what was typed, field by field, to an app of the person's (appThings.ts `ThingData.changes`). */
const understood = (i: PaletteItem): boolean => i.kind === "thing" && (i.data as { changes?: true } | undefined)?.changes === true;
/** Rows that take any words at all: a quick note, a task, a question. */
const TAKES_ANY: ReadonlySet<PaletteKind> = new Set(["typed", "verb", "agent", "web"]);

/** An app that made something of the words goes before rows that would take any, also those of the app in front. Nothing that was found is passed. */
export function understoodFirst(groups: PaletteGroup[]): PaletteGroup[] {
  const from = groups.findIndex((g) => !FIRST.has(g.kind)), at = groups.findIndex((g) => g.items.some(understood));
  if (from < 0 || at <= from || !groups.slice(from, at).every((g) => g.items.every((i) => TAKES_ANY.has(i.kind)))) return groups;
  return [...groups.slice(0, from), groups[at]!, ...groups.slice(from, at), ...groups.slice(at + 1)];
}

/** `titleMatch` for a row; a file is also named by its name without the ending. */
const named = (query: string, i: PaletteItem): number => {
  // "Add to Books: Emma" holds every word that was typed because they were typed: it is not named by them.
  if (understood(i)) return 0;
  const n = titleMatch(query, i.title);
  return n < 3 && (i.kind === "file" || i.kind === "recent") && titleMatch(query, i.title.replace(/(?!^)\.[^.]+$/, "")) === 3 ? 3 : n;
};

/**
 * The person's own things whose title is named by `query` lead the list after the calculation and quicklinks, each kind under
 * its own heading, the best named first. A first row that the query names at least as well (or `picked`: a command, page or
 * app chosen for it) keeps its place, and they follow it. So does any first row when the words are only somewhere inside the
 * titles. The rest of a kind stays where it was, and so does a file that is listed as open in the Editor.
 */
export function liftNamed(groups: PaletteGroup[], query: string, picked = false): PaletteGroup[] {
  const lifted: { group: PaletteGroup; best: number }[] = [];
  const open = new Set<string>();
  // An app's things are a kind of their own for each app.
  const sets = [...LIFTED].flatMap(([kind, max]): { kind: PaletteKind; max: number; of: PaletteGroup[]; key: string; title: string }[] => {
    const of = groups.filter((g) => g.kind === kind);
    return kind === "thing" ? of.map((g) => ({ kind, max, of: [g], key: `${g.key ?? kind}:named`, title: g.title })) : [{ kind, max, of, key: namedGroupKey(kind), title: KIND_TITLE[kind] }];
  });
  for (const { kind, max, of, key, title } of sets) {
    const rows = of.flatMap((g) => g.items).map((item) => ({ item, n: named(query, item) }))
      .filter((x) => x.n > 0 && !(kind === "file" && open.has(refOf(x.item) ?? ""))).sort((a, b) => b.n - a.n).slice(0, max);
    if (!rows[0]) continue;
    if (kind === "recent") for (const x of rows) open.add(refOf(x.item) ?? x.item.id);
    lifted.push({ group: { kind, key, title, items: rows.map((x) => x.item) }, best: rows[0].n });
  }
  if (!lifted.length) return groups;
  lifted.sort((a, b) => b.best - a.best);
  const best = lifted[0]!.best, up = lifted.map((x) => x.group), gone = new Set(up.flatMap((g) => g.items));
  const rest = groups.map((g) => (LIFTED.has(g.kind) ? { ...g, items: g.items.filter((i) => !gone.has(i)) } : g)).filter((g) => g.items.length);
  const at = rest.findIndex((g) => !FIRST.has(g.kind));
  const head = rest[at], first = head?.items[0];
  if (!head || !first) return [...rest, ...up];
  if (LIFTED.has(head.kind) || (best > 1 && Math.max(titleMatch(query, first.title), picked ? 2 : 0) < best)) return [...rest.slice(0, at), ...up, ...rest.slice(at)];
  const more: PaletteGroup[] = head.items.length > 1 ? [{ ...head, key: `${head.key ?? head.kind}:more`, items: head.items.slice(1) }] : [];
  return [...rest.slice(0, at), { ...head, items: [first] }, ...up, ...more, ...rest.slice(at + 1)];
}
