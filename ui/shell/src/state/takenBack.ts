// An item its owner has taken back (`mini.shared.gone`; docs/design/collaboration-framework.md, "Taken back"): it is not the team's any
// more, so its name leaves what Mini keeps about it for them. "What changed" lets go of every teammate's line about it
// (teamActivity.ts), the shelf of the item (teamShelf.ts), and its discussion of the name (itemDiscussions.ts).
//
// A part that did not get through is owed, also after a restart, and tried again until it did. What is kept for that on this computer
// is a hash of the item, never its key or its name.
//
// An app can take back all its items whose keys start alike (a made app that stops sharing its records). Which those are is what the
// rooms hold of them, so they are read then; what is kept is the app and that start.
import { effect, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { HostError } from "../api/client";
import { readCoreRoom, type CoreRoom } from "./coreRooms";
import { activeTeamScope, untitleDiscussion } from "./itemDiscussions";
import { goneTaps, type GoneItem, owing, sharedRef } from "./sharedItems";
import { dropLines } from "./teamActivity";
import { offShelf } from "./teamShelf";

/** Its parts, by the item's id (`discussionEntryId`). Done twice they do no harm. Each throws when it did not get through. */
const PARTS = [dropLines, offShelf, untitleDiscussion];
const ROOMS: readonly [CoreRoom, (scope: CollabScope, id: string) => Promise<void>][] = [["activity", dropLines], ["shelf", offShelf], ["items", untitleDiscussion]];

/** All of an app's items whose keys start with `key`. */
interface Many { app: string; key: string }
/** The same parts for `many`: each room is asked which of them it holds. */
const partsOf = (scope: CollabScope, many: Many): Promise<void>[] => ROOMS.map(async ([room, part]) => {
  const ids = new Set<string>();
  for (const { value } of (await readCoreRoom(scope, room))?.entries ?? []) {
    const v = value as { app?: unknown; key?: unknown } | null;
    if (v?.app === many.app && typeof v.key === "string" && v.key.startsWith(many.key)) ids.add(discussionEntryId(many.app, v.key));
  }
  for (const id of ids) await part(scope, id);
});

export const AGAIN_MS = 60_000;
const KEY = "mini.taken.owed.v1";
const OWED_MAX = 100;
const KEEP_MS = 30 * 24 * 3_600_000;
interface Owed { place: string; id: string; at: number; many?: Many }

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const isMany = (m: Many | undefined): boolean => m === undefined || (!!m && typeof m.app === "string" && typeof m.key === "string" && !!m.key);
const isOwed = (o: unknown): o is Owed => !!o && typeof o === "object" && typeof (o as Owed).place === "string" && typeof (o as Owed).id === "string" && typeof (o as Owed).at === "number" && isMany((o as Owed).many);
function stored(): Owed[] {
  try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); return (Array.isArray(v) ? v : []).filter(isOwed).filter((o) => Date.now() - o.at < KEEP_MS); } catch { return []; }
}
let owed = stored();
/** `now`: owed or done. Another window may have changed the list since: start from what is stored. */
function keep(place: string, id: string, now: boolean, many?: Many): void {
  const rest = [...new Map([...stored(), ...owed].map((o) => [`${o.place}/${o.id}`, o])).values()].filter((o) => o.place !== place || o.id !== id);
  owed = [...rest, ...(now ? [{ place, id, at: Date.now(), ...(many ? { many } : {}) }] : [])].slice(-OWED_MAX);
  try { if (owed.length) ls?.setItem(KEY, JSON.stringify(owed)); else ls?.removeItem(KEY); } catch { /* owed for this session */ }
}

const placeOf = (s: CollabScope): string => JSON.stringify([s.self?.id ?? "", s.key]);
/** The scopes to go to, by place: this session's, and the one on screen. */
const scopes = new Map<string, CollabScope>();
/** What is under way; true when it was asked for once more since. */
const under = new Map<string, boolean>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function run(scope: CollabScope, id: string, item?: GoneItem, many?: Many): Promise<void> {
  const place = placeOf(scope), ref = `${place}/${id}`;
  if (under.has(ref)) { under.set(ref, true); return; }
  under.set(ref, false);
  const parts = await Promise.allSettled(many ? partsOf(scope, many) : PARTS.map((part) => part(scope, id, item)));
  const asked = under.get(ref);
  under.delete(ref);
  if (asked) return run(scope, id, item, many);
  // Refused is refused. Out of reach: again in a while.
  const again = parts.some((p) => p.status === "rejected" && !(p.reason instanceof HostError && p.reason.status >= 400 && p.reason.status < 500 && ![408, 409, 429].includes(p.reason.status)));
  if (again) { timer ??= setTimeout(retry, AGAIN_MS); return; }
  keep(place, id, false);
  owing.delete(sharedRef(scope.key, "", id));
}
function retry(): void {
  clearTimeout(timer);
  timer = undefined;
  for (const o of owed) { const scope = scopes.get(o.place); if (scope) void run(scope, o.id, undefined, o.many); }
}

/** The person took this back. Not for someone who may only look: they had nothing there. */
export function takeBack(item: GoneItem): void {
  const { scope } = item, id = discussionEntryId(item.appId, item.key);
  if (scope.kind === "personal" || !scope.capabilities.canWrite || !scope.self) return;
  scopes.set(placeOf(scope), scope);
  const many = item.under ? { app: item.appId, key: item.key } : undefined;
  keep(placeOf(scope), id, true, many);
  if (many) { void run(scope, id, undefined, many); return; }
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
