// "Copy as call", a pasted line shown on the real control (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "paste a
// line into Mini and ... watch the hand do it", "a line someone sent you is shown, not run in the dark"). Once a pasted line has
// run from the palette's confirm step (its own press, as before), Mini points at the control on screen that runs the same action:
// a ring on the top-bar button (or on More when the action sits under it), a pinned tile on the Dashboard (drawn by the Dashboard
// in its own frame when the shell says so, pastedDash.ts) or a sidebar widget's button, and a small note under it
// that says whether that control sends the same call or the same action with its own values. Nothing here presses a control or
// runs anything; the ring goes after a few seconds, on Escape, on "Got it" or on any press elsewhere. A press on the ringed
// control is the person's own press of their own control, as at any other time.
//
// The matching is pure (palette/pastedControl.ts); finding the control in the page is here, so the palette's confirm step can
// name it before the press with the same answer.
import "./pastedHand.css";
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { Button, Portal, useOverlayHold, useOverlayReady } from "@mini/kit";
import { labCopyCall, labGlide } from "../state/labSignals";
import { broadcast } from "./bridge";
import { strip } from "../state/topbarActions";
import { announce } from "../state/announce";
import { controlSentence, topbarMatch, type ControlMatch } from "./palette/pastedControl";
import { dashControl, type FoundControl } from "./pastedDash";

/** What a pasted line ran: the action and the input it ran with. */
export interface PastedRun { appId: string; actionId: string; title: string; input: Record<string, unknown> }

/** The run Mini is pointing at now, or null. `n` tells one showing from the next. */
export const pastedHand = signal<(PastedRun & { n: number }) | null>(null);
let seq = 0;

/** How long the ring and its note stay without a press. */
export const HAND_MS = 8000;
/** How often a ringed control is checked for still being there. */
export const GONE_CHECK_MS = 250;

/** Point at the control for `run`, with the lab on. Shows nothing when no control on screen runs that action. */
export function showPastedHand(run: PastedRun): void {
  if (!labCopyCall.peek()) return;
  pastedHand.value = { ...run, n: ++seq };
}

/** Take the ring and its note away. */
export function hidePastedHand(): void {
  if (pastedHand.peek()) pastedHand.value = null;
}

/** A control that can be pointed at: in the page, drawn, and not hidden, inert or disabled (natively, or by
 *  aria-disabled while its action runs, which keeps focus on it). */
