// Sessions over days (Labs): a Creative session that runs for a day, three days or a week, for people in different time
// zones who are rarely there at the same moment. The idea comes from Vinny's "Apps made together" prototype, whose home
// says "Your team's been busy … while you were away" and keeps a team pulse. What is Mini's own:
// - the session moves through four parts on a schedule (add cards, sort and react, vote, wrap up), each with an end time
//   said in your own time, so nobody has to be there to move it on; whoever runs it can still move on early;
// - a day arc shows where everyone's day is right now: each person who has been in the session rides a curve like the
//   sun, high at their noon and under the line at their night, and the faces glide along it as the hours pass, so a
//   session with nobody else in it still shows the team around the world;
// - you can leave a short note for whoever comes next, and the strip says who that is likely to be ("Mei's morning
//   starts in about 4 hours"), so leaving feels like passing something on rather than switching off;
// - coming back, one line says who came by and which part opened while you were away (Catch up keeps the cards).
// Everything here is pure: the screen (OverDays.tsx) and the tests share these functions.
import type { Person } from "./model";
import { onDevice } from "./kept";

/** Creative's own Labs switch, in its manifest (default off). */
export const OVER_DAYS_SETTING = "labsOverDays";
/** The lab is on only when the setting is exactly `true`. */
export function overDaysLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[OVER_DAYS_SETTING] === true;
}

/** The room that holds a session's plan and its visits. A session id is at most 61 characters, so this stays within 64. */
export const daysRoomOf = (session: string): string => `d.${session}`;

/** The strip's name, for screen readers. */
export const OVER_DAYS_LABEL = "Over days";

// ---------------------------------------------------------------- the plan

export const PARTS = ["add", "sort", "vote", "wrap"] as const;
export type PartKind = (typeof PARTS)[number];
export const PART_NAME: Record<PartKind, string> = { add: "Add cards", sort: "Sort and react", vote: "Vote", wrap: "Wrap up" };
/** What to do in each part, in one line of at most about eight words. */
export const PART_HINT: Record<PartKind, string> = {
  add: "Write what you think. Others read it later.",
  sort: "Read what came in, react and group cards.",
  vote: "Give your votes to what matters most. The counts show when wrapping up starts.",
  wrap: "See where it landed and add a last word.",
};
/** What the session hears when a part opens. */
export const PART_OPEN: Record<PartKind, string> = { add: "Adding cards is open", sort: "Sorting is open", vote: "Voting is open", wrap: "Wrapping up has started" };
/** The same, said of a part that opened while you were away. */
const PART_OPENED: Record<PartKind, string> = { add: "adding cards opened", sort: "sorting opened", vote: "voting opened", wrap: "wrapping up started" };
/** How much of the whole each part takes. */
export const PART_SHARE: Record<PartKind, number> = { add: 0.4, sort: 0.25, vote: 0.25, wrap: 0.1 };

/** How long a session can run over, in days, and what the choice says. */
export const LENGTHS = [{ days: 1, label: "Over a day" }, { days: 3, label: "Over 3 days" }, { days: 7, label: "Over a week" }] as const;
/** The longest a stored plan may run: room for a later version to offer longer ones than this one shows. */
export const MAX_PLAN_MS = 31 * 24 * 3_600_000;

export interface Part { k: PartKind; ends: number }
/** A session's plan: when it starts, when each part ends (in order), who set it and when it was written. */
export interface Plan { t: "plan"; starts: number; parts: Part[]; by: Person; at: number }

/** The one place in the room that holds the plan. */
export const PLAN_ID = "plan";

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 24 * HOUR;

/** A new plan of `days` from now. Each part ends on a whole hour, so the times read cleanly ("Thursday at 6 pm"). */
export function newPlan(days: number, by: Person, now: number): Plan {
  const total = days * DAY;
  let at = 0;
  let last = now;
  const parts = PARTS.map((k, i) => {
    at += PART_SHARE[k];
    const raw = i === PARTS.length - 1 ? now + total : now + total * at;
    const ends = Math.max(last + HOUR, Math.ceil(raw / HOUR) * HOUR);
    last = ends;
    return { k, ends };
  });
  return { t: "plan", starts: now, parts, by, at: now };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): x is Person =>
  isRecord(x) && Object.keys(x).every((k) => k === "id" || k === "name") && isText(x.id, 256) && isText(x.name, 120);
