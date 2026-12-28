// What somebody handed over before they were away (docs/design/collaboration-framework.md, "Before you go"): the list, kept on this
// computer, and what became of it once they are back, for "What changed" and its line on the home page. The rules and the words are in
// awayHandedLogic.ts. Where an item stands is read from the index of discussions, which this window has; nothing is fetched.
import { computed, signal, untracked } from "@preact/signals";
import type { CollabScope, ContextsTree } from "@mini/types";
import { explain } from "../api/client";
import { cameLine, cameNow, keptAfter, parseBook, putGone, sameItem, type Came, type Gone, type GoneBook } from "./awayHandedLogic";
import { stillIn } from "./collabScope";
import { activeTeamScope, changeEntry, entryOf, indexOf } from "./itemDiscussions";
import type { DiscussedItem, DiscussionEntry } from "./itemDiscussionsLogic";
import { amAway } from "./teamStatus";

const KEY = "mini.away.handed.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function stored(): GoneBook | null { try { const raw = ls?.getItem(KEY); return raw ? parseBook(JSON.parse(raw), Date.now()) : null; } catch { return null; } }
const book = signal<GoneBook>(stored() ?? {});
try { window.addEventListener("storage", (e) => { if (e.key === KEY) book.value = stored() ?? {}; }); } catch { /* no window */ }

/** One person in one workspace or project on this computer. */
const placeOf = (s: CollabScope): string => JSON.stringify([s.account, s.self?.id ?? "", s.key]);
function change(scope: CollabScope, to: (was: readonly Gone[]) => readonly Gone[]): void {
  // Another window may have changed it since: start from what is stored.
  const now = stored() ?? (ls ? {} : book.peek()), was = now[placeOf(scope)] ?? [], next = to(was);
  if (!was.length && !next.length) return;
  book.value = putGone(now, placeOf(scope), next);
  try { ls?.setItem(KEY, JSON.stringify(book.peek())); } catch { /* kept for this session */ }
}
/** As with the shelf (teamShelf.ts): a place the person is no longer in, or whose account is signed out, leaves nothing of its team's here. */
export function forgetAway(accounts: ContextsTree["accounts"]): void {
  const was = stored() ?? (ls ? {} : book.peek());
  const kept = Object.entries(was).filter(([place]) => {
    try { const [account, , key] = JSON.parse(place) as unknown[]; return stillIn(accounts, String(account), String(key)); } catch { return false; }
  });
  if (kept.length === Object.keys(was).length) return;
  book.value = Object.fromEntries(kept);
  try { if (kept.length) ls?.setItem(KEY, JSON.stringify(book.peek())); else ls?.removeItem(KEY); } catch { /* gone for this session */ }
}
const idOf = (i: Pick<DiscussedItem, "appId" | "key">): Pick<Gone, "app" | "key"> => ({ app: i.appId, key: i.key });
/** This item is with a teammate now, and `was` how it was before. */
export const keepHanded = (scope: CollabScope, g: Gone): void => change(scope, (l) => [...l.filter((x) => !sameItem(x, g)), g]);
/** The person settled it, or took it back. */
export const forgetHanded = (item: Pick<DiscussedItem, "scope" | "appId" | "key">): void => change(item.scope, (l) => l.filter((x) => !sameItem(x, idOf(item))));

const entryIn = (scope: CollabScope) => (g: Gone): DiscussionEntry | undefined => entryOf({ scope, appId: g.app, key: g.key });
/** What became of what was handed over here. Nothing while the person is away, or while nobody can tell. */
export function cameIn(scope: CollabScope): Came[] {
  const list = book.value[placeOf(scope)], me = scope.self?.id;
  return list?.length && me && amAway.value === false && indexOf(scope)?.status === "ready" ? cameNow(list, entryIn(scope), me) : [];
}
/** The line on the home page. */
export const awayNews = computed<string | null>(() => { const s = activeTeamScope.value; return s ? cameLine(cameIn(s)) : null; });
/** It was read in "What changed". What somebody still has is kept, and said again once something comes of it. */
export function cameSeen(scope: CollabScope): void {
  const me = scope.self?.id;
  if (me && untracked(() => cameIn(scope)).length) untracked(() => change(scope, (l) => keptAfter(l, entryIn(scope), me)));
}

/** Take an item back, to whoever it was with before. The line in its discussion stays: it was said. Null when done, else why not. */
export async function takeBack(scope: CollabScope, g: Gone): Promise<string | null> {
  const e = untracked(() => entryIn(scope)(g)), item: DiscussedItem = { appId: g.app, ...(g.view ? { viewId: g.view } : {}), key: g.key, title: e?.title ?? g.title, scope };
  // Finished or passed on since: that is theirs to say. Asked again on every try, since they may do it while this is on its way.
  const no = (now: DiscussionEntry | null | undefined): string | null => !now || now.resolved || now.with?.to.id !== g.to.id ? now?.with && !now.resolved ? `${now.with.to.name} has it now.` : `It is no longer with ${g.to.name}.` : null;
  const why = no(e);
  if (!e || why) return why;
  try {
    await changeEntry(item, e.conversation, g.was ? { kind: "hand", seq: 0, at: g.was.at, by: g.was.by, to: g.was.to, ...(g.was.via ? { via: g.was.via } : {}) } : { kind: "done" }, no);
    forgetHanded(item);
    return null;
  } catch (err) { return explain(err); }
}

/** For tests: a window that has just opened, with what is stored on this computer. */
export function resetAwayForTests(): void { book.value = stored() ?? {}; }
