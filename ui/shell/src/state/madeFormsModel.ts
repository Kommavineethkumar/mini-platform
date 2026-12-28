// Request forms of the apps made in Builder (docs/design/request-forms.md, "Forms of an app made in Builder"): what one is, what an
// answer makes, and what is said of it afterwards. The same kind of form as the Board's (sdk/types/requestForm.ts), except that each
// question is a field of one of the app's tables and each answer a record there.
//
// A form carries what its table keeps, so that somebody without the app can fill it in. A teammate wrote it, so every part is looked at
// before it is used, and it can only ever name a table of the app whose room it is in. Pure: madeForms.ts reads and writes.
import type { CoreEntry } from "@mini/types/coreRoom";
import { LINK_APP_ID } from "@mini/types/itemLink";
import { oneLine } from "@mini/types/oneLine";
import { isRecordsKey, linksOf, recordKeyOf, recordOfKey, doneIn, statusFieldOf, whoFieldOf, type RecordAt, type StatusField } from "@mini/types/recordLinks";
import {
  ABOUT_MAX, LABEL_MAX, LONG_MAX, MAX_ASKS, YES, answerProblems, answerTo, cleanName, formLine, formOfKey, formOrder, formText, headProblem, isFormTime, isNamed, nameTaken,
  type Answers, type AskOf, type Named,
} from "@mini/types/requestForm";
import { misfit, readSays, startsWith } from "@mini/types/recordSays";
import { upper, type MadeField, type MadeTable, type MadeType } from "@mini/sdk/madeRecords";
import { joinedFrom } from "@mini/sdk/joinedRecords";
import type { SharedTable } from "./madeRecords";

export const formsRoom = (key: string): string => `${key}.forms`;
export const requestsRoom = (key: string): string => `${key}.requests`;

