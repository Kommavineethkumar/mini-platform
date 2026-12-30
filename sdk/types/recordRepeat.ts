// Work that comes back, in an app made in Builder: a weekly clean, the rent, a yearly check (docs/design/builder-app-records.md, "Work
// that comes back"). A record says how often in one of its fields. When it is finished, the next one is made with the next date, and
// the finished one stays as what was done. Everything that can finish a record goes by these rules: the app's page and its worker.
//
// The next record's id follows from the one before it, so two people who finish the same record make one next record between them. How
// often it comes back moves on with it: only the newest of a row says so, and removing that one ends it. Pure.
import { doneOptions, saysDone, type StatusFieldFrom, statusFieldOf } from "./recordLinks";

/** What the field can say, in order. The first is what a new record gets. */
export const REPEAT_OPTIONS = ["Does not repeat", "Every day", "Every weekday", "Every week", "Every 2 weeks", "Every month", "Every 3 months", "Every year"] as const;

/** How the records of one table come back, worked out once from its declaration. Plain data: it goes into the page, the worker and the manifest. */
export interface RepeatPlan {
  /** The field that says how often. */
  field: string;
  /** The date that moves on, and the other end of its span, which keeps its distance. */
  date: string;
  span?: string;
  /** The field that says how far the work is, what it says when finished, and what the next record starts with. */
  status: string;
  done: (string | boolean)[];
  open: string | boolean;
  /** What the next record starts without, each as an empty one of its kind. */
  clear: Record<string, unknown>;
}

export interface RepeatField extends StatusFieldFrom {
  required?: boolean;
  unique?: boolean;
  works?: unknown;
  /** `file`: it holds several. */
  many?: true;
  /** Of the field that says how often: what the declaration names. */
  repeat?: { date?: string; clear: string[] };
  /** What the form for a new record begins with ("defaults"). */
  start?: string | number | boolean;
}

const plain = (name: string) => name.replace(/[_-]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
/** "completedOn", "doneAt", "finished": the day it was finished, which the next one does not have yet. */
const finishedOn = (name: string) => saysDone(plain(name).replace(/ (?:on|at|date|day|time|am|le|el|il|em|op|den|tarihi)$/, ""));
/** A date that begins something, and one that ends it, by its name, in the languages apps are made in. */
export const SPAN_START = /^(?:start|starts|starting|from|begin|begins|check in|arrive|arrives|arrival|leave|leaves|departure|von|beginn|anfang|début|debut|inicio|início|desde|inizio|van|begin|från|start|od|mulai|başlangıç|baslangic)(?![\p{L}\p{N}])/u;
export const SPAN_END = /^(?:end|ends|ending|until|till|to|finish|finishes|check out|return|returns|back|bis|ende|fin|hasta|fim|até|ate|fine|tot|einde|slut|do|selesai|bitiş|bitis)(?![\p{L}\p{N}])/u;
const isDate = (f: RepeatField) => (f.type === "date" || f.type === "datetime") && !f.works;
/** The choice a new record is given in the form, where that is one of its words: "last" is only known there. */
const startOf = (f: RepeatField) => (typeof f.start === "string" && f.options?.includes(f.start) ? f.start : undefined);
const emptyOf = (f: RepeatField): unknown =>
  f.type === "choice" ? (startOf(f) ?? f.options?.[0] ?? "") : f.type === "yesno" ? false : f.type === "list" || f.many ? [] : ["number", "date", "datetime", "link", "file"].includes(f.type) ? null : "";

/** The plan of a table whose field `f` says how often, or what is missing for one. `at` names the field in the sentence. */
export function repeatPlanOf(fields: readonly RepeatField[], f: RepeatField, at: string): RepeatPlan | string {
  const own = fields.filter((x) => x !== f && !x.works), dates = own.filter(isDate);
  const named = f.repeat?.date, date = named ? dates.find((x) => x.name === named) : dates.length === 1 ? dates[0] : undefined;
  if (!date) return named ? `${at} moves "${named}" on, which is not a date or datetime field of the table.` : `${at} must name the date that moves on: "repeat: due".`;
  const status = statusFieldOf(own);
  if (!status) return `${at} needs a way to say that one is finished: a choice "status" with an option "Done", or a yesno "done".`;
  const stuck = own.find((x) => x.unique && x.required);
  if (stuck) return `${at} cannot be in a table where "${stuck.name}" must be given and unique: the next one would have the same.`;
  const clear: Record<string, unknown> = {};
  for (const name of f.repeat?.clear ?? []) {
    const x = own.find((o) => o.name === name);
    if (!x) return `${at} empties "${name}", which is not a field that is kept in the table.`;
    if (x.required && x.type !== "choice" && x.type !== "yesno") return `${at} empties "${name}", which must be given. Take one of the two away.`;
    if (x.name !== date.name && x.name !== status.name) clear[name] = emptyOf(x);
  }
  const starts = dates.filter((x) => SPAN_START.test(plain(x.name))), ends = dates.filter((x) => SPAN_END.test(plain(x.name)));
  const pair = starts.length === 1 && ends.length === 1 && starts[0]?.type === ends[0]?.type ? [starts[0], ends[0]] : [];
  const span = pair.includes(date) ? pair.find((x) => x !== date) : undefined;
  for (const x of own) {
    if (x === date || x === span || x.name === status.name || x.name in clear) continue;
    // A file belongs to the time it was kept for, and only one record may have what is unique.
    if (x.type === "file" || x.unique || (isDate(x) && !x.required && finishedOn(x.name))) clear[x.name] = emptyOf(x);
  }
  const done: (string | boolean)[] = status.kind === "yesno" ? [true] : doneOptions(own.find((x) => x.name === status.name));
  const first = startOf(own.find((x) => x.name === status.name) ?? f);
  const open = status.kind === "yesno" ? false : first !== undefined && !done.includes(first) ? first : status.options.find((o) => !done.includes(o));
  if (open === undefined) return `${at} needs an option of "${status.name}" for one that is not finished yet.`;
  return { field: f.name, date: date.name, ...(span && !(span.name in clear) ? { span: span.name } : {}), status: status.name, done, open, clear };
}

/** A plan that came from outside, as far as it fits the fields of its table; null when it is no plan for it. */
export function readRepeatPlan(v: unknown, has: (name: string) => boolean): RepeatPlan | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const p = v as Partial<Record<keyof RepeatPlan, unknown>>;
  const name = (x: unknown): x is string => typeof x === "string" && has(x);
  const said = (x: unknown): x is string | boolean => typeof x === "boolean" || (typeof x === "string" && x.length <= 60);
  if (!name(p.field) || !name(p.date) || !name(p.status) || !Array.isArray(p.done) || !p.done.length || !p.done.every(said) || !said(p.open)) return null;
  const clear = typeof p.clear === "object" && p.clear !== null && !Array.isArray(p.clear) ? Object.fromEntries(Object.entries(p.clear).slice(0, 60)) : {};
  return { field: p.field, date: p.date, ...(name(p.span) ? { span: p.span } : {}), status: p.status, done: p.done, open: p.open, clear };
}

