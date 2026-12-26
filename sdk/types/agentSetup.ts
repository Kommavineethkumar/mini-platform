// How the Agent works on one kind of task, as data: what the person fills in, what is watched, and the method (docs/design/
// agent-harnesses.md). The Agent's own setups, a person's and one that an app made in Builder brings are all this, and all are read by
// `readSpec`. Nothing in it can hand out a permission. Pure: no SDK, no DOM.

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


// ---- reading one ----------------------------------------------------------------------------------------------

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const line = (x: unknown, max: number): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
export const SPEC_LIMITS = { about: 160, method: 4000, fits: 24, fit: 40, fill: 12, label: 40, hint: 160, ask: 240, choices: 6, choice: 60, indicators: 8, values: 5, how: 200 } as const;

const oneOf = <T extends string>(list: readonly T[], x: unknown): T | undefined => list.find((y) => y === x);
/** "Where to look" is "where_to_look". */
export const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 40);
const unique = (id: string, used: Set<string>): string => { let n = id || "part"; for (let i = 2; used.has(n); i++) n = `${id || "part"}_${i}`; used.add(n); return n; };
const TONES: readonly Tone[] = ["ok", "warn", "bad", "none"];

export function readFill(x: unknown, used: Set<string>): Fill | undefined {
  if (!isRecord(x)) return undefined;
  const label = line(x.label, SPEC_LIMITS.label), role = oneOf<FillRole>(FILL_ROLES, x.role);
  if (!label || !role) return undefined;
  const a = isRecord(x.ask) ? x.ask : undefined, text = line(a?.text, SPEC_LIMITS.ask), worth = a?.worth === 1 || a?.worth === 3 ? (a.worth as Worth) : 2;
  const choices = Array.isArray(a?.choices) ? [...new Set(a.choices.map((c) => line(c, SPEC_LIMITS.choice)).filter(Boolean))].slice(0, SPEC_LIMITS.choices) : [];
  const hint = line(x.hint, SPEC_LIMITS.hint);
  return { id: unique(slug(typeof x.id === "string" && x.id ? x.id : label), used), label, role, ...(hint ? { hint } : {}), ...(x.need === true ? { need: true as const } : {}), ...(text ? { ask: { text, worth, ...(choices.length > 1 ? { choices } : {}) } } : {}) };
}

export function readIndicator(x: unknown, used: Set<string>): Indicator | undefined {
  if (!isRecord(x)) return undefined;
  const rule = oneOf<RuleId>(RULE_IDS, x.rule);
  if (rule) return used.has(rule) ? undefined : (used.add(rule), { id: rule, label: rule, values: [], rule });
  const label = line(x.label, SPEC_LIMITS.label);
  const seen = new Set<string>();
  const values = (Array.isArray(x.values) ? x.values : []).slice(0, SPEC_LIMITS.values).flatMap((y) => {
    const l = line(isRecord(y) ? y.label : y, SPEC_LIMITS.choice);
    return l && !seen.has(slug(l)) ? [{ id: unique(slug(l), seen), label: l, tone: oneOf(TONES, isRecord(y) ? y.tone : undefined) ?? "none" }] : [];
  });
  if (!label || values.length < 2) return undefined;
  const how = line(x.how, SPEC_LIMITS.how);
  return { id: unique(`own_${slug(label)}`.slice(0, 40), used), label, values, ...(how ? { how } : {}) };
}

/** A harness as it is stored or as an app gave it, or what is wrong with it in a sentence. */
export function readSpec(x: unknown): WorkSpec | { error: string } {
  if (!isRecord(x)) return { error: "It has to be a JSON object." };
  const about = line(x.about, SPEC_LIMITS.about), method = typeof x.method === "string" ? x.method.replace(/\r\n?/g, "\n").trim().slice(0, SPEC_LIMITS.method) : "";
  if (!about) return { error: "Say what it is for, in one sentence (about)." };
  if (!method) return { error: "Say how to work (method)." };
  const ids = new Set<string>(), fill = (Array.isArray(x.fill) ? x.fill : []).slice(0, SPEC_LIMITS.fill).flatMap((f) => readFill(f, ids) ?? []);
  const inds = new Set<string>(), indicators = (Array.isArray(x.indicators) ? x.indicators : []).slice(0, SPEC_LIMITS.indicators).flatMap((i) => readIndicator(i, inds) ?? []);
  const shows = (Array.isArray(x.shows) ? x.shows : []).flatMap((p) => oneOf<PanelPart>(PANEL_PARTS, p) ?? []);
  return {
    v: 1, about, method, fill, indicators,
    fits: [...new Set((Array.isArray(x.fits) ? x.fits : []).map((w) => line(w, SPEC_LIMITS.fit).toLowerCase()).filter((w) => w.length > 2))].slice(0, SPEC_LIMITS.fits),
    shows: shows.length ? [...new Set(shows)] : ["targets", "fill", "indicators", "choices"],
    improves: x.improves !== false,
  };
}

// ---- what an app that brings one may see and do (Builder's `mini.work`) ----------------------------------------------------

/** The action an app with a setup answers: `<namespace>.agent-setup.v1`, read-only, from its worker. */
export const AGENT_SETUP_SUFFIX = ".agent-setup.v1";
/** What the Agent answers such an app about the chat that works by its setup, and what the app may write there. */
export const AGENT_WORK_GET = "agent.work.get.v1";
export const AGENT_WORK_SET = "agent.work.set.v1";
export interface AgentSetupOffer { name: string; spec: WorkSpec }
export const SETUP_NAME_MAX = 40;

/** An app's offer as it was sent, or what is wrong with it. */
export function readOffer(x: unknown): AgentSetupOffer | { error: string } {
  if (!isRecord(x)) return { error: "It has to be a JSON object." };
  const name = line(x.name, SETUP_NAME_MAX);
  if (!name) return { error: "Give it a name." };
  const spec = readSpec(x);
  return "error" in spec ? spec : { name, spec };
}

/** The chat that works by an app's setup, as the app sees it: the panel's record and nothing of what was said. */
export interface AppWork {
  running: boolean;
  minutes?: number | null;
  minutesUsed: number;
  fill: Record<string, string>;
  targets: { id: string; text: string; unit?: string; before?: number; now?: number; goal?: number; state: string; measured: boolean }[];
  signs: { id: string; label: string; value: string; tone: Tone; why?: string; basis: Basis }[];
  choices: { id: string; about?: string; text: string; why?: string; options: { label: string; gives?: string; costs?: string }[] }[];
  guesses: { id: string; text: string; ifWrong?: string }[];
  found: { text: string; shown: boolean }[];
  varies: { text: string; pin?: string }[];
  learned: string[];
  /** A task here read something private, so what it found, chose and learned is left out. */
  hidden?: true;
  done?: { text: string; met: { what: string; state: string }[]; left: string[] };
}
