// The part of a rule that is being written which names an app made in Builder (ruleDraft.ts, frame/RuleRecordFields.tsx): which of its
// records, what happens to them, and what a rule puts in their fields. Pure.
import { isLine, type LineWhen } from "@mini/types/ruleAmounts";
import { FIELDS_MAX, fieldWords, RECORD_TEXT_MAX, tableHere, type FieldSet, type RecordStep, type RecordWhen, type RuleValue, type TableHere } from "@mini/types/ruleRecords";
import { recordParts, type Actor, type RuleWords } from "@mini/types/teamRules";
import { saysDone, statusFieldOf } from "@mini/types/recordLinks";
import { an, saysWho, upper } from "@mini/sdk/madeRecords";

type Option = { value: string; label: string };
type FieldHere = TableHere["fields"][number];
/** `now`: "" while it is still to choose, else what the field gets, by its kind: "t words", "y", "n", "d 3" for a day, "w id" for a person, or "f owner" for what the starting record says there. */
export interface SetDraft { field: string; now: string }
/** A table by its app and name, as the lists hold it. */
export const tableId = (t: { appId: string; table: string }): string => `${t.appId} ${t.table}`;
export const tableAt = (tables: readonly TableHere[] | undefined, id: string): TableHere | undefined => tables?.find((t) => tableId(t) === id);

/** The tables a rule names that this person does not have, as far as the rule tells them, so that it can be opened and kept as it was. */
export function withTables(tables: readonly TableHere[], was: RuleWords | null): TableHere[] {
  const all = [...tables];
  for (const p of was ? recordParts(was) : []) {
    const said: FieldSet[] = "on" in p ? (p.is === "becomes" ? [p] : []) : p.do === "set" ? [p] : p.fields, at = tableHere(p, all);
    if (!at) { all.push({ appId: p.app.id, app: p.app.name, table: p.table, one: p.one, many: `${p.one} records`, title: "", fields: said.map(guess) }); continue; }
    // A field or an option that is gone is still what the rule says.
    const fields = [...at.fields.map((f) => { const v = said.find((s) => s.field === f.name)?.value; return f.options && typeof v === "string" && !f.options.includes(v) ? { ...f, options: [...f.options, v] } : f; }), ...said.filter((s) => !at.fields.some((f) => f.name === s.field)).map(guess)];
    all[all.indexOf(at)] = { ...at, fields };
  }
  return all;
}
const guess = (s: FieldSet): FieldHere => ({ name: s.field, words: s.words, type: typeof s.value === "string" ? "choice" : typeof s.value === "boolean" ? "yesno" : "days" in s.value ? "date" : "text", ...(typeof s.value === "string" ? { options: [s.value] } : {}) });

// ---------------------------------------------------------------- what starts it

/** "Leads in Pipeline" */
export const tableChoices = (tables: readonly TableHere[] | undefined): Option[] => (tables ?? []).map((t) => ({ value: tableId(t), label: `${upper(t.many)} in ${t.app}` }));
/** One new record of a table, for a step. */
export const newOf = (tables: readonly TableHere[] | undefined): Option[] => (tables ?? []).map((t) => ({ value: tableId(t), label: `${upper(an(t.one))} in ${t.app}` }));
const starts = (f: FieldHere): boolean => f.type === "yesno" || (f.type === "choice" && !!f.options?.length);
/** What can happen to a record that starts a rule. "" is that it is added. */
export const whatChoices = (t: TableHere | undefined): Option[] => [{ value: "", label: `${upper(an(t?.one ?? "record"))} is added` }, ...(t?.fields ?? []).filter(starts).map((f) => ({ value: f.name, label: f.type === "yesno" ? `“${f.words}” is ticked or unticked` : `${upper(fieldWords(f.words, "its"))} becomes…` })), ...(t?.fields ?? []).filter((f) => f.type === "number").flatMap((f) => [{ value: `under ${f.name}`, label: `${upper(fieldWords(f.words, "its"))} falls to…` }, { value: `over ${f.name}`, label: `${upper(fieldWords(f.words, "its"))} rises to…` }])];
/** A number comes to a line: "under stock". */
const lineIn = (what: string): { is: string; field: string } | null => { const [is = "", field = ""] = what.split(" "); return field ? { is, field } : null; };
export const waitsForLine = (what: string): boolean => lineIn(what) !== null;
export const firstLine = (what: string): string => (what.startsWith("under ") ? "5" : "10");
export const valueChoices = (t: TableHere | undefined, field: string): Option[] => { const f = t?.fields.find((x) => x.name === field); return !f ? [] : f.type === "yesno" ? [{ value: "y", label: "Ticked" }, { value: "n", label: "Unticked" }] : (f.options ?? []).map((o) => ({ value: `t ${o}`, label: o })); };
/** Most rules wait for a status, and for the one that says it is finished where the table has one. */
export function firstWhat(t: TableHere | undefined): { what: string; value: string } {
  const s = t && statusFieldOf(t.fields);
  return !s ? { what: "", value: "" } : { what: s.name, value: s.kind === "yesno" ? "y" : `t ${s.options.find(saysDone) ?? ""}` };
}
export const whenOf = (tables: readonly TableHere[] | undefined, d: { records: string; what: string; value: string }): object => {
  const t = tableAt(tables, d.records), line = lineIn(d.what), f = t?.fields.find((x) => x.name === (line?.field ?? d.what));
  if (line) return { on: "record", ...(t ? named(t) : {}), is: line.is, field: f?.name, words: f?.words, value: d.value.trim() ? Number(d.value) : undefined };
  return { on: "record", ...(t ? named(t) : {}), ...(d.what ? { is: "becomes", field: f?.name, words: f?.words, value: typed(d.value) } : { is: "added" }) };
};
export const whenDraft = (w: RecordWhen | LineWhen): { records: string; what: string; value: string } => (isLine(w) ? { records: `${w.app.id} ${w.table}`, what: `${w.is} ${w.field}`, value: String(w.value) } : { records: `${w.app.id} ${w.table}`, what: w.is === "becomes" ? w.field : "", value: w.is === "becomes" ? kept(w.value) : "" });

