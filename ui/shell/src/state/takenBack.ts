// An item its owner has taken back (`mini.shared.gone`; docs/design/collaboration-framework.md, "Taken back"): it is not the team's any
// more, so its name leaves what Mini keeps about it for them. "What changed" lets go of every teammate's line about it
// (teamActivity.ts), the shelf of the item (teamShelf.ts), and its discussion of the name (itemDiscussions.ts).
//
// A part that did not get through is owed, also after a restart, and tried again until it did. What is kept for that on this computer
// is a hash of the item, never its key or its name.
import { effect, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { HostError } from "../api/client";
import { activeTeamScope, untitleDiscussion } from "./itemDiscussions";
import { goneTaps, type GoneItem, owing, sharedRef } from "./sharedItems";
import { dropLines } from "./teamActivity";
import { offShelf } from "./teamShelf";

/** Its parts, by the item's id (`discussionEntryId`). Done twice they do no harm. Each throws when it did not get through. */
const PARTS = [dropLines, offShelf, untitleDiscussion];

export const AGAIN_MS = 60_000;
const KEY = "mini.taken.owed.v1";
const OWED_MAX = 100;
const KEEP_MS = 30 * 24 * 3_600_000;
interface Owed { place: string; id: string; at: number }

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const isOwed = (o: unknown): o is Owed => !!o && typeof o === "object" && typeof (o as Owed).place === "string" && typeof (o as Owed).id === "string" && typeof (o as Owed).at === "number";
function stored(): Owed[] {
  try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); return (Array.isArray(v) ? v : []).filter(isOwed).filter((o) => Date.now() - o.at < KEEP_MS); } catch { return []; }
}
let owed = stored();
/** `now`: owed or done. Another window may have changed the list since: start from what is stored. */
function keep(place: string, id: string, now: boolean): void {
  const rest = [...new Map([...stored(), ...owed].map((o) => [`${o.place}/${o.id}`, o])).values()].filter((o) => o.place !== place || o.id !== id);
  owed = [...rest, ...(now ? [{ place, id, at: Date.now() }] : [])].slice(-OWED_MAX);
  try { if (owed.length) ls?.setItem(KEY, JSON.stringify(owed)); else ls?.removeItem(KEY); } catch { /* owed for this session */ }
}

const placeOf = (s: CollabScope): string => JSON.stringify([s.self?.id ?? "", s.key]);
/** The scopes to go to, by place: this session's, and the one on screen. */
const scopes = new Map<string, CollabScope>();
/** What is under way; true when it was asked for once more since. */
const under = new Map<string, boolean>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function run(scope: CollabScope, id: string, item?: GoneItem): Promise<void> {
  const place = placeOf(scope), ref = `${place}/${id}`;
  if (under.has(ref)) { under.set(ref, true); return; }
  under.set(ref, false);
  const parts = await Promise.allSettled(PARTS.map((part) => part(scope, id, item)));
  const asked = under.get(ref);
  under.delete(ref);
  if (asked) return run(scope, id, item);
  // Refused is refused. Out of reach: again in a while.
  const again = parts.some((p) => p.status === "rejected" && !(p.reason instanceof HostError && p.reason.status >= 400 && p.reason.status < 500 && ![408, 409, 429].includes(p.reason.status)));
  if (again) { timer ??= setTimeout(retry, AGAIN_MS); return; }
  keep(place, id, false);
  owing.delete(sharedRef(scope.key, "", id));
}
function retry(): void {
  clearTimeout(timer);
  timer = undefined;
  for (const o of owed) { const scope = scopes.get(o.place); if (scope) void run(scope, o.id); }
}

/** The person took this back. Not for someone who may only look: they had nothing there. */
export function takeBack(item: GoneItem): void {
  const { scope } = item, id = discussionEntryId(item.appId, item.key);
  if (scope.kind === "personal" || !scope.capabilities.canWrite || !scope.self) return;
  scopes.set(placeOf(scope), scope);
  keep(placeOf(scope), id, true);
  owing.add(sharedRef(scope.key, "", id));
  void run(scope, id, item);
}

let wired = false;
/** Once per window. */
export function wireTakenBack(): void {
  if (wired) return;
  wired = true;
  goneTaps.add(takeBack);
  // What was still owed when Mini closed goes on where the person comes back to it.
  effect(() => {
    const s = activeTeamScope.value;
    if (s?.self) untracked(() => { scopes.set(placeOf(s), s); if (owed.some((o) => o.place === placeOf(s))) retry(); });
  });
}

/** For tests: a window that has just opened, with what is stored on this computer. */
export function resetTakenBackForTests(): void { clearTimeout(timer); timer = undefined; scopes.clear(); under.clear(); owing.clear(); owed = stored(); }
