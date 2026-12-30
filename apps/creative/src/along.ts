// Build-alongs (Labs): a host walks the room through building something one step at a time, and everyone follows in
// their own way. The idea comes from Vinny's "Apps made together" prototype, where a build-along is a session someone
// hosts and others say "I'm in" to. The prototype only shows the invitation; what happens inside is Mini's own:
// - the host writes the steps once (one per line, or taken from the "To build" lane) and moves the room on with Next;
// - each person ticks steps off at their own pace, so being ahead or behind is fine and visible, never a failure;
// - everyone's place shows as a trail of stepping stones with people's dots gathered under the stone they are on, so the
//   host can see the room spread out or bunch up without asking "is everyone there?";
// - a person can write their try privately (kept on this device) and show it to the room when they want, and the host
//   can lift one try onto the trail for everyone to see;
// - "I'm stuck" is a quiet hand the host sees as a count on that stone, and "Wait for everyone" tells the room the
//   host is holding the next step;
// - falling behind offers Catch up: the steps you missed in a few lines, with what others showed for each, and one press
//   to join the host where they are.
// Everything here is pure: the panel and the tests share these functions.
import type { Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const ALONG_SETTING = "labsBuildAlong";
/** The lab is on only when the setting is exactly `true`. */
export function alongLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[ALONG_SETTING] === true;
}

/** The one place in a session that holds its build-along. */
export const ALONG_ID = "along";
/** Where one person's place in the build-along is kept. */
export const alongMeId = (person: string): string => `af:${person}`;
/** Where one person's try at one step is kept, once they show it to the room. */
export const alongShowId = (person: string, step: number): string => `as:${person}:${step}`;

export const ALONG_LIMITS = { title: 120, steps: 12, step: 140, tip: 280, show: 280 } as const;

/** One step: what to build, and an optional tip from the host. */
export interface AlongStep { text: string; tip?: string }

/**
 * A build-along: what the room is building, its steps, the step the host is on (`step`, counted from 0), when the host
 * got there, whether the host is waiting for everyone, the try the host lifted for everyone to see (an entry id, or
 * null), and whether it is over. Only the host writes it.
 */
export interface Along {
  t: "along"; title: string; steps: AlongStep[]; step: number; since: number; wait: boolean; shine: string | null; done: boolean; by: Person; at: number;
}

/** One person's place: how many steps they have done (0: none yet), and the step they are stuck on, or null. */
export interface AlongMe { t: "alongme"; done: number; stuck: number | null; by: Person; at: number }

/** A try shown to the room: which step and what they made, in their words. */
export interface AlongShow { t: "alongshow"; step: number; text: string; by: Person; at: number }

// ---------------------------------------------------------------- reading

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isIndex = (x: unknown, below: number): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x < below;
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));

function isStep(x: unknown): x is AlongStep {
  if (!isRecord(x) || !onlyKeys(x, ["text", "tip"]) || !isText(x.text, ALONG_LIMITS.step) || /[\n\r]/.test(x.text)) return false;
  return x.tip === undefined || isText(x.tip, ALONG_LIMITS.tip);
}

const ALONG_KEYS = ["t", "title", "steps", "step", "since", "wait", "shine", "done", "by", "at"] as const;
/** Why a value cannot be stored as a build-along, as one of its own entries; null when it can. Only their own keys. */
export function alongProblem(x: Record<string, unknown>): string | null {
  if (x.t === "along") {
    if (!onlyKeys(x, ALONG_KEYS) || !ALONG_KEYS.every((k) => k in x)) return "The build-along cannot be read.";
    if (!isText(x.title, ALONG_LIMITS.title) || /[\n\r]/.test(x.title)) return "Say what the build-along makes, in one line.";
    if (!Array.isArray(x.steps) || x.steps.length === 0 || x.steps.length > ALONG_LIMITS.steps || !x.steps.every(isStep)) {
      return `Give the build-along between 1 and ${ALONG_LIMITS.steps} steps, each on one line.`;
    }
    if (!isIndex(x.step, x.steps.length) || !isTime(x.since)) return "The build-along's step cannot be read.";
    if (typeof x.wait !== "boolean" || typeof x.done !== "boolean") return "The build-along cannot be read.";
    if (x.shine !== null && !(typeof x.shine === "string" && x.shine.startsWith("as:") && x.shine.length <= 600)) return "The try on show cannot be read.";
    return null;
  }
  if (x.t === "alongme") {
    if (!onlyKeys(x, ["t", "done", "stuck", "by", "at"])) return "Your place in the build-along cannot be read.";
    if (!isIndex(x.done, ALONG_LIMITS.steps + 1)) return "Your place in the build-along cannot be read.";
    return x.stuck === null || isIndex(x.stuck, ALONG_LIMITS.steps) ? null : "Your place in the build-along cannot be read.";
  }
  if (x.t === "alongshow") {
    if (!onlyKeys(x, ["t", "step", "text", "by", "at"])) return "The try cannot be read.";
    if (!isIndex(x.step, ALONG_LIMITS.steps)) return "The try does not say which step it is for.";
    return isText(x.text, ALONG_LIMITS.show) ? null : `Keep a try under ${ALONG_LIMITS.show} characters.`;
  }
  return "This is not part of a build-along.";
}