// ---------------------------------------------------------------- what it does

export const named = (t: TableHere) => ({ app: { id: t.appId, name: t.app }, table: t.table, one: t.one });
export const kept = (v: RuleValue): string => (typeof v === "object" && "from" in v ? `f ${v.from}` : typeof v === "string" ? `t ${v}` : typeof v === "boolean" ? (v ? "y" : "n") : "days" in v ? `d ${v.days}` : `w ${v.who === "who" ? "who" : v.who.id}`);
export const typed = (now: string, people: readonly Actor[] = [], src?: TableHere): unknown => { const v = now.slice(2); return now.startsWith("f ") ? { from: v, words: src?.fields.find((f) => f.name === v)?.words } : now === "y" || now === "n" ? now === "y" : now.startsWith("t ") ? v : now.startsWith("d ") ? { days: Number(v) } : now.startsWith("w ") ? { who: v === "who" ? "who" : people.find((p) => p.id === v) } : undefined; };
/** The kinds a rule can fill in. Text that is somebody's name is chosen from the team. */
export type Control = "choice" | "yesno" | "day" | "who" | "text";
export const controlOf = (f: FieldHere): Control | null => (f.fixed ? null : f.type === "choice" ? (f.options?.length ? "choice" : null) : f.type === "yesno" ? "yesno" : f.type === "date" || f.type === "datetime" ? "day" : f.type === "text" ? (saysWho(f.name) ? "who" : "text") : null);
/** The fields a step can give something, without the name of the record and those `not` to be offered. */
export const fieldsFor = (t: TableHere | undefined, not: readonly string[] = []): FieldHere[] => (t?.fields ?? []).filter((f) => f.name !== t?.title && !not.includes(f.name) && controlOf(f) !== null);
export function firstSet(f: FieldHere, nobody: boolean): SetDraft {
  const c = controlOf(f);
  return { field: f.name, now: c === "choice" ? `t ${f.options?.[0] ?? ""}` : c === "yesno" ? "y" : c === "day" ? "d 1" : c === "who" && !nobody ? "w who" : "" };
}
/** What a new record needs is there to fill in from the start. */
export const needed = (t: TableHere | undefined, nobody: boolean): SetDraft[] => fieldsFor(t).filter((f) => t?.required?.includes(f.name)).slice(0, FIELDS_MAX).map((f) => firstSet(f, nobody));
export const maySet = (sets: readonly SetDraft[]): boolean => sets.length < FIELDS_MAX;
export const typedWords = (v: string): string => { const s = [...v].slice(0, RECORD_TEXT_MAX).join(""); return s ? `t ${s}` : ""; };
export const wordsIn = (now: string): string => (now.startsWith("t ") ? now.slice(2) : "");

export function stepOf(s: { do: "record" | "set"; table: string; title: string; sets: readonly SetDraft[] }, tables: readonly TableHere[] | undefined, people: readonly Actor[], src?: TableHere): object {
  const t = tableAt(tables, s.table), sets = s.sets.map((x) => { const f = t?.fields.find((y) => y.name === x.field); return { field: f?.name, words: f?.words, value: typed(x.now, people, src) }; });
  return { do: s.do, ...(t ? named(t) : {}), ...(s.do === "set" ? sets[0] : { ...(s.title.trim() ? { title: s.title } : {}), fields: sets }) };
}
export const stepDraft = (s: RecordStep): { table: string; title: string; sets: SetDraft[] } =>
  ({ table: `${s.app.id} ${s.table}`, title: s.do === "record" ? s.title ?? "" : "", sets: (s.do === "record" ? s.fields : [s]).map((f) => ({ field: f.field, now: kept(f.value) })) });
