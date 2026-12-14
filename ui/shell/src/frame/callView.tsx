// "Copy as call" on controls outside the palette (Labs: `labs.copycall`, design hub frontier.html#copy-as-call, LABS-BUILT.md
// "Copy as call"). While the calls are shown, a control that runs a real action of the catalog tells its `mini call` line
// instead of doing: the top-bar action strip shows a small chip under the button the pointer or focus is on, with Copy, and the
// "More actions" menu writes the line under each item. A press on such a control copies its line instead of running the action,
// and so does the copy key on the focused one. A control with no real action (More, Customize, a sidebar row's own menu verbs,
// which go to the app's frame as `sidebar.action` and have no command line) shows nothing and is pressed as usual: a line is
// never made up.
//
// Two ways to show the calls, one shared state for the palette and every control here:
// - Holding Option, on a Mac only. On Windows and Linux a lone Alt can open the native menu bar, so it is not listened for.
// - The show-calls chord (⇧⌘. on a Mac, Ctrl+Shift+. elsewhere, palette/callToggle.ts) or the palette's "Show calls": a toggle
//   for this window that stays on until the chord is pressed again or Escape is pressed, so one chord shows calls everywhere.
// The copy key is ⌥C on a Mac, and while the calls are shown ⌘C or Ctrl+C when no text is selected.
//
// `CallScope` does the same for controls another component draws (a widget's action buttons, drawn by the kit): it watches the
// pointer, focus, the copy key and presses on the controls inside it that match a selector, and asks its caller for each one's line.
//
// A leaf: it imports the kit, state/ modules and palette/call.ts and callToggle.ts only, so MoreActions.tsx (which theme frames
// reach) may use it.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Portal, platformKind, useOverlayHold, useOverlayReady } from "@mini/kit";
import type { Manifest, TopbarAction } from "@mini/types";
import { labCopyCall } from "../state/labSignals";
import { schemaToFields } from "../state/schema";
import { numbersMasked } from "../state/stainNumber";
import { toast } from "../state/store";
import { controlCallLine } from "./palette/call";
import { holdShowsCalls, isCopyCallKey, isShowCallsKey } from "./palette/callToggle";
import "./callView.css";

/** True while ⌥ is held on a Mac and someone is listening (a call-view user is on screen with the lab on). Never set elsewhere. */
export const callHeld = signal(false);
/** The show-calls toggle for this window: on from the chord or "Show calls" until the chord again or Escape. */
export const callsToggled = signal(false);

/** Turn the toggle on or off; returns the new state. */
export function toggleCalls(): boolean {
  callsToggled.value = !callsToggled.peek();
  return callsToggled.peek();
}
/** Turn the toggle off (Escape, the lab going off, a floating palette shown afresh). */
export function hideCalls(): void {
  if (callsToggled.peek()) callsToggled.value = false;
}
/** Whether the calls are shown right now, read outside a render (a key or click handler). */
export const callsShownNow = (): boolean => labCopyCall.peek() && (callHeld.peek() || callsToggled.peek());

let users = 0;
let unlisten: (() => void) | null = null;

function listen(): () => void {
  const sync = (e: KeyboardEvent) => {
    // Option alone is read on a Mac only (read each time, so the platform is never cached).
    if (!holdShowsCalls(platformKind())) return;
    const held = e.key === "Alt" ? e.type === "keydown" : e.altKey;
    if (held !== callHeld.peek()) callHeld.value = held;
  };
  // The chord toggles from anywhere in this window (the search field, a form, a button); Escape turns the toggle off and still
  // does its own job (closing a menu or the palette).
  const onDown = (e: KeyboardEvent) => {
    if (isShowCallsKey(e, platformKind())) { e.preventDefault(); e.stopPropagation(); toggleCalls(); return; }
    if (e.key === "Escape") hideCalls();
  };
  const drop = () => { callHeld.value = false; };
  window.addEventListener("keydown", onDown, true);
  window.addEventListener("keydown", sync, true);
  window.addEventListener("keyup", sync, true);
  window.addEventListener("blur", drop);
  return () => {
    window.removeEventListener("keydown", onDown, true);
    window.removeEventListener("keydown", sync, true);
    window.removeEventListener("keyup", sync, true);
    window.removeEventListener("blur", drop);
    drop();
  };
}

/**
 * Whether the calls are showing (lab on, and ⌥ held on a Mac or the toggle on). One shared set of key listeners, only while the
 * lab is on and a user is mounted. The lab going off turns the toggle off.
 */
export function useCallsShown(): boolean {
  const on = labCopyCall.value;
  useEffect(() => {
    if (!on) { hideCalls(); return; }
    if (users++ === 0) unlisten = listen();
    return () => { if (--users === 0) { unlisten?.(); unlisten = null; } };
  }, [on]);
  return on && (callHeld.value || callsToggled.value);
}