/** A question: the field its answer goes in, in the form's own words. `from`: for a link, the table it picks from and the field that names a record there. */
export interface MadeAsk { id: string; label: string; need?: true; from?: { table: string; title: string; one: string } }
export interface MadeFormEntry {
  v: 1; name: string; about?: string; asks: MadeAsk[]; shut?: true; by: Named; at: number;
  into: SharedTable;
}
export interface MadeForm extends MadeFormEntry { id: string; seq: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** An app made in Builder, never Mini's window or one of Mini's own apps. */
export const isMadeApp = (id: unknown): id is string => typeof id === "string" && id.length <= 128 && LINK_APP_ID.test(id) && !id.startsWith("dev.mini.");

// ------------------------------------------------------------------ what a question can be

/** How each kind of field is asked for. A list or a file is for the app itself. */
const ASKED: Partial<Record<MadeType, AskOf["kind"]>> = { text: "line", email: "line", url: "line", number: "line", datetime: "line", link: "line", long: "text", choice: "choice", date: "date", yesno: "yes" };
/** The fields that can name a record in a form: the first question is always the one that does. */
const NAMES: ReadonlySet<MadeType> = new Set(["text", "email", "url"]);
const FIELD = /^[A-Za-z]\w{0,39}$/;
/** What the app's page writes itself. */
const OWN = new Set(["createdAt", "updatedAt", "addedBy", "addedById"]);
const TEXT_MAX = 500, TYPES: ReadonlySet<string> = new Set(["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list"]);

const words = (f: Pick<MadeField, "words">): string => f.words.trim().toLowerCase();
const plain = (s: string): string => s.replace(/[\s_-]+/g, " ").trim().toLowerCase();
/** The table a link picks from. The app does not say it, so it is the one its name says, or the only other one there is. */
export function linkFrom(f: MadeField, t: SharedTable, tables: readonly SharedTable[]): SharedTable | null {
  const all = tables.filter((x) => x.appId === t.appId && x.team === t.team), said = words(f).replace(/ id$/, "");
  const named = all.find((x) => [x.one, x.many, x.table].some((w) => plain(w) === said)), others = all.filter((x) => x.table !== t.table);
  return named ?? (others.length === 1 ? (others[0] ?? null) : null);
}
/** The person who asks, where a table keeps that in words: filled in by itself. */
const ASKER = /^(?:asked by|requested by|requester|raised by|reported by|submitted by|sent by)$/;
export const askerFieldOf = (t: Pick<MadeTable, "fields" | "title">): MadeField | null => t.fields.find((f) => f.type === "text" && f.name !== t.title && ASKER.test(words(f))) ?? null;

/** The fields a form on this table can ask for, the one that names a record first. One that names a record of another app is chosen in the app. */
export function askable(t: SharedTable, tables: readonly SharedTable[]): MadeField[] {
  const can = t.fields.filter((f) => ASKED[f.type] && !f.fixed && !OWN.has(f.name) && (f.type !== "choice" || !!f.options?.length) && (f.type !== "link" || !!linkFrom(f, t, tables)));
  return [...can.filter((f) => f.name === t.title), ...can.filter((f) => f.name !== t.title)];
}
/** Why a form cannot fill this table, or null when it can. */
export function noFormFor(t: SharedTable, tables: readonly SharedTable[]): string | null {
  const title = t.fields.find((f) => f.name === t.title), can = new Set(askable(t, tables).map((f) => f.name));
  if (!title || !NAMES.has(title.type)) return `${upper(t.many)} have no name in words, so a form cannot add one.`;
  const left = (t.required ?? []).map((n) => t.fields.find((f) => f.name === n)).find((f) => f && !can.has(f.name));
  return left ? `Every ${t.one} needs “${left.words}”, which only the app can add.` : null;
}
/** "a loan", "an item". */
export const aOne = (one: string): string => `${/^(?:[aeio]|u(?!ni|s[ae])|hour)/i.test(one) ? "an" : "a"} ${one}`;
export const needed = (t: MadeTable, field: string): boolean => field === t.title || !!t.required?.includes(field);

// ------------------------------------------------------------------ what the room holds

function tableProblem(v: unknown, app: string, key: string): string | null {
  if (!isObj(v)) return "into is the table it fills";
  if (v.appId !== app || v.team !== key) return "a form fills a table of its own app";
  if (!formText(v.app, 40) || !formText(v.one, 40) || !formText(v.many, 40)) return "an app, one and many are short words";
  if (typeof v.table !== "string" || !recordOfKey(recordKeyOf({ table: v.table, id: "x" }))) return "table is the name of a list";
  const fields = v.fields, name = (x: unknown): x is string => typeof x === "string" && FIELD.test(x) && !OWN.has(x);
  if (!Array.isArray(fields) || !fields.length || fields.length > 40) return "a table has 1 to 40 fields";
  for (const f of fields) {
    if (!isObj(f) || !name(f.name) || !formText(f.words, 60) || typeof f.type !== "string" || !TYPES.has(f.type)) return "a field has a name, words and a type";
    if (f.options !== undefined && !(Array.isArray(f.options) && f.options.length <= 24 && f.options.every((o) => typeof o === "string" && o.length <= TEXT_MAX))) return "options are words";
  }
  const names = new Set(fields.map((f: MadeField) => f.name));
  if (names.size !== fields.length) return "two fields have one name";
  if (typeof v.title !== "string" || !names.has(v.title)) return "title is one of the fields";
  if (v.required !== undefined && !(Array.isArray(v.required) && v.required.every((r) => names.has(r)))) return "required are fields";
  return v.moved === undefined || (isObj(v.moved) && Object.entries(v.moved).every(([f, olds]) => names.has(f) && Array.isArray(olds) && olds.length <= 8 && olds.every(name))) ? null : "moved are earlier names of fields";
}
/** Why this is no form of the app whose room it is in, or null. Asked of what is written and of what is read. */
export function madeFormProblem(id: string, value: unknown, app: string, key: string): string | null {
  const f = isObj(value) ? value : null, why = headProblem(id, f) ?? tableProblem(f?.into, app, key);
  if (why || !f) return why ?? "a form is an object";
  const into = f.into as SharedTable;
  for (const a of f.asks as unknown[]) {
    const field = isObj(a) ? into.fields.find((x) => x.name === a.id) : undefined;
    if (!isObj(a) || !field || !ASKED[field.type]) return "a question asks for a field of the table";
    if (!formText(a.label, LABEL_MAX)) return `a question is 1 to ${LABEL_MAX} characters`;
    if (a.need !== undefined && a.need !== true) return "need is true or left out";
    if (field.type === "choice" && !field.options?.length) return "a list has choices";
    if (field.type !== "link" ? a.from !== undefined : !(isObj(a.from) && typeof a.from.title === "string" && FIELD.test(a.from.title) && formText(a.from.one, 40) && typeof a.from.table === "string" && !!recordOfKey(recordKeyOf({ table: a.from.table, id: "x" })))) return "only a link says where it picks from";
  }
  const asks = f.asks as MadeAsk[];
  if (new Set(asks.map((a) => a.id)).size !== asks.length) return "two questions ask for one field";
  const first = into.fields.find((x) => x.name === asks[0]?.id);
  if (asks[0]?.id !== into.title || asks[0].need !== true || !first || !NAMES.has(first.type)) return "the first question names the record";
  return (into.required ?? []).every((r) => asks.some((a) => a.id === r && a.need === true)) ? null : "what every record needs is asked for";
}
/** What the app says of its fields is read like everything that others write: what fits no field of the table is left out. */
const heard = ({ says, ...into }: SharedTable): SharedTable => { const fit = readSays(says, into.fields); return fit ? { ...into, says: fit } : into; };
export const readMadeForms = (entries: Iterable<CoreEntry>, app: string, key: string): MadeForm[] =>
  [...entries].flatMap((e) => (madeFormProblem(e.id, e.value, app, key) ? [] : [{ ...(e.value as MadeFormEntry), into: heard((e.value as MadeFormEntry).into), id: e.id, seq: e.seq }])).sort(formOrder);

/** What a table keeps, left behind when a form of it is removed: whoever asked for something with it, without the app, still sees how it goes. */
export const keptTable = (into: SharedTable) => ({ id: `table.${into.table}`, value: { v: 1 as const, into } });
export const readKeptTables = (entries: Iterable<Pick<CoreEntry, "id" | "value">>, app: string, key: string): SharedTable[] =>
  [...entries].flatMap(({ id, value: v }) => (isObj(v) && v.v === 1 && !tableProblem(v.into, app, key) && id === `table.${(v.into as SharedTable).table}` ? [heard(v.into as SharedTable)] : []));

/** Mini's own list of the apps that have forms: ids only, so nobody learns a name there of something they may not open. */
export const placed = (app: string, key: string) => ({ v: 1 as const, app, key });
export const readPlaced = (entries: Iterable<Pick<CoreEntry, "id" | "value">>): { app: string; key: string }[] =>
  [...entries].flatMap(({ id, value: v }) => (isObj(v) && v.v === 1 && v.app === id && isMadeApp(v.app) && isRecordsKey(v.key) ? [{ app: v.app, key: v.key }] : []));

/** What somebody asked for with a form, kept beside the records in their own hand: which record it became. */
export interface MadeRequest { t: "request"; v: 1; table: string; record: string; title: string; person: string; form: Named; at: number }
export const requestId = (on: RecordAt): string => `r:${on.table}:${on.id}`;
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1).replace(/^user:/, "");
export const madeRequest = (on: RecordAt, title: string, person: string, form: Named, at: number): MadeRequest =>
  ({ t: "request", v: 1, table: on.table, record: on.id, title: oneLine(title, 200) || "Untitled", person: bare(person), form: { id: form.id, name: cleanName(form.name) }, at });
