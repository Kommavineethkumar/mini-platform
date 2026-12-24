// A short message while a web page is in front. A native page lies over what the Browser draws in the page area, so a quiet toast
// (live.ts) is out of sight there: this one goes on Mini's own toast, which the shell shows above the page. `quietToast` asks
// `overPage` first, so every message of the Browser is seen wherever it is said.
import { mini } from "./mini";

export interface NoticeAction { label: string; run(): void }

let isOver: () => boolean = () => false;
/** pages.ts says when a native page is (or is about to be) in front. Returns the undo. */
export function setPageInFront(fn: () => boolean): () => void { isOver = fn; return () => { if (isOver === fn) isOver = () => false; }; }
export const overPage = (): boolean => { try { return isOver(); } catch { return false; } };

// The shell sends a press back as `command toast.action` with nothing but the label, and several of the Browser's toasts say
// "Undo". Each label sent from here ends in a different number of word joiners (nothing to see, nothing read out), so a press runs
// the step of the toast it is on. The shell keeps four toasts at the most; the steps kept here are twice that.
const KEEP = 8;
const steps = new Map<string, () => void>();
let turn = 0;
let listening = false;

const NOT_DONE = /\b(?:could|did|does|is|was|has|ca|are)n[’']t\b|\b(?:could not|cannot|try again)\b|^(?:Wait for|Select some|Only|Nothing|No)\b/i;
/** The words say that something was not done: it goes with the failure mark, not the check mark. */
export const saysNotDone = (text: string): boolean => NOT_DONE.test(text);

/** Say it where it is seen over the page. */
export function sayOverPage(text: string, action?: NoticeAction): void {
  if (!action) { if (saysNotDone(text)) mini.ui.toastError(text); else mini.ui.toast(text); return; }
  if (!listening) {
    listening = true;
    mini.on("command", (cmd: { name: string; args?: unknown }) => {
      if (cmd?.name !== "toast.action") return;
      const pressed = (cmd.args as { action?: unknown } | undefined)?.action;
      const run = typeof pressed === "string" ? steps.get(pressed) : undefined;
      if (!run) return;
      steps.delete(pressed as string); // taken before it runs: a second press finds nothing
      run();
    });
  }
  const label = action.label + "\u2060".repeat(1 + (turn++ % KEEP));
  steps.delete(label);
  steps.set(label, action.run);
  while (steps.size > KEEP) steps.delete(steps.keys().next().value as string);
  mini.ui.toast(text, label);
}
