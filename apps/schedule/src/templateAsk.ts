// Event templates for the Agent: the list of them (schedule.templates.list.v1, answered in the worker), and an event made from one
// (`template` of schedule.event.create.v1, askedEvent.ts). They are the person's own, so another app hears of none. One kept from an
// Only me event is as private as that event was: an assistant hears of it only where the person lets it read those.
import { mayReadPrivate } from "./agentEvents";
import { isAssistant, type Asker } from "./about";
import { LIMITS, eventProblem, type Person, type ScheduleEvent } from "./model";
import { daysIn, longDay } from "./onDays";
import { beyondForm, dayFor, notesWith, readTemplates, type EventTemplate } from "./templates";
import { perWeekday } from "./weekdays";

export const TEMPLATES_ACTION = "schedule.templates.list.v1";
export interface TemplateSaid {
  id: string; name: string; title: string; kind: string; minutes?: number; days?: number;
  repeat?: string; every?: number; on?: string[]; people?: string[]; notes?: string; link?: string; talkAbout?: string[]; onlyMe?: true;
}
export interface TemplatesAnswer { templates: TemplateSaid[]; /** How many Only me ones were left out. */ hidden?: number; /** Only me ones are among them, which keeps the chat out of shared lists. */ private?: true; text: string }

export const APPS_NOT = "Templates are the person's own. Only the person, and an assistant at work for them, can use them.";
export const mayAskTemplates = (actor: Asker | undefined, task?: string): boolean => actor?.kind === "user" || isAssistant(actor, task);

const said = (t: EventTemplate): TemplateSaid => {
  const { title, kind, repeat, every, attendees, notes, link } = t.fields;
  return {
    id: t.id, name: t.name, title, kind, ...(t.days ? { days: t.days } : { minutes: t.minutes }),
    ...(repeat && repeat !== "none" ? { repeat, ...(every && every > 1 ? { every } : {}), ...(t.on ? { on: daysIn(t.on).map(longDay) } : {}) } : {}),
    ...(attendees.length ? { people: attendees.map((p) => p.name) } : {}), ...(notes ? { notes } : {}), ...(link ? { link } : {}),
    ...(t.points.length ? { talkAbout: t.points } : {}), ...(t.own ? { onlyMe: true as const } : {}),
  };
};

/** What the person's templates are, for whoever asks. `stored`: the value at TEMPLATES_KEY. */
export function listTemplates(stored: unknown, reads: boolean): TemplatesAnswer {
  const all = readTemplates(stored), seen = all.filter((t) => reads || !t.own), hidden = all.length - seen.length;
  const text = [seen.length ? `Event templates: ${seen.map((t) => t.name).join(", ")}.` : hidden ? "" : "No event templates are kept yet. An event's menu in Schedule has Keep as a template.",
    hidden ? `${hidden} Only me ${hidden === 1 ? "template is" : "templates are"} not shown. The person can allow that in Schedule's settings.` : ""].filter(Boolean).join(" ");
  return { templates: seen.map(said), ...(hidden ? { hidden } : {}), ...(seen.some((t) => t.own) ? { private: true as const } : {}), text };
}

/** An ask with the template it names, already found. A class, so that nothing from outside can pass for one. */
export class TemplateAsk {
  constructor(readonly input: Record<string, unknown>, readonly template: EventTemplate) {}
}

const rec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** The ask with its template found by id, or by name; the ask itself when it names none; or a sentence for why it cannot be. */
export async function withTemplate(input: unknown, ctx: { actor?: Asker | undefined; task?: string | undefined; settings?: unknown }, read: () => Promise<unknown>): Promise<unknown | { message: string }> {
  if (!rec(input) || input.template === undefined || input.template === null || input.template === "") return input;
  if (!mayAskTemplates(ctx.actor, ctx.task)) return { message: APPS_NOT };
  const asked = typeof input.template === "string" ? input.template.trim() : "", low = asked.toLocaleLowerCase();
  let all: EventTemplate[];
  try { all = readTemplates(await read()); } catch { return { message: "The templates could not be read just now. Try again." }; }
  const mine = mayReadPrivate(ctx, input) ? all : all.filter((t) => !t.own);
  const named = mine.filter((t) => t.name.toLocaleLowerCase() === low);
  const template = mine.find((t) => t.id === asked) ?? (named.length === 1 ? named[0] : undefined);
  return template ? new TemplateAsk(input, template) : { message: "There is no template of that name. List them with schedule.templates.list.v1." };
}

/** What the ask leaves out, from its template: the way eventFromAsk reads it. */
export function filledAsk({ input, template: t }: TemplateAsk): Record<string, unknown> {
  const given = (v: unknown) => v !== undefined && v !== null && v !== "", f = t.fields;
  const { template: _t, ...ask } = input;
  const length = given(ask.until) || given(ask.minutes) ? {} : t.days && !given(ask.time) ? { until: lastDay(ask.date, t.days) } : { minutes: t.days ? 60 : t.minutes };
  const notes = given(ask.notes) ? ask.notes : f.notes;
  return { ...ask, title: given(ask.title) ? ask.title : f.title, ...length, ...(given(ask.link) || !f.link ? {} : { link: f.link }), ...(given(notes) ? { notes } : {}) };
}
function lastDay(date: unknown, days: number): string | undefined {
  const m = typeof date === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days - 1), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The event that was read from such an ask, with the rest of its template: its kind, how it repeats, what there is to talk about (in the
 * notes: the event is an Only me one) and whatever a newer version keeps on events. Nobody is invited, as with every event made here.
 */
export function fromTemplate(value: ScheduleEvent, t: EventTemplate, me: Person): { value: ScheduleEvent; others?: ScheduleEvent[] } | { message: string } {
  const { repeat, every, count, kind } = t.fields, notes = notesWith(value.notes, t.points);
  if (dayFor(t, value.start) !== dayFor({ ...t, fields: { ...t.fields, repeat: "none" } }, value.start)) {
    return { message: t.on ? `That template is on ${daysIn(t.on).map(longDay).join(", ")}. Give one of those days.` : "That template is on weekdays. Give a day from Monday to Friday." };
  }
  const full: ScheduleEvent = {
    ...beyondForm(t), ...value, kind: value.about ? value.kind : kind, host: me, attendees: [], ...(notes && notes.length <= LIMITS.notes ? { notes } : {}),
    ...(repeat && repeat !== "none" ? { repeat, ...(every ? { every } : {}), ...(count ? { count } : {}) } : {}),
  };
  const problem = eventProblem(full);
  if (problem) return { message: problem };
  const [first = full, ...others] = perWeekday(full, t.on ?? "", 1);
  return { value: first, ...(others.length ? { others } : {}) };
}
