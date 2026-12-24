// DOM input -> the `input` events of `host.webview` for off-screen engines (CONTRACT § 3.6).
// The mapping is the Chromium spike's (`apps/browser-chromium/src/input.ts`): CDP modifier bits, button names, wheel lines to pixels,
// Windows virtual key codes. Pure functions; the host turns the events into the engine's own calls (CDP `Input.dispatch*`).

export interface ModsLike { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

/** Alt=1, Ctrl=2, Meta/Command=4, Shift=8 (CDP's bit field). */
export function modifiers(e: ModsLike): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

const BUTTONS = ["left", "middle", "right", "back", "forward"] as const;
export type ButtonName = (typeof BUTTONS)[number] | "none";
export const buttonName = (button: number): ButtonName => BUTTONS[button] ?? "none";

/** DOM `buttons` bit field: 1 left, 2 right, 4 middle. */
function firstPressed(buttons: number): number {
  if (buttons & 1) return 0;
  if (buttons & 4) return 1;
  if (buttons & 2) return 2;
  return -1;
}

export type InputEvent =
  | { type: "mouse"; action: "down" | "up" | "move"; x: number; y: number; button: ButtonName; buttons: number; clickCount: number; modifiers: number }
  | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
  | { type: "key"; action: "down" | "up"; key: string; code: string; keyCode: number; text?: string; commands?: string[]; modifiers: number; repeat: boolean }
  | { type: "text"; text: string }
  /** Composition in progress (`commit` absent), committed text (`commit: true`), or cancelled (empty text, no `commit`). */
  | { type: "ime"; text: string; selectionStart?: number; selectionEnd?: number; commit?: boolean };

export interface Point { x: number; y: number }
export interface MouseLike extends ModsLike { button: number; buttons: number; detail: number }

export function mouseEvent(action: "down" | "up" | "move", e: MouseLike, p: Point): InputEvent {
  return {
    type: "mouse", action, x: Math.round(p.x), y: Math.round(p.y), modifiers: modifiers(e),
    button: action === "move" ? buttonName(firstPressed(e.buttons)) : buttonName(e.button),
    buttons: e.buttons,
    clickCount: action === "move" ? 0 : Math.max(1, e.detail || 1),
  };
}

export interface WheelLike extends ModsLike { deltaX: number; deltaY: number; deltaMode: number }
export function wheelEvent(e: WheelLike, p: Point): InputEvent {
  const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1; // lines / pages -> px
  return { type: "wheel", x: Math.round(p.x), y: Math.round(p.y), deltaX: e.deltaX * scale, deltaY: e.deltaY * scale, modifiers: modifiers(e) };
}

/** Canvas client coordinates -> page CSS pixels (the page viewport is sized to the canvas box). */
export function toPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, viewport: { width: number; height: number }): Point {
  const sx = rect.width ? viewport.width / rect.width : 1;
  const sy = rect.height ? viewport.height / rect.height : 1;
  return { x: (clientX - rect.left) * sx, y: (clientY - rect.top) * sy };
}

export interface KeyLike extends ModsLike { key: string; code: string; keyCode: number; repeat?: boolean }

const VK: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, " ": 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Insert: 45, Delete: 46, Meta: 91,
};

/**
 * keydown/keyup. `text` is set when the key types something (a printable key without Ctrl/Meta, and Enter as "\r" so forms
 * submit); keys without it are shortcuts, arrows and the like.
 */
export function keyEvent(action: "down" | "up", e: KeyLike): InputEvent {
  const vk = e.keyCode || VK[e.key] || (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
  const ev: InputEvent = { type: "key", action, key: e.key, code: e.code, keyCode: vk, modifiers: modifiers(e), repeat: !!e.repeat };
  if (action === "down") {
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const key = e.code || `Key${e.key.toUpperCase()}`;
      if (key === "KeyA") ev.commands = ["selectAll"];
      if (key === "KeyZ") ev.commands = [e.shiftKey ? "redo" : "undo"];
      if (key === "KeyY") ev.commands = ["redo"];
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) ev.text = e.key;
    else if (e.key === "Enter") ev.text = "\r";
  }
  return ev;
}