const only = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Why a value cannot be stored as a plan; null when it can. Only its own keys: nothing else rides along. */
export function planProblem(x: unknown): string | null {
  if (!isRecord(x) || x.t !== "plan" || !only(x, ["t", "starts", "parts", "by", "at"])) return "The session's plan cannot be read.";
  if (!isPerson(x.by) || !isTime(x.at) || !isTime(x.starts)) return "The session's plan does not say who made it.";
  const parts = x.parts;
  if (!Array.isArray(parts) || parts.length !== PARTS.length) return "The session's plan cannot be read.";
  let last = x.starts;
  for (let i = 0; i < parts.length; i++) {
    const p: unknown = parts[i];
    if (!isRecord(p) || !only(p, ["k", "ends"]) || p.k !== PARTS[i] || !isTime(p.ends) || p.ends <= last) return "The session's times cannot be read.";
    last = p.ends;
  }
  return last - x.starts > MAX_PLAN_MS ? "The session runs for too long." : null;
}

/** Where a plan is at `now`: the part that is on (its index), or `done` once the last part has ended. */
export interface PartAt { index: number; part: Part; from: number; done: boolean }
export function partAt(plan: Plan, now: number): PartAt {
  let from = plan.starts;
  let index = 0;
  for (const part of plan.parts) {
    if (now < part.ends) return { index, part, from, done: false };
    from = part.ends;
    index++;
  }
  const last = plan.parts.length - 1;
  const part = plan.parts[last] ?? { k: "wrap" as const, ends: plan.starts };
  return { index: last, part, from: last > 0 ? (plan.parts[last - 1]?.ends ?? plan.starts) : plan.starts, done: true };
}

/** The same plan with the part that is on ended now, so the next one opens. Later parts keep their ends. */
export function movedOn(plan: Plan, by: Person, now: number): Plan {
  const { index, done } = partAt(plan, now);
  if (done) return plan;
  const parts = plan.parts.map((p, i) => (i === index ? { k: p.k, ends: Math.max(now, (i > 0 ? (plan.parts[i - 1]?.ends ?? plan.starts) : plan.starts) + 1) } : p));
  return { ...plan, parts, by, at: now };
}

/** How far the whole plan has gone at `now`, from 0 to 1, and where each part starts on that line. */
export function progressOf(plan: Plan, now: number): { done: number; marks: number[] } {
  const total = (plan.parts[plan.parts.length - 1]?.ends ?? plan.starts) - plan.starts;
  const at = (t: number) => (total > 0 ? Math.min(1, Math.max(0, (t - plan.starts) / total)) : 1);
  return { done: at(now), marks: [0, ...plan.parts.slice(0, -1).map((p) => at(p.ends))] };
}

/** When the strip should draw again because a part opens or the plan ends; null when nothing is coming. */
export function nextTurn(plan: Plan | null, now: number): number | null {
  if (!plan) return null;
  for (const p of plan.parts) if (p.ends > now) return p.ends;
  return null;
}

// ---------------------------------------------------------------- visits

/** The longest note anyone can leave for whoever comes next. */
export const NOTE_MAX = 140;

/**
 * Someone's last time in the session: who, when, the clock offset of their device from UTC in minutes (so the arc can
 * place their day), and the note they left for whoever comes next, if any. One entry per person, written whole.
 */
export interface Visit { t: "visit"; by: Person; at: number; off: number; note?: { text: string; at: number } | null }

/** The place in the room for one person's visit. */
export const VISIT_PREFIX = "v:";
export const visitId = (person: string): string => `${VISIT_PREFIX}${person}`;

