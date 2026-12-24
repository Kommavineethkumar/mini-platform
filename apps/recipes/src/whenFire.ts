// "When this happens, do that" (docs/design/recipes-when.md), the rules a run started by an event follows: what the event may
// hold, how an input is filled from it, what the agent is told in its place, and which events on Schedule are due. Pure: the
// worker does the reading, the scheduling and the running (whenHost.ts, worker.ts).
//
// Everything in an event is somebody else's words. A step gets the real value, because it needs the real file; the agent's
// prompt gets `[path: see event_context]`, and the value itself only inside the quoted block (core.ts `eventContextBlock`).
import type { Creator, EventContext, Recipe, Routine, RunRecord } from "./core";
import { appInfo, describeSchedule, resolveInputs } from "./core";
import { DOWNLOAD_EVENT, type EventFacts, type EventFile, FILE_EVENT, FLOOD_MS, FLOOD_STARTS, MEETING_EVENT, type RunWhy, type When, filledBy, fits } from "./when";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const MINUTE = 60_000;

// ---------------------------------------------------------------- what an event may hold

export const MAX_FILES = 20;
const NAME_MAX = 1024;
const PATH_MAX = 4096;
/** A name or path exactly as it is on the disk (a step needs it exact), or nothing when it can't be one. */
const pathText = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max && !v.includes("\0") ? v : undefined);
const word = (v: unknown, max: number): string | undefined => {
  const t = typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max) : "";
  return t || undefined;
};

/** The files the host says arrived (`input.event` of a firing), or what is wrong with it. The first file is `name` and `path`. */
export function fileFacts(raw: unknown, now: number): EventFacts | string {
  if (!isObj(raw) || raw.type !== "file" || !Array.isArray(raw.files)) return "It was not told which file arrived, so nothing ran.";
  const files = raw.files.slice(0, MAX_FILES).flatMap((f): EventFile[] => {
    const name = isObj(f) ? pathText(f.name, NAME_MAX) : undefined, path = isObj(f) ? pathText(f.path, PATH_MAX) : undefined;
    if (!isObj(f) || name === undefined || path === undefined) return [];
    return [{ name, path, ...(typeof f.size === "number" && Number.isFinite(f.size) && f.size >= 0 ? { size: f.size } : {}) }];
  });
  const first = files[0];
  if (!first) return "It was not told which file arrived, so nothing ran.";
  const count = typeof raw.count === "number" && Number.isInteger(raw.count) && raw.count > files.length ? raw.count : files.length;
  const folder = raw.folder === "" ? "." : pathText(raw.folder, PATH_MAX); // "" is the workspace folder, which an input names "."
  return { type: "file", at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : now, name: first.name, path: first.path, ...(folder ? { folder } : {}), files, count };
}

const FIELD = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const PAYLOAD_MAX = 32_000;
/** What an app said happened (`recipes.trigger.event.v1`): its payload's own fields, kept to a size a run can carry. */
export function appFacts(event: string, payload: unknown, now: number): EventFacts {
  const given = isObj(payload) ? payload : {};
  if (event === DOWNLOAD_EVENT) {
    const name = pathText(given.name, NAME_MAX), kind = word(given.kind, 60), site = word(given.site, 253);
    return { type: "download", at: now, ...(name ? { name } : {}), ...(kind ? { kind } : {}), ...(site ? { site } : {}) };
  }
  const out: Record<string, unknown> = {};
  let room = PAYLOAD_MAX;
  for (const key of Object.keys(given).slice(0, 40)) {
    if (!FIELD.test(key) || key === "constructor" || key === "prototype") continue;
    const size = (JSON.stringify(given[key]) ?? "").length;
    if (size > room) continue;
    room -= size;
    out[key] = given[key];
  }
  return { ...out, type: "app", at: now };
}

