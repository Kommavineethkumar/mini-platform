// "Still has time on your schedule today at 3:00 PM · Free it", after this person marks a task done (timeLeft.ts has the rules and
// the words). It stands in the message that a move shows anyway, beside its Undo, and by itself only where a finish shows none.
// Schedule is asked once, right after the finish. An answer that comes after another message, another board, or the task going
// back out of Done says nothing. After a press the keyboard is on the card, as from any of these messages (keepPlace.ts).
import { useRef, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "./core";
import type { Task } from "./core";
import { FREE_TIME, NOT_FREED, RESTORE_TIME, backWords, canFree, freeAsk, freeLabel, freedWords, leftAsk, leftSaid, readFreed, readLeft, readRestored, type TimeLeft } from "./timeLeft";
import { PLANNED } from "./taskTime";
import { WAITS, ask, place } from "./PlanTime";
import { UNDO_DELETE_MS, type TimeOffer, type UndoFreed, type UndoMove, type UndoStep } from "./undo";

/** A press this soon after the button came up was meant for what stood there before. */
const FRESH_MS = 350;

/** The time a message speaks of, when it does. */
export const timeOf = (u: UndoStep | null): TimeLeft | undefined => (u && (!u.kind || u.kind === "time") ? u.time : undefined);
/** Whether there is something in it that Undo takes back. */
export const takesBack = (u: UndoStep | null): u is Exclude<UndoStep, TimeOffer> => !!u && u.kind !== "time";

export interface DoneTime {
  /** This person marked these done. `step`: the message of that move, which then says it too. */
  after: (tasks: readonly Pick<Task, "id" | "title">[], step?: UndoMove) => Promise<void>;
  busy: boolean;
  free: () => Promise<void>;
  putBack: (u: UndoFreed) => Promise<void>;
}

export function useDoneTime(p: { active: { current: UndoStep | null }; show: (u: UndoStep | null) => void; today: string; /** All of them are still in Done, on the board that is open. */ done: (ids: readonly string[]) => boolean; say: (words: string) => void }): DoneTime {
  const [busy, setBusy] = useState(false);
  const working = useRef(false), shownAt = useRef(0), latest = useRef(p);
  latest.current = p;
  /** One press at a time; nothing is said of it on another board. */
  const run = async (action: string, input: unknown, then: (out: unknown) => void) => {
    if (working.current) return;
    working.current = true; setBusy(true);
    const was = place();
    let out: unknown, why = "";
    try {
      const r = await mini.invoke(action, input);
      if (r.status === "ok") out = r.output;
      else if (r.status === "pending") why = WAITS;
      else why = r.error?.message || NOT_FREED;
    } catch (e) { why = explain(e) || NOT_FREED; }
    working.current = false; setBusy(false);
    if (was !== place()) return;
    if (why) mini.ui.toast(why); else then(out);
  };
  return {
    busy,
    async after(tasks, step) {
      const ids = tasks.map((t) => t.id), was = place();
      if (!ids.length) return;
      const able = await Promise.resolve().then(() => actionsHere(mini)).then(canFree, () => false);
      const time = able ? readLeft(await ask(PLANNED, leftAsk(ids)), ids, Date.now()) : null;
      const { active, done, show, say, today } = latest.current;
      if (!time || was !== place() || !done(time.tasks) || active.current !== (step ?? null)) return;
      const title = time.tasks.length === 1 ? tasks.find((t) => t.id === time.tasks[0])?.title ?? "" : "";
      const expires = Date.now() + UNDO_DELETE_MS;
      shownAt.current = Date.now();
      show(step ? { ...step, time, since: step.expires, expires } : { kind: "time", id: time.tasks[0] ?? "", title, time, expires });
      say(`${leftSaid(time, today, title)}.`);
    },
    async free() {
      const { active } = latest.current, u = active.current, time = timeOf(u);
      if (!u || !time || Date.now() - shownAt.current < FRESH_MS) return;
      await run(FREE_TIME, freeAsk(time), (out) => {
        const r = readFreed(out), { show, say } = latest.current, still = active.current === u;
        if ("why" in r) { if (still) show(null); mini.ui.toast(r.why); return; }
        // Something else was done meanwhile and has the message now.
        if (!still && active.current) { mini.ui.toast(`${freedWords(r.freed)}.`); return; }
        show({ kind: "freed", id: u.id, title: u.title, key: r.key, freed: r.freed, expires: Date.now() + UNDO_DELETE_MS });
        say(`${freedWords(r.freed)}. Press Z to undo.`);
      });
    },
    putBack: (u) => run(RESTORE_TIME, { key: u.key }, (out) => {
      const r = readRestored(out);
      mini.ui.toast("why" in r ? r.why : backWords(r.restored));
    }),
  };
}

/** The button for it, in the message. */
export function FreeButton({ of, use }: { of: UndoStep; use: DoneTime }) {
  const time = timeOf(of);
  return time ? <button type="button" class="tb-undo-btn" aria-disabled={use.busy} title="Takes it off your schedule" onClick={() => void use.free()}>{freeLabel(time)}</button> : null;
}
