// What the floating launcher does with a pick (it cannot open anything itself). Opening goes to the main window, which
// comes forward. A thing that needs nothing shown (add a note, a task, an event or a reminder; mark something done; take a change
// back; copy) leaves the person in the program they are in: the main window does it unseen (linkAnswers.ts), this window says in one
// line how it went, and closes by itself. That is only tried when the main window has answered since this one was shown; without it
// the pick is handed over as before.
import { effect, signal } from "@preact/signals";
import { closeFloatingPalette, dispatchPalettePayload, paletteSession } from "../../state/desktopBridge";
import { DONE_MS, answerTo, askMain, newNonce, readSaid } from "../../state/launcherLink";
import { apps, dismissToast, toasts, type ToastItem } from "../../state/store";
import { showsItsApp } from "../showForAction";

type Payload = Record<string, unknown>;
export interface Said {
  text: string; icon: string;
  /** Another press and what it is called. */
  action?: { label: string; run: () => void }; second?: { label: string; run: () => void };
  /** The launcher stays: the line stands under the list. Without it the window closes after a moment. */
  stays?: true;
}
/** `doing`: handed over, not answered yet. */
export const floatSaid = signal<Said | "doing" | null>(null);

/** Whether the main window answered since this window was shown. */
let there = false;
/** For tests: they wait for the answer itself, since how long it takes is up to the computer. */
export const __mainThereForTests = () => there;
/** Under a floating launcher now. Everywhere else the functions here are the plain ones. */
let on = false;
let closing = false;
let held = 0;
let handing = false;

/** What the main window can do with nothing of it on screen. Opening, asking and joining are for seeing, so they are not. */
const SHOWN_HITS = new Set(["close", "join"]), SHOWN_GROUPS = new Set(["open", "close", "ask"]);
export function staysUnseen(p: Payload): boolean {
  switch (p.kind) {
    case "action": { const id = String(p.actionId), owner = apps.peek().find((a) => a.manifest.actions?.some((x) => x.id === id)); return !owner || !showsItsApp(owner.id, id); }
    case "hit": return !SHOWN_HITS.has(String(p.verb));
    case "hits": return !SHOWN_GROUPS.has(String(p.verb));
    case "reminder": case "change": return true;
    default: return false;
  }
}

function finish(): void { closing = false; floatSaid.value = null; closeFloatingPalette(); }
/** Close the window, once the press that asked for it is over and nothing it started has something to say. */
export function closeFloating(): void {
  if (!on) { closeFloatingPalette(); return; }
  // Escape while a line is up: it was read, and the window goes now. The press that handed something over also closes, at once.
  if (floatSaid.peek() && closing && !handing) { finish(); return; }
  if (closing) return;
  closing = true;
  queueMicrotask(() => { if (closing && !held && !floatSaid.peek()) finish(); });
}
/** The window waits for `job`, so what comes of it can be said. */
export function holdFloating<T>(job: Promise<T>): Promise<T> {
  if (!on) return job;
  held++;
  const done = () => { held--; if (closing && !held && !floatSaid.peek()) finish(); };
  // A notice it raised is there by now.
  job.then(done, done);
  return job;
}

export function sayFloating(s: Said): void {
  // Hidden meanwhile (the person clicked elsewhere): only what went wrong or waits for them is said, the next time it is shown.
  if (!paletteSession.peek().shown) { unseen = s.icon === "warn" || s.icon === "shield" ? { ...s, stays: true } : null; floatSaid.value = null; closing = false; return; }
  floatSaid.value = s;
}
let unseen: Said | null = null;
/** It was read, or the person went on. */
export function doneSaying(): void {
  const s = floatSaid.peek();
  if (s === "doing") return;
  floatSaid.value = null;
  if (s && !s.stays && !held) finish();
}
/** The person types on: the line goes and the launcher stays. */
export function typeOn(): void { closing = false; floatSaid.value = null; }

/** Hand a pick to the main window: unseen when nothing needs to be shown, else Mini comes forward with it. */
export function handOver(p: Payload): void {
  if (on && there && staysUnseen(p)) { void unseenRun(p); return; }
  forward(p);
}
function forward(p: Payload): void {
  if (on && closing) finish();
  dispatchPalettePayload(p);
}

async function unseenRun(p: Payload): Promise<void> {
  const nonce = newNonce(), got = answerTo(nonce, DONE_MS), shownAs = paletteSession.peek().seq;
  closing = true;
  handing = true;
  setTimeout(() => { handing = false; }, 0);
  held++;
  floatSaid.value = "doing";
  dispatchPalettePayload({ ...p, quiet: true, nonce });
  const r = readSaid(await got);
  held--;
  // Opened again since: what is being typed there now is not covered.
  const later = paletteSession.peek().seq !== shownAs ? { stays: true as const } : {};
  if (!r) { sayFloating({ text: "Mini has not said yet whether that worked.", icon: "clock", action: { label: "Open Mini", run: () => forward({ kind: "command", command: "openInbox" }) }, ...later }); return; }
  const press = (which: "action" | "second", quiet: boolean) => () => { const pick = { kind: "notice", of: nonce, press: which }; if (quiet) void unseenRun(pick); else forward(pick); };
  if (r.forward) { if (paletteSession.peek().shown && !later.stays) press("action", false)(); else sayFloating({ text: r.text, icon: "shield", stays: true, action: { label: "Review", run: press("action", false) } }); return; }
  sayFloating({
    text: r.text, icon: r.icon ?? "check", ...later,
    ...(r.action ? { action: { label: r.action, run: press("action", !!r.undo) } } : {}),
    ...(r.second ? { second: { label: r.second, run: press("second", false) } } : {}),
  });
}

/** A notice of this window's own: nothing else would show it. */
function sayToast(t: ToastItem): void {
  const run = (f: (() => void) | undefined) => () => { typeOn(); f?.(); };
  sayFloating({
    text: t.text, icon: t.icon ?? "info", ...(closing ? {} : { stays: true as const }),
    ...(t.action && t.onAction ? { action: { label: t.action, run: run(t.onAction) } } : {}), ...(t.second ? { second: { label: t.second.label, run: run(t.second.run) } } : {}),
  });
  dismissToast(t.id);
}

/** For as long as a floating launcher is drawn. Returns the way to stop. */
export function startFloating(): () => void {
  on = true;
  const offToasts = effect(() => { const t = toasts.value.at(-1); if (t) queueMicrotask(() => { if (toasts.peek().includes(t)) sayToast(t); }); });
  let seq = -1;
  const offShown = effect(() => {
    const s = paletteSession.value;
    if (!s.shown || s.locked) { there = false; if (s.locked) { unseen = null; floatSaid.value = null; } if (!held) closing = false; return; }
    if (s.seq === seq) return;
    seq = s.seq;
    closing = false;
    floatSaid.value = unseen;
    unseen = null;
    there = false;
    void askMain({ ask: "there" }).then((a) => { if (seq === s.seq && paletteSession.peek().shown) there = a === true; });
  });
  return () => { offToasts(); offShown(); on = false; there = false; closing = false; held = 0; floatSaid.value = null; };
}
