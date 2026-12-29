// The part of a rule that is being written in which one made app reacts to another (ruleDraft.ts, frame/RuleOtherFields.tsx): which record of
// the other table is meant, and what happens to it. What most would choose is chosen already, by the names of the fields. Pure.
import { isLine, LINKED, type LineWhen, type OtherStep } from "@mini/types/ruleAmounts";
import { fieldWords, type RecordWhen, type TableHere } from "@mini/types/ruleRecords";
import type { Actor, RuleWords } from "@mini/types/teamRules";
import { saysWho, upper } from "@mini/sdk/madeRecords";
import { controlOf, firstSet, kept, named, tableAt, tableId, typed, type SetDraft } from "./ruleRecordDraft";

type Option = { value: string; label: string };
type FieldHere = TableHere["fields"][number];
/** `match`: "id item" for the record it is linked to, else the two fields that say the same, "name product". `sets` holds the one field, and for a number that goes up or down "n 3" or "f quantity". */
export interface OtherDraft { table: string; match: string; how: OtherStep["how"]; sets: SetDraft[] }
export const NO_OTHER: OtherDraft = { table: "", match: "", how: "to", sets: [] };

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const says = (f: FieldHere, re: RegExp): boolean => re.test(plain(f.words)) || re.test(plain(f.name.replace(/([a-z])([A-Z])/g, "$1 $2")));
const AMOUNT = /\b(?:quantity|qty|amount|count|number|units?|pieces?|pcs|hours|days|sold|used|taken|received|ordered)\b/, MONEY = /\b(?:price|cost|fee|total|value|revenue|rate|discount|tax)\b/;
const STOCK = /\b(?:stock|on hand|left|available|remaining|inventory|balance|quantity|qty|in store)\b/, CODE = /\b(?:sku|code|ref|reference|number|no|serial|barcode|email|isbn)\b/;
const namesIt = (f: FieldHere): boolean => f.type === "text" || f.type === "choice";