/** An event as the agent is told of it, in the quoted block: the same names a prompt's `[path: see event_context]` points to. */
export function contextOf(event: string, facts: EventFacts, from: string): EventContext {
  const { type: _type, at: _at, ...payload } = facts;
  return { event, payload, from };
}
export const fileContext = (facts: EventFacts): EventContext => contextOf(FILE_EVENT, facts, "mini");

/** The same event for one of its files alone: a routine that works on "the file that arrived" runs once for each. */
export const oneFile = (facts: EventFacts, file: EventFile): EventFacts => ({ ...facts, name: file.name, path: file.path, files: [file], count: 1 });

/** Does this routine wait for what an app just said? */
export const startsOn = (w: When, event: string, facts: EventFacts): boolean =>
  w.on === "app" ? w.event === event : w.on === "download" ? event === DOWNLOAD_EVENT && fits(w.match, facts.name ?? "") : false;

/** The event name a routine waits for an app to say, if it does. */
export const eventNameOf = (w: When): string | undefined => (w.on === "app" ? w.event : w.on === "download" ? DOWNLOAD_EVENT : undefined);

// ---------------------------------------------------------------- inputs filled from the event

const FROM_EVENT = /\{\{\s*event\.([a-zA-Z][a-zA-Z0-9_.]*)\s*\}\}/g;
const readsEvent = (v: string): boolean => v.search(FROM_EVENT) >= 0;

/** One field of an event, as text. Only the event's own fields: never one that every object has. */
function fieldText(facts: EventFacts, path: string): string {
  let cur: unknown = facts;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object" || !Object.hasOwn(cur, part)) return "";
    cur = (cur as Record<string, unknown>)[part];
  }
  if (cur === undefined || cur === null) return "";
  if (typeof cur === "string") return cur;
  if (Array.isArray(cur) && cur.every((x) => typeof x === "string")) return cur.join(", ");
  return typeof cur === "number" || typeof cur === "boolean" ? String(cur) : JSON.stringify(cur);
}

/** Does any input take its value from what happened? */
export const usesEvent = (inputs: Readonly<Record<string, string>> | undefined): boolean => Object.values(inputs ?? {}).some((v) => typeof v === "string" && readsEvent(v));

/** Does any input take one file's own name, path or size, so that several files need a run each? */
export const usesOneFile = (inputs: Readonly<Record<string, string>> | undefined): boolean =>
  Object.values(inputs ?? {}).some((v) => typeof v === "string" && [...v.matchAll(FROM_EVENT)].some((m) => m[1] === "path" || m[1] === "name"));

/** One line for the runs of files that arrived together: how many went well, and how many were not reached. */
export function filesRan(runs: readonly Pick<RunRecord, "status">[], total: number): Pick<RunRecord, "status" | "summary"> {
  const good = runs.filter((r) => r.status === "ok").length, left = total - runs.length;
  const summary = `${good === total ? `Done for all ${total} files` : `Done for ${good} of ${total} files`}${left > 0 ? `; ${left} ${left === 1 ? "was" : "were"} not reached` : ""}.`;
  return { status: good === total ? "ok" : good ? "partial" : runs.some((r) => r.status === "error") ? "error" : "partial", summary };
}

/** What the agent reads in place of a value from the event. */
export const seeEvent = (field: string): string => `[${field}: see event_context]`;

/** The routine's inputs with the event's own values in place, checked as any run's are (`resolveInputs`). */
export function eventValues(recipe: Recipe, inputs: Readonly<Record<string, string>>, facts: EventFacts): { values: Record<string, string>; prompt: Record<string, string> } {
  const real: Record<string, string> = {};
  const said: Record<string, string> = {};
  for (const [name, v] of Object.entries(inputs)) {
    real[name] = typeof v === "string" ? v.replace(FROM_EVENT, (_, field: string) => fieldText(facts, field)) : v;
    // An event without that field leaves the input as if it had not been given: its default is the recipe's own words.
    if (typeof v === "string" && readsEvent(v) && real[name]?.trim()) said[name] = v.replace(FROM_EVENT, (_, field: string) => seeEvent(field));
  }
  const values = resolveInputs(recipe, real);
  return { values, prompt: { ...values, ...said } };
}

