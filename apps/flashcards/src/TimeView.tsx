// "Set a time to review": now, with a focus block, or one of the next open times on the person's Schedule on a day that has cards.
import { Dialog, Button, ErrorNote, Radio, Skeleton } from "@mini/kit";
import { ADD_EVENT, canPlan, dayString, OPEN_TIME, PLANNED, type PlannedSlot, readPlanned, slotOf, slotWords, UNDO_EVENT } from "@mini/kit/src/planTimeModel";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, words } from "./api";
import { counted } from "./days";
import { AHEAD, alreadyRunning, APP, eventInput, FOCUS_START, focusInput, focusMinutes, lengthOf, type Offer, offers, reviewTask } from "./study";

type DeckName = { id: string; name: string };
/** Which of the person's other apps can help: Schedule for a time, Focus for a timer. Neither is needed for a review. */
export interface Near { plan: boolean; focus: boolean }

export function useNear(): Near {
  const [near, setNear] = useState<Near>({ plan: false, focus: false });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const got = await mini.cap<unknown>("actions.invoke", "list", {}), actions = Array.isArray(got) ? got : (got as { actions?: unknown } | null)?.actions;
        if (live && Array.isArray(actions)) setNear({ plan: canPlan({ actions }), focus: actions.some((a) => a?.id === FOCUS_START) });
      } catch { /* an older Mini, or a no: then no time is offered */ }
    })();
    return () => { live = false; };
  }, []);
  return near;
}

/** The time that is set for this deck's review, read from Schedule each time: a copy here would go out of date. `stamp` asks again. */
export function usePlanned(near: Near, deck: string, stamp: unknown): PlannedSlot | undefined {
  const [slot, setSlot] = useState<PlannedSlot>();
  useEffect(() => {
    if (!near.plan) return;
    let live = true;
    mini.call(PLANNED, { app: APP, tasks: [reviewTask(deck)] }).then((out) => { if (live) setSlot(readPlanned(out, reviewTask(deck), Date.now())[0]); }, () => {});
    return () => { live = false; };
  }, [near.plan, deck, stamp]);
  return slot;
}
export const plannedWords = (s: PlannedSlot): string => slotWords(s, dayString(new Date())).replace(/^To(day|morrow)/, "to$1");

const NOW = "now";
/** `deck`: only this one's cards. `ready`: how many are ready now. */
export function SetTime({ deck, ready, near, tell, onReview, onSet, onClose }: { deck?: DeckName; ready: number; near: Near; tell: Tell; onReview: () => void; onSet: () => void; onClose: () => void }) {
  const [found, setFound] = useState<{ minutes: number; offers: Offer[] | null }>(), [picked, setPicked] = useState<string>(), [error, setError] = useState("");
  const busy = useRef(false), today = dayString(new Date());
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { days } = await call("flashcards.review.days.v1", { ...(deck ? { deck: deck.id } : {}), days: AHEAD }), minutes = lengthOf(days);
        const out = near.plan ? await mini.call<{ times?: unknown }>(OPEN_TIME, { minutes, days: AHEAD, limit: 20 }).catch(() => null) : null;
        const slots = Array.isArray(out?.times) ? out.times.flatMap((t: unknown) => slotOf(t) ?? []).filter((s) => s.start >= Date.now()) : null;
        if (live) setFound({ minutes, offers: slots && offers(slots, days) });
      } catch (e) { if (live) { setFound({ minutes: 5, offers: null }); setError(words(e)); } }
    })();
    return () => { live = false; };
  }, []);
  const withFocus = near.focus && ready > 0, list = found?.offers ?? [];
  const value = picked ?? list[0]?.slot.stamp ?? (withFocus && found ? NOW : undefined);

  async function go() {
    const offer = list.find((o) => o.slot.stamp === value);
    if (busy.current || !found || !value) return;
    busy.current = true; setError("");
    try {
      if (value === NOW) {
        // The review starts either way: a timer that did not is said, and holds nothing up.
        const not = await mini.call(FOCUS_START, focusInput(found.minutes, deck)).then(() => "", (e: unknown) => (alreadyRunning(e) ? "A focus block is running already, so no other was started." : "Focus did not start a timer. You can review without it."));
        onReview();
        if (not) tell(not);
      } else if (offer) {
        const r = await mini.call<{ created?: boolean; id?: string; version?: number; message?: string } | null>(ADD_EVENT, eventInput(offer.slot, deck));
        if (r?.created !== true) throw new Error(r?.message || "Schedule did not add it. Try again.");
        onClose(); onSet();
        tell(`Review set for ${slotWords(offer.slot, today).replace(/^To(day|morrow)/, "to$1")}.`, r.id && typeof r.version === "number" ? async () => { await mini.call(UNDO_EVENT, { id: r.id, version: r.version }); onSet(); } : undefined);
      }
    } catch (e) { setError(words(e)); }
    busy.current = false;
  }
  return (
    <Dialog title="Set a time to review" sub={deck?.name} width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!value} onClick={go}>{value === NOW ? "Start now" : "Add to Schedule"}</Button></>}>
      <div class="form">
        {!found ? <div aria-busy="true"><span class="sr-only" role="status">Looking for open times…</span><Skeleton height={20} radius={6} /></div> : (
          <div class="times" role="radiogroup" aria-label="When">
            {withFocus && <Radio name="when" checked={value === NOW} onChange={() => setPicked(NOW)} label="Now, with a focus timer" sub={`${focusMinutes(found.minutes)} minutes for ${counted(ready, "card")}`} />}
            {list.map(({ slot, cards }) => <Radio key={slot.stamp} name="when" checked={value === slot.stamp} onChange={() => setPicked(slot.stamp)} label={slotWords(slot, today)} sub={cards ? `${counted(cards, "card")} to review` : undefined} />)}
          </div>
        )}
        {found && near.plan && !list.length && <p class="muted">{found.offers ? "No time is open in the next two weeks." : "Schedule did not answer. Try again in a moment."}</p>}
        {list.length > 0 && <p class="muted">A time goes on your Schedule, where only you see it.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
