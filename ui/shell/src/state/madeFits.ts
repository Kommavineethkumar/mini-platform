// What an app made in Builder says of a field beside its kind (docs/design/builder-app-forms.md, "What fits and what a record starts
// with"), for a record that is added outside the app: what fits ("1 to 5"), what no two records share, and what a new one starts with.
// The words are those the app's own form uses (apps/builder/src/core/app/fieldRules.ts, records.ts `rules`). A rule that cannot be read
// here holds nothing up. Pure.
import { an, recordName, type MadeField, type MadeTable } from "@mini/sdk/madeRecords";
import { YES, type Answers } from "@mini/types/requestForm";

type Side = { n: number } | { now: true } | { field: MadeField };
type Op = ">=" | ">" | "<=" | "<";
interface Rule { length: boolean; all: { op: Op; to: Side }[] }
const isDay = (f: MadeField): boolean => f.type === "date" || f.type === "datetime";
const COUNT = /\s(?:characters|letters)\b/i;

function readRule(f: MadeField, fields: readonly MadeField[]): Rule | null {
  const said = f.rule ?? "", length = (f.type === "text" || f.type === "long") && COUNT.test(said), words = said.replace(COUNT, "").trim();
  if (!said || !(length || f.type === "number" || isDay(f))) return null;
  const side = (s: string | undefined): Side | null => {
    const n = Number((s || "x").replace(/,/g, ""));
    if ((length || f.type === "number") && Number.isFinite(n)) return { n };
    if (length) return null;
    if (isDay(f) && /^(?:today|now)$/i.test(s ?? "")) return { now: true };
    const other = fields.find((o) => o.name !== f.name && o.name.toLowerCase() === s?.toLowerCase());
    return other && (f.type === "number" ? other.type === "number" : isDay(other)) ? { field: other } : null;
  };
  const pairs = ((): [Op, string | undefined][] => {
    const between = /^(?:from |between )?(\S+) (?:to|and) (\S+)$/i.exec(words), or = /^(\S+) or (?:(more|later|after|above)|less|earlier|before|below)$/i.exec(words);
    if (between) return [[">=", between[1]], ["<=", between[2]]];
    if (or) return [[or[2] ? ">=" : "<=", or[1]]];
    const least = /^(?:(at least|not before)|at most|not after|up to) (\S+)$/i.exec(words), more = /^(?:(more than|after|over)|less than|before|under) (\S+)$/i.exec(words);
    return least ? [[least[1] ? ">=" : "<=", least[2]]] : more ? [[more[1] ? ">" : "<", more[2]]] : [];
  })();
  const all = pairs.flatMap(([op, s]) => { const to = side(s); return to ? [{ op, to }] : []; });
  return all.length && all.length === pairs.length ? { length, all } : null;
}
/** The rule as a person reads it: another field by its words. Nothing for one that is not held here. */
export function ruleWords(f: MadeField, fields: readonly MadeField[]): string {
  const rule = readRule(f, fields);
  return rule ? rule.all.reduce((s, { to }) => ("field" in to ? s.replace(new RegExp(`\\b${to.field.name}\\b`, "i"), to.field.words) : s), f.rule ?? "") : "";
}

const two = (n: number): string => String(n).padStart(2, "0");
const clock = (at: Date): string => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
const number = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 20 });

/** What does not fit, by field, in the app's own words. */
export function unfitting(fields: readonly MadeField[], answers: Answers, now: Date): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = answers[f.name]?.trim(), rule = v ? readRule(f, fields) : null, name = `The ${f.words}`;
    if (!v || !rule) continue;
    const [low, high] = rule.all, both = low && high && "n" in low.to && "n" in high.to ? [number(low.to.n), number(high.to.n)] : null;
    for (const { op, to } of rule.all) {
      const other = "field" in to ? to.field : null, w = "n" in to ? to.n : other ? answers[other.name]?.trim() : clock(now), words = isDay(f);
      if (w === undefined || w === "") continue;
      // A day against a moment: the day alone counts.
      const most = Math.min(v.length, String(w).length), a = rule.length ? v.length : words ? v.slice(0, most) : Number(v), b = words ? String(w).slice(0, most) : Number(w);
      if (Number.isNaN(a) || Number.isNaN(b) || (op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : a < b)) continue;
      const than = "n" in to ? number(to.n) : other ? `the ${other.words}` : v.length > 10 ? "now" : "today";
      out[f.name] = rule.length ? `${name} takes ${both ? both.join(" to ") : `${op === ">=" ? "at least" : op === ">" ? "more than" : op === "<=" ? "at most" : "fewer than"} ${than}`} characters. This has ${number(v.length)}.`
        : both ? `${name} must be from ${both[0]} to ${both[1]}.`
        : words ? `${name} ${op === ">=" ? "cannot be before" : op === ">" ? "must be after" : op === "<=" ? "cannot be after" : "must be before"} ${than}.`
        : op === ">=" ? (other ? `${name} cannot be less than ${than}.` : `${name} must be ${than} or more.`)
        : op === "<=" ? (other ? `${name} cannot be more than ${than}.` : `${name} must be ${than} or less.`)
        : `${name} must be ${op === ">" ? "more" : "less"} than ${than}.`;
      break;
    }
  }
  return out;
}

/** What a new record starts with, as answers. What only somebody in the app's page knows (their name, the record before) is not said here. */
export function startsWith(fields: readonly MadeField[], now: Date): Answers {
  return Object.fromEntries(fields.flatMap((f): [string, string][] => {
    const s = f.start;
    if (!s || f.fixed) return [];
    if (f.type === "yesno") return s === "yes" ? [[f.name, YES]] : [];
    if (f.type === "number") return Number.isFinite(Number(s)) ? [[f.name, s]] : [];
    if (f.type === "choice") return f.options?.includes(s) ? [[f.name, s]] : [];
    if (!isDay(f)) return f.type === "link" || f.type === "list" ? [] : [[f.name, s]];
    const days = /^in (\d{1,4}) days?$/.exec(s)?.[1];
    if (!days && s !== "today" && s !== "now") return [];
    const at = new Date(now);
    at.setDate(at.getDate() + Number(days ?? 0));
    return [[f.name, clock(at).slice(0, f.type === "date" ? 10 : 16)]];
  }));
}

/** Why this cannot be added: another record has a value that no two may have. `there`: the records as they are kept. */
export function twinOf(t: MadeTable, unique: readonly MadeField[], set: Record<string, unknown>, there: readonly unknown[]): string | null {
  const as = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim().toLowerCase() : "");
  for (const f of unique) {
    const mine = as(set[f.name]), twin = mine ? there.find((r) => typeof r === "object" && r !== null && as((r as Record<string, unknown>)[f.name]) === mine) : undefined;
    if (twin) return `There is already ${an(t.one)} with the ${f.words} “${String(set[f.name]).trim().slice(0, 60)}”${f.name === t.title ? "" : `: ${recordName(t, twin)}`}.`;
  }
  return null;
}
