// Close the main window while work is running (flow SHL-32, shell.html#flow=SHL-32): the desktop decides what a close does
// (crates/mini-desktop/src/background.rs `close_decision`): the main window hides while background Mini is usable (the
// person's keep-running switch, the organization allows it, the icon is up) or a pop-out is open, and Mini quits otherwise.
// When the person closes the main window from Mini's own controls (⇧⌘W, Close window in the palette or the sidebar menu, the
// Windows caption's Close) and that close would quit Mini while an Agent run, a download or an app's tracked job is running,
// the shell first asks, naming what is running, with Close anyway and Cancel, the way Quit Mini asks (state/quitAsk.ts).
// When the shell cannot tell whether the close quits (an older host, an icon whose state is unknown), it does not ask:
// it never warns that something will stop when it may not. Pure.
import type { BackgroundInfo } from "./backgroundLogic";
import { goesOnLater, quitQuestion, type QuitQuestion } from "./quitAsk";
import type { TailItem } from "./pointerTail";

export interface CloseFacts {
  /** This is the main window (not a runtime or pop-out window). */
  isMain: boolean;
  /** `GET /api/v1/background`, or null when it could not be read. */
  background: BackgroundInfo | null;
  /** Other windows that hold views (pop-outs and runtime windows). */
  otherWindows: number;
}

/** Whether closing this window quits Mini, as the desktop decides it; null when the shell cannot tell. */
export function closeQuits(f: CloseFacts): boolean | null {
  if (!f.isMain) return null;
  if (f.otherWindows > 0) return false;
  const b = f.background;
  if (!b?.supported) return null;
  if (b.keepRunning && b.allowed && b.tray?.available === true) return false;
  if (!b.keepRunning || !b.allowed || b.tray?.available === false) return true;
  return null;
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** The question before a close that quits, or null when nothing is running (then the window closes at once). */
export function closeQuestion(work: readonly TailItem[]): QuitQuestion | null {
  const q = quitQuestion(work);
  if (!q) return null;
  const n = work.length;
  return {
    title: "Close Mini?",
    body: (n === 1
      ? "Closing this window quits Mini. One thing is still running, and quitting stops it."
      : `Closing this window quits Mini. ${COUNT[n] ?? String(n)} things are still running, and quitting stops them.`) + goesOnLater(work),
    list: q.list,
  };
}

/** What the confirm does: only the person's press of Close anyway closes; Cancel (or closing the dialog) does nothing. */
export interface CloseAsk extends QuitQuestion { confirm: "Close anyway"; danger: true }

/** Close, or first ask: answers which happened. */
export function closeOrAsk(work: readonly TailItem[], facts: CloseFacts, close: () => void, ask: (q: CloseAsk) => void): "closed" | "asked" {
  const q = closeQuits(facts) === true ? closeQuestion(work) : null;
  if (!q) { close(); return "closed"; }
  ask({ ...q, confirm: "Close anyway", danger: true });
  return "asked";
}
