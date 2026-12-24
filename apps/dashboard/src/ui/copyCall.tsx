// Copy as call on the Dashboard's own tiles (Labs: core setting `labs.copycall`, design hub frontier.html#copy-as-call,
// LABS-BUILT.md "Copy as call"). The shell shows the `mini call` line of its own controls, but the Dashboard draws its tiles in
// its own frame, where the shell's chips cannot reach. So the shell tells this frame `labs.copycall {on, shown}` (whether the lab
// is on, and whether the window's show-calls toggle is on; ui/shell/src/frame/callAgent.ts), and while the calls are shown here:
// - a pinned action tile's button and a widget's action button under the pointer, else the focused one, show a chip under them
//   with "Run it from a terminal", the line and Copy;
// - a press on such a control copies its line instead of running the action, and so does the copy key on the focused one;
// - a control whose action the catalog does not have shows nothing and is pressed as usual.
// The calls are shown while the shell's toggle is on, or while ⌥ is held in this frame on a Mac (a lone Alt is never listened for
// elsewhere, since it can open the native menu bar). With the keyboard here the shell hears neither the show-calls chord nor
// Escape, so this frame says what was pressed (`calls.show {show}`) and the window's one toggle follows. Nothing here runs an
// action, and nothing is shown with the lab off, in edit mode or on a preview.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, platformKind } from "@mini/kit";
import { buttonCall, isCopyCallKey, isShowCallsKey, tileCall, type DashCall } from "../core/callLine";
import type { ActionDef } from "../core/types";
import type { Store } from "../store";

/** The command the shell sends (the same name as `COPYCALL_COMMAND` in the shell). */
export const COPYCALL_COMMAND = "labs.copycall";

/** The shell said the lab is on. */
export const callOn = signal(false);
/** The shell said the window's show-calls toggle is on. */
export const callToggled = signal(false);
/** ⌥ is held in this frame, on a Mac only. */
export const callHeld = signal(false);
/** The action catalog the lines are written from; null until read. */
export const callDefs = signal<readonly ActionDef[] | null>(null);

const mac = (): boolean => { const p = platformKind(); return p === "mac" || p === "ios"; };
/** Whether the calls are shown here right now. */
export const callsShown = (): boolean => callOn.value && (callToggled.value || callHeld.value);

interface Wiring {
  on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void;
  /** The action catalog (the store's host). */
  actions(): Promise<ActionDef[]>;
  /** Tell the shell the person pressed the show-calls chord or Escape here. */
  send(show: boolean): void;
  win?: Window;
}

let stopKeys: (() => void) | null = null;
let loadedAt = -Infinity;
const RELOAD_MS = 20_000;

/** Read the catalog when the shell says the lab is on, and again on its later words at most every 20 seconds (an app may have come or gone). */
function loadDefs(w: Wiring): void {
  const now = Date.now();
  if (now - loadedAt < RELOAD_MS) return;
  loadedAt = now;
  w.actions().then((d) => { callDefs.value = d; }, () => { loadedAt = -Infinity; });
}

/** The frame's own keys while the lab is on: ⌥ held (Mac), the show-calls chord and Escape (said to the shell). */
function listen(w: Wiring): () => void {
  const win = w.win ?? window;
  const onDown = (e: KeyboardEvent) => {
    if (isShowCallsKey(e, mac())) { e.preventDefault(); w.send(!callToggled.peek()); return; }
    if (e.key === "Escape" && callToggled.peek()) w.send(false);
  };
  const sync = (e: KeyboardEvent) => {
    if (!mac()) return;
    const held = e.key === "Alt" ? e.type === "keydown" : e.altKey;
    if (held !== callHeld.peek()) callHeld.value = held;
  };
  const drop = () => { callHeld.value = false; };
  win.addEventListener("keydown", onDown, true);
  win.addEventListener("keydown", sync, true);
  win.addEventListener("keyup", sync, true);
  win.addEventListener("blur", drop);
  return () => {
    win.removeEventListener("keydown", onDown, true);
    win.removeEventListener("keydown", sync, true);
    win.removeEventListener("keyup", sync, true);
    win.removeEventListener("blur", drop);
    drop();
  };
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. */
export function watchCopyCall(w: Wiring): () => void {
  const off = w.on("command", (cmd) => {
    if (cmd.name !== COPYCALL_COMMAND) return;
    const a = (cmd.args && typeof cmd.args === "object" ? cmd.args : {}) as { on?: unknown; shown?: unknown };
    const on = a.on === true;
    callOn.value = on;
    callToggled.value = on && a.shown === true;
    if (on) { stopKeys ??= listen(w); loadDefs(w); }
    else { stopKeys?.(); stopKeys = null; }
  });
  return () => { off(); stopKeys?.(); stopKeys = null; };
}

/** Test hook: forget the frame's state. */
export function resetCopyCall(): void {
  stopKeys?.(); stopKeys = null; loadedAt = -Infinity;
  callOn.value = false; callToggled.value = false; callHeld.value = false; callDefs.value = null;
}

/** A pinned tile's button, and a widget's action button. */
export const CALL_SELECTOR = ".act-tile[data-call-tile] > button, button.wv-act[data-wact]";

/** The line of a control in the grid, or null when it has none (no catalog entry, a preview, edit mode). */
export function controlCall(store: Pick<Store, "doc" | "editing" | "custom">, defs: readonly ActionDef[] | null, el: HTMLElement): DashCall | null {
  if (!defs || store.editing.peek()) return null;
  const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
  const inst = id && id !== "preview" ? store.doc.peek()?.items.find((i) => i.id === id) : undefined;
  if (!inst) return null;
  if (el.matches(".act-tile[data-call-tile] > button")) return inst.ref.t === "action" ? tileCall(defs, inst.ref) : null;
  const action = el.dataset.wact;
  if (!action) return null;
  const app = inst.ref.t === "app" ? inst.ref.app : inst.ref.t === "custom" ? store.custom(inst)?.appId : undefined;
  return buttonCall(defs, action, app);
}

/** Is there text selected on the page (then the copy key copies that, as usual)? */
function textSelected(): boolean {
  const el = document.activeElement as HTMLInputElement | null;
  if (el && typeof el.selectionStart === "number" && el.selectionStart !== el.selectionEnd) return true;
  return !!window.getSelection?.()?.toString();
}

/** Copy a line and say so on the Dashboard's own status line. */
export function copyLine(store: Pick<Store, "say">, line: string): void {
  const failed = () => store.say("Mini could not copy that. Select the line and copy it.");
  try {
    void navigator.clipboard.writeText(line).then(() => store.say("Copied the call line."), failed);
  } catch { failed(); }
}

/** Width the chip may take. */
const CHIP_MAX = 420;

function Chip({ store, call, anchor, id, hint }: { store: Pick<Store, "say">; call: DashCall; anchor: DOMRect; id: string; hint: boolean }) {
  const max = Math.min(CHIP_MAX, window.innerWidth - 16);
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - max - 8));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a small panel under the control, not a form
    <div class="mini-menu dash-call-chip" role="group" aria-label={`Command line for ${call.title}`} data-testid="dash-call-chip"
      style={{ left, top: anchor.bottom + 6, maxWidth: max }} onMouseDown={(e) => e.preventDefault()}>
      <div class="dash-call-lbl">Run it from a terminal</div>
      <div class="dash-call-row">
        <code id={id} class="dash-call-line">{call.line}</code>
        <Button size="sm" icon="copy" tabIndex={-1} label={`Copy the call line for ${call.title}`} onClick={() => copyLine(store, call.line)}>Copy</Button>
      </div>
      {hint && <div class="dash-call-lbl" data-testid="dash-call-hint">A press copies this line. Esc stops showing calls.</div>}
    </div>
  );
}

