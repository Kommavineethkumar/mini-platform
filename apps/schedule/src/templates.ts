// Event templates: an event a person makes often, kept to start a new one from. A template holds the event itself without its day, so
// whatever an event can carry (a label, a place, a reminder added by a newer version) is kept and comes back, also where this code has
// no name for it. The person's own, on this device: nobody else reads them. Pure; templateStore.ts keeps them, TemplatesDialog.tsx and
// TemplateLine.tsx draw them, templateAsk.ts is what the Agent hears.
import { draftOf, eventOf, onDate, type Draft, type Visibility } from "./form";
import { DAY_MINUTES, LIMITS, MINUTE, REPEAT_LABEL, REPEAT_UNIT, addDays, atMinute, eventProblem, isWeekend, minuteOfDay, startOfDay, type EventKind, type Person, type ScheduleEvent } from "./model";
import { daysIn, everySaid, weekdayOf } from "./onDays";
import { AGENDA_MAX, PASTE_MAX, POINT_MAX, cut, oneLine } from "./talk";
import { daysOf, isWholeDays } from "./wholeDays";
import { shortLength } from "./lengths";
import { typedDraft, type Typed } from "./typeEvent";

export const TEMPLATES_KEY = "schedule.templates.v1";
export const TEMPLATES_MAX = 60;
export const NAME_MAX = 60;
/** The most points one template holds: what one press adds to a meeting. */
export const POINTS_MAX = Math.min(PASTE_MAX, AGENDA_MAX);

/** The event without its day: every field but those of DATED. */
export type TemplateFields = Omit<ScheduleEvent, "start" | "end" | "host" | "attendees"> & { attendees: Person[] };
export interface EventTemplate {
  id: string;
  name: string;
  /** How long the event is; for whole days, `days` says how many. */
  minutes: number;
  days?: number;
  /** The weekdays of a weekly event, as digits (onDays.ts), when it is on several or was given one. */
  on?: string;
  /** Kept from an Only me event: what is made from it is one too. */
  own?: true;
  fields: TemplateFields;
  /** What to talk about, a line each. */
  points: string[];
}

/** What belongs to one day, or to what one event was made for, and never to the next. */
const DATED = ["start", "end", "host", "until", "skipped", "about", "plan", "from"] as const;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const NOBODY: Person = { id: "me", name: "Me" };
/** A Monday, for a check that has no day of its own. */
const MONDAY = new Date(2024, 0, 1).getTime();

/** The lines of a template: one line each, none twice, as many as fit. */
export function pointLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const l of lines) { const t = cut(oneLine(l), POINT_MAX); if (t && !out.includes(t)) out.push(t); }
  return out.slice(0, POINTS_MAX);
}
export const nameOf = (text: string): string => cut(oneLine(text), NAME_MAX);

/** The event a template is on a day: at `start` (a time of day), or the whole day of it. */
export function eventAt(t: EventTemplate, start: number, host: Person): ScheduleEvent {
  const day = startOfDay(start);
  // Clock time, so an hour stays an hour on the day the clocks change.
  const span = t.days ? { start: day, end: addDays(day, t.days) } : { start, end: atMinute(day, minuteOfDay(start) + t.minutes) };
  return { ...t.fields, ...(span.end > span.start ? span : { start, end: start + t.minutes * MINUTE }), host, attendees: t.fields.attendees.filter((p) => p.id !== host.id) };
}

/** Why a template cannot be kept, in words for the person; null when it can. */
export function templateProblem(t: EventTemplate): string | null {
  if (!nameOf(t.name)) return "Give the template a name.";
  return eventProblem(eventAt(t, atMinute(MONDAY, 0), NOBODY));
}

// ------------------------------------------------------------------ what is stored

