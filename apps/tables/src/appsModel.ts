// One view over the records of several apps the team made in Builder: which kinds of record are in it, and which of each kind's
// fields say how far it is, who has it and when it is due. Only that is kept, in a room of the team ("apps-views"). The records stay
// in their own apps and are read from there each time. What comes out of the room, and what an app says of itself, was written by
// somebody else: it is checked or cut here before anything draws it. Pure.
import type { AppField, AppFieldValue, AppRecord, AppRecordKind } from "@mini/sdk";
import { newKey, text } from "./made";
import { usual } from "./views/lanes";

export const VIEWS_ROOM = "apps-views";
/** More kinds than this make a list nobody reads, and a wait for each of them. */
export const MOST_KINDS = 12;
const LONG_NAME = 80, LONG_WORDS = 60, LONG_ID = 200;

export type Role = "status" | "who" | "date";
export const ROLES: readonly Role[] = ["status", "who", "date"];

/**
 * One kind of record in a view. A role that is not there was not chosen: the view finds the field itself, also in a later version of the
 * app. "" is a choice too: this kind has no such field. `appName` and `many` are for somebody whose Mini does not have the app.
 */
export interface FromApp { app: string; table: string; appName: string; many: string; status?: string; who?: string; date?: string }
export interface AppsView { name: string; by: { id: string; name: string }; at: number; from: FromApp[] }
export type ListedView = AppsView & { id: string };

export type KindField = AppField;
/** Records of one kind an app of the team shares: what `appsSource.ts` found out about them. */
export type MadeKind = AppRecordKind;
export type MadeRecord = AppRecord;

const ID = /^[0-9a-z]{4,20}$/, APP = /^[a-z0-9][\w.-]{0,199}$/i, FIELD = /^[A-Za-z]\w{0,39}$/;
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (v: unknown, max: number, min = 1): boolean => typeof v === "string" && v.trim().length >= min && v.length <= max;

export const viewKey = (id: string): string => `v:${id}`;
export const viewIdOf = (key: string): string => key.slice(2);
export const kindId = (k: Pick<MadeKind, "app" | "table">): string => `${k.app}/${k.table}`;
export const viewName = (v: string): string => text(v, LONG_NAME * 4).replace(/\s+/g, " ").trim().slice(0, LONG_NAME);

/** Why this is no view, or null when it is one. */
export function badView(key: string, v: unknown): string | null {
  const t = record(v), by = record(t?.by);
  if (!key.startsWith("v:") || !ID.test(viewIdOf(key))) return "an unknown entry";
  if (!t || !words(t.name, LONG_NAME)) return "a view needs a name";
  if (!by || !words(by.id, LONG_ID) || !words(by.name, LONG_ID, 0)) return "a view needs who made it";
  if (typeof t.at !== "number" || !Number.isFinite(t.at)) return "a view needs its time";
  if (!Array.isArray(t.from) || !t.from.length || t.from.length > MOST_KINDS) return "a view needs its records";
  const seen = new Set<string>();
  for (const raw of t.from) {
    const f = record(raw);
    if (!f || typeof f.app !== "string" || !APP.test(f.app) || typeof f.table !== "string" || !FIELD.test(f.table) || !words(f.appName, LONG_WORDS) || !words(f.many, LONG_WORDS)) return "records need their app";
    if (ROLES.some((r) => f[r] !== undefined && f[r] !== "" && (typeof f[r] !== "string" || !FIELD.test(f[r])))) return "a field needs its name";
    const id = `${f.app}/${f.table}`;
    if (seen.has(id)) return "the same records twice";
    seen.add(id);
  }
  return null;
}

