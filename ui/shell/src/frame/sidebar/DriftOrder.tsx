// Rooms that drift (labs.drift), the sidebar part: "Order by Recency | Pull" above the Room list, and the order the list
// draws. In Pull the order is worked out when the list is opened and then held still while the pointer or the keyboard
// focus is on the list; it follows what pulls on the rooms again only once you have been away from the list for
// `AWAY_MS` (or the window was hidden), so a row never moves under the pointer. The model is state/drift.ts, the facts
// state/driftStore.ts. Keyboard order is the drawn order: Rooms.tsx walks the same array.
//
// When the order does change (Pull picked, the list taken afresh, a room placed with Alt+Up/Down), the rows that moved slide
// to their new places (a short FLIP, the kit's `useFlip` with the layout duration, like the hub's mock); with motion reduced,
// by Mini's setting or the system's, they are simply in place. The row that has the keyboard focus keeps it while it moves.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useFlip } from "@mini/kit";
import { AWAY_MS, holdOrder, pullOrder, recencyPlan, type DriftSort, type PullPlan } from "../../state/drift";
import { driftClock, driftFacts, driftShown, driftSort, setDriftSort } from "../../state/driftStore";
import type { Room } from "../../state/rooms";
import { sbDrag } from "./dnd";

const LABEL: Record<DriftSort, string> = { recent: "Recency", pull: "Pull" };

/** The segmented choice. Shown only with the lab on (and not while presenting or locked). */
export function DriftToggle() {
  if (!driftShown.value) return null;
  const cur = driftSort.value;
  return (
    <fieldset class="rm-order" aria-label="Order rooms by">
      <span class="rm-order-t" aria-hidden="true">Order by</span>
      {(["recent", "pull"] as const).map((s) => (
        <button key={s} type="button" class="rm-order-b" aria-pressed={cur === s}
          title={s === "pull" ? "Rooms that need you, or that you keep coming back to, first" : "Most recently visited first"}
          onClick={() => { if (cur !== s) setDriftSort(s); }}>
          {LABEL[s]}
        </button>
      ))}
    </fieldset>
  );
}

export interface DriftOrder {
  /** The rooms in the order to draw (and to walk with the arrow keys). */
  list: Room[];
  /** The "why here" line of each room that moved up. */
  why: Record<string, string>;
  /** Put on the element that holds the rows: the pointer or the focus on it holds the order still. */
  ref: (el: HTMLElement | null) => void;
  /** The element `ref` was put on (for `useDriftMotion`). */
  box: RefObject<HTMLElement>;
  /** Take the order afresh now (after the person placed a room themselves). */
  resettle: () => void;
}

interface Ctl {
  leave: () => void;
  come: () => void;
  ref: (el: HTMLElement | null) => void;
  setOn: (on: boolean) => void;
}

