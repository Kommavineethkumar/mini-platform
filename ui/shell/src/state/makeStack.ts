// "Make a stack…" (flow TAB-05): name a stack and pick its tabs. A stack is a Browser tab group, so only Browser tabs a group
// may take are offered (state/kinStack.ts `stackableTab`: open, not private, not pinned, in no group, not driven by an agent).
// The rows the person picked in the sidebar (Cmd- or Ctrl-click) start picked; the name starts as their shared site, or
// "Stack N". The Browser makes the group (apps/browser/src/core/sidebar.ts `MAKE_STACK_ACTION`); only tab ids and the name
// cross to it. Pure, apart from the two signals the sidebar and the dialog share.
import { signal } from "@preact/signals";
import { BROWSER_APP } from "./labs";
import { KIN_STACK_MAX, stackableTab } from "./kinStack";
import { domainOf, keyOf, type SbEntry } from "./sidebarModel";

/** The Browser's actions: make a named stack, and take one apart (Undo, shared with Kin). */
export const MAKE_STACK_ACTION = "stack:make";
export const UNSTACK_ACTION = "kin:unstack:";
/** Tabs in one stack at most (the Browser refuses more). */
export const MAKE_STACK_MAX = KIN_STACK_MAX;
/** A stack's name, at most this long (the Browser cuts a longer one). */
export const STACK_NAME_MAX = 60;
/** How long the toast's Undo stays up. */
export const MAKE_STACK_UNDO_MS = 10_000;

/** The sidebar rows picked with Cmd- or Ctrl-click, by `keyOf`. Plain picking (opening a row) or Escape lets them go. */
export const pickedRows = signal<ReadonlySet<string>>(new Set());

export function togglePicked(e: SbEntry): void {
  const k = keyOf(e);
  const next = new Set(pickedRows.peek());
  if (next.has(k)) next.delete(k); else next.add(k);
  pickedRows.value = next;
}
export function clearPicked(): void { if (pickedRows.peek().size) pickedRows.value = new Set(); }
/** A menu opened on a row that is not one of the picked ones is about that row alone, so the picks let go. */
export function dropPicksOutside(e: SbEntry): void {
  if (pickedRows.peek().size && !pickedRows.peek().has(keyOf(e))) clearPicked();
}

/** The dialog, when it is up: the row it was asked from and the tabs that start picked (keys). */
export interface MakeStackAsk { anchor: SbEntry; picked: string[] }
export const makeStackAsk = signal<MakeStackAsk | null>(null);

/** Can a row be picked for a stack (and so offer "Make a stack…"). */
export const canStack = (e: SbEntry | null | undefined): e is SbEntry => stackableTab(e);

/** Rows as the sidebar lists them: by the position their app gives them. The entries themselves come in the order they last changed. */
export const inOrder = (rows: readonly SbEntry[]): SbEntry[] => [...rows].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/** The picked rows that can go in a stack, in the sidebar's order. */
export function pickedTabs(list: readonly SbEntry[], picked: ReadonlySet<string>): SbEntry[] {
  return inOrder(list.filter((e) => picked.has(keyOf(e)) && canStack(e)));
}

/**
 * What the row's menu offers: "Make a stack of 3 tabs…" when the row is one of two or more picked tabs, else "Make a stack…".
 * Null for a row that cannot go in a stack.
 */
export function stackMenuLabel(e: SbEntry, list: readonly SbEntry[], picked: ReadonlySet<string>): string | null {
  if (!canStack(e)) return null;
  const n = picked.has(keyOf(e)) ? pickedTabs(list, picked).length : 0;
  return n >= 2 ? `Make a group of ${n} tabs…` : "Make a group…";
}

/** The ask the menu opens: the picked tabs when this row is one of them, else this row alone. */
export function askFor(e: SbEntry, list: readonly SbEntry[], picked: ReadonlySet<string>): MakeStackAsk {
  const tabs = picked.has(keyOf(e)) ? pickedTabs(list, picked) : [];
  return { anchor: e, picked: tabs.length >= 2 ? tabs.map(keyOf).slice(0, MAKE_STACK_MAX) : [keyOf(e)] };
}

/** The tabs the dialog lists: the picked first (the anchor at their head), then the other tabs a stack may take. */
export function stackChoices(list: readonly SbEntry[], ask: MakeStackAsk): SbEntry[] {
  const tabs = list.filter((e) => e.appId === ask.anchor.appId && canStack(e));
  const first = new Set(ask.picked);
  const anchorKey = keyOf(ask.anchor);
  const head = tabs.filter((e) => first.has(keyOf(e))).sort((a, b) => (keyOf(a) === anchorKey ? -1 : keyOf(b) === anchorKey ? 1 : 0));
  return [...head, ...tabs.filter((e) => !first.has(keyOf(e)))];
}

/** The name a stack starts with: the site its tabs share, else "Stack N" after the Browser's groups already there. */
export function defaultStackName(tabs: readonly SbEntry[], list: readonly SbEntry[]): string {
  const sites = new Set(tabs.map((e) => domainOf(e.url)));
  const [site] = sites;
  if (tabs.length && sites.size === 1 && site) return site;
  const groups = new Set(list.filter((e) => e.appId === BROWSER_APP && e.group).map((e) => e.group?.id));
  return `Group ${groups.size + 1}`;
}

/** The name as it is sent: spaces folded, trimmed, cut to the most a stack keeps. Empty when nothing is left. */
export function cleanStackName(s: string): string {
  const n = s.replace(/\s+/g, " ").trim();
  return n.length > STACK_NAME_MAX ? n.slice(0, STACK_NAME_MAX) : n;
}

/** The Browser's answer, read strictly: the new group's id and the tab ids it holds. */
export function madeStack(v: unknown): { groupId: string; ids: string[] } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ids = Array.isArray(o.ids) ? o.ids.filter((x): x is string => typeof x === "string") : [];
  return typeof o.groupId === "string" && o.groupId && ids.length >= 1 ? { groupId: o.groupId, ids } : null;
}

/** What the toast says: `Made the stack "Trip" with 3 tabs.` */
export const madeWords = (name: string, n: number) => `Made the group “${name}” with ${n} ${n === 1 ? "tab" : "tabs"}.`;

/** What the Make a stack key says when fewer than two tabs are picked. */
export const pickMoreWords = (os: "mac" | "windows" | "linux"): string =>
  `Pick two or more tabs first: hold ${os === "mac" ? "⌘" : "Ctrl"} and click them in the sidebar.`;

/** Does the key do what the row's menu item says: only when the row is one of two or more picked tabs. */
export const stackKeyShown = (e: SbEntry, list: readonly SbEntry[], picked: ReadonlySet<string>): boolean =>
  picked.has(keyOf(e)) && pickedTabs(list, picked).length >= 2;
