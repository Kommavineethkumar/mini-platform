// Saying what was missing in a team's first steps, and looking at what others said (stepsMissing.ts has the rules). It is read with the
// steps themselves (firstStepsStore.ts), so nothing here asks the Portal by itself.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, lookSteps, mySteps, openSteps, stepsHere, whyNotKept } from "./firstStepsStore";
import { activeTeamScope } from "./itemDiscussions";
import { EACH_MAX, SEEN_ID, cleanMissing, missingId, missingValue, oldMissing, seenIn, seenValue, waitingIn, type Missing } from "./stepsMissing";
import { randomWord } from "./starterValues";
import { toast } from "./store";

const session = `missing-${randomWord(12)}`;

/** What waits for this person: they wrote the list of the place in front, and somebody new missed something in it. */
export const missedHere = computed<{ scope: CollabScope; all: Missing[] } | null>(() => {
  const scope = activeTeamScope.value, read = stepsHere.value, me = scope?.self?.id;
  const all = scope && read?.list && read.list.by.id === me && scope.capabilities.canWrite ? read.missing.filter((m) => m.who.id !== me) : [];
  return scope && all.length ? { scope, all } : null;
});

/** Whose list something was missing in; null when the dialog is closed. */
export const missingSheet = signal<{ scope: CollabScope; to: string } | null>(null);
export function openMissing(): void { const it = mySteps.peek(); if (it) missingSheet.value = { scope: it.scope, to: it.list.by.name }; }
export const closeMissing = (): void => { missingSheet.value = null; };
/** The one that goes into the list as soon as its dialog has read it. */
export const addFirst = signal<string | null>(null);
export function addToSteps(scope: CollabScope, id: string): void { addFirst.value = id; openSteps(scope); }

/** Tell whoever wrote the list. Throws `NotKept` with the reason. Resolves to what takes it back. */
export async function tellMissing(scope: CollabScope, text: string): Promise<() => Promise<void>> {
  const me = scope.self, id = missingId(randomWord(12));
  try {
    if (!me || !cleanMissing(text)) throw new NotKept("Write what you had to look for.");
    const now = (await readCoreRoom(scope, "starters"))?.entries ?? [];
    if (waitingIn(now).filter((m) => m.who.id === me.id).length >= EACH_MAX) throw new NotKept(`You have told ${EACH_MAX} things already. Wait until somebody has looked at them.`);
    const seq = (await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value: missingValue(text, me.name || "A teammate"), ifSeq: 0 }]))?.applied[0]?.seq;
    if (seq === undefined) throw new NotKept("It was not kept. Try again.");
    void lookSteps(true);
    return async () => {
      try {
        const seen = seenIn((await readCoreRoom(scope, "starters"))?.entries ?? []).ids.includes(id);
        const gone = !seen && !!(await writeCoreRoom(scope, "starters", session, [{ op: "del", id, ifSeq: seq }]))?.applied.length;
        if (gone) toast("Taken back"); else toast(`It was ${seen ? "looked at already" : "changed since"}, so it was not taken back`, { icon: "info" });
        void lookSteps(true);
      } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
    };
  } catch (e) { throw whyNotKept(e, scope); }
}

/** These were added to the list, or put away. `on` false: they wait again. Two people can do it at the same time. */
export async function lookedAt(scope: CollabScope, ids: readonly string[], on = true): Promise<void> {
  if (!ids.length) return;
  try {
    for (let go = 0; go < 3; go++) {
      const now = (await readCoreRoom(scope, "starters"))?.entries ?? [], old = oldMissing(now, Date.now()).map((e): CoreOp => ({ op: "del", id: e.id, ifSeq: e.seq }));
      const r = await writeCoreRoom(scope, "starters", session, [{ op: "set", id: SEEN_ID, value: seenValue(now, ids, on), ifSeq: seenIn(now).seq }, ...old]);
      if (r?.applied.some((a) => a.i === 0)) { void lookSteps(true); return; }
    }
    throw new NotKept("Somebody else is changing this right now. Try again.");
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Put it away, with a notice that brings it back. */
export async function putMissingAway(scope: CollabScope, m: Missing): Promise<boolean> {
  try { await lookedAt(scope, [m.id]); }
  catch (e) { toast((e as Error).message, { icon: "warn" }); return false; }
  toast(`What ${m.who.name} missed is put away`, { action: "Undo", undo: true, onAction: () => { void lookedAt(scope, [m.id], false).catch((e: Error) => toast(e.message, { icon: "warn" })); } });
  return true;
}

/** For tests: forget what this window holds. */
export function resetMissingForTests(): void { missingSheet.value = null; addFirst.value = null; }