/** Why a value cannot be stored as a visit; null when it can. */
export function visitProblem(x: unknown): string | null {
  if (!isRecord(x) || x.t !== "visit" || !only(x, ["t", "by", "at", "off", "note"])) return "A visit to the session cannot be read.";
  if (!isPerson(x.by) || !isTime(x.at)) return "A visit does not say who came.";
  if (typeof x.off !== "number" || !Number.isInteger(x.off) || x.off < -14 * 60 || x.off > 14 * 60) return "A visit's time of day cannot be read.";
  const n = x.note;
  if (n !== undefined && n !== null && (!isRecord(n) || !only(n, ["text", "at"]) || !isText(n.text, NOTE_MAX) || !isTime(n.at))) return `Keep a note under ${NOTE_MAX} characters.`;
  return null;
}

export type DaysItem = Plan | Visit;
/** The room's `validate` option: the plan under its id, a visit under its person's id, and nothing else. */
export function validDays(id: string, value: unknown): string | null {
  if (id === PLAN_ID) return planProblem(value);
  if (id.startsWith(VISIT_PREFIX)) {
    const problem = visitProblem(value);
    if (problem) return problem;
    return id === visitId((value as Visit).by.id) ? null : "A visit has its own place in the session.";
  }
  return "This place holds nothing.";
}

export interface DaysEntry { id: string; value: unknown }
export function planOf(entries: Iterable<DaysEntry>): Plan | null {
  for (const e of entries) if (e.id === PLAN_ID && planProblem(e.value) === null) return e.value as Plan;
  return null;
}
/** Every readable visit, newest first. */
export function visitsOf(entries: Iterable<DaysEntry>): Visit[] {
  const out: Visit[] = [];
  for (const e of entries) if (e.id.startsWith(VISIT_PREFIX) && validDays(e.id, e.value) === null) out.push(e.value as Visit);
  return out.sort((a, b) => b.at - a.at || (a.by.id < b.by.id ? -1 : 1));
}

/** This device's offset from UTC, in minutes (east is positive). */
export const deviceOffset = (at = Date.now()): number => -new Date(at).getTimezoneOffset();

/** My visit, written again: now, with this device's offset, keeping my note. */
export function visitNow(was: Visit | null, by: Person, now: number, off: number): Visit {
  return { t: "visit", by, at: now, off, ...(was?.note ? { note: was.note } : {}) };
}
/** My visit with a note for whoever comes next, or with the note taken away. */
export function withNote(_was: Visit | null, by: Person, text: string, now: number, off: number): Visit {
  const t = text.trim().slice(0, NOTE_MAX);
  return { t: "visit", by, at: now, off, note: t ? { text: t, at: now } : null };
}

/** How often an open session says again that you are still here. */
export const VISIT_EVERY_MS = 10 * MINUTE;

// ---------------------------------------------------------------- the day arc

/** The hour of the day, from 0 to 24, for someone `off` minutes from UTC at `at`. */
export function hourOf(at: number, off: number): number {
  const m = (((Math.floor(at / MINUTE) + off) % 1440) + 1440) % 1440;
  return m / 60;
}

/** Where a face sits on the arc: across from 0 (midnight) to 1 (the next midnight), and up from -1 (night) to 1 (noon). */
export function arcAt(hour: number): { x: number; y: number } {
  return { x: hour / 24, y: -Math.cos((hour / 24) * 2 * Math.PI) };
}

/** Whether someone is likely awake at that hour of their day. */
export const awake = (hour: number): boolean => hour >= 7 && hour < 23;

/** The part of the day, in words. */
export function partOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

/** The clock time for someone at `off`, such as "9:40 pm", in this device's way of writing times. */
export function clockAt(at: number, off: number, locale?: string): string {
  try {
    return new Date(at + off * MINUTE).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  } catch { return ""; }
}

/** How long until the next 9 in the morning for someone at `off`. */
export function untilMorning(now: number, off: number, morning = 9): number {
  const h = hourOf(now, off);
  const wait = (morning - h + 24) % 24;
  return Math.round((wait === 0 ? 24 : wait) * HOUR);
}