/** Keys the Browser keeps for itself (tabs, address bar, find, zoom …): they are not sent to the page. */
export function inspectShortcut(e: ModsLike & { key: string; code?: string }): "open" | "pick" | null {
  if (e.key === "F12") return "open";
  if (!(e.metaKey || e.ctrlKey)) return null;
  const code = e.code || `Key${e.key.toUpperCase()}`;
  if (code === "KeyI" && ((e.metaKey && (e.altKey || e.shiftKey)) || (e.ctrlKey && e.shiftKey))) return "open";
  if (code === "KeyC" && e.shiftKey && !e.altKey) return "pick";
  return null;
}
/** ⌥⇧⌘C / Ctrl+Alt+Shift+C: copy the page link as Markdown. By the physical key (Option changes what C types), and not AltGr+Shift+C. */
export function markdownLinkShortcut(e: ModsLike & { key: string; code?: string; getModifierState?: (k: string) => boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || !e.shiftKey || e.getModifierState?.("AltGraph")) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyC";
}
/** ⌥⇧⌘S / Ctrl+Alt+Shift+S: send the page to an app the person picks. By the physical key, as ⌥⇧⌘C beside it. */
export function sendPageShortcut(e: ModsLike & { key: string; code?: string; getModifierState?: (k: string) => boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || !e.shiftKey || e.getModifierState?.("AltGraph")) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyS";
}
/** ⌥⇧⌘N / Ctrl+Alt+Shift+N: keep the words selected on the page in a note. By the physical key, as the two above. */
export function keepPassageShortcut(e: ModsLike & { key: string; code?: string; getModifierState?: (k: string) => boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || !e.shiftKey || e.getModifierState?.("AltGraph")) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyN";
}
/** ⌥⌘F / Ctrl+Alt+F: Find in all tabs. By the physical key, not with Shift, and not AltGr+F (a letter or a bracket on some keyboards). */
export function findInTabsShortcut(e: ModsLike & { key: string; code?: string; getModifierState?: (k: string) => boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey || e.getModifierState?.("AltGraph")) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyF";
}
/** ⌥⌘T: a new tab in the active tab's group. The Mac only: Ctrl+Alt+T is the Linux terminal and AltGr+T on some Windows layouts. */
export function newTabInGroupShortcut(e: ModsLike & { key: string; code?: string }): boolean {
  if (!e.metaKey || e.ctrlKey || !e.altKey || e.shiftKey) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyT";
}
/**
 * ⌘Return / Ctrl+Return: back to the pinned page. Never in a text field (the address field's own ⌘Return asks Mini, and a web form
 * may use it to submit), nor while an input method is composing, nor on a held key.
 */
export function backToPinShortcut(e: ModsLike & { key: string; target?: EventTarget | null; isComposing?: boolean; keyCode?: number; repeat?: boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key !== "Enter") return false;
  if (e.isComposing || e.keyCode === 229 || e.repeat) return false;
  return !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]"));
}
/** ⇧⌘B / Ctrl+Shift+B: save this page to Read later. The letter as typed; the physical key only on a layout that types no Latin letters. */
export function readLaterShortcut(e: ModsLike & { key: string; code?: string }): boolean {
  if (!(e.metaKey || e.ctrlKey) || (e.metaKey && e.ctrlKey) || !e.shiftKey || e.altKey) return false;
  const k = e.key.toLowerCase();
  return k === "b" || (!/^[a-z]$/.test(k) && e.code === "KeyB");
}
/** ⌥⌘K / Ctrl+Alt+K: what agents saved for this site. Not with Shift, and not AltGr+K (a letter on some keyboards). */
export function agentStorageShortcut(e: ModsLike & { key: string; code?: string; getModifierState?: (k: string) => boolean }): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey || e.getModifierState?.("AltGraph")) return false;
  return (e.code || `Key${e.key.toUpperCase()}`) === "KeyK";
}
export function isAppShortcut(e: ModsLike & { key: string; code?: string }): boolean {
  if (inspectShortcut(e) || agentStorageShortcut(e) || markdownLinkShortcut(e) || sendPageShortcut(e) || keepPassageShortcut(e) || findInTabsShortcut(e) || newTabInGroupShortcut(e) || readLaterShortcut(e)) return true;
  if ((e.altKey || e.metaKey) && ["ArrowLeft", "ArrowRight"].includes(e.key)) return true;
  if (!(e.metaKey || e.ctrlKey)) return false;
  return ["t", "n", "w", "l", "f", "d", "r", ",", "[", "]", "{", "}", "=", "+", "-", "0", "q", "h", "m"].includes(e.key.toLowerCase()) || /^[1-9]$/.test(e.key) || (e.shiftKey && ["BracketLeft", "BracketRight"].includes(e.code ?? "")) || (e.shiftKey && !e.altKey && (e.code === "KeyP" || e.key.toLowerCase() === "p"));
}

// ---------------------------------------------------------------- batching

/** A scroll gesture's bounds, sent with `input` so the host streams cheaper frames in between. */
export type ScrollMark = "start" | "end";