/** A new view over these kinds. The roles stay open: the view finds the fields, and somebody can say otherwise. */
export const newView = (name: string, kinds: readonly FromApp[], by: AppsView["by"], now: number): ListedView => ({ id: newKey(), name: viewName(name) || "Our apps", by, at: now, from: kinds.slice(0, MOST_KINDS) });
export const fromKind = (k: MadeKind, was?: FromApp): FromApp => ({ ...was, app: k.app, table: k.table, appName: k.appName.slice(0, LONG_WORDS), many: k.many.slice(0, LONG_WORDS) });
/** A name for a view before the person gives it one: "Repairs and tools", from what is in it. */
export function suggestName(kinds: readonly Pick<MadeKind, "many">[]): string {
  const all = [...new Set(kinds.map((k) => k.many.trim().toLowerCase()).filter(Boolean))], [first = "", second] = all;
  return !first || all.length > 2 ? "Our apps" : upper(second ? `${first} and ${second}` : first);
}
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- which field is what
/** The words of a field's name: "takenBy" is "taken", "by". */
const parts = (f: KindField): string[] => `${f.name} ${f.words}`.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STATUS = new Set(["status", "state", "stage", "phase", "progress", "step"]), DONE_FIELD = new Set(["done", "finished", "complete", "completed", "closed", "resolved", "returned", "paid", "fixed", "sent", "approved", "ready", "solved", "delivered"]);
/** The same words Builder offers teammates' names for (sdk/js/src/teamNames.ts), the ones that say who does it before who only asked. */
const DOES = new Set(["owner", "assignee", "assigned", "responsible", "lead", "taken", "handler", "doer", "teammate"]), WHO = new Set(["who", "by", "reviewer", "approver", "host", "person", "reporter", "author"]);
const DUE = new Set(["due", "deadline", "until", "by", "ends", "end", "return", "needed"]);
const has = (set: ReadonlySet<string>) => (f: KindField): boolean => parts(f).some((w) => set.has(w));

const first = (fields: readonly KindField[], ...tests: ((f: KindField) => boolean)[]): string => { for (const t of tests) { const f = fields.find(t); if (f) return f.name; } return ""; };
/** The day something ended, "returned" or "paid on": with a day in it, it is over. */
const isEnd = (f: KindField): boolean => f.type === "date" && has(DONE_FIELD)(f);
/** The fields that can play a role, for the person to choose from. */
export function fieldsFor(role: Role, k: MadeKind): KindField[] {
  const fits: Record<Role, (f: KindField) => boolean> = { status: (f) => f.type === "choice" || f.type === "yesno" || isEnd(f), who: (f) => f.type === "text", date: (f) => f.type === "date" || f.type === "datetime" };
  return k.fields.filter((f) => f.name !== k.title && fits[role](f));
}
/** The field a kind most likely means by a role, "" when it has none. */
export function guess(role: Role, k: MadeKind): string {
  const some = fieldsFor(role, k);
  if (role === "status") return first(some, (f) => f.type === "choice" && has(STATUS)(f), (f) => f.type === "choice" && isScale(f.options), (f) => f.type === "yesno" && has(DONE_FIELD)(f), isEnd, (f) => f.type === "choice", (f) => has(STATUS)(f));
  if (role === "who") return first(some, has(DOES), has(WHO));
  return first(some.filter((f) => !isEnd(f)), has(DUE), () => true);
}
/** The record is called by a person's name, like a loan by who has it. */
const namesOne = (k: MadeKind): boolean => { const f = k.fields.find((x) => x.name === k.title); return f?.type === "text" && has(new Set([...DOES, ...WHO]))(f); };
/** Records that somebody does or has, or that move on: what a view is for. The notes kept beside them are not. */
export const isWork = (k: MadeKind): boolean => !!guess("status", k) || !!guess("who", k) || namesOne(k);
export type Roles = Readonly<Record<Role, KindField | undefined>>;
/** The fields that play the roles in this view. One the app does not have any more is found anew. */
export function rolesOf(from: FromApp, k: MadeKind): Roles {
  const of = (role: Role) => {
    const said = from[role], some = fieldsFor(role, k);
    if (said === "") return undefined;
    return some.find((f) => f.name === said) ?? some.find((f) => f.name === guess(role, k));
  };
  return { status: of("status"), who: of("who"), date: of("date") };
}

// ---------------------------------------------------------------- how far something is
const OVER = /^(done|finished|complete|completed|closed|resolved|returned|paid|fixed|sent|approved|solved|delivered|shipped|cancell?ed|declined|rejected|archived|won|lost|repaired|answered|received|dropped|won.?t (do|fix)|not needed|duplicate|yes)$/i;
/** Two or more choices that are steps of one way, the last of them an end. */
const isScale = (options?: readonly string[]): boolean => !!options && options.length >= 2 && options.some((o) => OVER.test(o.trim()));
const YES = (f: KindField): string => upper(f.words), NO = (f: KindField): string => `Not ${f.words}`;

