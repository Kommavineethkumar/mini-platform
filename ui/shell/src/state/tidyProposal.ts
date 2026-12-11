// Tidy loose tabs (flow TAB-07): a local proposal, with no model call. Loose Browser tabs (in no stack, not pinned, not
// private, not driven by the agent) are put into proposed stacks by a fixed rule, so the same tabs always give the same
// proposal:
//
//   1. Same site: two or more tabs on one site make a stack named after the site ("GitHub").
//   2. Shared words: of the tabs left, the word most of them share in their titles (three letters or more, not a filler
//      word) makes a stack of every tab that has it, named by the words all of them share ("Bengaluru trip"). Repeat.
//   3. A tab that shares neither stays loose.
//
// The person reviews it on a card (frame/sidebar/TidyReview.tsx): renames a stack, drops a tab or a whole stack. What is
// left becomes the input of the Browser's own `browser.tabs.group.v1` (tab ids and names only), and the answer says which
// tabs moved, so Undo can put exactly those back. Nothing here leaves the device.
import { colorOf, domainOf, prettySite, type SbEntry } from "./sidebarModel";

/** The Browser app, whose tabs a stack is made of (a stack is a Browser tab group). */
export const TIDY_APP = "dev.mini.browser";
/** The Browser's action that files tabs into named groups and takes them out (apps/browser/src/worker.ts). */
export const TIDY_GROUP_ACTION = "browser.tabs.group.v1";
/** The Browser's limits on one call: groups, tabs in a group, name length, tabs to take out. */
export const TIDY_MAX_STACKS = 20;
export const TIDY_MAX_TABS = 60;
export const TIDY_NAME_MAX = 40;
export const TIDY_UNGROUP_MAX = 100;

export interface TidyStack {
  /** `site:<domain>` or `words:<word>`: stable for the same tabs. */
  id: string;
  /** The proposed name. */
  name: string;
  /** Which rule made it. */
  why: "site" | "words";
  tabs: SbEntry[];
  /** The colour the Browser group gets (and the card shows). */
  color: string;
}
export interface TidyProposal { stacks: TidyStack[]; left: SbEntry[] }

/** A loose tab Tidy may move: a Browser tab in no stack, not pinned, not private or hidden, not in the agent's hands. */
export function tidyable(e: SbEntry): boolean {
  return e.appId === TIDY_APP && e.kind === "tab" && !e.group && !e.pinned && !e.private && !e.redacted && !e.state?.agent;
}

/** Words that say nothing about what a tab is for. */
const FILLER = new Set([
  "the", "and", "for", "with", "from", "your", "you", "our", "are", "was", "how", "what", "why", "who", "when", "where",
  "this", "that", "these", "into", "about", "not", "new", "all", "any", "can", "get", "has", "have", "its", "out", "now",
  "page", "home", "tab", "untitled", "welcome", "sign", "login", "log", "inbox", "search", "results", "www", "com", "org",
  "http", "https", "html",
]);