function readOne(x: unknown): EventTemplate | null {
  const r = rec(x), fields = rec(r?.fields);
  if (!r || !fields || typeof r.id !== "string" || !r.id || r.id.length > 80 || typeof r.name !== "string" || typeof r.minutes !== "number") return null;
  const { days, on, own, points, ...rest } = r;
  const t = {
    // A field of the template that this version has no name for stays on it, as those of the event do.
    ...rest, name: nameOf(r.name), fields: { ...fields, attendees: Array.isArray(fields.attendees) ? fields.attendees : [] },
    points: pointLines(Array.isArray(points) ? points.filter((p): p is string => typeof p === "string") : []),
    ...(typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= LIMITS.maxDays ? { days } : {}),
    ...(typeof on === "string" && /^[0-6]{1,7}$/.test(on) ? { on } : {}), ...(own === true ? { own: true as const } : {}),
  } as unknown as EventTemplate;
  return templateProblem(t) === null ? t : null;
}
/** What is stored, checked: an older or a broken Schedule may have written it. In the person's own order. */
export function readTemplates(x: unknown): EventTemplate[] {
  const r = rec(x), seen = new Set<string>();
  if (r?.v !== 1 || !Array.isArray(r.templates)) return [];
  return r.templates.flatMap((row) => { const t = readOne(row); if (!t || seen.has(t.id)) return []; seen.add(t.id); return [t]; }).slice(0, TEMPLATES_MAX);
}
export const NOT_READ = "Your templates could not be read. Nothing was changed, and what was kept is still there. An update of Schedule, or a backup, may bring them back.";
/** What to store in place of `stored`. One that cannot be read here stays after the rest; when none can, it throws, so none is lost. */
export function writeTemplates(list: readonly EventTemplate[], stored?: unknown): unknown {
  const r = rec(stored);
  if (stored !== undefined && stored !== null && (r?.v !== 1 || !Array.isArray(r.templates))) throw new Error(NOT_READ);
  const read = new Set<unknown>([...readTemplates(stored), ...list].map((t) => t.id)), rows: unknown[] = Array.isArray(r?.templates) ? r.templates : [];
  return { v: 1, templates: [...list, ...rows.filter((t) => !read.has(rec(t)?.id))] };
}

// ------------------------------------------------------------------ keeping and changing

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
/** A name that no other template has: "Stand-up", then "Stand-up 2". */
export function freeName(name: string, list: readonly EventTemplate[], but?: string): string {
  const taken = (n: string) => list.some((t) => t.id !== but && sameName(t.name, n)), base = nameOf(name) || "Event";
  if (!taken(base)) return base;
  for (let i = 2; ; i++) { const n = `${cut(base, NAME_MAX - 4)} ${i}`; if (!taken(n)) return n; }
}

const POINTS_HEAD = "To talk about:";
/** The points that `notesWith` put at the end of an event's notes, and the notes without them; null when there are none. */
function pointsIn(notes: string | undefined): { notes: string; points: string[] } | null {
  const lines = notes?.split("\n") ?? [], at = lines.lastIndexOf(POINTS_HEAD), points = lines.slice(at + 1);
  return at < 0 || points.length === 0 || !points.every((l) => l.startsWith("• ")) ? null : { notes: lines.slice(0, at).join("\n").trim(), points: points.map((l) => l.slice(2)) };
}

/** An event as a template. Whoever hosted it comes along as a guest, and the person themselves is on every event of theirs anyway. */
export function templateOf(e: ScheduleEvent, o: { id: string; me: Person; own: boolean; points?: readonly string[]; on?: string | undefined; name?: string }): EventTemplate {
  const fields: Record<string, unknown> = { ...e };
  for (const k of DATED) delete fields[k];
  const people = [...(e.host.id === o.me.id ? [] : [e.host]), ...e.attendees].filter((p, i, all) => p.id !== o.me.id && all.findIndex((q) => q.id === p.id) === i);
  const whole = isWholeDays(e), split = pointsIn(e.notes);
  if (split) { if (split.notes) fields.notes = split.notes; else delete fields.notes; }
  return {
    id: o.id, name: nameOf(o.name ?? e.title), minutes: whole ? DAY_MINUTES : Math.max(LIMITS.minMinutes, Math.round((e.end - e.start) / MINUTE)), ...(whole ? { days: daysOf(e) } : {}),
    ...(o.on && o.on.length > 1 ? { on: o.on } : {}), ...(o.own ? { own: true as const } : {}),
    fields: { ...fields, attendees: people } as TemplateFields, points: pointLines([...(o.points ?? []), ...(split?.points ?? [])]),
  };
}

