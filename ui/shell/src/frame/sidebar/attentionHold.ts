// What needs you, first (labs.attention): the list holds still while the person is at it. The pointer over the list, the
// focus inside it or a sidebar row being dragged counts as "at it"; the order follows the classes again a moment after all
// three have left. One element serves every layout (the sidebar's list), so Thread and Stacks are both covered.
import { useEffect, useRef } from "preact/hooks";
import { ATTENTION_RELEASE_MS, attentionShown, setListEngaged } from "../../state/attentionStore";
import { sbDrag } from "./dnd";

interface Hold { drag(on: boolean): void; stop(): void }

// A rail and its sheet can both be mounted. An outgoing list must not release another list's hold.
const engagedLists = new Set<symbol>();

/** Follow the pointer and the focus on `el` with native listeners (focusin and focusout bubble; Preact's names for them differ by DOM). */
function holdList(el: HTMLElement): Hold {
  let pointer = false;
  let focus = el.contains(document.activeElement);
  let drag = false;
  /** Mini's window gave the keyboard to another window. A pointer left parked over the list is then nobody aiming at a row. */
  let left = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const owner = Symbol();
  const engage = (on: boolean) => {
    if (on) engagedLists.add(owner); else engagedLists.delete(owner);
    setListEngaged(engagedLists.size > 0);
  };
  const settle = () => {
    clearTimeout(timer);
    // A hidden window settles the order at once, as the Drift list does (DriftOrder.tsx); coming back holds it again.
    if (document.visibilityState === "hidden") engage(false);
    else if (!left && (pointer || focus || drag)) engage(true);
    else timer = setTimeout(() => engage(false), ATTENTION_RELEASE_MS);
  };
  const enter = () => { pointer = true; left = false; settle(); };
  const exit = () => { pointer = false; settle(); };
  // The pointer was already on the list when the hold began, or the person is back at it after the window lost the keyboard.
  const move = () => { if (!pointer || left) enter(); };
  const fin = () => { focus = true; left = false; settle(); };
  const fout = (ev: FocusEvent) => {
    const to = ev.relatedTarget as Node | null;
    if (to && el.contains(to)) return;
    focus = false;
    settle();
  };
  // A focused row that is closed sends no focusout (WebKit, Firefox): without this the list would be held for good.
  const gone = new MutationObserver(() => {
    if (!focus || el.contains(document.activeElement)) return;
    focus = false;
    settle();
  });
  // With the document still focused the keyboard went into an app's frame, and the person is still in Mini.
  const blur = () => { if (!document.hasFocus() && !left) { left = true; settle(); } };
  const back = () => { if (left) { left = false; settle(); } };
  el.addEventListener("pointerenter", enter);
  el.addEventListener("pointerleave", exit);
  el.addEventListener("pointermove", move, { passive: true });
  el.addEventListener("focusin", fin);
  el.addEventListener("focusout", fout);
  gone.observe(el, { childList: true, subtree: true });
  window.addEventListener("blur", blur);
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", settle);
  if (focus) settle();
  return {
    // The browser sends no pointer events during a drag, so the drag itself says the person is aiming at a row.
    drag(on) { if (drag !== on) { drag = on; settle(); } },
    stop() {
      clearTimeout(timer);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", exit);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("focusin", fin);
      el.removeEventListener("focusout", fout);
      gone.disconnect();
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", settle);
      engage(false);
    },
  };
}

/** Hold the list's order while the person is at `list`. Nothing is attached unless the classes are shown. */
export function useAttentionHold(list: { readonly current: HTMLElement | null }): void {
  const shown = attentionShown.value;
  const dragging = shown && sbDrag.value !== null;
  const hold = useRef<Hold | null>(null);
  useEffect(() => {
    const el = list.current;
    if (!shown || !el) return;
    const h = holdList(el);
    hold.current = h;
    return () => { hold.current = null; h.stop(); };
  }, [shown, list]);
  useEffect(() => { hold.current?.drag(dragging); }, [dragging]);
}
