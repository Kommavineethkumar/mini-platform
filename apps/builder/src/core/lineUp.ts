// Line up changes (Labs, Builder setting `labsLineUp`, off by default; design: docs/design/builder-lineup.md).
//
// While Builder makes one change, the box under the chat says "Type your next change while this one finishes", but a send
// had to wait for the turn to end. With this lab, Enter (or Line up) puts the words in a short line of changes under the one
// being made. When that change is done and kept, the first one in line starts by itself; each becomes its own turn, so each
// has its own Undo step. A change that fails, a Stop or a Not now holds the line: nothing starts on an app that is not what
// the person expected, and one line says why, with Go on and Clear.
//
// Inspired by affectUI's Agent Steering (a queue of notes that the agent picks up at its next step). What Mini adds: what
// was pointed at travels with each lined-up change; "Do next" moves one to the front; and when two or more wait, "Do them
// together" folds them into one change, one turn, one version to look at. Pure: the App holds the list and starts the turns.

import { foldPointed, type Pointed, withPointed } from "./point";

export const LINE_UP_SETTING = "labsLineUp";

export const lineUpOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LINE_UP_SETTING] === true;

/** The most changes that can wait at once: a short line stays easy to read and to change one's mind about. */
export const MAX_LINED_UP = 5;

/** One change waiting its turn: the person's words and what they pointed at when they lined it up. */
export interface LinedUp {
  id: string;
  said: string;
  pins: readonly Pointed[];
}

/** Why the line is not moving on its own. */
export type LineHold = "failed" | "stopped" | "declined" | "unsent";

/** The list with `said` added at the end, with what was said about each part; the same list when there are no words or the line is full. */
export function lineUp(list: readonly LinedUp[], said: string, pins: readonly Pointed[], id: string): readonly LinedUp[] {
  const all = foldPointed(said, pins);
  if (!all.said || list.length >= MAX_LINED_UP) return list;
  return [...list, { id, ...all }];
}

/** The list without the change `id`. */
export const dropLined = (list: readonly LinedUp[], id: string): readonly LinedUp[] => list.filter((l) => l.id !== id);

/** The list with change `id` moved to the front, so it is the next to start. */
export function toFront(list: readonly LinedUp[], id: string): readonly LinedUp[] {
  const at = list.findIndex((l) => l.id === id);
  if (at <= 0) return list;
  const item = list[at] as LinedUp;
  return [item, ...list.slice(0, at), ...list.slice(at + 1)];
}

/** Every waiting change folded into one, in order; what was pointed at is kept once each. Undefined for an empty list. */
export function together(list: readonly LinedUp[], id: string): LinedUp | undefined {
  if (list.length === 0) return undefined;
  if (list.length === 1) return list[0];
  const said = `Make these changes, in this order:\n${list.map((l, i) => `${i + 1}. ${l.said}`).join("\n")}`;
  const seen = new Set<string>();
  const pins: Pointed[] = [];
  for (const l of list) for (const p of l.pins) if (!seen.has(p.path)) { seen.add(p.path); pins.push(p); }
  return { id, said, pins };
}

/** The ask a lined-up change sends: its words, with what was pointed at when it was lined up. */
export const askOf = (l: LinedUp): string => withPointed(l.said, l.pins);

/** The one line shown while the line is held, in plain words. */
export function holdLine(hold: LineHold, waiting: number): string {
  const n = waiting === 1 ? "1 change is" : `${waiting} changes are`;
  switch (hold) {
    case "failed": return `The last change did not work, so ${n} waiting until you say.`;
    case "stopped": return `You stopped the change, so ${n} waiting until you say.`;
    case "declined": return `The last change was not allowed, so ${n} waiting until you say.`;
    case "unsent": return `The last change could not be made, so ${n} waiting until you say.`;
  }
}