/** Does this press copy the control's line instead of pressing it? While the calls are shown, or with ⌥ on a Mac. */
export const pressCopies = (e: Pick<MouseEvent, "altKey">): boolean =>
  callsShownNow() || (labCopyCall.peek() && e.altKey && holdShowsCalls(platformKind()));

/** Is there text selected on the page (then the copy key copies that, as usual)? */
function textSelected(): boolean {
  const el = document.activeElement as HTMLInputElement | null;
  if (el && typeof el.selectionStart === "number" && el.selectionStart !== el.selectionEnd) return true;
  return !!window.getSelection?.()?.toString();
}

/**
 * Is this press "copy the focused control's call"? ⌥C on a Mac (and as the palette reads it), and the platform's copy key
 * while the calls are shown and no text is selected. Never with the lab off.
 */
export function isControlCopyKey(e: KeyboardEvent): boolean {
  if (!labCopyCall.peek()) return false;
  const shown = callsShownNow();
  const p = platformKind();
  // Off a Mac, Alt+C can pick a native menu by its letter, so only the copy key counts there.
  return (holdShowsCalls(p) || !e.altKey) && isCopyCallKey(e, p, shown, shown && textSelected());
}

/**
 * The `mini call` line a top-bar action runs, or null when its action is not one the app declares (then the press runs
 * nothing either). The input is what the button sends (`input` in the manifest), with placeholders for any required field
 * it leaves to the app's view.
 */
export function topbarCallLine(manifest: Pick<Manifest, "actions"> | undefined, a: TopbarAction): string | null {
  const def = manifest?.actions?.find((x) => x.id === a.action);
  if (!def) return null;
  return controlCallLine(def.id, schemaToFields(def.input), a.input);
}

/**
 * Typing a line into a Terminal on screen (callTerminal.ts, set by its wiring so this module stays a leaf). `onScreen` says
 * whether to offer "Type in Terminal"; `type` runs on the person's press of it and types the line without pressing Enter.
 */
export interface CallTyper { onScreen(): boolean; type(line: string): void }
let typer: CallTyper | null = null;
/** Set (or clear) the Terminal typer. */
export function setCallTyper(t: CallTyper | null): void { typer = t; }
/** The typer, when a Terminal is on screen to take a line now; else null. */
export const terminalTyper = (): CallTyper | null => (labCopyCall.peek() && typer?.onScreen() ? typer : null);

/** Copy a line, saying so (the palette's words). With a Terminal on screen the note offers to type it there too. */
export function copyCallLine(line: string): void {
  const failed = () => toast("Mini could not copy that. Select the line and copy it.", { icon: "warn" });
  const copied = () => {
    const t = terminalTyper();
    toast("Copied the call line.", t ? { icon: "copy", action: "Type in Terminal", onAction: () => t.type(line) } : { icon: "copy" });
  };
  try {
    // A refusal rejects; a window with no clipboard at all (no secure context) throws before there is a promise.
    void navigator.clipboard.writeText(line).then(copied, failed);
  } catch {
    failed();
  }
}

/**
 * Round two hundred and eighty-four: a call line as the chip and the "More actions" menu draw it. A top-bar control's line
 * carries the input its app declared (`controlCallLine`), where a whole card number is already a placeholder but one inside
 * other words, or a labelled routing number, is not; each is shown masked (../state/stainNumber.ts `numbersMasked`: "•••• 4242",
 * "routing •••••• 021"). Only what is drawn: Copy, the copy key, a press and "Type in Terminal" take the line as written,
 * since it is copied to be run. The same as Activity's own (pages/activity/logic.ts `callLineShown`), kept here so this module
 * stays a leaf.
 */
export const callLineShown = (line: string): string => numbersMasked(line);

/** Width the chip may take; it opens under its control with its right edge on the control's. */
const CHIP_MAX = 420;

/**
 * The chip under a control: "Run it from a terminal", the line, Copy, and "Type in Terminal" while a Terminal is on screen. A press on the chip keeps focus where it was, so the
 * control stays the focused one. Drawn in the overlay root, holding occlusion like a menu so a native page never covers it.
 */
