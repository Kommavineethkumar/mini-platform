// What an app can do now, as one list (its registry): the More menu, "Find any action" and "Keyboard shortcuts" all read it, so
// a feature says what it adds once. Pure: no DOM, no host. An app builds its list only while one of the three is open, so a new
// line costs nothing at start. docs/dev/SIMPLE_FIRST.md says what goes where.

export interface Action {
  /** Stays the same when the name changes: how often it is used is counted by it. */
  id: string;
  /** In plain words, as a menu would say it. */
  name: string;
  /** The id of its group. */
  group: string;
  run?: (() => void) | undefined;
  /** Its keys, several with a space between: "Mod+Shift+F", or as the app writes them. */
  keys?: string | undefined;
  /** Other words people look for it by, technical and old ones too: "prettier beautify". Never shown. */
  words?: string | undefined;
  icon?: string | undefined;
  /** What it is about just now: "notes.md, line 12". */
  sub?: string | undefined;
  /** For something that is on or off: which it is. */
  on?: boolean | undefined;
  /** Why it can't be done now, as a short sentence. Listed all the same, so a person learns where it is and what it needs. */
  why?: string | false | undefined;
  /** What `why` says passes by itself in a moment, so a menu keeps the row. */
  soon?: boolean | undefined;
  /** In More: `true` in its group, "first" on the menu's own first page. Left out: only searched for. */
  menu?: boolean | "first" | undefined;
  /** In the list of shortcuts, one row for the two or more that belong together: "Move the line up or down". */
  pair?: string | undefined;
  /** An add-on's, or the Agent's own colour. */
  agent?: boolean | undefined;
}

/** `menu`: what More calls the row that opens the group ("This file…"). */
export interface ActionGroup { id: string; name: string; menu?: string; icon?: string }

/** A switch in Settings › Labs that is off: what it is called, and what else it is found by. */
export interface LabOffer { key: string; name: string; about: string }

/** A row of More: an action, or the row that opens a group in place. */
export type MenuRow = { action: Action } | { group: ActionGroup; actions: Action[] };
/** The most rows a menu shows (docs/dev/SIMPLE_FIRST.md). */
export const MENU_ROWS = 10;
/**
 * More's first page, in the order of `groups`: what is marked "first", then one row per group that opens the rest of it. A group with
 * one thing to do is that thing. Rows that don't apply now are left out: the list says why, a menu stays short.
 */
export function menuRows(actions: readonly Action[], groups: readonly ActionGroup[]): MenuRow[] {
  const shown = actions.filter((a) => a.menu && a.run && (!a.why || a.soon));
  return groups.flatMap((group): MenuRow[] => {
    const its = shown.filter((a) => a.group === group.id), first = its.filter((a) => a.menu === "first" || !group.menu), rest = its.filter((a) => !first.includes(a));
    return [...first.map((action) => ({ action })), ...(rest.length > 1 ? [{ group, actions: rest }] : rest.map((action) => ({ action })))];
  });
}

/** The list of shortcuts: everything with a key, by group, what belongs together on one row. */
export function keyRows(actions: readonly Action[], groups: readonly ActionGroup[]): { name: string; rows: { does: string; keys: string[] }[] }[] {
  return groups.map((g) => {
    const rows = new Map<string, string[]>();
    for (const a of actions) if (a.group === g.id && a.keys) rows.set(a.pair ?? a.name, [...(rows.get(a.pair ?? a.name) ?? []), ...a.keys.split(" ").filter(Boolean)]);
    return { name: g.name, rows: [...rows].map(([does, keys]) => ({ does, keys })) };
  }).filter((g) => g.rows.length);
}