/** What this person asked for, the last first. An entry in somebody else's hand is not read. */
export function myRequests(entries: Iterable<CoreEntry>, me: string): MadeRequest[] {
  return [...entries].flatMap((e) => {
    const r = isObj(e.value) ? (e.value as unknown as MadeRequest) : null;
    return r?.t === "request" && r.v === 1 && typeof r.table === "string" && typeof r.record === "string" && recordOfKey(recordKeyOf({ table: r.table, id: r.record })) && e.id === requestId({ table: r.table, id: r.record })
      && formText(r.title, 200) && isNamed(r.form) && isFormTime(r.at) && r.person === bare(me) && bare(e.by) === bare(me) ? [r] : [];
  }).sort((a, b) => b.at - a.at);
}

// ------------------------------------------------------------------ making one

export interface AskDraft { id: string; label: string; need: boolean }
export interface FormDraft { table: string; name: string; about: string; asks: AskDraft[] }
const ask = (t: SharedTable, f: MadeField): AskDraft => ({ id: f.name, label: f.name === t.title && words(f) === plain(t.one) ? "What do you need?" : upper(f.words), need: needed(t, f.name) });
export const newAskFor = (t: SharedTable, field: string): AskDraft | null => { const f = t.fields.find((x) => x.name === field); return f ? ask(t, f) : null; };
/** A form to start from: what a record is, without what the team fills in itself (how far it is, who has it, who asked). */
export function blankMadeForm(t: SharedTable, tables: readonly SharedTable[]): FormDraft {
  const team = new Set([statusFieldOf(t.fields)?.name, whoFieldOf(t.fields, t.title)?.name, askerFieldOf(t)?.name]);
  return { table: t.table, name: "", about: "", asks: askable(t, tables).filter((f) => needed(t, f.name) || !team.has(f.name)).slice(0, 6).concat(askable(t, tables).slice(6).filter((f) => needed(t, f.name))).filter((f, i, all) => all.indexOf(f) === i).slice(0, MAX_ASKS).map((f) => ask(t, f)) };
}
export const madeDraft = (f: MadeFormEntry): FormDraft => ({ table: f.into.table, name: f.name, about: f.about ?? "", asks: f.asks.map((a) => ({ id: a.id, label: a.label, need: !!a.need })) });
/** The form with what its app keeps now: a question whose field is gone is left out, and one that every record needs by now is added. */
export function draftNow(f: MadeFormEntry, t: SharedTable, tables: readonly SharedTable[]): FormDraft {
  const d = madeDraft(f), can = askable(t, tables), kept = d.asks.filter((a) => a.id !== t.title && can.some((x) => x.name === a.id)).map((a) => ({ ...a, need: a.need || needed(t, a.id) }));
  const first = d.asks.find((a) => a.id === t.title) ?? newAskFor(t, t.title), more = can.filter((x) => needed(t, x.name) && x.name !== t.title && !kept.some((a) => a.id === x.name)).map((x) => ask(t, x));
  return { ...d, asks: [...(first ? [{ ...first, need: true }] : []), ...kept, ...more] };
}
export function draftProblems(d: FormDraft, forms: readonly MadeForm[], but?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cleanName(d.name)) out.name = "Give the form a name.";
  else if (nameTaken(d.name, forms, but)) out.name = "There is a form with this name. Choose another.";
  for (const a of d.asks) if (!formLine(a.label, LABEL_MAX)) out[a.id] = "Write the question, or remove it.";
  return out;
}
export function madeFormOf(d: FormDraft, t: SharedTable, tables: readonly SharedTable[], o: { by: Named; at: number; shut?: boolean }): MadeFormEntry {
  const about = d.about.trim().slice(0, ABOUT_MAX).trim();
  return {
    v: 1, name: cleanName(d.name), ...(about ? { about } : {}),
    asks: d.asks.flatMap((a): MadeAsk[] => {
      const f = t.fields.find((x) => x.name === a.id), from = f?.type === "link" ? linkFrom(f, t, tables) : null;
      return f ? [{ id: a.id, label: formLine(a.label, LABEL_MAX), ...(needed(t, a.id) || (a.need && f.type !== "yesno") ? { need: true as const } : {}), ...(from ? { from: { table: from.table, title: from.title, one: from.one } } : {}) }] : [];
    }),
    ...(o.shut ? { shut: true as const } : {}), by: { id: o.by.id, name: formLine(o.by.name, LABEL_MAX) }, at: o.at, into: intoOf(t),
  };
}
/** What the form carries of its table: only what filling it in needs. */
const intoOf = (t: SharedTable): SharedTable => ({
  appId: t.appId, app: t.app, team: t.team, table: t.table, one: t.one, many: t.many, title: t.title, list: "",
  fields: t.fields.map((f) => ({ name: f.name, words: f.words || f.name, type: f.type, ...(f.options ? { options: [...f.options] } : {}) })),
  ...(t.required?.length ? { required: [...t.required] } : {}), ...(t.moved ? { moved: t.moved } : {}), ...(t.says ? { says: t.says } : {}),
});
export const sameMadeForm = (a: MadeFormEntry, b: MadeFormEntry): boolean => JSON.stringify([madeDraft(a), a.into]) === JSON.stringify([madeDraft(b), b.into]);