type Rec = Record<string, unknown> & { id: string };
export interface Rolled<R> {
  /** The record as it is to be kept. */
  to: R;
  /** The one that comes after it. */
  next?: R;
  /** It is not finished after all: the one that came after it, which nobody has touched, goes. */
  drop?: string;
  /** With `drop`: the record as it is to be kept where the next one has to stay (something points at it). */
  stays?: R;
}

/** The rules as one function that needs nothing around it: serialised into made apps with `toString()`. */
export function repeatRules() {
  /** Every: days, or months. Weekdays are days that pass over Saturday and Sunday. */
  const EVERY: Record<string, { days?: number; months?: number; week?: true }> = {
    "Every day": { days: 1 }, "Every weekday": { days: 1, week: true }, "Every week": { days: 7 }, "Every 2 weeks": { days: 14 },
    "Every month": { months: 1 }, "Every 3 months": { months: 3 }, "Every year": { months: 12 },
  };
  const NEVER = "Does not repeat";
  /** Kept beside the date while a month was too short for it: the 31st comes back after 28 February. No field can be called this. */
  const DAY = "_repeatDay";
  /** What an import wrote on the record it brought in: the next one was made here (apps/builder/src/core/app/broughtIn.ts). */
  const IMPORT = "broughtIn";
  /** Pinned to the top (apps/builder/src/core/app/hand.ts): the one that is to be done is, not every time it was done. */
  const PIN = "~:pin";
  // "~:s.": what was done of its steps (recordSteps.ts), which the next one has still to do.
  const META = ["id", "createdAt", "updatedAt", "addedBy", "addedById", "mine", IMPORT, DAY, "~:old", "_auto", "~:joined"];
  const two = (n: number) => String(n).padStart(2, "0");
  const parts = (v: unknown) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2})?/.exec(typeof v === "string" ? v : "");
    return m && { at: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), time: m[4] ?? "" };
  };
  // Days are counted in UTC, where each has 24 hours.
  const said = (at: number, time: string) => { const d = new Date(at); return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}${time}`; };
  const DAYS = 86_400_000;
  const lastOf = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  /** The date after `date`, and after today: times that went by are not caught up on. `day`: what was kept of a day the month was too short for. */
  const nextDate = (rule: unknown, date: unknown, now: Date, day?: unknown): { date: string; day?: number } | null => {
    const by = Object.hasOwn(EVERY, String(rule)) ? EVERY[String(rule)] : undefined;
    if (!by) return null;
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const from = parts(date) ?? { at: today, time: "" }, after = Math.max(from.at, today);
    if (by.days) {
      let at = from.at + Math.max(1, Math.floor((after - from.at) / (by.days * DAYS)) + 1) * by.days * DAYS;
      while (by.week && [0, 6].includes(new Date(at).getUTCDay())) at += DAYS;
      return { date: said(at, from.time) };
    }
    const d = new Date(from.at), year = d.getUTCFullYear(), month = d.getUTCMonth();
    const want = typeof day === "number" && day > d.getUTCDate() && day <= 31 && d.getUTCDate() === lastOf(year, month) ? day : d.getUTCDate();
    for (let n = by.months ?? 1; ; n += by.months ?? 1) {
      const y = year + Math.floor((month + n) / 12), m = (month + n) % 12, on = Math.min(want, lastOf(y, m)), at = Date.UTC(y, m, on);
      if (at > after) return { date: said(at, from.time), ...(on < want ? { day: want } : {}) };
    }
  };

  /** The id of the record after this one. */
  const nextId = (id: string) => { const m = /^(.+)_r(\d{1,6})$/.exec(id); return m ? `${m[1]}_r${Number(m[2]) + 1}` : `${id}_r2`; };

  /** What comes after `done`. `names`: the fields its table has, so that what Mini keeps beside them stays behind. */
  const after = <R extends Rec>(plan: RepeatPlan, names: readonly string[], done: R, now: Date): R | null => {
    const to = nextDate(done[plan.field], done[plan.date], now, done[DAY]);
    if (!to) return null;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(done)) if (names.includes(k) || (!META.includes(k) && !k.startsWith("~:s."))) out[k] = done[k];
    for (const k of Object.keys(plan.clear)) if (names.includes(k)) out[k] = Array.isArray(plan.clear[k]) ? [] : plan.clear[k];
    out[plan.status] = plan.open;
    const was = parts(done[plan.date]), is = parts(to.date), other = plan.span ? parts(done[plan.span]) : null;
    out[plan.date] = to.date;
    if (plan.span && other && was && is) out[plan.span] = said(other.at + is.at - was.at, other.time);
    if (to.day) out[DAY] = to.day;
    return { ...out, id: nextId(done.id), createdAt: now.getTime(), updatedAt: now.getTime() } as unknown as R;
  };

  /**
   * What a change from `from` to `to` comes to. Finished: the next one too, unless it is there already. Not finished after all: the
   * next one goes again while it is as it was made, and `to` comes back as often as before.
   */
  const roll = <R extends Rec>(plan: RepeatPlan | undefined, names: readonly string[], from: R, to: R, there: (id: string) => R | undefined, now = new Date()): Rolled<R> => {
    if (!plan) return { to };
    const was = plan.done.includes(from[plan.status] as string), is = plan.done.includes(to[plan.status] as string);
    const often = Object.hasOwn(EVERY, String(to[plan.field]));
    if (is && often && (!was || from[plan.field] !== to[plan.field])) {
      const next = after(plan, names, to, now);
      if (!next) return { to };
      const { [PIN]: _pin, ...own } = to;
      return { to: { ...own, [plan.field]: NEVER } as R, ...(there(next.id) ? {} : { next }) };
    }
    if (!was || is) return { to };
    const next = there(nextId(from.id));
    if (!next) return { to };
    // How often went on to the next one. Where that one stays, this one does not come back beside it.
    const stays = often ? { ...to, [plan.field]: NEVER } : to;
    if (!Object.hasOwn(EVERY, String(next[plan.field]))) return { to: stays };
    const made = typeof next.createdAt === "number" ? after(plan, names, { ...from, [plan.field]: next[plan.field] }, new Date(next.createdAt)) : null;
    if (!made || !names.every((k) => JSON.stringify(made[k] ?? null) === JSON.stringify(next[k] ?? null))) return { to: stays };
    const again = PIN in next ? { ...to, [PIN]: next[PIN] } : to;
    return { to: often ? again : { ...again, [plan.field]: next[plan.field] }, drop: next.id, stays };
  };

  return { nextDate, nextId, after, roll };
}
export type RepeatRules = ReturnType<typeof repeatRules>;