export interface Status { /** As it reads. */ label: string; /** The same words in another app are the same step: this is what they are gathered by. */ key: string; done: boolean }
const plain = (v: unknown): string => (typeof v === "string" ? text(v, 400).replace(/\s+/g, " ").trim() : "");
export function statusOf(f: KindField | undefined, value: unknown): Status {
  const label = !f ? "" : f.type === "yesno" ? (value === true ? YES(f) : NO(f)) : isEnd(f) ? (plain(value) ? YES(f) : NO(f)) : plain(value);
  return { label, key: label.toLowerCase(), done: f?.type === "yesno" ? value === true && (has(DONE_FIELD)(f) || has(STATUS)(f)) : f && isEnd(f) ? !!plain(value) : OVER.test(label) };
}
/** What a person can set it to, with the value the app keeps for each. */
export function statusChoices(f: KindField | undefined, day = today(new Date())): { label: string; value: AppFieldValue }[] {
  if (!f) return [];
  if (isEnd(f)) return [...(f.required ? [] : [{ label: NO(f), value: "" }]), { label: YES(f), value: day }];
  return f.type === "yesno" ? [{ label: NO(f), value: false }, { label: YES(f), value: true }] : (f.options ?? []).map((o) => ({ label: o, value: o }));
}

// ---------------------------------------------------------------- rows
export interface Row {
  key: string; kind: MadeKind; roles: Roles; id: string; title: string;
  status: Status; who: string;
  /** "2026-12-28", also of a day with a time; "" when there is none. */
  day: string;
  /** "14:30" where the app keeps a time with it. */
  time: string;
  /** Somebody else added it, and this person may only change their own there. */
  locked?: true;
  /** What the app keeps in it, as this row shows it. A change says so, so that a teammate's newer value stays. */
  fields: MadeRecord["fields"];
}
const DAY = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/;
export const rowKeyOf = (k: Pick<MadeKind, "app" | "table">, id: string): string => `${kindId(k)}/${id}`;
export function toRow(k: MadeKind, roles: Roles, r: MadeRecord): Row {
  const v = r.fields, when = DAY.exec(roles.date ? plain(v[roles.date.name]) : "");
  return {
    key: rowKeyOf(k, r.id), kind: k, roles, id: r.id, title: plain(v[k.title]).slice(0, 200) || `${upper(k.one)} without a name`,
    status: statusOf(roles.status, roles.status ? v[roles.status.name] : undefined), who: roles.who ? plain(v[roles.who.name]).slice(0, 80) : namesOne(k) ? plain(v[k.title]).slice(0, 80) : "",
    day: when?.[1] ?? "", time: when?.[2] ?? "", ...(r.locked ? { locked: true } : {}), fields: v,
  };
}
/** The key the record is opened by in its own app (docs/design/builder-team-data.md). */
export const itemKey = (r: Pick<Row, "kind" | "id">): string => `record:${r.kind.table}:${r.id}`;

/** One name, however it is written. */
export const plainName = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();

export type By = "status" | "who" | "date" | "app";
export const isBy = (v: unknown): v is By => v === "status" || v === "who" || v === "date" || v === "app";
export interface Look { by: By; mine: boolean; /** Finished ones too. */ done: boolean; words: string }
export const LOOK: Look = { by: "status", mine: false, done: false, words: "" };

/** Every word of the search is somewhere in the row. */
const said = (r: Row, wanted: readonly string[]): boolean => {
  if (!wanted.length) return true;
  const all = `${r.title}\n${r.status.label}\n${r.who}\n${r.kind.appName}\n${r.kind.many}`.toLowerCase();
  return wanted.every((w) => all.includes(w));
};
export function shownRows(rows: readonly Row[], look: Look, me: string): Row[] {
  const wanted = look.words.trim().toLowerCase().split(/\s+/).filter(Boolean), mine = plainName(me);
  return rows.filter((r) => (look.done || !r.status.done) && (!look.mine || plainName(r.who) === mine) && said(r, wanted));
}