/** The app is another one than when the form was saved: it asks for a field that is gone, or lacks one that is needed by now. */
export function outOfDate(f: MadeFormEntry, tables: readonly SharedTable[]): boolean {
  const t = tables.find((x) => x.appId === f.into.appId && x.table === f.into.table);
  if (!t || noFormFor(t, tables)) return true;
  const type = new Map(t.fields.flatMap((x) => (x.fixed ? [] : [[x.name, x.type] as const])));
  return f.asks.some((a) => type.get(a.id) !== f.into.fields.find((x) => x.name === a.id)?.type) || [t.title, ...(t.required ?? [])].some((n) => !f.asks.some((a) => a.id === n));
}
/** The form with its table as the app has it on this computer, which is newer than what the form carries. */
export function withTable(f: MadeForm, tables: readonly SharedTable[]): MadeForm {
  const t = tables.find((x) => x.appId === f.into.appId && x.team === f.into.team && x.table === f.into.table);
  return t && !outOfDate(f, tables) ? { ...f, into: intoOf(t) } : f;
}

// ------------------------------------------------------------------ filling one in

export const fieldOf = (f: MadeFormEntry, a: MadeAsk): MadeField => f.into.fields.find((x) => x.name === a.id) as MadeField;
const askOf = (f: MadeFormEntry, a: MadeAsk): AskOf => { const x = fieldOf(f, a); return { id: a.id, kind: ASKED[x.type] ?? "line", need: a.need, choices: x.options }; };
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, EMAIL = /^[^\s@]+@[^\s@]+$/;
const isWeb = (v: string): boolean => { try { return /^https?:$/.test(new URL(v).protocol) && v.length <= 2_000; } catch { return false; } };
/** Why this answer is none for its field, in words, or "". */
function unfit(type: MadeType, v: string): string {
  if (type === "number") return v !== "" && Number.isFinite(Number(v)) ? "" : "Write a number.";
  if (type === "datetime") return MOMENT.test(v) ? "" : "Pick a day and a time.";
  if (type === "email") return EMAIL.test(v) && v.length <= TEXT_MAX ? "" : "Write an email address, like name@example.com.";
  if (type === "url") return isWeb(v) ? "" : "Write a web address that starts with https://.";
  return "";
}
const raw = (f: MadeFormEntry, a: MadeAsk, answers: Answers): string => {
  const x = askOf(f, a), v = answerTo({ ...x, need: undefined }, answers);
  return x.kind === "line" ? v.slice(0, fieldOf(f, a).type === "url" ? 2_000 : TEXT_MAX) : v;
};
export function madeAnswerProblems(f: MadeFormEntry, answers: Answers, today: string): Record<string, string> {
  const out = answerProblems({ asks: f.asks.map((a) => askOf(f, a)) }, answers, today);
  for (const a of f.asks) {
    const { type } = fieldOf(f, a), v = raw(f, a, answers);
    if (out[a.id]) { if (type === "link") out[a.id] = "Pick one."; else if (type === "datetime") out[a.id] = "Pick a day and a time."; continue; }
    const why = v && unfit(type, v);
    if (why) out[a.id] = why;
  }
  // What the app's own form would not take either, in its words: beside the question it is about.
  const { fields, says } = f.into, to = { ...startsWith(says, fields), ...answerFields(f, answers, "") };
  for (const a of says ? f.asks : []) {
    const said = says?.[a.id]?.checks, why = said && !out[a.id] && misfit({ [a.id]: { checks: said } }, fields, to, []);
    if (why) out[a.id] = why;
  }
  return out;
}
/** What the answers set in a record. `who`: who asks, for a table that keeps it. Ask madeAnswerProblems first. */
export function answerFields(f: MadeFormEntry, answers: Answers, who: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}, asker = askerFieldOf(f.into);
  for (const a of f.asks) {
    const { type } = fieldOf(f, a), v = raw(f, a, answers);
    if (type === "yesno") out[a.id] = v === YES;
    else if (v) out[a.id] = type === "number" ? Number(v) : v;
  }
  if (asker && !f.asks.some((a) => a.id === asker.name)) out[asker.name] = formLine(who, TEXT_MAX);
  return out;
}
export const answerMost = (type: MadeType): number => (type === "long" ? LONG_MAX : type === "url" ? 2_000 : TEXT_MAX);

