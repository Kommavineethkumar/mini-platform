// A harness: how the Agent works on one kind of task, and what the person fills in, watches and decides there. It is data, never
// code (docs/design/agent-harnesses.md has the words and the reasons). On the screen it is a setup (core/setups.ts) that says
// how to work; the word "harness" is not shown.
//
// Three records, on purpose apart: the setup, which only the person writes; what it learned (./kept.ts), which the Agent may add
// to; and the work of one chat (./work.ts). What a setup allows is only in the first, so nothing it learns can widen it.

export * from "@mini/types/agentSetup";
import type { BoardKit, Description } from "@mini/boardkit";
import type { Basis, Control, ControlValue, FillRole, Indicator, Panel, WorkSpec } from "@mini/types/agentSetup";

/** The part of a setup that says how to work. */
export interface SetupWork {
  spec: WorkSpec;
  /** Made from this one of Mini's own (./builtin.ts), and not changed since: a newer Mini brings its newer words. */
  own?: string;
  /** Brought by this app, whose page is its screen. */
  app?: { id: string; name: string };
  /** The board kit brought by this setup for its Canvas. */
  kit?: BoardKit;
}

// ---------------------------------------------------------------- the work of one chat

export type Better = "lower" | "higher";
export interface Reading {
  when: "before" | "after";
  values: number[];
  /** What was changed just before it ("icon list kept in memory"): readings of one try belong together. */
  change?: string;
  at: number;
  run: string;
  /** The step whose result holds the numbers. Absent: the Agent's word. */
  step?: string;
}
export interface Target {
  id: string;
  /** The line as the person wrote it. */
  text: string;
  label: string;
  unit?: string;
  better?: Better;
  goal?: number;
  /** "30% faster": worked out from the first reading. */
  byPercent?: number;
  readings: Reading[];
}

export type NoteKind = "choice" | "guess" | "saw" | "varies" | "answer";
export interface ChoiceOption { label: string; gives?: string; costs?: string }
export interface WorkNote {
  id: string;
  kind: NoteKind;
  at: number;
  run: string;
  /** Choice: what was picked. Guess, saw, varies: the line. Answer: the question. */
  text: string;
  /** Choice: what it was about. */
  about?: string;
  why?: string;
  options?: ChoiceOption[];
  /** Ids of answers this rests on, so the person sees what their time did. */
  because?: string[];
  hard?: true;
  /** Guess: what goes wrong if it is not so. Varies: how to pin it down. */
  other?: string;
  /** Answer: what they said. */
  said?: string;
  /** The step that shows it. */
  step?: string;
  /** The person's word on it since: they picked another option, or said that a guess is wrong. */
  changed?: { to: string; at: number; told?: true; /** The app whose page did it, and not the person here. */ by?: string };
}

export interface Sign { value: string; why?: string; basis: Basis; at: number }

export type Met = "yes" | "partly" | "no";
export interface Outcome {
  text: string;
  met: { what: string; state: Met; step?: string; note?: string }[];
  left: string[];
  /** What other people or agents on this work need to know. */
  tell?: string;
  at: number;
  run: string;
  /** Ids of the lessons that it says helped: a good word of the person counts for these. */
  used?: string[];
  /** Mini wrote it from the record, since the Agent gave none. */
  byMini?: true;
}
export interface Feedback { value: Met; text?: string; at: number; run: string }

export interface WorkState {
  v: 1;
  /** The setup it belongs to. Another setup starts a new record. */
  setup: string;
  at: number;
  fill: Record<string, string>;
  /** Parts that an app filled in, by its name. */
  by?: Record<string, string>;
  /** Minutes the person gives. null: as long as it takes. Absent: not said. */
  minutes?: number | null;
  spentMs: number;
  asked: number;
  /** Questions held back for want of time. */
  held: number;
  /** Runs that asked for more time already. */
  moreAsked?: string[];
  targets: Target[];
  notes: WorkNote[];
  signs: Record<string, Sign>;
  /** Indicators added in this chat only. */
  added: Indicator[];
  /** The stations it came to, in the order it did; one can come again. */
  went?: { stage: string; at: number; run: string; /** What it set out to do there. */ text?: string }[];
  /** The stations before which the person wants to look. */
  stops?: string[];
  /** It holds before this one, until the person lets it go on. */
  heldAt?: string;
  /** What the person turned, by the control's id. */
  turned?: Record<string, { value: ControlValue; at: number; told?: true; /** The app whose page turned it, when not the person here. */ by?: string }>;
  /** Controls and panels added in this chat, by the person or the Agent. */
  controls?: Control[];
  /** What was said at a card of the canvas: the person's line, and the Agent's answer to it (`to`). */
  talk?: { id: string; on: string; text: string; at: number; to?: string }[];
  panels?: (Panel & { at: number; /** It was made at this station. */ stage?: string })[];
  /** The board kit its canvas is drawn with, and whose it is. Neither: Mini's own look, and the Agent may make one. */
  kit?: BoardKit;
  kitFrom?: "task" | "setup" | "you" | "mini";
  /** The one the Agent made for this task, kept while the person looks at another. */
  taskKit?: BoardKit;
  /** The object that stands for each part of the work, by its name in the kit or among the ready ones. */
  art?: Record<string, string>;
  /** The picture of what is worked on (./picture.ts), and the targets whose readings its parts show. */
  picture?: Description;
  shows?: Record<string, string>;
  outcome?: Outcome;
  feedback?: Feedback;
  /** Why this setup was picked, when Mini picked it. */
  picked?: string;
  /** A task here read something private or something that gave orders: an app's screen gets none of the findings. */
  closed?: true;
}

/** The panel of a chat that does not exist yet: it goes with the first message. */
export interface HarnessStart { /** The canvas as it was set before the first message. */ canvas?: Pick<WorkState, "stops" | "turned" | "controls" | "kit" | "kitFrom">; fill?: Record<string, string>; /** Initial control values from an app's start form, checked against the setup's controls. */ controls?: Record<string, ControlValue>; /** Initial stage stops from an app's start form, checked against the setup's stages. */ stops?: string[]; minutes?: number | null; added?: Indicator[]; picked?: string; /** The app that filled it in. */ by?: string }

// ---------------------------------------------------------------- what a setup learned

export interface Lesson {
  id: string;
  text: string;
  from: "you" | "agent";
  at: number;
  /** What showed it. */
  why?: string;
  up: number;
  down: number;
  /** Put away, and why. */
  off?: string;
}
export type SuggestionPart = "method" | "fill" | "indicator" | "lesson";
export interface Suggestion {
  id: string;
  part: SuggestionPart;
  text: string;
  why?: string;
  at: number;
  /** fill: its role. */
  role?: FillRole;
  /** indicator: its values. */
  values?: string[];
}
export interface Change {
  id: string;
  at: number;
  by: "you" | "agent" | "mini";
  /** What changed, in words. */
  text: string;
  why?: string;
  /** The lesson it is about, and how it was before: absent when it was not there. */
  lesson?: { id: string; before?: Lesson };
  /** A suggestion the person took into the setup itself. */
  took?: { part: SuggestionPart; text: string };
  undone?: true;
}
export interface Kept {
  v: 1;
  lessons: Lesson[];
  suggestions: Suggestion[];
  changes: Change[];
  /** Tasks finished with it. Mini picks only a setup that was used or made by the person. */
  used: number;
  /** The board kit for every canvas of this setup. Only the person puts one here. */
  kit?: BoardKit;
}