export interface Group { key: string; name: string; rows: Row[]; /** Late: said in the colour for it. */ late?: boolean }
/** The next day, counted in days of the calendar: a night with a clock change is a day like any other. */
export function dayAfter(day: string, n: number): string { const [y = 1970, m = 1, d = 1] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
export const today = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
/** Plain order: a language's own puts "~" before a digit. */
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The soonest first, then by name. */
const soonest = (a: Row, b: Row): number => order(a.day || "~", b.day || "~") || order(a.time || "~", b.time || "~") || a.title.localeCompare(b.title) || (a.key < b.key ? -1 : 1);
export const isLate = (r: Row, day: string): boolean => !!r.day && r.day < day && !r.status.done;

/** The rows in groups, none of them empty. */
export function groupsOf(rows: readonly Row[], by: By, day: string): Group[] {
  const sorted = [...rows].sort(soonest), put = new Map<string, Group>();
  const into = (key: string, name: string, r: Row, late = false) => { const g = put.get(key) ?? { key, name, rows: [], ...(late ? { late } : {}) }; put.set(key, g); g.rows.push(r); };
  if (by === "date") {
    const soon = dayAfter(day, 7);
    for (const r of sorted) {
      if (!r.day) into("none", "No date", r);
      else if (isLate(r, day)) into("late", "Late", r, true);
      else if (r.day < day) into("past", "Earlier", r);
      else if (r.day === day) into("today", "Today", r);
      else if (r.day < soon) into("week", "Next 7 days", r);
      else into("later", "Later", r);
    }
    return ["late", "today", "week", "later", "none", "past"].flatMap((k) => put.get(k) ?? []);
  }
  if (by === "app") {
    for (const r of sorted) into(kindId(r.kind), upper(r.kind.many), r);
    const twice = new Set([...put.values()].map((g) => g.name).filter((n, i, all) => all.indexOf(n) !== i));
    // Two apps may both keep "Requests".
    return [...put.values()].map((g) => (twice.has(g.name) ? { ...g, name: `${g.name}, ${g.rows[0]?.kind.appName}` } : g)).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (by === "who") {
    for (const r of sorted) into(plainName(r.who), r.who || "Nobody yet", r);
    return [...put.values()].sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : a.name.localeCompare(b.name)));
  }
  for (const r of sorted) into(r.status.key, r.status.label || "No status", r);
  // Each app's own order of its steps, joined: a step stands after the ones that come before it in the app that has it.
  const steps = usual(stepsOf(sorted)), at = (g: Group) => { const i = steps.indexOf(g.key); return i < 0 ? steps.length : i; };
  return [...put.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || Number(!!a.rows[0]?.status.done) - Number(!!b.rows[0]?.status.done) || at(a) - at(b));
}
/** The steps of every kind in one row of words, those of the kind with the most steps first. */
function stepsOf(rows: readonly Row[]): string[] {
  const kinds = new Map(rows.map((r) => [kindId(r.kind), r.roles.status])), lists = [...kinds.values()].map((f) => statusChoices(f).map((c) => c.label.trim().toLowerCase())).sort((a, b) => b.length - a.length);
  const out: string[] = [];
  // First steps stand together at the start.
  let firsts = 0;
  for (const list of lists) list.forEach((step, i) => {
    if (out.includes(step)) return;
    const before = list.slice(0, i).reverse().find((s) => out.includes(s));
    out.splice(before !== undefined ? out.indexOf(before) + 1 : i === 0 ? firsts++ : out.length, 0, step);
  });
  return out;
}

/** The names that can be put on a record: the team's, and those that stand on one already. */
export function namesFor(people: readonly string[], rows: readonly Row[]): string[] {
  const out = new Map<string, string>();
  for (const n of [...people, ...rows.map((r) => r.who)]) { const name = n.trim().replace(/\s+/g, " "); if (name && !out.has(plainName(name))) out.set(plainName(name), name); }
  return [...out.values()].sort((a, b) => a.localeCompare(b)).slice(0, 200);
}

/** A day as it reads in a row: "Today", "Tomorrow", "Fri 2 Jan". */
export function dayWords(day: string, now: string, locale?: string): string {
  if (day === now) return "Today";
  if (day === dayAfter(now, 1)) return "Tomorrow";
  if (day === dayAfter(now, -1)) return "Yesterday";
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number), at = new Date(Date.UTC(y, m - 1, d));
  return at.toLocaleDateString(locale, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", ...(day.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }) });
}
/** What a changed day is as the app keeps it: with the time it had, where it keeps one. */
export const dayValue = (f: KindField, day: string, time: string): string => (day && f.type === "datetime" ? `${day}T${time || "09:00"}` : day);