/** The words of a title Tidy looks at, in order, once each: lower case, three letters or more, not filler, not a number. */
export function titleWords(title: string): string[] {
  const out: string[] = [];
  for (const w of title.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || FILLER.has(w) || /^\p{N}+$/u.test(w) || out.includes(w)) continue;
    out.push(w);
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cut = (s: string) => (s.length > TIDY_NAME_MAX ? s.slice(0, TIDY_NAME_MAX).trimEnd() : s);

/** A name no other stack has (case aside): the name, else `alt`, else the name with a number. */
function unique(name: string, taken: Set<string>, alt?: string): string {
  const free = (n: string) => !taken.has(n.toLowerCase());
  let pick = free(name) ? name : alt && free(cut(alt)) ? cut(alt) : "";
  for (let i = 2; !pick; i++) if (free(cut(`${name.slice(0, TIDY_NAME_MAX - 3)} ${i}`))) pick = cut(`${name.slice(0, TIDY_NAME_MAX - 3)} ${i}`);
  taken.add(pick.toLowerCase());
  return pick;
}

/**
 * Propose stacks for `loose` (the sidebar's loose tabs; those Tidy may not move are left out of the proposal and are not
 * counted as left). Deterministic: the same tabs in the same order give the same proposal.
 */
export function proposeTidy(loose: readonly SbEntry[]): TidyProposal {
  const tabs = loose.filter(tidyable);
  const made: Omit<TidyStack, "name" | "color">[] = [];
  const names = new Map<string, { name: string; alt?: string }>();
  const nameOf = (id: string) => names.get(id) ?? { name: id };

  // 1. Same site.
  const bySite = new Map<string, SbEntry[]>();
  for (const t of tabs) {
    const d = domainOf(t.url);
    if (d) bySite.set(d, [...(bySite.get(d) ?? []), t]);
  }
  const placed = new Set<SbEntry>();
  for (const [d, list] of [...bySite].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (list.length < 2) continue;
    const id = `site:${d}`;
    made.push({ id, why: "site", tabs: list });
    names.set(id, { name: cut(prettySite(d) || d), alt: d });
    for (const t of list) placed.add(t);
  }

  // 2. Shared words in titles, among the tabs no site took.
  let rest = tabs.filter((t) => !placed.has(t));
  const words = new Map(rest.map((t) => [t, titleWords(t.title)]));
  for (;;) {
    const holders = new Map<string, SbEntry[]>();
    for (const t of rest) for (const w of words.get(t) ?? []) holders.set(w, [...(holders.get(w) ?? []), t]);
    let best: [string, SbEntry[]] | null = null;
    for (const [w, list] of holders) {
      if (list.length < 2) continue;
      if (!best || list.length > best[1].length || (list.length === best[1].length && (w.length > best[0].length || (w.length === best[0].length && w < best[0])))) best = [w, list];
    }
    if (!best) break;
    const [w, list] = best;
    // The name: the words every tab of the stack shares, in the first tab's order, at most three.
    const first = list[0];
    const shared = (first ? words.get(first) ?? [] : []).filter((x) => list.every((t) => words.get(t)?.includes(x))).slice(0, 3);
    const id = `words:${w}`;
    made.push({ id, why: "words", tabs: list });
    names.set(id, { name: cut(cap(shared.join(" ") || w)) });
    rest = rest.filter((t) => !list.includes(t));
  }

  // Largest first, then by name; at most as many stacks, and as many tabs in one, as the Browser takes in one call.
  const named = made.map((s) => ({ ...s, ...nameOf(s.id) }));
  named.sort((a, b) => b.tabs.length - a.tabs.length || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
  const taken = new Set<string>();
  const stacks: TidyStack[] = named.slice(0, TIDY_MAX_STACKS).map((s) => {
    const name = unique(s.name, taken, s.alt);
    return { id: s.id, name, why: s.why, tabs: s.tabs.slice(0, TIDY_MAX_TABS), color: colorOf(`tidy:${s.id}`) };
  });
  const inStack = new Set(stacks.flatMap((s) => s.tabs));
  return { stacks, left: tabs.filter((t) => !inStack.has(t)) };
}

// ---------------------------------------------------------------- the person's edits

/** What the person changed on the card: new names by stack id, tabs left loose by tab id, stacks dropped by id. */
export interface TidyEdits { names: Readonly<Record<string, string>>; dropTabs: ReadonlySet<string>; dropStacks: ReadonlySet<string> }
export const NO_EDITS: TidyEdits = { names: {}, dropTabs: new Set(), dropStacks: new Set() };

export const renameStack = (e: TidyEdits, id: string, name: string): TidyEdits => ({ ...e, names: { ...e.names, [id]: name.slice(0, TIDY_NAME_MAX) } });
export function toggleTab(e: TidyEdits, tabId: string): TidyEdits {
  const s = new Set(e.dropTabs);
  if (!s.delete(tabId)) s.add(tabId);
  return { ...e, dropTabs: s };
}
export function toggleStack(e: TidyEdits, id: string): TidyEdits {
  const s = new Set(e.dropStacks);
  if (!s.delete(id)) s.add(id);
  return { ...e, dropStacks: s };
}

/** A stack's name as it will be made: the person's, trimmed, else the proposed one. */
export function stackName(s: TidyStack, e: TidyEdits): string {
  const typed = (e.names[s.id] ?? "").trim();
  return typed ? typed.slice(0, TIDY_NAME_MAX) : s.name;
}

/** One stack as it will be made. */
export interface TidyGroup { id: string; name: string; color: string; tabIds: string[] }

/** The stacks the person keeps, each with the tabs it keeps (a stack with none left is not made). */
export function keptStacks(p: TidyProposal, e: TidyEdits): TidyGroup[] {
  return p.stacks
    .filter((s) => !e.dropStacks.has(s.id))
    .map((s) => ({ id: s.id, name: stackName(s, e), color: s.color, tabIds: s.tabs.map((t) => t.id).filter((id) => !e.dropTabs.has(id)) }))
    .filter((g) => g.tabIds.length > 0);
}

/** How many of the proposal's tabs stay loose after the edits (those in no kept stack, and those the rule left). */
export function leftLoose(p: TidyProposal, e: TidyEdits): number {
  const moving = keptStacks(p, e).reduce((n, g) => n + g.tabIds.length, 0);
  return p.stacks.reduce((n, s) => n + s.tabs.length, 0) + p.left.length - moving;
}

/** The input of `browser.tabs.group.v1`: names, colours and tab ids, nothing else. Two kept stacks of one name go as one. */
export function groupInput(groups: readonly TidyGroup[]): { groups: { name: string; tabIds: string[]; color: string }[] } {
  const byName = new Map<string, { name: string; tabIds: string[]; color: string }>();
  for (const g of groups) {
    const k = g.name.toLowerCase();
    const had = byName.get(k);
    if (had) had.tabIds = [...new Set([...had.tabIds, ...g.tabIds])].slice(0, TIDY_MAX_TABS);
    else byName.set(k, { name: g.name, tabIds: [...g.tabIds], color: g.color });
  }
  return { groups: [...byName.values()] };
}

/** A tab Tidy moved, and the stack name it went into (Undo takes it out only while it is still there). */
export interface TidyMoved { id: string; group: string }

/**
 * Which tabs the Browser's answer says are now in the stack they were sent to. An answer without its tab list is read
 * from what it skipped instead: everything sent, less the skipped.
 */
export function movedFrom(groups: readonly TidyGroup[], output: unknown): TidyMoved[] {
  const sent = groups.flatMap((g) => g.tabIds.map((id) => ({ id, group: g.name })));
  const o = output && typeof output === "object" ? (output as Record<string, unknown>) : {};
  if (Array.isArray(o.tabs)) {
    const now = new Map<string, string>();
    for (const t of o.tabs) {
      if (t && typeof t === "object" && typeof (t as { id?: unknown }).id === "string" && typeof (t as { group?: unknown }).group === "string") {
        now.set((t as { id: string }).id, (t as { group: string }).group);
      }
    }
    return sent.filter((m) => now.get(m.id)?.toLowerCase() === m.group.toLowerCase());
  }
  const applied = o.applied && typeof o.applied === "object" ? (o.applied as Record<string, unknown>) : {};
  const skipped = new Set(Array.isArray(applied.skipped) ? applied.skipped.map((x) => (x && typeof x === "object" ? (x as { id?: unknown }).id : null)).filter((x): x is string => typeof x === "string") : []);
  return sent.filter((m) => !skipped.has(m.id));
}

/**
 * Undo's tab ids: the moved tabs the Browser lists as still in the stack Tidy put them in (a tab moved or closed since is
 * left as it is), in batches the Browser takes.
 */
export function undoBatches(moved: readonly TidyMoved[], listed: unknown): { ids: string[][]; kept: number } {
  const o = listed && typeof listed === "object" ? (listed as Record<string, unknown>) : {};
  const now = new Map<string, string>();
  for (const t of Array.isArray(o.tabs) ? o.tabs : []) {
    if (t && typeof t === "object" && typeof (t as { id?: unknown }).id === "string" && typeof (t as { group?: unknown }).group === "string") {
      now.set((t as { id: string }).id, (t as { group: string }).group);
    }
  }
  const back = moved.filter((m) => now.get(m.id)?.toLowerCase() === m.group.toLowerCase()).map((m) => m.id);
  const ids: string[][] = [];
  for (let i = 0; i < back.length; i += TIDY_UNGROUP_MAX) ids.push(back.slice(i, i + TIDY_UNGROUP_MAX));
  return { ids, kept: moved.length - back.length };
}

/** "Tidied 7 tabs into 3 stacks". */
export function tidiedWords(tabs: number, stacks: number): string {
  return `Tidied ${tabs} ${tabs === 1 ? "tab" : "tabs"} into ${stacks} ${stacks === 1 ? "stack" : "stacks"}`;
}