/**
 * Wraps the grid: while the calls are shown, the control under the pointer, else the focused one, else the last of these (so the
 * pointer can travel to Copy), shows its chip; a press copies its line instead of pressing it, and the copy key copies the focused
 * one's. With the lab off it draws only its children.
 */
export function DashCallScope({ store, children }: { store: Pick<Store, "doc" | "editing" | "custom" | "say">; children: ComponentChildren }) {
  if (!callOn.value) return <>{children}</>;
  return <ScopeOn store={store}>{children}</ScopeOn>;
}

function ScopeOn({ store, children }: { store: Pick<Store, "doc" | "editing" | "custom" | "say">; children: ComponentChildren }) {
  const shown = callsShown();
  const defs = callDefs.value;
  void store.editing.value; // redraw when edit mode changes
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<HTMLElement | null>(null);
  const [focus, setFocus] = useState<HTMLElement | null>(null);
  const sticky = useRef<HTMLElement | null>(null);
  const control = (t: EventTarget | null): HTMLElement | null => {
    const el = (t as HTMLElement | null)?.closest?.<HTMLElement>(CALL_SELECTOR) ?? null;
    return el && box.current?.contains(el) ? el : null;
  };
  const live = hover ?? focus;
  if (!shown) sticky.current = null;
  else if (live) sticky.current = live;
  const target = shown ? live ?? sticky.current : null;
  const call = target?.isConnected ? controlCall(store, defs, target) : null;
  const id = "dash-call-line";
  useEffect(() => {
    if (!target || !call) return;
    // A tile may already be described (whose action it is, ActionTile.tsx): the line comes after that, and only the line goes.
    const others = () => (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((t) => t && t !== id);
    target.setAttribute("aria-describedby", [...others(), id].join(" "));
    return () => { const rest = others(); if (rest.length) target.setAttribute("aria-describedby", rest.join(" ")); else target.removeAttribute("aria-describedby"); };
  }, [target, call?.line]);
  /** Does this press copy instead? While the calls are shown, or with ⌥ on a Mac. */
  const copies = (e: { altKey: boolean }) => callsShown() || (e.altKey && mac());
  const lineOf = (t: EventTarget | null) => { const el = control(t); return el ? controlCall(store, callDefs.peek(), el) : null; };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a delegation wrapper, not a control; it only watches the tiles' own buttons inside it, which stay the keyboard path
    // biome-ignore lint/a11y/useKeyWithMouseEvents: focus does not bubble, so the wrapper follows focus with onFocusCapture beside onMouseOver; an onFocus here would never hear the buttons inside
    <div ref={box} class="dash-call-scope"
      onMouseOver={(e) => setHover(control(e.target))}
      onMouseLeave={() => setHover(null)}
      onFocusCapture={(e) => setFocus(control(e.target))}
      onBlurCapture={(e) => { const el = control(e.target); setFocus((f) => (f === el ? null : f)); }}
      onKeyDown={(e) => {
        if (!isCopyCallKey(e, mac(), callsShown(), callsShown() && textSelected())) return;
        const c = lineOf(e.target);
        if (c) { e.preventDefault(); copyLine(store, c.line); }
      }}
      // A copy is not a use of the widget: the card's own press (Dashboard that writes itself) does not hear it.
      onPointerDownCapture={(e) => { if (copies(e) && lineOf(e.target)) e.stopPropagation(); }}
      onClickCapture={(e) => {
        if (!copies(e)) return;
        const c = lineOf(e.target);
        if (c) { e.preventDefault(); e.stopPropagation(); copyLine(store, c.line); }
      }}>
      {children}
      {target && call && <Chip store={store} call={call} anchor={target.getBoundingClientRect()} id={id} hint={callToggled.value && !callHeld.value} />}
    </div>
  );
}