export function CallChip({ line, anchor, id, title }: { line: string; anchor: DOMRect; id: string; title: string }) {
  // Shown by the toggle (not a held key): say how a press behaves now and how to stop.
  const toggled = callsToggled.value && !callHeld.value;
  // A Terminal on screen takes the line at its prompt, never run (callTerminal.ts).
  const term = terminalTyper();
  useOverlayHold("menu");
  const ready = useOverlayReady();
  const max = Math.min(CHIP_MAX, window.innerWidth - 16);
  // Right edge on the control's, unless that could run off the window's left (a control near the left, like a sidebar widget's
  // button): then the left edge on the control's.
  const place = anchor.right - max >= 8
    ? { left: "auto", right: Math.max(8, window.innerWidth - anchor.right) }
    : { left: Math.max(8, Math.min(anchor.left, window.innerWidth - max - 8)), right: "auto" };
  return (
    <Portal>
      <div class="mini-menu call-chip" role="group" aria-label={`Command line for ${title}`} data-ready={ready ? "1" : "0"} data-testid="call-chip"
        style={{ ...place, top: anchor.bottom + 6, maxWidth: max }}
        onMouseDown={(e) => e.preventDefault()}>
        <div class="lbl">Run it from a terminal</div>
        <div class="call-chip-row">
          <code id={id} class="call-chip-line">{callLineShown(line)}</code>
          <Button size="sm" icon="copy" tabIndex={-1} label={`Copy the call line for ${title}`} onClick={() => copyCallLine(line)}>Copy</Button>
          {term && <Button size="sm" icon="term" tabIndex={-1} label={`Type the call line for ${title} in the Terminal, without running it`} onClick={() => term.type(line)} class="call-chip-type">Type in Terminal</Button>}
        </div>
        {toggled && <div class="lbl" data-testid="call-chip-hint">A press copies this line. Esc stops showing calls.</div>}
      </div>
    </Portal>
  );
}

/** What a control in a `CallScope` runs: its line and the action's title (from the catalog, for the chip's label). */
export interface ScopedCall { line: string; title: string }

/**
 * Copy as call for controls another component draws. While the calls are shown (⌥ held on a Mac, or the toggle on), the control
 * matching `selector` under the pointer, else the focused one, else the last of these (so the pointer can travel to Copy), shows
 * the chip with the line `callFor` gives; the copy key copies the focused control's line and a press copies instead of pressing
 * it. A control `callFor` has no line for shows nothing and is pressed as usual. Draws a `display: contents` box, so the layout
 * inside is unchanged. With the lab off it draws only its children. `app` names the app whose controls these are, so a pasted
 * line that ran one of its actions can be pointed at its button here (PastedHand.tsx).
 */
export function CallScope({ selector, callFor, id, app, children }: { selector: string; callFor: (el: HTMLElement) => ScopedCall | null; id: string; app?: string; children: ComponentChildren }) {
  if (!labCopyCall.value) return <>{children}</>;
  return <CallScopeOn selector={selector} callFor={callFor} id={id} app={app}>{children}</CallScopeOn>;
}

function CallScopeOn({ selector, callFor, id, app, children }: { selector: string; callFor: (el: HTMLElement) => ScopedCall | null; id: string; app?: string; children: ComponentChildren }) {
  const shown = useCallsShown();
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<HTMLElement | null>(null);
  const [focus, setFocus] = useState<HTMLElement | null>(null);
  const sticky = useRef<HTMLElement | null>(null);
  const control = (t: EventTarget | null): HTMLElement | null => {
    const el = (t as HTMLElement | null)?.closest?.<HTMLElement>(selector) ?? null;
    return el && box.current?.contains(el) ? el : null;
  };
  const live = hover ?? focus;
  if (!shown) sticky.current = null;
  else if (live) sticky.current = live;
  const target = shown ? live ?? sticky.current : null;
  const call = target?.isConnected ? callFor(target) : null;
  // The kit draws the control, so the chip is tied to it here: its line becomes the control's description while it shows.
  useEffect(() => {
    if (!target || !call || target.hasAttribute("aria-describedby")) return;
    target.setAttribute("aria-describedby", id);
    return () => { if (target.getAttribute("aria-describedby") === id) target.removeAttribute("aria-describedby"); };
  }, [target, call?.line, id]);
  return (
    <div ref={box} class="call-scope" data-call-app={app}
      onMouseOver={(e) => setHover(control(e.target))}
      onMouseLeave={() => setHover(null)}
      onFocusCapture={(e) => setFocus(control(e.target))}
      onBlurCapture={(e) => { const el = control(e.target); setFocus((f) => (f === el ? null : f)); }}
      onKeyDown={(e) => {
        if (!isControlCopyKey(e)) return;
        const el = control(e.target);
        const c = el ? callFor(el) : null;
        if (c) { e.preventDefault(); copyCallLine(c.line); }
      }}
      onClickCapture={(e) => {
        if (!pressCopies(e)) return;
        const el = control(e.target);
        const c = el ? callFor(el) : null;
        if (c) { e.preventDefault(); e.stopPropagation(); copyCallLine(c.line); }
      }}>
      {children}
      {target && call && <CallChip line={call.line} anchor={target.getBoundingClientRect()} id={id} title={call.title} />}
    </div>
  );
}