/** The drawn order of `recency` (the other rooms, in Recency order). Nothing is listened to or timed unless the list is in Pull order. */
export function useDriftOrder(recency: Room[]): DriftOrder {
  const sort = driftSort.value;
  const facts = driftFacts.value;
  const now = driftClock.value;
  // A sidebar row is being dragged (to a Room row, or the hallway): the browser sends no pointer events during a drag, so
  // this is what says "the pointer is on the list" while the person aims at a row.
  const dragging = sbDrag.value !== null;
  const pulling = sort === "pull";
  const held = useRef<PullPlan | null>(null);
  const pointer = useRef(false);
  const focus = useRef(false);
  const drag = useRef(false);
  drag.current = dragging;
  // Away from the list long enough: the order follows Pull again until the person comes back to it.
  const [away, setAway] = useState(false);
  const [, bump] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const listEl = useRef<HTMLElement | null>(null);

  // Made once, so the ref below keeps its identity across renders (Preact would detach and attach it on every render).
  const ctl = useRef<Ctl | null>(null);
  if (!ctl.current) {
    const engaged = () => pointer.current || focus.current || drag.current;
    const leave = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { if (!engaged()) setAway(true); }, AWAY_MS);
    };
    const come = () => { clearTimeout(timer.current); setAway(false); };
    let box: HTMLElement | null = null;
    let off: (() => void) | null = null;
    let on = false;
    // Native listeners (focusin and focusout bubble; Preact's names for them differ by DOM), on whichever element holds the
    // rows, and only while the list is in Pull order: with the lab off (or Recency chosen) nothing is attached.
    const attach = () => {
      off?.();
      off = null;
      const el = box;
      if (!on || !el) return;
      pointer.current = false;
      focus.current = el.contains(document.activeElement);
      const enter = () => { pointer.current = true; come(); };
      const exit = () => { pointer.current = false; if (!engaged()) leave(); };
      const fin = () => { focus.current = true; come(); };
      const fout = (ev: FocusEvent) => {
        const to = ev.relatedTarget as Node | null;
        if (to && el.contains(to)) return;
        focus.current = false;
        if (!engaged()) leave();
      };
      el.addEventListener("pointerenter", enter);
      el.addEventListener("pointerleave", exit);
      el.addEventListener("focusin", fin);
      el.addEventListener("focusout", fout);
      off = () => {
        el.removeEventListener("pointerenter", enter);
        el.removeEventListener("pointerleave", exit);
        el.removeEventListener("focusin", fin);
        el.removeEventListener("focusout", fout);
      };
    };
    // A hidden window settles the order at once (even with the pointer or focus left on the list); coming back holds it again.
    const onVis = () => setAway(document.visibilityState === "hidden" || !engaged());
    const ref = (el: HTMLElement | null) => {
      if (el === box) return;
      box = el;
      listEl.current = el;
      attach();
    };
    const setOn = (next: boolean) => {
      if (next === on) return;
      on = next;
      if (next) {
        document.addEventListener("visibilitychange", onVis);
        attach();
        // Opening the list is not being at it: until the pointer or focus comes, it is "away" once AWAY_MS has passed.
        leave();
      } else {
        document.removeEventListener("visibilitychange", onVis);
        clearTimeout(timer.current);
        attach();
        pointer.current = false;
        focus.current = false;
      }
    };
    ctl.current = { leave, come, ref, setOn };
  }
  const { ref } = ctl.current;
  useEffect(() => { ctl.current?.setOn(pulling); }, [pulling]);
  useEffect(() => () => ctl.current?.setOn(false), []);
  useEffect(() => {
    if (!pulling) return;
    if (dragging) ctl.current?.come();
    else ctl.current?.leave();
  }, [dragging, pulling]);

  let plan: PullPlan;
  if (sort !== "pull" || !facts) {
    held.current = null;
    plan = recencyPlan(recency);
  } else {
    const fresh = pullOrder(recency, facts, now);
    plan = held.current && !away ? holdOrder(held.current, fresh) : fresh;
    held.current = plan;
  }
  const byId = new Map(recency.map((r) => [r.id, r] as const));
  const list = plan.ids.flatMap((id) => { const r = byId.get(id); return r ? [r] : []; });

  return {
    list,
    why: plan.why,
    ref,
    box: listEl,
    resettle: () => { held.current = null; bump((n) => n + 1); },
  };
}

const NO_KEYS: readonly string[] = [];

/**
 * Rows that move, move (Rooms that drift only): each row of `ids` (the rows drawn, in order; a row says it takes part with
 * `data-flip-key`) slides from its old place to its new one, and the row with the keyboard focus keeps it. Nothing moves
 * with the lab off, while presenting or locked, or with motion reduced (the kit's `useFlip` checks Mini's setting and the
 * system's). True while rows take part, so the caller marks them.
 */
export function useDriftMotion(ids: readonly string[], box: RefObject<HTMLElement>): boolean {
  const on = driftShown.value;
  useFlip(on ? ids : NO_KEYS, box, { selector: ".rm-row[data-flip-key]" });
  // Where the keyboard is as this render starts, before the rows are moved in the page: moving a focused row out and back in
  // can drop its focus, so it is put back on the same room (not scrolled to), unless the focus has since gone somewhere else.
  const was = typeof document === "undefined" ? null : document.activeElement;
  const held = on && was instanceof HTMLElement && box.current?.contains(was) ? was : null;
  useLayoutEffect(() => {
    if (!held?.isConnected) return;
    const now = document.activeElement;
    if (now === held || (now && now !== document.body && now !== document.documentElement)) return;
    held.focus({ preventScroll: true });
  });
  return on;
}
