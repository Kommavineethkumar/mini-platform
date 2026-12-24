// The faces on the item in front, for a screen reader (docs/design/collaboration-framework.md, "On the item itself"): that a teammate opened
// it, has gone, or changed it. The rules and the words are in itemWordLogic.ts.
//
// It says what the faces show and no more: only the item the pane in front shows, only teammates who show what they have open, and nothing
// for an app that draws the people itself. It waits while Mini is locked, presenting or shared on screen, and in a window nobody looks at.
import { effect, signal, untracked } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow, presenting } from "./audience";
import { screenShared } from "./glanceSafeStore";
import { drawsOwn, peopleOnItems } from "./itemPeople";
import { CHANGED_MS, changedSays, hearItem, type AtBook } from "./itemWordLogic";
import { followersHere, following, itemInFront, myId } from "./peopleHere";
import type { Person } from "./peopleHereLogic";
import { sharedRef } from "./sharedItems";
import { activityOf } from "./teamActivity";

const NOBODY: readonly Person[] = [];
const outOfSight = signal(false);
const look = (): void => { outOfSight.value = document.hidden; };
const holds = (): boolean => lockedNow.value || presenting.value || screenShared.value || outOfSight.value;

let stops: (() => void)[] | null = null;
/** Wired with the faces in the top bar (frame/PresenceStack.tsx); safe to call twice. */
export function wireItemWord(): void {
  if (stops) return;
  let ref = "", book: AtBook = new Map(), timer: ReturnType<typeof setTimeout> | undefined;
  const again = signal(0);
  // Changes: the newest of each person's that was there to be heard, and when each was last said.
  let from = "", heard = 0;
  const said = new Map<string, number>();
  look();
  document.addEventListener("visibilitychange", look);
  stops = [
    () => { clearTimeout(timer); document.removeEventListener("visibilitychange", look); },
    effect(() => {
      void again.value;
      const v = itemInFront.value, hold = holds();
      const mine = v && !drawsOwn(v) ? v : null, here = mine ? peopleOnItems.value.get(mine.itemId) ?? NOBODY : NOBODY;
      const quiet = [following.value?.id ?? "", ...followersHere.value.map((f) => f.id)];
      const at = mine ? sharedRef(mine.scope.key, mine.appId, mine.key) : "";
      untracked(() => {
        // Another item: who was at the last one is no news here.
        if (at !== ref) { ref = at; book = new Map(); }
        const now = Date.now(), next = hearItem(book, here, now, { quiet, hold });
        book = next.book;
        clearTimeout(timer);
        if (next.next !== null) timer = setTimeout(() => { again.value++; }, Math.max(0, next.next - now));
        if (next.say) announce(next.say, { key: "presence" });
      });
    }),
    effect(() => {
      const v = itemInFront.value, room = v && !drawsOwn(v) ? activityOf(v.scope) : undefined, me = myId.value;
      if (!v || !room || room.status !== "ready") return;
      const hold = holds(), at = sharedRef(v.scope.key, v.appId, v.key);
      untracked(() => {
        const theirs = [...room.slots.values()].flatMap((s) => (s.entry && s.entry.app === v.appId && s.entry.key === v.key && s.entry.by.id !== me ? [s.entry] : []));
        const top = Math.max(0, ...theirs.map((e) => e.seq)), since = heard;
        // What was done before it was opened is in "What changed", and what is done while nobody is to hear it too.
        if (at !== from) { from = at; heard = Math.max(top, room.head); return; }
        heard = Math.max(since, top);
        if (hold) return;
        const now = Date.now(), news = theirs.filter((e) => e.seq > since && now - (said.get(`${at} ${e.by.id}`) ?? -CHANGED_MS) >= CHANGED_MS).sort((a, b) => a.seq - b.seq);
        for (const e of news) said.set(`${at} ${e.by.id}`, now);
        if (news.length) announce(news.map(changedSays).join(" "), { key: "item-changed" });
      });
    }),
  ];
}

/** Tests: stop, and forget who was heard. */
export function __resetItemWordForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null;
  outOfSight.value = false;
}