const plain = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => { const r = rec(v); return r ? Object.fromEntries(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1))) : v; });
/** Whether two templates hold the same, whatever their ids and names. */
export const holdsSame = (a: EventTemplate, b: EventTemplate): boolean => plain({ ...a, id: "", name: "" }) === plain({ ...b, id: "", name: "" });

/** Keeps one, in front. One that says the same already is answered as `had`, and nothing is added. */
export function kept(list: readonly EventTemplate[], t: EventTemplate): { list: EventTemplate[]; made: EventTemplate } | { had: EventTemplate } | { full: true } {
  const had = list.find((x) => sameName(x.fields.title, t.fields.title) && holdsSame(x, t));
  if (had) return { had };
  if (list.length >= TEMPLATES_MAX) return { full: true };
  const made = { ...t, name: freeName(t.name, list) };
  return { list: [made, ...list], made };
}
export const changed = (list: readonly EventTemplate[], t: EventTemplate): EventTemplate[] => list.map((x) => (x.id === t.id ? { ...t, name: freeName(t.name, list, t.id) } : x));
/** With another name. The events it makes are called the same, unless their title was another one already. */
export const renamed = (t: EventTemplate, name: string): EventTemplate => ({ ...t, name: nameOf(name), ...(t.fields.title === t.name && nameOf(name) ? { fields: { ...t.fields, title: nameOf(name) } } : {}) });
/** With one of them at another place of the list, from 0. */
export function moved(list: readonly EventTemplate[], id: string, to: number): EventTemplate[] {
  const it = list.find((t) => t.id === id);
  if (!it) return [...list];
  const rest = list.filter((t) => t.id !== id), at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), it, ...rest.slice(at)];
}

/**
 * Takes one change back from the list as it is now: `before` and `after` are what the change made of it. What another window did
 * since stays: a template that is no longer as the change left it is not touched.
 */
export function takenBack(now: readonly EventTemplate[], before: readonly EventTemplate[], after: readonly EventTemplate[]): EventTemplate[] {
  const was = new Map(before.map((t) => [t.id, t])), left = new Map(after.map((t) => [t.id, t]));
  let out = now.flatMap((t) => {
    const l = left.get(t.id), w = was.get(t.id);
    if (!l || plain(l) !== plain(t)) return [t];
    return w ? [w] : [];
  });
  for (const [i, t] of before.entries()) if (!left.has(t.id) && !out.some((x) => x.id === t.id)) out = [...out.slice(0, i), t, ...out.slice(i)];
  const order = (l: readonly EventTemplate[]) => l.map((t) => t.id).join();
  // A move alone: the order of before, as long as nobody moved them again.
  if (before.length === after.length && order(before) !== order(after) && order(now) === order(after)) out = before.flatMap((t) => out.filter((x) => x.id === t.id));
  return out;
}

// ------------------------------------------------------------------ an event from one

/** The first day from `day` on that a template can start on: one of its weekdays, or a weekday for one that is on those. */
export function dayFor(t: EventTemplate, day: number): number {
  const on = t.fields.repeat === "weekly" && t.on ? daysIn(t.on) : null;
  for (let i = 0; i < 7; i++) {
    const d = addDays(day, i);
    if (on ? on.includes(weekdayOf(d)) : t.fields.repeat !== "weekdays" || !isWeekend(d)) return d;
  }
  return day;
}

/** The form filled in from a template, on the day and at the time of `base`. */
export function draftFrom(t: EventTemplate, base: Draft, me: Person, visibility: Visibility): Draft {
  const day = dayFor(t, new Date(`${base.date}T00:00`).getTime() || startOfDay(Date.now()));
  const [h = 9, m = 0] = (base.lastDay === undefined ? base.start : "09:00").split(":").map(Number);
  const d = draftOf(eventAt(t, atMinute(day, h * 60 + m), me), visibility);
  // Where the clocks skip the hour the form keeps the time that was asked for, and says so itself.
  return { ...d, on: t.fields.repeat === "weekly" ? t.on ?? "" : "", ...(t.days ? {} : { lastDay: undefined }) };
}