/** Every way a record of `src` can say which record of `t` is meant, the likeliest first. */
export function matchChoices(src: TableHere | undefined, t: TableHere | undefined): (Option & { likely: number })[] {
  if (!src || !t) return [];
  const one = plain(t.one), about = (f: FieldHere): boolean => [plain(f.words), plain(f.name)].some((w) => w === one || w === `${one} name` || w.split(" ").includes(one));
  const all: (Option & { likely: number })[] = [];
  // A link holds the record itself, and only one of its own app can be linked to.
  if (src.appId === t.appId) for (const f of src.fields) if (f.type === "link") all.push({ value: `${LINKED} ${f.name}`, label: `The one in its “${f.words}”`, likely: about(f) ? 9 : 3 });
  for (const f of src.fields) {
    if (!namesIt(f) || (f.type === "text" && saysWho(f.name) && !about(f))) continue;
    if (f.name === src.title) all.push({ value: `${t.title} ${f.name}`, label: "The one with the same name", likely: about(f) || src.one === t.one ? 8 : 2 });
    // It was picked from an app's list, most likely this one's.
    else if (f.fixed) all.push({ value: `${t.title} ${f.name}`, label: `The one in its “${f.words}”`, likely: about(f) ? 9 : 2 });
    else all.push({ value: `${t.title} ${f.name}`, label: `The one named in its “${f.words}”`, likely: about(f) ? 8 : f.type === "text" ? 1 : 0 });
  }
  for (const f of src.fields) {
    const same = f.name === src.title ? undefined : t.fields.find((x) => x.name !== t.title && (namesIt(x) || x.type === "number") && x.type === f.type && (x.name === f.name || plain(x.words) === plain(f.words)));
    if (same) all.push({ value: `${same.name} ${f.name}`, label: `The one with the same ${same.words}`, likely: says(same, CODE) ? 7 : 1 });
  }
  return all.sort((a, b) => b.likely - a.likely);
}
const numbers = (t: TableHere | undefined): FieldHere[] => (t?.fields ?? []).filter((f) => f.type === "number");
/** By how much: a number of the record, the ones that count something first, or always the same. */
export const amountChoices = (src: TableHere | undefined): Option[] => [...numbers(src).map((f) => ({ value: `f ${f.name}`, label: `By ${fieldWords(f.words, "its")}`, by: says(f, AMOUNT) ? 0 : says(f, MONEY) ? 2 : 1 })).sort((a, b) => a.by - b.by).map(({ value, label }) => ({ value, label })), { value: "n", label: "By the same number each time" }];
const amountOf = (src: TableHere | undefined): string => { const f = numbers(src).find((x) => says(x, AMOUNT)); return f ? `f ${f.name}` : "n 1"; };
/** What of the record can say what this field gets: a day for a day, somebody for somebody, a number for a number. */
export const fromChoices = (src: TableHere | undefined, f: FieldHere): Option[] => {
  const c = controlOf(f), kind = f.type === "number" ? "number" : c;
  return (src?.fields ?? []).filter((x) => (x.type === "number" ? "number" : controlOf(x)) === kind || (c === "text" && (x.type === "choice" || (x.type === "text" && x.fixed)))).filter(() => kind !== null && kind !== "choice" && kind !== "yesno").map((x) => ({ value: `f ${x.name}`, label: upper(fieldWords(x.words, "its")) }));
};
/** The fields that can be changed in the other table: a number can always go up and down. Not the one it is found by. */
export const otherFields = (t: TableHere | undefined, match: string): FieldHere[] => (t?.fields ?? []).filter((f) => f.name !== t?.title && f.name !== match.split(" ")[0] && (f.type === "number" || controlOf(f) !== null));
export const howChoices = (src: TableHere | undefined): { value: OtherStep["how"]; label: string }[] => [{ value: "down", label: "Goes down" }, { value: "up", label: "Goes up" }, ...(numbers(src).length ? [{ value: "to" as const, label: "Becomes the same as" }] : [])];
export function firstChange(f: FieldHere, src: TableHere | undefined): Pick<OtherDraft, "how" | "sets"> {
  return f.type === "number" ? { how: says(f, STOCK) ? "down" : "up", sets: [{ field: f.name, now: amountOf(src) }] } : { how: "to", sets: [firstSet(f, false)] };
}
/** A number is said in another way: what it gets stays where it can. */
export const withHow = (how: OtherStep["how"], now: string, src: TableHere | undefined): string => (how !== "to" || now.startsWith("f ") ? now || "n 1" : `f ${numbers(src)[0]?.name ?? ""}`);

/** The other tables a rule about `from` can change, by how likely it is that they go together. */
const others = (tables: readonly TableHere[] | undefined, from: string): TableHere[] => (tables ?? []).filter((t) => tableId(t) !== from && otherFields(t, "").length > 0);
const like = (src: TableHere | undefined, t: TableHere): number => (matchChoices(src, t)[0]?.likely ?? -1) + (numbers(t).some((f) => says(f, STOCK)) ? 0.5 : 0);
export const otherTables = (tables: readonly TableHere[] | undefined, from: string): TableHere[] => { const src = tableAt(tables, from); return others(tables, from).filter((t) => matchChoices(src, t).length > 0); };
/** The other table is chosen, and with it what most want of it. */
export function firstOther(tables: readonly TableHere[] | undefined, from: string, table?: string): OtherDraft {
  const src = tableAt(tables, from), all = otherTables(tables, from), t = table === undefined ? [...all].sort((a, b) => like(src, b) - like(src, a))[0] : tableAt(tables, table);
  if (!src || !t) return { ...NO_OTHER, table: table ?? "" };
  const match = matchChoices(src, t)[0]?.value ?? "", fields = otherFields(t, match), f = fields.find((x) => x.type === "number" && says(x, STOCK)) ?? fields.find((x) => x.type === "number") ?? fields[0];
  return { table: tableId(t), match, ...(f ? firstChange(f, src) : { how: "to", sets: [] }) };
}

