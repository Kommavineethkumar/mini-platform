// A harness: how the Agent works on one kind of task, and what the person fills in, watches and decides there. It is data, never
// code (docs/design/agent-harnesses.md has the words and the reasons). On the screen it is a setup (core/setups.ts) that says
// how to work; the word "harness" is not shown.
//
// Three records, on purpose apart: the setup, which only the person writes; what it learned (./kept.ts), which the Agent may add
// to; and the work of one chat (./work.ts). What a setup allows is only in the first, so nothing it learns can widen it.

/** What a part to fill in is for. The prompt, the panel and the rules go by this, not by its label. */
export type FillRole = "focus" | "target" | "must" | "quality" | "keep" | "remember" | "doubt" | "stop" | "direction";
export const FILL_ROLES: readonly FillRole[] = ["focus", "target", "must", "quality", "keep", "remember", "doubt", "stop", "direction"];

/** How much an answer is worth to the result: 3 changes what is done, 1 only polishes it. */
export type Worth = 1 | 2 | 3;

export interface Fill {
  id: string;
  label: string;
  role: FillRole;
  /** An example, shown in the empty box. */
  hint?: string;
  /** Without it the work rests on guesses ("What it knows"). */
  need?: true;
  /** Asked when the box is empty, if there is time for it. */
  ask?: { text: string; worth: Worth; choices?: string[] };
}

export type Tone = "ok" | "warn" | "bad" | "none";
/** What a value rests on: numbers from a step, a fixed rule, or a model's word. */
export type Basis = "measured" | "rule" | "agent";

/** The indicators Mini works out itself (./indicators.ts). */
export type RuleId = "request" | "known" | "targets" | "steady" | "proof" | "security" | "guesses";
export const RULE_IDS: readonly RuleId[] = ["request", "known", "targets", "steady", "proof", "security", "guesses"];

export interface IndicatorValue { id: string; label: string; tone: Tone }
export interface Indicator {
  id: string;
  label: string;
  /** Two to five, worst or best first as its maker likes. Those of a built-in one are Mini's. */
  values: IndicatorValue[];
  /** One of Mini's own rules. Absent: the Agent says it. */
  rule?: RuleId;
  /** For the Agent's own: what to go by. */
  how?: string;
}

/** The parts of the panel. */
export type PanelPart = "targets" | "fill" | "indicators" | "choices" | "assumed" | "saw" | "varies" | "learned";
export const PANEL_PARTS: readonly PanelPart[] = ["targets", "fill", "indicators", "choices", "assumed", "saw", "varies", "learned"];

export interface WorkSpec {
  v: 1;
  /** One sentence: what it is for. */
  about: string;
  /** Words that tell a task of this kind (./pick.ts). */
  fits: string[];
  /** How to work, in plain sentences for the Agent. */
  method: string;
  fill: Fill[];
  indicators: Indicator[];
  /** What the panel shows open, in this order; the rest is under More. */
  shows: PanelPart[];
  /** `false`: what it learns waits for a yes. */
  improves: boolean;
}

/** The part of a setup that says how to work. */
export interface SetupWork {
  spec: WorkSpec;
  /** Made from this one of Mini's own (./builtin.ts), and not changed since: a newer Mini brings its newer words. */
  own?: string;
  /** Brought by this app, whose page is its screen. */
  app?: { id: string; name: string };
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
  changed?: { to: string; at: number; told?: true };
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
  outcome?: Outcome;
  feedback?: Feedback;
  /** Why this setup was picked, when Mini picked it. */
  picked?: string;
}

/** The panel of a chat that does not exist yet: it goes with the first message. */
export interface HarnessStart { fill?: Record<string, string>; minutes?: number | null; added?: Indicator[]; picked?: string }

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
}
