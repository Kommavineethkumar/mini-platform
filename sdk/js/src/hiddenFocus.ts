// An app that is covered does not take the keyboard.
//
// Once a key was pressed in an app's frame, `element.focus()` in it moves the keyboard there from wherever it is in Mini, also
// while the app is behind another one. A dialog that opens by itself, or a field drawn again after a teammate's change, then took
// it from the app in front, and what the person typed next went into something they could not see.
//
// So while the shell says the app is covered, and the keyboard is not in it already, a `focus()` is only noted. The last one asked
// for is given the keyboard when the app is shown.
const canTake = (el: HTMLElement): boolean =>
  el.isConnected && !(el as HTMLInputElement).disabled && !el.closest("[inert],[hidden],[aria-hidden='true']");

/** Watch `doc`. Tell the returned function each time the app is shown or covered. */
export function installHiddenFocus(doc: Document): (shown: boolean) => void {
  const proto = (doc.defaultView as (Window & typeof globalThis) | null)?.HTMLElement?.prototype;
  if (typeof proto?.focus !== "function") return () => {};
  const real = proto.focus;
  let shown = true;
  let asked: HTMLElement | null = null;
  proto.focus = function focus(this: HTMLElement, opts?: FocusOptions): void {
    if (!shown && this.ownerDocument === doc && !doc.hasFocus()) { if (this.isConnected) asked = this; return; }
    asked = null;
    real.call(this, opts);
  };
  return (next) => {
    shown = next;
    const el = asked;
    asked = null;
    if (next && el && canTake(el)) el.focus({ preventScroll: true });
    else if (!next) asked = el;
  };
}
