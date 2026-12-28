// What a team's rule does in an app made in Builder (teamRulesRun.ts): it adds a record, or changes the one it is about, as the person who
// set it off and through the same check as any change from outside the app (madeRecords.ts). It says that a rule did it, so that no rule
// starts from it, and can be taken back while nobody has changed it.
import type { CollabScope } from "@mini/types";
import { inWords } from "@mini/types/ruleAmounts";
import type { RecordStep, RuleValue } from "@mini/types/ruleRecords";
import { fieldNow } from "@mini/types/ruleRenamed";
import { TITLE_MAX, madeTitle, type Actor, type Back, type RunItem, type StepDone } from "@mini/types/teamRules";
import type { RecordFields } from "@mini/types/sharedItem";
import { tableOf, type MadeField } from "@mini/sdk/madeRecords";
import { type MadeWork, addRecord, dropRecord, everyoneMaySee, recordAt, recordScope, setRecord, type SharedTable, sharedTables } from "./madeRecords";
import { dayKey } from "./starterSets";

const NAME_MAX = TITLE_MAX + 40;
/** A sentence as the end of another. The name of an app stays as it is. */
const lower = (s: string, app: string): string => (s.startsWith(app) ? s : s.charAt(0).toLowerCase() + s.slice(1)).replace(/\.$/, "");
const dayIn = (days: number): string => { const d = new Date(); d.setDate(d.getDate() + days); return dayKey(d.getTime()); };
const dayWords = (day: string): string => new Date(day.length > 10 ? day : `${day}T00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
/** The hour a day with a time gets: a rule only says which day. */
const MORNING = "T09:00";
/** What a field gets, as the app keeps it. `from`: the record that started the rule. Null: that says nothing there. */
export function filled(v: RuleValue, f: MadeField | undefined, who: Actor, from?: Record<string, unknown>): string | number | boolean | null {
  if (typeof v !== "object") return v;
  if ("from" in v) { const x = inWords(from?.[v.from]); return typeof x === "number" || typeof x === "boolean" || (typeof x === "string" && x) ? x : null; }
  return "days" in v ? `${dayIn(v.days)}${f?.type === "datetime" ? MORNING : ""}` : v.who === "who" ? who.name : v.who.name;
}
const said = (v: unknown, f: MadeField | undefined): string => (typeof v === "string" && (f?.type === "date" || f?.type === "datetime") ? dayWords(v) : String(v));
const NOT_HERE = "it is not in your Mini, or does not share its records";

/** Add a record named after what the rule is about, and linked to it where they are of one app. `id` is the same when a run that was cut short goes on, so it is there once. */
export async function addFor(scope: CollabScope, s: Extract<RecordStep, { do: "record" }>, words: string, who: Actor, id: string, item?: RunItem, from?: Record<string, unknown>): Promise<StepDone> {
  const not = (why: string): StepDone => ({ ok: false, words: `No ${s.one} was added in ${s.app.name}: ${why}` });
  // A project may not be everybody's, and what is added is.
  if (scope.kind !== "workspace") return not("a rule of a project cannot add to what the whole workspace has");
  const t = tableOf(await sharedTables(), s.app.id, s.table);
  if (!t) return not(NOT_HERE);
  const name = s.title ? madeTitle(s.title, words, NAME_MAX) : [...words].slice(0, NAME_MAX).join("");
  const fields: RecordFields = { ...Object.fromEntries(s.fields.map((f) => [f.field, filled(f.value, t.fields.find((x) => x.name === f.field), who, from)])), [t.title]: name };
  const r = await addRecord(scope, s.app.id, s.table, fields, { rule: true, id, ...(item?.app === s.app.id ? { about: item.key } : {}) });
  return r.ok ? { ok: true, words: `Added the ${t.one} “${r.name}” in ${t.app}`, back: { kind: "record", app: s.app.id, key: r.key, seq: r.seq } } : not(lower(r.why, t.app));
}

/** The record a rule changes: the one it is about, or the one its task was made from. Null when there is none, and then there is nothing to do. */
export const recordFor = (s: Extract<RecordStep, { do: "set" }>, item: RunItem, made: readonly MadeWork[] | undefined): string | null =>
  (item.app === s.app.id ? item.key : made?.find((w) => w.app === s.app.id && w.on.table === s.table)?.key ?? null);
export async function setOn(scope: CollabScope, s: Extract<RecordStep, { do: "set" }>, key: string, who: Actor, from?: Record<string, unknown>): Promise<StepDone> {
  const not = (why: string): StepDone => ({ ok: false, words: `Its ${s.words} was not changed: ${why}` }), at = recordScope(scope), t = tableOf(await sharedTables(), s.app.id, s.table);
  if (!at || !t) return not(NOT_HERE);
  const f = t.fields.find((x) => x.name === s.field), value = filled(s.value, f, who, from);
  if (value === null) return not("there is nothing to put there yet");
  const r = await setRecord(at, s.app.id, key, { [s.field]: value }, undefined, { rule: true });
  if (!r.ok) return not(lower(r.why, t.app));
  // As in teamRulesAmounts.ts: the whole team reads what a rule did, so there it says no more of a record than everybody may see.
  if (!(await everyoneMaySee(scope, t as SharedTable))) return { ok: true, words: `Changed its ${s.words}` };
  const was = r.was[s.field] ?? null, yes = typeof value === "boolean";
  if (was === value) return { ok: true, words: yes ? `“${s.words}” was ${value ? "ticked" : "unticked"} already` : `Its ${s.words} was ${said(value, f)} already` };
  return { ok: true, words: yes ? `${value ? "Ticked" : "Unticked"} “${s.words}”` : `Set its ${s.words} to ${said(value, f)}`, back: { kind: "set", app: s.app.id, key, field: s.field, was, to: value } };
}

/** Take one back. False when somebody has changed it since. Throws while the team cannot be reached. */
export async function undoRecord(scope: CollabScope, b: Extract<Back, { kind: "record" | "set" }>): Promise<boolean> {
  const at = recordScope(scope);
  if (!at) return false;
  if (b.kind === "record") return dropRecord(at, b.app, b.key, b.seq, { rule: true });
  const field = fieldNow((await recordAt(b.app, b.key))?.table, b.field), r = await setRecord(at, b.app, b.key, { [field]: b.was }, { [field]: b.to }, { rule: true });
  if (!r.ok && r.away) throw new Error(r.why);
  return r.ok;
}
