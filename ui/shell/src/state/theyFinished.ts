// "They finished it" in the island (docs/design/collaboration-framework.md, "Discussions"): a teammate is done with what the person
// handed them, and says nothing by itself: Done posts no message. So the top bar says it once, with Open and OK. The rules and the
// words are in theyFinishedLogic.ts; it reads the discussions' index, so nothing is fetched. Like what is handed to the person
// (state/handed.ts, whose answers it shares), it waits for a calm screen and never reaches the menu bar; the phone lists it by itself (state/phoneTeam.ts).
import { computed, effect, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { announce } from "./announce";
import { answered, calm, handedPlace, keepAnswer, openWithDiscussion, reading } from "./handed";
import { activityState, receiveActivity, shellActivities } from "./islandActivities";
import { cameIn, cameSeen, forgetHanded } from "./awayHanded";
import { activeTeamScope, indexOf } from "./itemDiscussions";
import { appById } from "./store";
import { DONE_ID, DONE_KEY, DONE_OWNER, OK, doneRef, finishedActivity, finishedNow, finishedSays, type Finished } from "./theyFinishedLogic";

const clear = (): void => { if (activityState.peek().items[DONE_KEY]) receiveActivity({ v: 1, appId: DONE_OWNER, op: "end", id: DONE_ID, dismissAfterMs: 0 }); };
/** The person knows: it goes from the island and the phone. */
export function seen(f: Finished): void {
  const scope = activeTeamScope.peek();
  if (scope) keepAnswer(doneRef(handedPlace(scope), f.entry), f.at);
}
/** "While you were away…" was read in "What changed": what it said is finished is no news in the island either. */
export function awayRead(scope: CollabScope): void {
  untracked(() => {
    if (activeTeamScope.peek()?.key === scope.key) {
      const told = cameIn(scope).filter((c) => c.kind === "finished");
      for (const f of finishedForMe.peek()) if (told.some((c) => c.gone.app === f.entry.app && c.gone.key === f.entry.key)) seen(f);
    }
    cameSeen(scope);
  });
}
/** What is still news in the workspace on screen, wherever it may be shown. */
export const finishedForMe = computed<readonly Finished[]>(() => {
  const scope = activeTeamScope.value, me = scope?.self?.id, index = scope && indexOf(scope);
  if (!scope || !me || index?.status !== "ready") return [];
  return finishedNow(index.entries.values(), { me, place: handedPlace(scope), answered: answered.value, now: Date.now() });
});

let stops: (() => void)[] | null = null;
/** Every window with the top bar wires it; safe to call twice. */
export function wireTheyFinished(): void {
  if (stops) return;
  let shown: Finished | null = null, drawn = "", said = "";
  shellActivities.set(DONE_OWNER, (op, action) => {
    const f = shown;
    if (!f) return;
    seen(f);
    // And the other way round: answered here, "While you were away…" does not say it again.
    const scope = activeTeamScope.peek();
    if (scope) forgetHanded({ scope, appId: f.entry.app, key: f.entry.key });
    if (op !== "dismiss" && action !== OK) openWithDiscussion(f.entry);
  });
  stops = [
    () => { shellActivities.delete(DONE_OWNER); },
    effect(() => {
      const all = finishedForMe.value;
      // The discussion says it, so whoever has it open knows.
      const read = all.filter((f) => reading(f.entry));
      if (read.length) { untracked(() => { for (const f of read) seen(f); }); return; }
      const [first, ...rest] = calm.value ? all : [];
      const app = first && appById.value.get(first.entry.app)?.manifest.name;
      const next = first ? JSON.stringify([first.entry.id, first.at, first.who, first.via, first.entry.title, app, rest.length]) : "";
      shown = first ?? null;
      if (next === drawn) return;
      drawn = next;
      untracked(() => {
        if (!first) { clear(); return; }
        receiveActivity({ appId: DONE_OWNER, ...finishedActivity([first, ...rest], app) });
        const ref = `${first.entry.id}|${first.at}`;
        if (said !== ref) { said = ref; announce(finishedSays(first, app), { key: "they-finished" }); }
      });
    }),
  ];
}
/** Tests: stop. The answers go with handed.ts. */
export function __resetTheyFinishedForTests(): void { for (const stop of stops ?? []) stop(); stops = null; clear(); }
