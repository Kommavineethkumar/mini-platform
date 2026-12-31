// Session templates (Labs): templates people make from their own sessions, shared with everyone in the workspace.
//
// A session that went well can become a template: its name, a line on what it is for, the cards worth starting with, and
// its steps (the ones it ran with, or one step per lane when it had none). They live in one workspace room, "templates",
// and show on a "Made here" shelf at the top of the gallery, each with who made it. Starting one works exactly as a
// ready-made template does. A session whose lanes people changed keeps them in its template (laneShape.ts). Like everything a room holds, a saved template is checked key by key before it is kept.
import type { MiniCollab } from "@mini/sdk";
import { cut } from "./cut";
import { LIMITS_TPL, type Guide, type Step, isStep } from "./guide";
import { isNamed, isShape, shapeLanes, type ShapeLane } from "./laneShape";
import { KINDS, LANES, LIMITS, type Card, type Entry, type Kind, type Person } from "./model";
import { MOMENTS, TEMPLATES, type Moment, type SessionTemplate, type StarterCard, type WarmUp } from "./templates";

/** The workspace room that keeps the templates people made. */
export const TEMPLATES_ROOM = "templates";

/** A saved template, as the room keeps it. */
export interface SavedTemplate {
  t: "template";
  name: string;
  line: string;
  kind: Kind;
  moment: Moment;
  /** The session's own lanes, in order. Absent for the lanes of its kind, as in every template saved before. */
  lanes?: ShapeLane[];
  warmup: WarmUp;
  cards: StarterCard[];
  /** The steps after the warm-up. */
  steps: Step[];
  by: Person;
  at: number;
}

/** A template someone here made, ready for the gallery. */
export interface MadeTemplate extends SessionTemplate { by: Person; at: number }

/** How long a card's words may be in a saved template; longer ones are cut with "…" when saved. */
export const SAVED_CARD_TEXT = 200;
/** How many cards are kept when saving, unless the person picks others. */
export const SAVED_CARDS_PICKED = 12;

const KEYS = new Set(["t", "name", "line", "kind", "moment", "lanes", "warmup", "cards", "steps", "by", "at"]);
const WARM_KEYS = new Set(["name", "say", "minutes"]);
const CARD_KEYS = new Set(["lane", "text"]);
const PERSON_KEYS = new Set(["id", "name"]);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const onlyKeys = (x: Record<string, unknown>, keys: ReadonlySet<string>) => Object.keys(x).every((k) => keys.has(k));
const isMinutes = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 1 && x <= LIMITS_TPL.minutes;

/** Why a value cannot be kept as a saved template; null when it can. Only its own keys: nothing else rides along. */
export function savedProblem(x: unknown): string | null {
  if (!isRecord(x) || x.t !== "template" || !onlyKeys(x, KEYS)) return "This is not a template.";
  if (!isText(x.name, LIMITS_TPL.name)) return "The template needs a name.";
  if (!isText(x.line, LIMITS_TPL.line)) return "The template needs a line on what it is for.";
  if (!(KINDS as readonly unknown[]).includes(x.kind)) return "The template's kind of session cannot be read.";
  if (!(MOMENTS as readonly unknown[]).includes(x.moment)) return "What the template is for cannot be read.";
  const w = x.warmup;
  if (!isRecord(w) || !onlyKeys(w, WARM_KEYS) || !isText(w.name, LIMITS_TPL.step) || !isText(w.say, LIMITS_TPL.say) || !isMinutes(w.minutes)) {
    return "The template's warm-up cannot be read.";
  }
  if (x.lanes !== undefined && !isShape(x.kind as Kind, x.lanes)) return "The template's lanes cannot be read.";
  const lanes = new Set(((x.lanes as ShapeLane[] | undefined) ?? LANES[x.kind as Kind]).map((l) => l.id));
  if (!Array.isArray(x.cards) || x.cards.length > LIMITS_TPL.cards
    || !x.cards.every((c) => isRecord(c) && onlyKeys(c, CARD_KEYS) && typeof c.lane === "string" && lanes.has(c.lane) && isText(c.text, SAVED_CARD_TEXT))) {
    return "The template's cards cannot be read.";
  }
  if (!Array.isArray(x.steps) || x.steps.length === 0 || x.steps.length > LIMITS_TPL.steps - 1
    || !x.steps.every((s) => isStep(s) && s.warm === undefined && (s.lane === undefined || lanes.has(s.lane)))) {
    return "The template's steps cannot be read.";
  }
  const by = x.by;
  if (!isRecord(by) || !onlyKeys(by, PERSON_KEYS) || !isText(by.id, LIMITS.id) || !isText(by.name, LIMITS.name)) return "The template does not say who made it.";
  if (typeof x.at !== "number" || !Number.isSafeInteger(x.at) || x.at < 0) return "The template does not say when it was made.";
  return null;
}

/** The room's check for every write. */
export const validSaved = (_id: string, value: unknown): string | null => savedProblem(value);