/** Whether a value's kind is one of the build-along's. */
export const isAlongKind = (t: unknown): boolean => t === "along" || t === "alongme" || t === "alongshow";

/** Why a build-along value cannot sit under `id`; null when it can. Each kind has its own place. */
export function alongPlaceProblem(id: string, value: { t?: unknown; by?: { id?: unknown }; step?: unknown }): string | null {
  const t = value.t;
  if ((t === "along") !== (id === ALONG_ID)) return id === ALONG_ID ? "This place holds the build-along." : "The build-along has its own place in a session.";
  const person = typeof value.by?.id === "string" ? value.by.id : "";
  if ((t === "alongme") !== id.startsWith("af:")) return t === "alongme" ? "A place in the build-along is kept under the person's own id." : "This place holds someone's place in the build-along.";
  if (t === "alongme" && id !== alongMeId(person)) return "A place in the build-along is kept under the person's own id.";
  if ((t === "alongshow") !== id.startsWith("as:")) return t === "alongshow" ? "A try is kept under its person and step." : "This place holds a try from the build-along.";
  if (t === "alongshow" && id !== alongShowId(person, value.step as number)) return "A try is kept under its person and step.";
  return null;
}

/** Everything the panel needs from the room, in one pass. */
export interface AlongRoom {
  along: Along | null;
  /** Each person's place, by person id. */
  places: Map<string, AlongMe>;
  /** Shown tries, by entry id, in the order they were shown. */
  shows: Entry<AlongShow>[];
}
export function alongOf(entries: Iterable<Entry<Item>>): AlongRoom {
  let along: Along | null = null;
  const places = new Map<string, AlongMe>();
  const shows: Entry<AlongShow>[] = [];
  for (const e of entries) {
    const v = e.value as unknown as { t?: unknown };
    if (v.t === "along" && e.id === ALONG_ID) along = v as Along;
    else if (v.t === "alongme") { const m = v as AlongMe; if (e.id === alongMeId(m.by.id)) places.set(m.by.id, m); }
    else if (v.t === "alongshow") shows.push(e as unknown as Entry<AlongShow>);
  }
  shows.sort((a, b) => a.value.at - b.value.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // A place past the end of the steps (the host took steps away) reads as having done them all.
  if (along) for (const [id, m] of places) if (m.done > along.steps.length) places.set(id, { ...m, done: along.steps.length });
  return { along, places, shows };
}

// ---------------------------------------------------------------- writing

/** Steps from what the host typed: one per line, blank lines left out; "Step — tip" keeps the tip, with whichever dash the keyboard has. At most 12. */
export function stepsFrom(text: string): AlongStep[] {
  const out: AlongStep[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // A leading "1.", "-", "*" or "•" is how people write lists; it is not part of the step.
    const line = raw.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, "").trim();
    if (line === "") continue;
    const cut = line.search(/\s[—–-]\s|\s--\s/);
    const text = (cut > 0 ? line.slice(0, cut) : line).trim().slice(0, ALONG_LIMITS.step);
    const tip = cut > 0 ? line.slice(cut).replace(/^\s*(?:--|[—–-])\s*/, "").trim().slice(0, ALONG_LIMITS.tip) : "";
    if (text === "") continue;
    out.push(tip ? { text, tip } : { text });
    if (out.length === ALONG_LIMITS.steps) break;
  }
  return out;
}

/** The steps written back as the host typed them, for editing. */
export const stepsText = (steps: readonly AlongStep[]): string => steps.map((s) => (s.tip ? `${s.text} — ${s.tip}` : s.text)).join("\n");

export function newAlong(title: string, steps: AlongStep[], by: Person, now: number): Along {
  return { t: "along", title: title.trim().slice(0, ALONG_LIMITS.title) || "Build-along", steps, step: 0, since: now, wait: false, shine: null, done: false, by, at: now };
}