// ------------------------------------------------------------------ how it goes

/** How a request stands, in the app's own words. `gone`: the record is not there any more. */
export interface Standing { words: string; done: boolean; who?: string; /** What was answered when somebody was asked to approve it. */ approval?: string; gone?: true }
export const statusOf = (t: Pick<MadeTable, "fields">): StatusField | null => statusFieldOf(t.fields);
export function standing(t: SharedTable, value: Record<string, unknown> | null, link: (id: string) => unknown, on: RecordAt): Standing {
  if (!value) return { words: "Removed", done: true, gone: true };
  const field = statusOf(t), who = whoFieldOf(t.fields, t.title), has = who && oneLine(value[who.name], 80), { task, approval } = linksOf(link, on, joinedFrom(value));
  const said = field?.kind === "choice" && typeof value[field.name] === "string" ? oneLine(value[field.name], 60) : field?.kind === "yesno" ? (value[field.name] === true ? "Done" : "Not done yet") : "";
  const answer = approval && (approval.state === "approved" ? `Approved${approval.by ? ` by ${approval.by}` : ""}` : approval.state === "changes" ? `${approval.by || "Somebody"} asks for changes${approval.note ? `: “${approval.note}”` : ""}` : "Waits for approval");
  const of = said ? { words: said, done: field?.kind === "choice" ? doneIn(field, value[field.name]) : value[field?.name ?? ""] === true } : task ? { words: task.column, done: task.done } : approval ? { words: approval.state === "approved" ? "Approved" : approval.state === "changes" ? "Changes asked for" : "Waits for approval", done: approval.state === "approved" } : { words: "Received", done: false };
  const person = has || task?.who;
  return { ...of, ...(person ? { who: person } : {}), ...(answer ? { approval: answer } : {}) };
}
/** One line that changes when something the asker cares about does. */
export const standingMark = (s: Standing): string => JSON.stringify([s.words, s.who ?? "", s.approval ?? "", s.gone ?? false]);
/** "“Projector” is In progress now. Ben has it." */
export function toldWords(title: string, was: Standing | null, s: Standing, app: string): string {
  const it = `“${oneLine(title, 60)}”`;
  if (s.gone) return `${it} was removed from ${app}.`;
  if (s.approval && s.approval !== was?.approval) return `${it}: ${s.approval.charAt(0).toLowerCase()}${s.approval.slice(1)}`;
  if (s.words !== was?.words) return `${it} is now: ${s.words}${s.who && s.who !== was?.who ? `. ${s.who} has it` : ""}`;
  return s.who ? `${s.who} has ${it} now` : `${it} was changed in ${app}`;
}
/** A field of a record as text, for whoever reads it without the app. "" for nothing. `link`: the name of the record a link names. */
export function shown(f: MadeField, v: unknown, link: (id: string) => string | undefined, day: (iso: string) => string): string {
  if (f.type === "yesno") return v === true ? "Yes" : "No";
  if (f.type === "number") return typeof v === "number" ? v.toLocaleString() : "";
  if (typeof v !== "string" || !v) return "";
  if (f.type === "link") return link(v) ?? "";
  if (f.type === "date" || f.type === "datetime") return day(v);
  return v.slice(0, 20_000);
}
export { formOfKey };
