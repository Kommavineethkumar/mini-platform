// How a page asks Capital to change something, and what the answer's way back becomes on screen.
import type { CapitalUndo } from "./undo";

export interface Step { action: string; input: object }
/** One change. `done` is what is said once it is saved, when the usual words would not do. */
export type Act = (action: string, input: object, done?: string) => Promise<boolean>;
/** Several changes with one Undo, in order, stopping at the first that fails. Answers how many were saved. */
export type ActAll = (steps: Step[], done: string) => Promise<number>;

/** The Undo on offer: what was done, in words, and every step's way back. */
export interface Offer { id: number; text: string; undos: CapitalUndo[] }

/** The way back an action answered with, when it is one of Capital's own. */
export function wayBack(output: unknown): CapitalUndo | null {
  const u = (output as { undo?: Partial<CapitalUndo> } | null | undefined)?.undo;
  return u && typeof u.action === "string" && u.action.startsWith("capital.") && typeof u.input === "object" && u.input !== null ? (u as CapitalUndo) : null;
}

/** What to say when some of several steps could not be taken back. */
export const partlyUndone = (back: number, of: number): string =>
  `${back} of ${of} were taken back. The others changed since, so they were left as they are.`;