/** The host moves the room to `step` (kept within the steps); moving on stops any wait. The host stays who started it. */
export function moveTo(a: Along, step: number, now: number): Along {
  const to = Math.max(0, Math.min(a.steps.length - 1, step));
  return { ...a, step: to, since: to === a.step ? a.since : now, wait: to === a.step ? a.wait : false, at: now };
}

/** A new place for `me`: done up to `done` steps; marking a step done clears being stuck on it or before it. */
export function placeAt(prev: AlongMe | undefined, done: number, me: Person, now: number, steps: number): AlongMe {
  const d = Math.max(0, Math.min(steps, done));
  const stuck = prev?.stuck !== null && prev?.stuck !== undefined && prev.stuck >= d ? prev.stuck : null;
  return { t: "alongme", done: d, stuck, by: me, at: now };
}

// ---------------------------------------------------------------- how the room stands

/** One stone on the trail: who is on it (working on that step), and how many of them are stuck there. */
export interface Stone { on: Person[]; stuck: number }

/**
 * Where everyone is: the stone each person is working on (their done count; past the last step they are "finished").
 * People without a place yet stand on the first stone, as they have not started.
 */
export function stonesOf(along: Along, places: ReadonlyMap<string, AlongMe>, here: readonly Person[] = []): { stones: Stone[]; finished: Person[] } {
  const stones: Stone[] = along.steps.map(() => ({ on: [], stuck: 0 }));
  const finished: Person[] = [];
  const seen = new Set<string>();
  for (const m of places.values()) {
    seen.add(m.by.id);
    if (m.done >= along.steps.length) { finished.push(m.by); continue; }
    const s = stones[m.done];
    s.on.push(m.by);
    if (m.stuck === m.done) s.stuck++;
  }
  for (const p of here) if (!seen.has(p.id) && p.id !== along.by.id) { seen.add(p.id); stones[0].on.push(p); }
  return { stones, finished };
}

/** How far behind the host `done` is: how many steps before the host's step they still have to do. 0 when level or ahead. */
export const behindBy = (along: Along, done: number): number => Math.max(0, along.step - done);

/** The people still before the host's step, not counting the host. */
export function behindCount(along: Along, places: ReadonlyMap<string, AlongMe>): number {
  let n = 0;
  for (const m of places.values()) if (m.by.id !== along.by.id && m.done < along.step) n++;
  return n;
}

/** The people who have done the host's current step, and how many people have a place at all (not the host). */
export function stepTally(along: Along, places: ReadonlyMap<string, AlongMe>): { done: number; of: number } {
  let done = 0, of = 0;
  for (const m of places.values()) {
    if (m.by.id === along.by.id) continue;
    of++;
    if (m.done > along.step) done++;
  }
  return { done, of };
}

/** The tries shown for one step, oldest first. */
export const showsFor = (shows: readonly Entry<AlongShow>[], step: number): Entry<AlongShow>[] => shows.filter((s) => s.value.step === step);

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "Step 2 of 5". */
export const stepOfText = (i: number, n: number): string => `Step ${i + 1} of ${n}`;

/** "You're 2 steps behind", or null when level or ahead. */
export function behindText(n: number): string | null {
  return n <= 0 ? null : `You're ${plural(n, "step", "steps")} behind`;
}

/** For the host: "4 of 6 have done this step", "Nobody has started yet". */
export function tallyText(t: { done: number; of: number }): string {
  if (t.of === 0) return "Nobody is following yet";
  if (t.done === t.of) return t.of === 1 ? "Everyone has done this step" : `All ${t.of} have done this step`;
  return `${t.done} of ${t.of} have done this step`;
}

/** A stone's label for a screen reader: "Step 2, Add sign-in. 3 people here, 1 stuck. The host is here." */
export function stoneLabel(i: number, step: AlongStep, s: Stone, host: boolean, mine: boolean): string {
  const parts = [`Step ${i + 1}, ${step.text}.`];
  if (s.on.length > 0) parts.push(`${plural(s.on.length, "person", "people")} here${s.stuck > 0 ? `, ${s.stuck} stuck` : ""}.`);
  if (host) parts.push("The host is here.");
  if (mine) parts.push("You are here.");
  return parts.join(" ");
}

/** Names for a short list: "Ben", "Ben and Asha", "Ben, Asha and 2 more". */
export function namesText(people: readonly Person[], max = 2): string {
  const names = people.map((p) => p.name);
  if (names.length <= 1) return names.join("");
  if (names.length <= max) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** What the session hears when the host moves on, for people who are not the host. */
export function movedText(a: Along): string {
  return `${a.by.name} moved on to step ${a.step + 1}: ${a.steps[a.step].text}`;
}
