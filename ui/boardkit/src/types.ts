import type { KitLook } from "./kit";
import type { MadeObject } from "./made";

// What a session board says. An agent writes it, Mini checks it, places it and draws it. It holds no position, colour or drawing.

export type StepState = "todo" | "doing" | "done" | "wait" | "hold";
export type CheckState = "todo" | "run" | "pass" | "fail" | "hold";
export type ThoughtKind = "thought" | "idea" | "noticed" | "question";
/** An object from the catalog or from the board's own `objects`, by name, with the values it shows. */
export interface ObjectRef { is: string; [value: string]: unknown }

export interface CardBase {
  id: string;
  title: string;
  note?: string;
  /** A number that must hold or that decides something, in words with its unit. */
  value?: string;
  /** The day it happens or is due: "2027-03-14", "2027-03-14 14:00", or a few words. */
  when?: string;
  /** Where a fact comes from: a file, a page, a person. */
  source?: string;
  /** Why it changed. Cleared at the next change. */
  why?: string;
  /** Whose idea it was, when it was not this agent's. */
  by?: string;
  /** Up to five short names with a value each: numbers side by side, or the shares of a split. */
  facts?: Record<string, string>;
  object?: ObjectRef;
  tag?: string;
  /** Which run and step drew the card last. Mini sets it, never the agent. */
  made?: { run: string; step?: string; at: number };
}
export interface Part extends CardBase { kind: string; state?: StepState; /** The name of the group it belongs to. Parts of one group stand together. */ group?: string }
export interface Check extends CardBase { state: CheckState; /** The id of the step that waits for it. */ blocks?: string }
export interface Step extends CardBase { state: StepState; asks?: boolean }
export interface Thought extends CardBase { kind: ThoughtKind; answer?: string }
export type LinkKind = "flow" | "new" | "side" | "stop" | "suggest";
/** `words` are a few words on the link. Empty words mean that there were some and they were taken off. */
export type Link = [from: string, to: string, kind?: LinkKind, words?: string];

export interface BoardDoc {
  title: string;
  goal: string;
  decision?: Omit<CardBase, "id"> & { id?: string };
  picture: { title?: string; parts: Part[]; links?: Link[] };
  checks?: { title?: string; items: Check[] };
  steps?: Step[];
  thinking?: Thought[];
  /** Objects made for this board. One that no card shows is dropped. */
  objects?: MadeObject[];
  /** The kit it was drawn with. Mini sets it, never the agent. */
  kit?: KitLook;
}

export interface Rect { x: number; y: number; w: number; h: number }
