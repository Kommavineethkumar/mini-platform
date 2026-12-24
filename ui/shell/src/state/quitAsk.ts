// Quit while work is running (flow SRC-13): choosing Quit Mini from the command bar while an Agent run, a download or an
// app's tracked job is running asks first, naming what is running, with Quit anyway and Cancel. With nothing running it
// quits as before.
//
// What counts as running is only what the shell already knows and already shows: the island's list and the sidebar's live
// runs, merged the way the Pointer tail merges them (state/pointerTail.ts `tailItems`), so the question never names something
// the island would not. Approvals (they wait for the person), timers, media, voice (the person's own live session) and plain
// notices are not work that quitting would cut off, so they are left out. Nothing here stops, saves or sends anything; the question only adds a step.
import type { PresentedActivity } from "@mini/sdk/island";
import { tailItems, type StrandKind, type TailItem, type TailRun } from "./pointerTail";

/** The kinds of running thing that quitting stops: an Agent run, a download, an app's tracked job (a recipe's steps, a build…). */
export const QUIT_KINDS: ReadonlySet<StrandKind> = new Set<StrandKind>(["agent", "download", "work"]);
/** The most running things the question lists by name; the rest are counted. */
export const QUIT_LIST_MAX = 5;

/** What is running now that quitting would stop, in the island's order. */
export function runningWork(items: readonly TailItem[]): TailItem[] {
  return items.filter((i) => QUIT_KINDS.has(i.kind));
}

/** The island's own kinds that are work quitting would cut off: a tracked job's progress, a download, an Agent run. Media,
 *  timers, recordings, calls and plain notices are not; an old-style entry counts only while it says it is working. */
const WORK_ACTIVITY = new Set(["progress", "download", "agent"]);
const isWork = (a: PresentedActivity) => (a.legacy ? a.legacy.state === "working" : WORK_ACTIVITY.has(a.kind));

/** The same, read from the island's list and the sidebar's runs. */
export function runningWorkFrom(presented: readonly PresentedActivity[], runs: readonly TailRun[], now: number): TailItem[] {
  return runningWork(tailItems(presented.filter(isWork), runs, now));
}

export interface QuitQuestion {
  title: string;
  /** One sentence: how many things are running, and that quitting stops them. */
  body: string;
  /** One line for each running thing, as the island names it, and a last line counting any more. */
  list: string[];
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const countWord = (n: number) => COUNT[n] ?? String(n);

/** One running thing, as the island names it: "Download: harbour-2.4.dmg · 71%". */
export const workLine = (i: TailItem): string => (i.line && i.line !== i.label ? `${i.label}: ${i.line}` : i.label);

/** What is said when an Agent job is among it: it is not lost, and it is not over either. */
export const goesOnLater = (work: readonly TailItem[]): string => (work.some((i) => i.kind === "agent") ? " An Agent job goes on when you open the Agent again." : "");

/** The question to ask before quitting, or null when nothing is running (then Quit quits at once, as it always did). */
export function quitQuestion(work: readonly TailItem[]): QuitQuestion | null {
  if (!work.length) return null;
  const n = work.length;
  const shown = work.slice(0, QUIT_LIST_MAX).map(workLine);
  const more = n - shown.length;
  return {
    title: "Quit Mini?",
    body: (n === 1 ? "One thing is still running. Quitting stops it." : `${countWord(n)} things are still running. Quitting stops them.`) + goesOnLater(work),
    list: more > 0 ? [...shown, `and ${more} more`] : shown,
  };
}

/** What the confirm does: the person's own press of Quit anyway quits; Cancel (or closing it) does nothing at all. */
export interface QuitAsk extends QuitQuestion { confirm: "Quit anyway"; danger: true }

/**
 * Choosing Quit: `ask` is shown when something is running, otherwise `quit` runs now. Answers which happened, for tests and
 * for the caller's announcement.
 */
export function quitOrAsk(work: readonly TailItem[], quit: () => void, ask: (q: QuitAsk) => void): "quit" | "asked" {
  const q = quitQuestion(work);
  if (!q) { quit(); return "quit"; }
  ask({ ...q, confirm: "Quit anyway", danger: true });
  return "asked";
}