/** The saved templates in the room, newest first, ready for the gallery. Anything unreadable is left out. */
export function madeTemplates(entries: Iterable<Entry<unknown>>): MadeTemplate[] {
  const out: MadeTemplate[] = [];
  for (const e of entries) {
    if (savedProblem(e.value) !== null) continue;
    const v = e.value as SavedTemplate;
    out.push({ id: e.id, name: v.name, line: v.line, kind: v.kind, moment: v.moment, ...(v.lanes ? { lanes: v.lanes } : {}), warmup: v.warmup, cards: v.cards, steps: v.steps, by: v.by, at: v.at });
  }
  return out.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

/** What a session of this kind is usually for: the moment of the first ready-made template of the same kind. */
export function momentOfKind(kind: Kind): Moment {
  return TEMPLATES.find((t) => t.kind === kind)?.moment ?? "ideas";
}

/** The warm-up a template gets when its session had none. */
export const PLAIN_WARMUP: WarmUp = { name: "Hello round", say: "Say your name and one word for how you are arriving.", minutes: 3 };

/** One step per lane, for a session that ran without steps. */
export function stepsFromLanes(kind: Kind, shape?: readonly ShapeLane[]): Step[] {
  return shapeLanes(kind, shape).map((l) => ({ name: l.title, minutes: 8, lane: l.id, say: `Everyone adds to ${l.title}.${isNamed(l) ? "" : ` ${l.hint}`}`.slice(0, LIMITS_TPL.say) }));
}

/** A step from a session's guide, cut to what a template keeps. */
const keepStep = (s: Step, lanes: ReadonlySet<string>): Step => {
  const out: Step = { name: s.name, minutes: s.minutes };
  if (s.lane !== undefined && lanes.has(s.lane)) out.lane = s.lane;
  if (s.say !== undefined) out.say = s.say;
  return out;
};

/** The warm-up and the steps a session ran with: its guide's first step is the warm-up when marked as one. */
export function stepsFromGuide(kind: Kind, guide: Pick<Guide, "steps">, shape?: readonly ShapeLane[]): { warmup: WarmUp | null; steps: Step[] } {
  const lanes = new Set(shapeLanes(kind, shape).map((l) => l.id));
  const [first, ...rest] = guide.steps;
  if (first?.warm) {
    return { warmup: { name: first.name, say: first.say ?? PLAIN_WARMUP.say, minutes: first.minutes }, steps: rest.slice(0, LIMITS_TPL.steps - 1).map((s) => keepStep(s, lanes)) };
  }
  return { warmup: null, steps: guide.steps.filter((s) => !s.warm).slice(0, LIMITS_TPL.steps - 1).map((s) => keepStep(s, lanes)) };
}

/** A card's words as a template keeps them: one line, cut with "…" past the limit. */
export function cardWords(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= SAVED_CARD_TEXT ? one : `${one.slice(0, SAVED_CARD_TEXT - 1).trimEnd()}…`;
}

/** The cards of a session that a template could start with, in board order, each once. */
export function cardsOfSession(kind: Kind, cards: readonly Pick<Card, "lane" | "text">[], shape?: readonly ShapeLane[]): StarterCard[] {
  const lanes = shapeLanes(kind, shape).map((l) => l.id);
  const seen = new Set<string>();
  const out: StarterCard[] = [];
  for (const lane of lanes) {
    for (const c of cards) {
      if (c.lane !== lane) continue;
      const text = cardWords(c.text);
      const key = `${lane}\n${text.toLowerCase()}`;
      if (text === "" || seen.has(key)) continue;
      seen.add(key);
      out.push({ lane, text });
    }
  }
  return out;
}

/** What the person settled on in the save sheet. */
export interface SaveChoice {
  name: string;
  line: string;
  kind: Kind;
  moment: Moment;
  lanes?: readonly ShapeLane[];
  warmup: WarmUp;
  steps: readonly Step[];
  cards: readonly StarterCard[];
}

/** The line a template gets when the person writes none. */
export const lineFor = (title: string): string => cut(`Made from “${title.trim()}”.`, LIMITS_TPL.line);

/** The room entry for a choice, trimmed to the limits; null with the reason when it still cannot be kept. */
export function savedOf(c: SaveChoice, by: Person, now: number): { entry: SavedTemplate | null; problem: string | null } {
  const entry: SavedTemplate = {
    t: "template",
    name: cut(c.name.trim(), LIMITS_TPL.name),
    line: cut(c.line.trim() || lineFor(c.name), LIMITS_TPL.line),
    kind: c.kind,
    moment: c.moment,
    ...(c.lanes ? { lanes: c.lanes.map((l) => ({ ...l })) } : {}),
    warmup: { name: c.warmup.name, say: c.warmup.say, minutes: c.warmup.minutes },
    cards: c.cards.slice(0, LIMITS_TPL.cards).map((x) => ({ lane: x.lane, text: cardWords(x.text) })),
    steps: c.steps.slice(0, LIMITS_TPL.steps - 1).map((s) => ({ ...s })),
    by: { id: by.id, name: by.name },
    at: now,
  };
  const problem = savedProblem(entry);
  return problem ? { entry: null, problem } : { entry, problem: null };
}

/** What became of a save. */
export type SaveResult = { ok: true; id: string } | { ok: false; why: "read-only" | "failed" };

/** Writes a saved template into the workspace's templates room. */
export async function saveTemplate(collab: MiniCollab, entry: SavedTemplate, newId: () => string): Promise<SaveResult> {
  try {
    const room = await collab.room<SavedTemplate, unknown>(TEMPLATES_ROOM, { validate: validSaved, presenceMs: 0 });
    try {
      if (room.readOnly) return { ok: false, why: "read-only" };
      const id = newId();
      await room.update(id, entry);
      return { ok: true, id };
    } finally {
      room.close();
    }
  } catch {
    return { ok: false, why: "failed" };
  }
}

/** The saved template's facts with who made it: "Review · 30 min · 5 steps · by Rico" is built by the gallery. */
export const madeBy = (t: Pick<MadeTemplate, "by">, meId: string): string => (t.by.id === meId ? "by you" : `by ${t.by.name}`);