/** A person on the arc. */
export interface Face { id: string; name: string; hour: number; awake: boolean; here: boolean; me: boolean; at: number }

/** Everyone who has been in the session, placed on the arc at `now`. Those here now are marked; I am too. */
export function facesOn(visits: readonly Visit[], here: ReadonlySet<string>, me: string, now: number): Face[] {
  return visits.map((v) => {
    const hour = hourOf(now, v.off);
    return { id: v.by.id, name: v.by.name, hour, awake: awake(hour), here: here.has(v.by.id) || v.by.id === me, me: v.by.id === me, at: v.at };
  });
}

/**
 * Who is likely to come next: of the people not here, someone whose day is under way now ("Ana is in her afternoon"),
 * else the one whose morning comes soonest ("Mei's morning starts in about 4 hours"). Null when there is nobody else.
 */
export interface Next { name: string; now: boolean; in: number; part: string }
export function nextOf(visits: readonly Visit[], here: ReadonlySet<string>, me: string, now: number): Next | null {
  const others = visits.filter((v) => v.by.id !== me && !here.has(v.by.id));
  if (others.length === 0) return null;
  const up = others.filter((v) => awake(hourOf(now, v.off)) && hourOf(now, v.off) < 21);
  const v = up[0]; // newest visit first: the one most likely to be back
  if (v) {
    return { name: v.by.name, now: true, in: 0, part: partOfDay(hourOf(now, v.off)) };
  }
  let best: Visit | null = null;
  let wait = Infinity;
  for (const v of others) {
    const w = untilMorning(now, v.off);
    if (w < wait) { wait = w; best = v; }
  }
  return best ? { name: best.by.name, now: false, in: wait, part: "morning" } : null;
}

/** "about 4 hours", "about an hour", "a few minutes". */
export function aboutText(ms: number): string {
  const h = Math.round(ms / HOUR);
  if (ms < 45 * MINUTE) return "a few minutes";
  if (h <= 1) return "about an hour";
  if (h < 24) return `about ${h} hours`;
  const d = Math.round(ms / DAY);
  return d <= 1 ? "about a day" : `about ${d} days`;
}

const possessive = (name: string): string => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** The line beside the arc: who is likely next, and what your note will do. `company`: someone else has been here, or is. */
export function nextText(n: Next | null, noted: boolean, company = false): string {
  if (!n) return noted ? "Your note waits for whoever comes next." : company ? "Everyone who has been here is here now." : "Nobody else has been here yet.";
  const who = n.now ? `It's ${possessive(n.name)} ${n.part} now.` : `${possessive(n.name)} morning starts in ${aboutText(n.in)}.`;
  return noted ? `${who} Your note will be waiting.` : who;
}

/** The words a face says when it is pointed at: "Ana · 9:40 pm, evening · here now" or "… · here 3 hours ago". */
export function faceText(f: Face, off: number | undefined, now: number): string {
  const time = off === undefined ? "" : clockAt(now, off);
  const when = f.me ? "you" : f.here ? "here now" : `here ${agoText(now - f.at)}`;
  return `${f.name} · ${time ? `${time}, ` : ""}${partOfDay(f.hour)} · ${when}`;
}

// ---------------------------------------------------------------- words

/** "just now", "12 minutes ago", "3 hours ago", "yesterday", "4 days ago". */
export function agoText(ms: number): string {
  if (ms < 2 * MINUTE) return "just now";
  if (ms < HOUR) return `${Math.round(ms / MINUTE)} minutes ago`;
  if (ms < 1.5 * HOUR) return "an hour ago";
  if (ms < DAY) return `${Math.round(ms / HOUR)} hours ago`;
  if (ms < 2 * DAY) return "yesterday";
  return `${Math.round(ms / DAY)} days ago`;
}