/** Every field that the form, or the day it is on, answers for. */
const FORMS = new Set<string>(["title", "kind", "attendees", "notes", "link", "repeat", "every", "count", "live", ...DATED]);
/** What an event holds that the form has no field for: a newer version put it there. Everything the form knows is the form's. */
export function beyondEvent(e: ScheduleEvent): Record<string, unknown> {
  const back = rec(eventOf(draftOf(e), e.host, e.attendees)) ?? {};
  return Object.fromEntries(Object.entries(e).filter(([k, v]) => !FORMS.has(k) && v !== undefined && !(k in back)));
}
export const beyondForm = (t: EventTemplate): Record<string, unknown> => beyondEvent(eventAt(t, atMinute(MONDAY, 9 * 60), NOBODY));
/** The event with those put on it, unless it could then not be saved. */
export function withBeyond(e: ScheduleEvent, t: EventTemplate): ScheduleEvent {
  const all = { ...beyondForm(t), ...e } as ScheduleEvent;
  return eventProblem(all) === null ? all : e;
}

/** The notes with the points in them, for an event that nobody else sees and so has no list of its own. As many as fit. */
export function notesWith(notes: string | undefined, points: readonly string[]): string | undefined {
  const lines = pointLines(points).filter((p) => !notes?.includes(p));
  let out = [notes?.trim(), lines.length ? POINTS_HEAD : ""].filter(Boolean).join("\n\n");
  let any = false;
  for (const l of lines) { const next = `${out}\n• ${l}`; if (next.length > LIMITS.notes) break; out = next; any = true; }
  return any ? out : notes;
}

/**
 * The form after a template is chosen: what it says takes the place of what the form opened with (or of the last template, `was`), and
 * whatever the person typed themselves stays. The title typed so far is what found it, so that goes.
 */
export function applied(now: Draft, was: Draft, t: EventTemplate, me: Person, visibility: Visibility): Draft {
  const filled = draftFrom(t, now, me, visibility), out: Record<string, unknown> = { ...now };
  for (const k of new Set([...Object.keys(filled), ...Object.keys(was)]) as Set<keyof Draft>) {
    if (k === "from") continue;
    const mine = k !== "title" && k !== "date" && k !== "start" && k !== "end" && k !== "lastDay" && (now[k] || undefined) !== (was[k] || undefined);
    if (!mine) out[k] = filled[k];
  }
  return out as unknown as Draft;
}

/** The form without the template again: what it filled in goes back to `before`, and what was changed since stays. */
export function cleared(now: Draft, filled: Draft, before: Draft): Draft {
  const out: Record<string, unknown> = { ...now };
  for (const k of new Set([...Object.keys(filled), ...Object.keys(before)]) as Set<keyof Draft>) if ((now[k] || undefined) === (filled[k] || undefined)) out[k] = before[k];
  return out as unknown as Draft;
}

/** The templates a name being typed may mean: those that begin with it, then those with a word that does. */
export function found(list: readonly EventTemplate[], typed: string): EventTemplate[] {
  const q = oneLine(typed).toLocaleLowerCase();
  if (q.length < 2) return [];
  const names = (t: EventTemplate) => [t.name, t.fields.title].map((n) => n.toLocaleLowerCase());
  const first = list.filter((t) => names(t).some((n) => n.startsWith(q)));
  return [...first, ...list.filter((t) => !first.includes(t) && names(t).some((n) => n.split(/[\s/-]+/).some((w) => w.startsWith(q))))];
}
/** The template a line begins with, by its whole name, and the words after it: "1:1 with Sam Tue 3pm". The longest name wins. */
export function leading(list: readonly EventTemplate[], line: string): { t: EventTemplate; rest: string } | null {
  const text = line.trimStart(), low = text.toLocaleLowerCase();
  const hits = list.filter((t) => { const n = t.name.toLocaleLowerCase(); return low.startsWith(n) && !/^[\p{L}\p{N}]/u.test(text.slice(n.length)); });
  const [t] = hits.sort((a, b) => b.name.length - a.name.length);
  return t ? { t, rest: text.slice(t.name.length).trim() } : null;
}

