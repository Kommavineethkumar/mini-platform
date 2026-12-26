// Turn words into a task, event or card (Labs: the Reader's `labsPassOn`): the small part every Reader loads. The switch, what
// another app may open the Reader with to come back to a passage, and what the App is given by the rest (PassOn.tsx), which is
// fetched only with the switch on.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { DrawnPage } from "../view/PageView";

/** The reading view's part of one page: what stands at its top, what goes before a paragraph, and the pen strokes over the page. */
export interface PassPage { top: ComponentChildren; blocks: ReadonlyMap<string, ComponentChildren>; over: ComponentChildren }

export interface PassApi {
  /** Over a drawn page. */
  over(drawn: DrawnPage): ComponentChildren;
  /** In the reading view; the same object while nothing on that page changed. */
  reading(page: number): PassPage | undefined;
  /** The slip or a mark's card is open: what else floats at the edge stands back. */
  open: boolean;
  /** The row in More, only with something made from this PDF. */
  row: { label: string; run(): void } | null;
  /** The same slip and marks for a passage in a list instead of under a selection (dates/); null where Board is not here. */
  task: PassTask | null;
}
/** Words of one page, as `takeSelection` gives them (place.ts), and the whole passage they are from. */
export interface Passage { passage: string; page: number; quote: string; nth: number }
export interface PassTask {
  /** The task these words were made into, and where it stands: "Task · To do". */
  of(p: Passage): { id: string; words: string } | null;
  /** Opens the slip by `from`, where the keyboard goes back to. */
  make(p: Passage, from: HTMLElement): void;
  /** The card of one that was made. */
  open(id: string, from: HTMLElement): void;
}
/** Dates that are kept, for the page to draw a ring round (dates/). */
export interface Rings { list: readonly Ring[]; open(): void }
export interface Ring { id: string; page: number; quote: string; nth: number; mark: readonly [number, number]; done: boolean; fresh: boolean }

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };
/** Anything but `true` is off. */
export const passOnOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsPassOn === true;

/** The switch, followed live (an older SDK, or a test without a host, reads as off). */
export function usePassOnLab(): boolean {
  const [on, setOn] = useState(() => passOnOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(passOnOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

export const PASS_TASK = "pass:";
export const LAB_OFF = "This came from words you turned into an event here. Turn on “Turn words into a task, event or card” in Settings › Advanced › Labs to go to them.";

/**
 * `{ task: "<what>:<id>" }` in the view params: another app opens the Reader for something the Reader gave it (Schedule, for an
 * event). `openers` has one entry for each `<what>`. False when it is for none of them, and nothing is done.
 */
export function openTask(params: unknown, openers: Readonly<Record<string, (id: string) => void>>): boolean {
  const task = params && typeof params === "object" ? (params as { task?: unknown }).task : undefined;
  if (typeof task !== "string") return false;
  const at = task.indexOf(":"), what = task.slice(0, at);
  if (at < 1 || !Object.hasOwn(openers, what)) return false;
  openers[what]?.(task.slice(at + 1));
  return true;
}