/** When a part ends, in this person's own time: "today at 6 pm", "tomorrow at 9 am", "Friday at 6 pm". */
export function whenText(at: number, now: number, locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: d.getMinutes() === 0 ? undefined : "2-digit" });
  const day = (t: number) => { const x = new Date(t); return x.getFullYear() * 400 + x.getMonth() * 32 + x.getDate(); };
  if (day(at) === day(now)) return `today at ${time}`;
  if (day(at) === day(now + DAY)) return `tomorrow at ${time}`;
  if (at - now < 6 * DAY) return `${d.toLocaleDateString(locale, { weekday: "long" })} at ${time}`;
  return `${d.toLocaleDateString(locale, { month: "short", day: "numeric" })} at ${time}`;
}

/** When something already happened: "today at 6 pm", "yesterday at 9 am", "on Friday at 6 pm", "on Dec 20 at 6 pm". */
export function pastText(at: number, now: number, locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: "numeric", minute: d.getMinutes() === 0 ? undefined : "2-digit" });
  const day = (t: number) => { const x = new Date(t); return x.getFullYear() * 400 + x.getMonth() * 32 + x.getDate(); };
  if (day(at) === day(now)) return `today at ${time}`;
  if (day(at) === day(now - DAY)) return `yesterday at ${time}`;
  if (now - at < 6 * DAY) return `on ${d.toLocaleDateString(locale, { weekday: "long" })} at ${time}`;
  return `on ${d.toLocaleDateString(locale, { month: "short", day: "numeric" })} at ${time}`;
}

/** The strip's first line: "Vote · until Friday at 6 pm", or "Wrapped up on Friday at 6 pm" once it is over. */
export function headText(plan: Plan, now: number, locale?: string): string {
  const { part, done } = partAt(plan, now);
  if (done) return `Wrapped up ${pastText(part.ends, now, locale)}`;
  return `${PART_NAME[part.k]} · until ${whenText(part.ends, now, locale)}`;
}

/** What the session hears when a part opens while it is open: "Voting is open, until Friday at 6 pm." */
export function openText(plan: Plan, now: number, locale?: string): string {
  const { part, done } = partAt(plan, now);
  if (done) return "This session has wrapped up.";
  return `${PART_OPEN[part.k]}, until ${whenText(part.ends, now, locale)}.`;
}

/**
 * The line for someone coming back: who came by and which parts opened since they were last here, or null when
 * nothing happened. "Since you were here yesterday, Ana and Ravi came by and voting opened."
 */