/** A prompt or a label with every `{{event.…}}` pointed at the quoted block. `own`: the recipe has an input called "event". */
export function hideEvent(template: string, own = false): string {
  const t = template.replace(FROM_EVENT, (_, field: string) => seeEvent(field));
  return own ? t : t.replace(/\{\{\s*event\s*\}\}/g, seeEvent("event"));
}

/** The inputs to keep with a routine: the ones the event fills stay as they are, the rest are checked now. */
export function keepInputs(recipe: Recipe, given: Readonly<Record<string, string>>): Record<string, string> {
  const filled = Object.fromEntries(Object.entries(given).filter(([name, v]) => filledBy(v) && recipe.inputs.some((i) => i.name === name)));
  return { ...resolveInputs({ ...recipe, inputs: recipe.inputs.filter((i) => !(i.name in filled)) }, given), ...filled };
}

// ---------------------------------------------------------------- why a run started

export const onSchedule = (r: Pick<Routine, "schedule">, afterFocus = false): RunWhy =>
  ({ kind: "schedule", text: `On schedule: ${r.schedule.kind === "cron" ? "its own times" : describeSchedule(r.schedule)}${afterFocus ? ", after Focus" : ""}` });

/** A run somebody asked for: the person, the agent, or another app. */
export const askedBy = (by: Creator): RunWhy =>
  by === "you" ? { kind: "you", text: "You pressed Run now" } : by === "agent" ? { kind: "agent", text: "The agent asked for it" } : { kind: "app", text: `${appInfo(by.slice(4)).name} asked for it` };

// ---------------------------------------------------------------- too many starts

/** The starts that still count, or null when one more is one too many: it may be starting itself. */
export function countStart(starts: unknown, now: number): number[] | null {
  const recent = (Array.isArray(starts) ? starts : []).filter((t): t is number => typeof t === "number" && t > now - FLOOD_MS && t <= now + MINUTE);
  return recent.length >= FLOOD_STARTS ? null : [...recent, now];
}

// ---------------------------------------------------------------- an event on Schedule is about to start

export interface Meeting { key: string; title: string; start: number; startText: string; endText?: string; people?: string[]; link?: string }

/** `YYYY-MM-DDTHH:mm` on this device's clock (as Schedule writes its times), in ms. */
function localTime(v: unknown): number | undefined {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v) : null;
  if (!m) return undefined;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime();
  return Number.isFinite(at) ? at : undefined;
}
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** The days to ask Schedule for: enough for a routine that starts up to a day before, and for a night asleep. */
export function askSchedule(now: number): { from: string; to: string; limit: number } {
  const to = new Date(now);
  to.setDate(to.getDate() + 2);
  return { from: dayOf(now), to: dayOf(to.getTime()), limit: 100 };
}

/**
 * The events in Schedule's answer, soonest first. One Schedule says is not the person's is left out; one only they can see
 * keeps the title Schedule gives it ("A private event"). Null when Schedule could not read them: that is not "no events".
 */
