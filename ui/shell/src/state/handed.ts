// "Handed to you" in the island (docs/design/collaboration-framework.md, "Discussions"): what a teammate hands over waits in the top
// bar with Open and Not now, until the person opens it, reads its discussion anywhere, or puts it away. The rules and the words are in
// handedLogic.ts; what was handed is in the discussions' index (state/itemDiscussions.ts), so nothing is fetched here.
//
// One entry at most. It waits while Mini is locked, presenting or shared on screen, and while Do Not Disturb, a quiet hour or a focus
// block is on; the home page and the discussions have it all the same. It is the shell's own (`shellActivities`), so it never reaches
// a paired device or the menu bar.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { focusFrontView } from "../frame/focusReturn";
import { announce } from "./announce";
import { audienceContext } from "./audience";
import { focusDimActive } from "./focusDimSignals";
import { screenShared } from "./glanceSafeStore";
import { HANDED_ID, HANDED_KEY, HANDED_OWNER, NOT_NOW, answer, handedActivity, handedNow, handedRef, handedSays, parseAnswered, type Answered, type Handed } from "./handedLogic";
import { activityState, receiveActivity, shellActivities } from "./islandActivities";
import { activeTeamScope, discussionSheet, indexOf, openDiscussion, openItemOf, readSeq } from "./itemDiscussions";
import { unreadIn, type DiscussionEntry } from "./itemDiscussionsLogic";
import { dnd } from "./proactive";
import { quietActive } from "./quietSignals";
import { appById } from "./store";

const KEY = "mini.handed.answered.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const stored = (): Answered => { try { return parseAnswered(JSON.parse(ls?.getItem(KEY) ?? "{}")); } catch { return {}; } };
export const answered = signal<Answered>(stored());
/** Moves now and then, so that one that has waited for a week goes. */
const clock = signal(0);
const HOUR_MS = 3_600_000;

/** The account, the person and the workspace, so that the same item elsewhere is another one. */
export const handedPlace = (s: CollabScope): string => `${s.account}|${s.self?.id}|${s.key}`;
/** What waits for this person in the workspace on screen, wherever it may be shown. */
export const handedToMe = computed<readonly Handed[]>(() => {
  const scope = activeTeamScope.value, me = scope?.self?.id, index = scope && indexOf(scope);
  if (!scope || !me || index?.status !== "ready") return [];
  return handedNow(index.entries.values(), {
    me, place: handedPlace(scope), answered: answered.value, now: Math.max(clock.value, Date.now()),
    unread: (e) => unreadIn(e, readSeq(scope, e.conversation), me),
  });
});
/** The island may show it: only the person sees the screen, and they did not ask for quiet. */
export const calm = computed(() => !audienceContext.value.locked && !audienceContext.value.presenting && !screenShared.value && !dnd.value && !quietActive.value && !focusDimActive.value);

/** The person answered this one: it goes from the island and the phone. */
export function putAway(h: Handed): void {
  const scope = activeTeamScope.peek();
  if (scope) keepAnswer(handedRef(handedPlace(scope), h), h.with.at);
}
export function keepAnswer(ref: string, at: number): void {
  // Another window may have answered one since: start from what is stored.
  const next = answer(ls ? stored() : answered.peek(), ref, at);
  answered.value = next;
  try { ls?.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}
/** The item, with its discussion beside it: the teammate's note is there. Without its app, the discussion alone. */
export function openHanded(h: Handed): void {
  putAway(h);
  openWithDiscussion(h);
}
export function openWithDiscussion(h: DiscussionEntry): void {
  const scope = activeTeamScope.peek();
  if (!scope) return;
  if (openItemOf({ appId: h.app, key: h.key, ...(h.view ? { viewId: h.view } : {}) })) focusFrontView();
  openDiscussion({ appId: h.app, ...(h.view ? { viewId: h.view } : {}), key: h.key, title: h.title, scope });
}

/** Whether the sheet shows this one: the person is reading it. */
export const reading = (h: Pick<DiscussionEntry, "app" | "key">): boolean => { const s = discussionSheet.value; return s?.mode === "item" && s.item.appId === h.app && s.item.key === h.key; };
const clear = (): void => { if (activityState.peek().items[HANDED_KEY]) receiveActivity({ v: 1, appId: HANDED_OWNER, op: "end", id: HANDED_ID, dismissAfterMs: 0 }); };

let stops: (() => void)[] | null = null;
/** Every window with the top bar wires it; safe to call twice. */
export function wireHanded(): void {
  if (stops) return;
  // What the entry on show is about: a press answers that one, also when a newer one came in the same moment.
  let shown: Handed | null = null, drawn = "", said = "";
  shellActivities.set(HANDED_OWNER, (op, action) => {
    if (!shown) return;
    if (op === "dismiss" || action === NOT_NOW) putAway(shown);
    else openHanded(shown);
  });
  const heard = (e: StorageEvent) => { if (e.key === KEY) answered.value = stored(); };
  try { window.addEventListener("storage", heard); } catch { /* no window */ }
  const hourly = setInterval(() => { clock.value = Date.now(); }, HOUR_MS);
  stops = [
    () => clearInterval(hourly),
    () => window.removeEventListener("storage", heard),
    () => { shellActivities.delete(HANDED_OWNER); },
    effect(() => {
      const [first, ...rest] = calm.value ? handedToMe.value.filter((h) => !reading(h)) : [];
      const app = first && appById.value.get(first.app)?.manifest.name;
      const next = first ? JSON.stringify([first.id, first.with, first.title, app, rest.length]) : "";
      shown = first ?? null;
      if (next === drawn) return;
      drawn = next;
      untracked(() => {
        if (!first) { clear(); return; }
        receiveActivity({ appId: HANDED_OWNER, ...handedActivity([first, ...rest], app) });
        const ref = `${first.id}|${first.with.at}`;
        if (said !== ref) { said = ref; announce(handedSays(first, app), { key: "handed" }); }
      });
    }),
  ];
}

/** Tests: stop, and forget every answer. */
export function __resetHandedForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null;
  answered.value = {}; clock.value = 0;
  try { ls?.removeItem(KEY); } catch { /* nothing kept */ }
  clear();
}
