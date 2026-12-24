// The first key pressed in an app that was just opened goes where the app put the keyboard.
//
// WebKit (Mini's window on macOS and Linux) ignores `element.focus()` in a frame of another origin until the person has
// pressed a key or a button in that frame. An app frame is one: Terminal, the Agent and others focus their field as they
// open, the call does nothing, and the first keys typed after opening the app fall on the page and are lost.
//
// So until that first press the runtime notes the element the app last asked to focus and was refused, and the first key
// (which lifts the refusal) puts focus there before the browser delivers the character. From then on `focus()` works, so
// everything here takes itself away; where the browser never refuses (Chromium) it goes at the first `focus()`.

/** Keys that are not for the field: Tab moves on from where the person is, and the rest are an input method's. */
const NOT_FOR_FIELD = new Set(["Tab", "Dead", "Process", "Unidentified"]);
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "OS"]);

const canTake = (el: HTMLElement): boolean =>
  el.isConnected && !(el as HTMLInputElement).disabled && !el.closest("[inert],[hidden],[aria-hidden='true']") && el.getClientRects().length > 0;

/** Watch `doc` until the person's first press in it. Returns a function that stops. */
export function installFirstFocus(doc: Document): () => void {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  const proto = win?.HTMLElement?.prototype;
  return win && typeof proto?.focus === "function" ? watch(doc, win, proto) : () => {};
}

function watch(doc: Document, win: Window & typeof globalThis, proto: HTMLElement): () => void {
  const real = proto.focus;
  let wanted: HTMLElement | null = null;
  const free = () => !doc.activeElement || doc.activeElement === doc.body;

  function focus(this: HTMLElement, opts?: FocusOptions): void {
    real.call(this, opts);
    if (this.ownerDocument !== doc) return;
    if (doc.activeElement === this) stop();
    else if (free() && this.isConnected && (this.tabIndex >= 0 || this.hasAttribute("tabindex"))) wanted = this;
  }
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted) return;
    const el = wanted;
    stop();
    if (!el || !free() || NOT_FOR_FIELD.has(e.key) || !canTake(el)) return;
    el.focus({ preventScroll: true });
    // A character is delivered to what has focus after this event, and a modifier types nothing. Enter, Backspace and the
    // arrows are often handled by the field's own keydown listener, which this event (it went to the page) never reaches.
    if (doc.activeElement !== el || e.key.length <= 1 || MODIFIERS.has(e.key)) return;
    e.stopImmediatePropagation();
    const init = {
      key: e.key, code: e.code, keyCode: e.keyCode, which: e.keyCode, location: e.location, repeat: e.repeat,
      shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true, composed: true,
    };
    if (!el.dispatchEvent(new win.KeyboardEvent("keydown", init))) e.preventDefault();
  };
  function stop(): void {
    wanted = null;
    if (proto.focus === focus) proto.focus = real;
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("pointerdown", stop, true);
  }
  proto.focus = focus;
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("pointerdown", stop, true);
  return stop;
}
