// What needs you, first (labs.attention): the list holds still while the person is at it. The pointer over the list, the
// focus inside it or a sidebar row being dragged counts as "at it"; the order follows the classes again a moment after all
// three have left. One element serves every layout (the sidebar's list), so Thread and Stacks are both covered.
import { useEffect, useRef } from "preact/hooks";
import { ATTENTION_RELEASE_MS, attentionShown, setListEngaged } from "../../state/attentionStore";
import { sbDrag } from "./dnd";

interface Hold { drag(on: boolean): void; stop(): void }

/** Follow the pointer and the focus on `el` with native listeners (focusin and focusout bubble; Preact's names for them differ by DOM). */
function holdList(el: HTMLElement): Hold {
  let pointer = false;
  let focus = el.contains(document.activeElement);
  let drag = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(timer);
    if (pointer || focus || drag) setListEngaged(true);
    else timer = setTimeout(() => setListEngaged(false), ATTENTION_RELEASE_MS);
  };
  const enter = () => { pointer = true; settle(); };
  const exit = () => { pointer = false; settle(); };
  const fin = () => { focus = true; settle(); };
  const fout = (ev: FocusEvent) => {
    const to = ev.relatedTarget as Node | null;
    if (to && el.contains(to)) return;
    focus = false;
    settle();
  };
  el.addEventListener("pointerenter", enter);
  el.addEventListener("pointerleave", exit);
  el.addEventListener("focusin", fin);
  el.addEventListener("focusout", fout);
  if (focus) setListEngaged(true);
  return {
    // The browser sends no pointer events during a drag, so the drag itself says the person is aiming at a row.
    drag(on) { if (drag !== on) { drag = on; settle(); } },
    stop() {
      clearTimeout(timer);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", exit);
      el.removeEventListener("focusin", fin);
      el.removeEventListener("focusout", fout);
      setListEngaged(false);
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