/** The form a template filled in, with what was typed after its name put over it. */
export function typedOver(d: Draft, t: Typed): Draft {
  const said = typedDraft(d, t), day = t.day !== null || t.repeat !== "none";
  return {
    ...said, title: t.title ? `${d.title} ${t.title}` : d.title,
    people: [d.people, ...t.people.filter((p) => !d.people.toLocaleLowerCase().includes(p.toLocaleLowerCase()))].filter(Boolean).join(", "),
    // Whole days stay so unless a time was typed.
    ...(d.lastDay !== undefined && t.start === null && t.last === undefined ? { start: d.start, end: d.end, ...(day ? onDate(d, said.date) : { date: d.date, lastDay: d.lastDay }) } : d.lastDay !== undefined && t.start !== null ? { lastDay: undefined } : {}),
    ...(t.repeat === "none" ? { repeat: d.repeat, on: day ? onDate(d, said.date).on ?? d.on : d.on, every: d.every, until: d.until } : {}),
  };
}

// ------------------------------------------------------------------ in words

export const lengthSaid = (t: EventTemplate): string => (t.days ? (t.days === 1 ? "All day" : `${t.days} days`) : shortLength(t.minutes * MINUTE));
export function repeatsSaid(t: EventTemplate): string | null {
  const { repeat = "none", every = 1 } = t.fields, unit = REPEAT_UNIT[repeat];
  if (repeat === "none") return null;
  return t.on && repeat === "weekly" ? everySaid(t.on, every) : unit && every > 1 ? `Every ${every} ${unit}s` : REPEAT_LABEL[repeat];
}
/** "30 min · Every week · Sam and 2 more". */
export function saidOf(t: EventTemplate): string {
  const [first, ...more] = t.fields.attendees;
  return [lengthSaid(t), repeatsSaid(t), first && `${first.name}${more.length === 1 ? ` and ${more[0]?.name}` : more.length ? ` and ${more.length} more` : ""}`].filter(Boolean).join(" · ");
}
export const pointsWord = (n: number): string => `${n} ${n === 1 ? "thing" : "things"} to talk about`;

// ------------------------------------------------------------------ to start with

const starter = (id: string, title: string, kind: EventKind, minutes: number, more: { repeat?: "weekly" | "weekdays"; points?: string[]; notes?: string }): EventTemplate => ({
  id: `starter:${id}`, name: title, minutes, points: more.points ?? [],
  fields: { title, kind, attendees: [], ...(more.repeat ? { repeat: more.repeat } : {}), ...(more.notes ? { notes: more.notes } : {}) },
});
/** Offered to someone who has kept none. Plain ones, that most people have a use for. */
export const STARTERS: readonly EventTemplate[] = [
  starter("one", "One to one", "meeting", 30, { repeat: "weekly", points: ["How things are going", "What would help", "What to do before next time"] }),
  starter("standup", "Stand-up", "meeting", 15, { repeat: "weekdays", points: ["What is done", "What is next", "What is in the way"] }),
  starter("focus", "Focus time", "build", 90, { notes: "Phone away, messages closed." }),
  starter("review", "Weekly review", "review", 30, { repeat: "weekly", notes: "What went well, what did not, and the three things that matter next week." }),
  starter("interview", "Interview", "meeting", 45, { points: ["Introductions", "Their experience", "Their questions", "What happens next"] }),
];
export const isStarter = (t: Pick<EventTemplate, "id">): boolean => t.id.startsWith("starter:");
/** The starters that the person has none of the same name as. */
export const startersLeft = (list: readonly EventTemplate[]): EventTemplate[] => STARTERS.filter((s) => !list.some((t) => sameName(t.name, s.name)));
/** What a new template's form starts with. */
export const blankTemplate = (id: string): EventTemplate => ({ id, name: "", minutes: 30, points: [], fields: { title: "", kind: "meeting", attendees: [] } });