type Send = (events: InputEvent[], scroll?: ScrollMark) => Promise<unknown>;

/** How long after its last wheel step a scroll gesture ends (and the page streams at full quality again). */
export const SCROLL_END_MS = 150;

/**
 * One start and one end per scroll gesture: the gesture starts with its first wheel step and ends `quietMs` after its
 * last, however many steps come in between.
 */
export class ScrollGesture {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private deadline = 0;
  constructor(private onEnd: () => void, private quietMs = SCROLL_END_MS) {}

  get active() { return this.timer !== null; }

  /** A wheel step. Returns true when it starts a gesture. */
  step(): boolean {
    const starts = this.timer === null;
    this.deadline = Date.now() + this.quietMs;
    if (starts) this.arm(this.quietMs);
    return starts;
  }

  private arm(ms: number) {
    this.timer = setTimeout(() => {
      const rem = this.deadline - Date.now();
      if (rem > 0) { this.arm(rem); return; }
      this.timer = null;
      this.onEnd();
    }, ms);
  }

  /** Forgets the gesture without ending it (the surface is going away). */
  cancel() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } this.deadline = 0; }
}

/**
 * Collects events and sends them in order, one request at a time. Mouse moves and wheel steps that follow each other are merged
 * (only the last move, the sum of wheel deltas), so a fast pointer does not flood the host. The queue is capped.
 * Wheel steps also mark a scroll gesture ([`ScrollGesture`]): its `start` rides on the request that carries its first step,
 * its `end` on the first request after it ended (an empty one when nothing else is queued).
 */
export class InputQueue {
  private q: InputEvent[] = [];
  private flying = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private startPending = false;
  private endPending = false;
  private gesture = new ScrollGesture(() => { this.endPending = true; this.schedule(); });
  sent = 0;
  constructor(private send: Send, private max = 256, private delayMs = 4) {}

  push(ev: InputEvent, immediate = false) {
    if (ev.type === "wheel" && this.gesture.step()) {
      // The engine is still scrolling if its previous End has not been sent.
      if (this.endPending) this.endPending = false;
      else this.startPending = true;
    }
    const last = this.q[this.q.length - 1];
    if (last && ev.type === "mouse" && ev.action === "move" && last.type === "mouse" && last.action === "move") this.q[this.q.length - 1] = ev;
    else if (last && ev.type === "wheel" && last.type === "wheel" && last.x === ev.x && last.y === ev.y && last.modifiers === ev.modifiers) {
      this.q[this.q.length - 1] = { ...ev, deltaX: last.deltaX + ev.deltaX, deltaY: last.deltaY + ev.deltaY };
    } else {
      this.q.push(ev);
      if (this.q.length > this.max) {
        const i = this.q.findIndex((x) => x.type === "mouse" && x.action === "move");
        this.q.splice(Math.max(0, i), 1); // lose a move before anything the person typed
      }
    }
    if (immediate) void this.flush();
    else this.schedule();
  }

  /** Send now (a click or a key should not wait for the timer). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.flying || !(this.q.length || this.startPending || this.endPending)) return Promise.resolve();
    const events = this.q.length <= 128 ? (this.q.length ? (() => { const a = this.q; this.q = []; return a; })() : []) : this.q.splice(0, 128);
    // A start goes first; an end that is due as well waits for the next request, so it never precedes its start.
    const scroll = this.takeMark(this.q.length === 0);
    this.flying = true;
    return (scroll ? this.send(events, scroll) : this.send(events)).then(() => { this.sent += events.length; }, () => {}).finally(() => {
      this.flying = false;
      // What piled up while the last request was out goes at once.
      if (this.q.length || this.startPending || this.endPending) void this.flush();
    });
  }

  /** The scroll mark for the next request; an end only once nothing queued is left to go before it. */
  private takeMark(drained: boolean): ScrollMark | undefined {
    if (this.startPending) { this.startPending = false; return "start"; }
    if (this.endPending && drained) { this.endPending = false; return "end"; }
    return undefined;
  }

  private schedule() {
    if (this.timer || this.flying) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.delayMs);
  }

  get pending() { return this.q.length; }

  /**
   * Drops what is queued. With `endScroll`, a scroll gesture whose start went out is ended in order (the canvas is
   * detached but the page may still stream); otherwise it is forgotten and the host's lease ends it.
   */
  clear(endScroll = false) {
    const finishScroll = endScroll && (this.gesture.active || this.endPending) && !this.startPending;
    this.q = [];
    this.startPending = false;
    this.endPending = finishScroll;
    this.gesture.cancel();
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (finishScroll) void this.flush();
  }
}
