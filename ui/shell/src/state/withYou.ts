// "With you" in the island (docs/design/collaboration-framework.md, "Who is here"): while teammates follow this person, one calm entry
// in the top bar says who, with one press to go on alone. The rules and the words are in withYouLogic.ts.
//
// It waits while Mini is locked, presenting or shared on screen: who follows whom is for the person alone. It is the shell's own
// (`shellActivities`), so it never reaches a paired device or the menu bar.
import { computed, effect, signal, untracked } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow, presenting } from "./audience";
import { screenShared } from "./glanceSafeStore";
import { activityState, receiveActivity, shellActivities } from "./islandActivities";
import { followersHere, following, goOnAlone, leftAloneBy, stopFollowing } from "./peopleHere";
import { toast } from "./store";
import { WITH_ID, WITH_KEY, WITH_OWNER, followersSay, withActivity, type Follower } from "./withYouLogic";

/** Those whose entry the person put away: it comes back when somebody else follows, or one of them again. */
const hidden = signal<ReadonlySet<string>>(new Set());
const calm = computed(() => !lockedNow.value && !presenting.value && !screenShared.value);
const clear = (): void => { if (activityState.peek().items[WITH_KEY]) receiveActivity({ v: 1, appId: WITH_OWNER, op: "end", id: WITH_ID, dismissAfterMs: 0 }); };

let stops: (() => void)[] | null = null;
/** Every window with the top bar wires it; safe to call twice. */
export function wireWithYou(): void {
  if (stops) return;
  let shown: readonly Follower[] = [], drawn = "", said: readonly string[] = [];
  shellActivities.set(WITH_OWNER, (op) => {
    if (!shown.length) return;
    // Opening it changes nothing: there is nowhere to go, the followers are where the person is.
    if (op === "open") return;
    const all = shown;
    hidden.value = new Set(all.map((f) => f.id));
    if (op === "dismiss") return;
    goOnAlone(all.map((f) => f.id));
    announce(`You go on alone. ${all.length === 1 ? `${all[0]?.name} no longer follows` : "They no longer follow"} you.`, { key: "with-you" });
  });
  stops = [
    () => { shellActivities.delete(WITH_OWNER); },
    // Who has gone may be news again when they come back.
    effect(() => {
      const here = new Set(followersHere.value.map((f) => f.id));
      untracked(() => { const kept = [...hidden.peek()].filter((id) => here.has(id)); if (kept.length !== hidden.peek().size) hidden.value = new Set(kept); });
    }),
    effect(() => {
      const all = followersHere.value, next = calm.value && all.some((f) => !hidden.value.has(f.id)) ? all : [];
      const key = JSON.stringify(next);
      shown = next;
      if (key === drawn) return;
      drawn = key;
      untracked(() => {
        if (!next.length) { clear(); if (!all.length) said = []; return; }
        receiveActivity({ appId: WITH_OWNER, ...withActivity(next) });
        const news = next.filter((f) => !said.includes(f.id));
        said = next.map((f) => f.id);
        if (news.length) announce(`${followersSay(news)}.`, { key: "with-you" });
      });
    }),
    // The other side: whoever this person follows wants to go on alone.
    effect(() => {
      const f = following.value;
      if (!f || !leftAloneBy.value.some((p) => p.id === f.id)) return;
      untracked(() => { stopFollowing(`${f.name} goes on alone. You stopped following.`); toast(`${f.name} goes on alone, so you no longer follow.`, { icon: "users", private: true }); });
    }),
  ];
}

/** Tests: stop, and forget what was put away. */
export function __resetWithYouForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null;
  hidden.value = new Set();
  clear();
}