export function backText(plan: Plan, visits: readonly Visit[], me: string, since: number, now: number): string | null {
  const came = visits.filter((v) => v.by.id !== me && v.at > since).map((v) => v.by.name);
  const opened: string[] = [];
  let from = plan.starts;
  for (const p of plan.parts) {
    if (from > since && from <= now) opened.push(PART_OPENED[p.k]);
    from = p.ends;
  }
  const ended = from > since && from <= now;
  const parts: string[] = [];
  if (came.length > 0) parts.push(`${names(came)} came by`);
  if (ended) parts.push("it wrapped up");
  else if (opened.length > 0) parts.push(opened[opened.length - 1] ?? "");
  if (parts.length === 0) return null;
  const line = parts.length === 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Since you were here ${agoText(now - since)}, ${line}.`;
}

function names(people: readonly string[]): string {
  if (people.length <= 1) return people[0] ?? "";
  if (people.length === 2) return `${people[0]} and ${people[1]}`;
  return `${people[0]}, ${people[1]} and ${people.length - 2} ${people.length - 2 === 1 ? "other" : "others"}`;
}

/** Notes other people left, newest first, at most `max`: the ones written since the plan began. */
export function notesFor(visits: readonly Visit[], me: string, plan: Plan, max = 2): { id: string; name: string; text: string; at: number }[] {
  return visits
    .flatMap((v) => (v.by.id !== me && v.note && v.note.at >= plan.starts ? [{ id: v.by.id, name: v.by.name, text: v.note.text, at: v.note.at }] : []))
    .sort((a, b) => b.at - a.at)
    .slice(0, max);
}

// ---------------------------------------------------------------- the votes, held by the plan

/**
 * How a plan holds the session's votes at `now`. Before the Vote part nobody votes yet (`hold` says when voting opens);
 * through the Vote part the counts stay hidden, so early votes do not sway later ones, and they show together when
 * wrapping up starts. Null when the plan holds nothing (no plan, wrapping up, or done).
 */
export interface VoteGate { hold?: string; veil: boolean }
export function voteGate(plan: Plan | null, now: number, locale?: string): VoteGate | null {
  if (!plan) return null;
  const { index, done } = partAt(plan, now);
  const vote = PARTS.indexOf("vote");
  if (done || index > vote) return null;
  if (index === vote) return { veil: true };
  const opens = plan.parts[vote - 1]?.ends ?? plan.starts;
  return { hold: `Voting opens ${whenText(opens, now, locale)}.`, veil: true };
}
/** Whether two gates say the same, so the session is not drawn again each minute for nothing. */
export const sameGate = (a: VoteGate | null, b: VoteGate | null): boolean => (a === null ? b === null : b !== null && a.veil === b.veil && a.hold === b.hold);

// ---------------------------------------------------------------- the plan on the list of sessions

/** Where this device keeps the plans of sessions run over days, for their line on the list of sessions. */
export const PLANS_KEY = "mini.creative.overDays.plans";
/** How many it keeps: the ones seen most recently. */
export const PLANS_KEPT = 80;
type KeptPlans = Record<string, [starts: number, ...ends: number[]]>;

function readPlans(): KeptPlans {
  try {
    const raw = onDevice.getItem(PLANS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as KeptPlans) : {};
  } catch { return {}; /* storage is off or the value is not ours */ }
}

/** Keeps a session's plan (or forgets it, for null), so the list of sessions can say what comes next without opening it. */
export function rememberPlan(session: string, plan: Plan | null): void {
  const kept = readPlans();
  if (!plan) {
    if (!(session in kept)) return;
    delete kept[session];
  } else {
    const row: [number, ...number[]] = [plan.starts, ...plan.parts.map((p) => p.ends)];
    const was = kept[session];
    if (Array.isArray(was) && was.length === row.length && was.every((x, i) => x === row[i])) return;
    delete kept[session]; // in again at the end: the newest last
    kept[session] = row;
    const ids = Object.keys(kept);
    for (const id of ids.slice(0, Math.max(0, ids.length - PLANS_KEPT))) delete kept[id];
  }
  try { onDevice.setItem(PLANS_KEY, JSON.stringify(kept)); } catch { /* no storage: the list says nothing */ }
}

/** The plan this device last saw for a session, rebuilt as far as the list needs it; null when there is none. */
export function rememberedPlan(session: string): Pick<Plan, "starts" | "parts"> | null {
  const row = readPlans()[session];
  if (!Array.isArray(row) || row.length !== PARTS.length + 1 || !row.every((x) => typeof x === "number" && Number.isFinite(x))) return null;
  const [starts, ...ends] = row;
  return { starts, parts: PARTS.map((k, i) => ({ k, ends: ends[i] ?? starts })) };
}

const NEXT_OPENS: Record<PartKind, string> = { add: "Adding cards opens", sort: "Sorting opens", vote: "Voting opens", wrap: "Wrapping up starts" };

/**
 * What comes next for a session on the list: "Voting opens Friday at 6 pm", "Ends Saturday at 9 am" in the last part,
 * "Wrapped up" once it is over. `now` marks the part that is on, so the line can say "Voting is open" too.
 */
export function upcomingText(plan: Pick<Plan, "starts" | "parts">, now: number, locale?: string): { now: string; next: string } {
  const at = partAt({ t: "plan", by: { id: "", name: "" }, at: plan.starts, ...plan }, now);
  if (at.done) return { now: "Wrapped up", next: "" };
  const following = plan.parts[at.index + 1];
  const next = following ? `${NEXT_OPENS[following.k]} ${whenText(at.part.ends, now, locale)}` : `Ends ${whenText(at.part.ends, now, locale)}`;
  return { now: PART_NAME[at.part.k], next };
}
