// What the parts of the view share: the calls to the worker, and what App does for them.
import { mini } from "@mini/sdk";
import type { DishOut } from "./answers";
import type { Actions, Undo } from "./worker";

const actions = mini.typed<Actions>();
export const call = actions.call;
export type { Undo };

/** An error as a sentence for the person. */
export const words = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export interface ToastExtra { label: string; run: () => void }
/** What a part of the view asks App for. */
export interface Desk {
  today: string;
  /** Says what was done, with a way back and perhaps a place to look. */
  tell: (text: string, undo?: Undo | (() => Promise<unknown>), show?: ToastExtra) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  openDish: (id: string, servings?: number) => void;
  /** Asks for a day and a number of people, then plans the dish. */
  planDish: (dish: { id: string; name: string; serves: number }) => void;
  shopFor: (dish: { id: string; name: string }, servings?: number) => Promise<void>;
  deleteDish: (dish: { id: string; name: string }) => Promise<void>;
  editDish: (id: string) => void;
  /** Opens the window that reads recipes from a file. */
  bringIn: () => void;
  /** Opens the window that saves recipes as a file: all, or this one. */
  takeOut: (dish?: { id: string; name: string }) => void;
  cook: (id: string, servings?: number) => void;
}

/** The lines of a dish as they are typed, headings with their colon. */
export const linesOf = (d: DishOut): string[] => d.ingredients.map((i) => (i.heading ? `${i.text}:` : i.text));