export function otherOf(s: OtherDraft, from: string, tables: readonly TableHere[] | undefined, people: readonly Actor[]): object {
  const t = tableAt(tables, s.table), src = tableAt(tables, from), [to = "", at = ""] = s.match.split(" "), set = s.sets[0];
  const words = (x: TableHere | undefined, name: string) => x?.fields.find((f) => f.name === name)?.words;
  const now = set?.now ?? "", value = typed(now, people, src);
  return {
    do: "other", ...(t ? named(t) : {}), match: { field: to, words: to === LINKED ? "" : words(t, to), from: at, fromWords: words(src, at) }, field: set?.field, words: words(t, set?.field ?? ""), how: s.how,
    ...(s.how === "to" ? { value } : { by: now.startsWith("n ") ? Number(now.slice(2)) : value }),
  };
}
export const otherDraft = (s: OtherStep): OtherDraft => ({ table: `${s.app.id} ${s.table}`, match: `${s.match.field} ${s.match.from}`, how: s.how, sets: [{ field: s.field, now: s.how === "to" ? kept(s.value) : typeof s.by === "number" ? `n ${s.by}` : `f ${s.by.from}` }] });

/** The fields such a rule names, by the table they are in, so that it can be opened and kept where they are gone. */
export function otherSays(was: RuleWords): { at: RecordWhen | LineWhen | OtherStep; field: FieldHere }[] {
  const { when } = was, num = (name: string, words: string): FieldHere => ({ name, words, type: "number" });
  if (when.on !== "record") return [];
  return [
    ...(isLine(when) ? [{ at: when, field: num(when.field, when.words) }] : []),
    ...was.does.flatMap((s) => {
      if (s.do !== "other") return [];
      const from = s.how === "to" ? s.value : s.by, linked = s.match.field === LINKED;
      return [
        { at: when, field: { name: s.match.from, words: s.match.fromWords, type: linked ? "link" : "text" } }, ...(linked ? [] : [{ at: s, field: { name: s.match.field, words: s.match.words, type: "text" } }]),
        ...(typeof from === "object" && "from" in from && s.how !== "to" ? [{ at: when, field: num(from.from, from.words) }] : []), ...(s.how !== "to" ? [{ at: s, field: num(s.field, s.words) }] : []),
      ];
    }),
  ];
}

/** The tables with what a rule still names in them, as far as it tells. */
export function withOthers(tables: readonly TableHere[], was: RuleWords | null): TableHere[] {
  const all = [...tables];
  for (const { at, field } of was ? otherSays(was) : []) {
    const i = all.findIndex((t) => t.appId === at.app.id && t.table === at.table), t = all[i];
    if (!t) all.push({ appId: at.app.id, app: at.app.name, table: at.table, one: at.one, many: `${at.one} records`, title: "", fields: [field] });
    else if (!t.fields.some((f) => f.name === field.name)) all[i] = { ...t, fields: [...t.fields, field] };
  }
  return all;
}

/** Two apps of the team that belong together, for the ideas: something is counted in one, and there is a stock of it in the other. */
export function stockIdea(tables: readonly TableHere[] | undefined): { from: TableHere; to: TableHere; step: OtherDraft } | null {
  for (const from of tables ?? []) for (const to of otherTables(tables, tableId(from))) {
    const step = firstOther(tables, tableId(from), tableId(to));
    if (step.how === "down" && step.sets[0]?.now.startsWith("f ") && (matchChoices(from, to)[0]?.likely ?? 0) >= 7) return { from, to, step };
  }
  return null;
}
/** The first table that keeps a stock, and the number it is in. */
export function stockTable(tables: readonly TableHere[] | undefined): { t: TableHere; field: FieldHere } | null {
  for (const t of tables ?? []) { const field = numbers(t).find((f) => says(f, STOCK) && !says(f, MONEY)); if (field && /\b(?:stock|on hand|left|available|remaining|inventory|in store)\b/.test(plain(field.words))) return { t, field }; }
  return null;
}
