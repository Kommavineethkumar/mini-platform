// The keyboard after a hand-off. The engine Mini runs in does not let a view take the keyboard to a place of its own (a line, a
// prompt) before the person has pressed something in that view, so on an app they had not touched yet the first keys went nowhere:
// "2 errors" in Terminal showed the line in the Editor, and typing there did nothing. The place is kept instead, and the first key
// goes to it.

/** Keys that write nothing by themselves: the place has to hear them, while a letter lands wherever the keyboard is by then. */
const MOVES = /^(Arrow|Home$|End$|Page|Enter$|Backspace$|Delete$|Tab$|Escape$)/;
let drop: (() => void) | null = null;

/** Focus `el`; when that is refused, the first key of the person does it and still counts. A press or another focus ends the wait. `take`: the place's own way to it. */
export function focusOrFirstKey(el: HTMLElement | null | undefined, take: () => void = () => el?.focus({ preventScroll: true })): void {
  drop?.();
  if (!el) return;
  take();
  const free = () => !document.activeElement || document.activeElement === document.body;
  if (!free()) return;
  const end = () => { removeEventListener("keydown", key, true); removeEventListener("pointerdown", end, true); removeEventListener("focusin", end, true); if (drop === end) drop = null; };
  const key = (e: KeyboardEvent) => {
    // A modifier alone is the start of a shortcut.
    if (/^(Shift|Control|Alt|Meta)$/.test(e.key)) return;
    end();
    if (!el.isConnected || !free()) return;
    take();
    if (free() || e.isComposing || !MOVES.test(e.key)) return;
    e.stopImmediatePropagation();
    if (!el.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, code: e.code, keyCode: e.keyCode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, repeat: e.repeat, bubbles: true, cancelable: true } as KeyboardEventInit))) e.preventDefault();
  };
  drop = end;
  addEventListener("keydown", key, true); addEventListener("pointerdown", end, true); addEventListener("focusin", end, true);
}