export function usable(el: Element | null | undefined): el is HTMLElement {
  if (!el?.isConnected || (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  // Not drawn (display: none, a closed <details>, visibility: hidden): there is nothing to ring.
  const drawn = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  return typeof drawn !== "function" || drawn.call(el, { visibilityProperty: true });
}

/** A control in this page as a `FoundControl`: its own box, its own attributes. */
function domControl(match: ControlMatch, el: HTMLElement): FoundControl {
  return {
    match, el,
    box: () => el.getBoundingClientRect(),
    alive: () => usable(el),
    mark: (name, value) => { if (value === null) el.removeAttribute(`data-pasted-${name}`); else el.setAttribute(`data-pasted-${name}`, value); },
  };
}

/**
 * The control on screen that runs `run`'s action, and how it matches: a top-bar button of that app (or More, when the action sits
 * under it), else a pinned tile on the Dashboard the Dashboard named for this line (pastedDash.ts), else a sidebar widget's button
 * of that app. One that sends exactly the pasted call comes first, so the hand can press it. Null when none is on screen.
 */
export function findControl(run: PastedRun): FoundControl | null {
  if (typeof document === "undefined") return null;
  let bar: FoundControl | null = null;
  const m = topbarMatch(strip.peek(), run.appId, run.actionId, run.input);
  if (m) {
    const tb = [...document.querySelectorAll<HTMLElement>("[data-testid='topbar-actions']")].find((b) => b.dataset.app === run.appId);
    const want = m.where === "topbar" ? m.barId : "more";
    const el = tb ? [...tb.querySelectorAll<HTMLElement>("button[data-tbact]")].find((b) => b.dataset.tbact === want) : undefined;
    if (usable(el)) bar = domControl(m, el);
  }
  if (bar?.match.exact) return bar;
  const dash = dashControl(run, usable);
  if (dash?.match.exact) return dash;
  if (bar) return bar;
  if (dash) return dash;
  for (const el of document.querySelectorAll<HTMLElement>("button.wv-act[data-wact]")) {
    if (el.dataset.wact !== run.actionId || el.closest<HTMLElement>(".call-scope")?.dataset.callApp !== run.appId || !usable(el)) continue;
    return domControl({ where: "widget", appId: run.appId, actionId: run.actionId, title: run.title, exact: false }, el);
  }
  return null;
}

// With the keyboard or the pointer in an app's frame, Escape and a press there never reach this window (running the
// line hands the keyboard back to the app's page, so that is the usual case). So while a ring is up every frame is asked
// to say `shell.dismiss` for an Escape or a press on its page (@mini/types/shellKeys `DismissBy`; the kind only, and the
// frame keeps the event), and asked to stop the moment the ring goes. With no ring up no frame listens for either.
// The hand on its way to a control (PastedPerform.tsx) is asked the same way, so Escape in a frame stops it before its press.
const dismissers = new Set<() => void>();
/** Whether a ring (or the hand on its way) is on a control now: a frame that loads meanwhile is asked too (AppFrame). */
export const pastedHandUp = (): boolean => dismissers.size > 0;
/** A frame said Escape was pressed in it, or its page was pressed: the ring and its note go, and the hand stops. Nothing without either. */
export function pastedHandFromFrame(): void { for (const d of [...dismissers]) d(); }
/** While held, every frame is asked to say Escape or a press on its page; `fn` runs when one does. Returns the release. */
export function holdFrameDismiss(fn: () => void): () => void {
  const first = dismissers.size === 0;
  dismissers.add(fn);
  if (first) broadcast({ type: "shell.chords", glide: labGlide.peek(), dismiss: true });
  return () => {
    if (!dismissers.delete(fn) || dismissers.size) return;
    broadcast({ type: "shell.chords", glide: labGlide.peek(), dismiss: false });
  };
}

/** Mounted once per window, beside the other overlays. */
export function PastedHandMount() {
  const h = pastedHand.value;
  if (!h || !labCopyCall.value) return null;
  return <PastedHand key={h.n} run={h} />;
}

function PastedHand({ run }: { run: PastedRun & { n: number } }) {
  // Looked for once, when Mini starts pointing: the ring stays on that control.
  const [found] = useState(() => findControl(run));
  const done = () => { if (pastedHand.peek()?.n === run.n) pastedHand.value = null; };
  useEffect(() => {
    if (!found) { done(); return; }
    const { match } = found;
    found.mark("hand", match.exact ? "same" : "action");
    announce(`Ran ${run.title} from the pasted line. ${controlSentence(match)}`);
    const timer = setTimeout(done, HAND_MS);
    // The control went away or was switched off while ringed (its strip changed, its widget left): the note would
    // point at nothing, so both go.
    const watch = setInterval(() => { if (!found.alive()) done(); }, GONE_CHECK_MS);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") done(); };
    const onDown = (e: Event) => { if (!(e.target as Element | null)?.closest?.(".pasted-hand-chip")) done(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    const release = holdFrameDismiss(done);
    return () => {
      release();
      clearTimeout(timer);
      clearInterval(watch);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      found.mark("hand", null);
    };
  }, []);
  if (!found) return null;
  return <HandNote match={found.match} anchor={found.box()} title={run.title} onDone={done} />;
}

/** Width the note may take; it opens under its control like Copy as call's chip. */
const NOTE_MAX = 360;

/** The note under the ringed control. Drawn in the overlay root, holding occlusion like a menu so a native page never covers it. */
function HandNote({ match, anchor, title, onDone }: { match: ControlMatch; anchor: DOMRect; title: string; onDone: () => void }) {
  useOverlayHold("menu");
  const ready = useOverlayReady();
  const max = Math.min(NOTE_MAX, window.innerWidth - 16);
  const place = anchor.right - max >= 8
    ? { left: "auto", right: Math.max(8, window.innerWidth - anchor.right) }
    : { left: Math.max(8, Math.min(anchor.left, window.innerWidth - max - 8)), right: "auto" };
  return (
    <Portal>
      <fieldset class="mini-menu call-chip pasted-hand-chip" aria-label="Where the pasted line's action lives" data-ready={ready ? "1" : "0"}
        data-testid="pasted-hand" data-where={match.where} style={{ ...place, top: anchor.bottom + 6, maxWidth: max }}
        onMouseDown={(e) => e.preventDefault()}>
        <div class="lbl">From the pasted line</div>
        <div class="pasted-hand-text">Ran {title}. {controlSentence(match)}</div>
        <div><Button size="sm" onClick={onDone}>Got it</Button></div>
      </fieldset>
    </Portal>
  );
}
