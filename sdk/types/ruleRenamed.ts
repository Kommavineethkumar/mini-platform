// An app made in Builder can give a field or an option another name, and says which names it had before. A rule that was written then still means that
// one: it is read with the name of now, by whoever has the app as it is now. Pure.
import type { OtherStep } from "./ruleAmounts";
import { optionNow } from "./recordSays";
import { type FieldSet, type RuleTable, type RuleValue, tableHere, type TableHere } from "./ruleRecords";
import type { RuleWords, Step } from "./teamRules";

/** What the app calls this field now. */
export const fieldNow = (t: Pick<TableHere, "fields" | "moved"> | undefined, name: string): string =>
  (!t?.moved || t.fields.some((f) => f.name === name) ? name : (Object.entries(t.moved).find(([now, olds]) => olds.includes(name) && t.fields.some((f) => f.name === now))?.[0] ?? name));
/** What it was called at first, so a thing that is named after its fields has one name whenever it is asked for. */
export const fieldFirst = (t: Pick<TableHere, "moved"> | undefined, name: string): string => t?.moved?.[name]?.at(-1) ?? name;

/** The rule with every field of a made app under the name it has now. */
export function renamed<T extends RuleWords>(r: T, tables: readonly TableHere[]): T {
  if (!tables.some((t) => t.moved || t.says)) return r;
  const when = r.when.on === "record" ? r.when : null;
  /** The name and the words of now for one that has moved. */
  const at = (t: RuleTable, name: string, words: string): [string, string] => {
    const here = tableHere(t, tables), now = fieldNow(here, name);
    return now === name ? [name, words] : [now, here?.fields.find((f) => f.name === now)?.words ?? words];
  };
  const named = <F extends { field: string; words: string }>(t: RuleTable, f: F): F => { const [field, words] = at(t, f.field, f.words); return { ...f, field, words }; };
  const from = <V extends RuleValue>(v: V): V => { if (!when || typeof v !== "object" || !("from" in v)) return v; const [name, words] = at(when, v.from, v.words); return { ...v, from: name, words }; };
  /** An option by the words of now, for the field as it is called now. */
  const worth = <V extends RuleValue>(t: RuleTable, field: string, v: V): V => {
    const here = typeof v === "string" ? tableHere(t, tables) : undefined, options = here?.fields.find((f) => f.name === field)?.options;
    return here && options && !options.includes(v as string) ? (optionNow(here.says, field, v) as V) : from(v);
  };
  const set = <F extends FieldSet>(t: RuleTable, f: F): F => { const n = named(t, f); return { ...n, value: worth(t, n.field, f.value) }; };
  const other = (s: OtherStep): OtherStep => {
    const [name, words] = when ? at(when, s.match.from, s.match.fromWords) : [s.match.from, s.match.fromWords], base = { ...named(s, s), match: { ...named(s, s.match), from: name, fromWords: words } };
    return base.how === "to" ? { ...base, value: worth(s, base.field, base.value) } : { ...base, by: typeof base.by === "number" ? base.by : from(base.by) };
  };
  return {
    ...r,
    when: when && "field" in when ? (when.is === "becomes" ? set(when, when) : named(when, when)) : r.when,
    does: r.does.map((s): Step => (s.do === "other" ? other(s) : s.do === "set" ? set(s, s) : s.do === "record" ? { ...s, fields: s.fields.map((f) => set(s, f)) } : s)),
  };
}
/** It says something about the records of a made app. */
export const namesRecords = (r: RuleWords): boolean => r.when.on === "record" || r.does.some((s) => s.do === "other" || s.do === "set" || s.do === "record");