export function meetingsIn(answer: unknown): Meeting[] | null {
  if (!isObj(answer) || !Array.isArray(answer.events) || answer.problem) return null;
  return answer.events.flatMap((e: unknown): Meeting[] => {
    const start = isObj(e) ? localTime(e.start) : undefined;
    if (!isObj(e) || start === undefined || e.yours === false) return [];
    const people = Array.isArray(e.people) ? e.people.flatMap((p) => word(p, 100) ?? []).slice(0, 50) : [];
    const endText = word(e.end, 20), link = word(e.link, 2000);
    return [{
      key: `${word(e.id, 200) ?? `busy ${endText ?? ""}`}|${start}`, title: word(e.title, 200) ?? "An event", start, startText: String(e.start),
      ...(endText ? { endText } : {}), ...(people.length ? { people } : {}), ...(link && /^https?:\/\//i.test(link) ? { link } : {}),
    }];
  }).sort((a, b) => a.start - b.start);
}

/** "24 December 2026, 10:00 to 10:45", for a line a person reads. */
export function timeWords(startText: string, endText?: string): string {
  const say = (text: string | undefined) => {
    const at = localTime(text);
    return at === undefined ? undefined : { day: new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }), clock: String(text).slice(11) };
  };
  const from = say(startText), to = say(endText);
  if (!from) return startText;
  return `${from.day}, ${from.clock}${to ? ` to ${to.day === from.day ? "" : `${to.day}, `}${to.clock}` : ""}`;
}

export function meetingContext(m: Meeting, now: number): { facts: EventFacts; context: EventContext } {
  const facts: EventFacts = { type: "meeting", at: now, title: m.title, start: m.startText, time: timeWords(m.startText, m.endText), ...(m.endText ? { end: m.endText } : {}), ...(m.people ? { people: m.people } : {}), ...(m.link ? { link: m.link } : {}) };
  return { facts, context: contextOf(MEETING_EVENT, facts, "app:dev.mini.schedule") };
}

/** The minute it starts is still "about to start": a wake comes a moment after it. */
const GRACE = 2 * MINUTE;
type MeetingWhen = Extract<When, { on: "meeting" }>;
const turnOf = (w: MeetingWhen, m: Meeting): number => m.start - w.before * MINUTE;

/** The events whose turn has come and that have neither begun nor started this routine before. */
export const dueMeetings = (w: MeetingWhen, all: readonly Meeting[], told: Readonly<Record<string, number>>, now: number): Meeting[] =>
  all.filter((m) => fits(w.match, m.title) && !(m.key in told) && turnOf(w, m) <= now + 1000 && now < m.start + GRACE);

/** The most minutes the host keeps for one entry (schedule.rs `parse_spec`). */
const MAX_SLOTS = 32;
/**
 * The minutes to be woken at. An event whose turn passed before anyone knew of it (made late, or Mini was busy) and that has
 * not begun gets the next minute; `held` are minutes the host was already asked for, so one coming up now is left to it.
 */
export function meetingSlots(w: MeetingWhen, all: readonly Meeting[], told: Readonly<Record<string, number>>, now: number, held: readonly number[] = []): number[] {
  const next = Math.floor(now / MINUTE) * MINUTE + MINUTE;
  const slots = new Set<number>();
  for (const m of all) {
    if (!fits(w.match, m.title) || m.key in told) continue;
    const turn = turnOf(w, m);
    if (turn > now) slots.add(turn);
    else if (next <= m.start && !(held.includes(turn) && now - turn < MINUTE)) slots.add(next);
  }
  return [...slots].sort((a, b) => a - b).slice(0, MAX_SLOTS);
}

/** With no event coming, a minute long past: the host then only looks again each hour (`calendarRefresh`), and "Run now" still works. */
export const NO_SLOT = MINUTE;
/** What to ask the host for these minutes: a cron line for the first (an older host reads only that) and the exact list. */
export function slotArgs(slots: readonly number[]): Record<string, unknown> {
  const list = slots.length ? slots : [NO_SLOT];
  const d = new Date(list[0] as number);
  return { cron: `${d.getUTCMinutes()} ${d.getUTCHours()} ${d.getUTCDate()} ${d.getUTCMonth() + 1} *`, calendarSlots: list, tzOffsetMinutes: 0, catchUp: true };
}

/** What a routine has been started for, without the ones long over. */
export const stillTold = (told: unknown, now: number): Record<string, number> =>
  Object.fromEntries(Object.entries(isObj(told) ? told : {}).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > now - 2 * 24 * 60 * MINUTE));
