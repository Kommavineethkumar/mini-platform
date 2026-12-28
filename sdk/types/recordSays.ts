// What an app made in Builder says of its fields beside their kinds, for Mini's own window, which changes shared records as the app's page
// would (docs/design/builder-app-forms.md): what fits, what a new record starts with, and what an option was called before. It stands in
// `x-record.says` of the app's list action. An app's words are somebody else's: what is not in the expected shape is left out. Pure.

/** What a value is held against: a number, the day or moment it is, or another field of the same record. */
export type RuleSide = { number: number } | { now: true } | { field: string };
export interface FieldRule {
  op: ">=" | ">" | "<=" | "<";
  to: RuleSide;
  /** Of a text: how long it is, not what it says. */
  length?: true;
}
export interface FieldSays {
  checks?: FieldRule[];
  /** "today", "in 7 days", an option, a number, yes or no. */
  start?: string | number | boolean;
  /** What an option was called before, and what it is called now. */
  was?: Record<string, string>;
}
export type Says = Readonly<Record<string, FieldSays>>;
interface Of { name: string; type: string; words?: string; options?: readonly string[] }
type Values = Readonly<Record<string, unknown>>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isDay = (type: string) => type === "date" || type === "datetime";
const IN = /^(?:today|now|in ([1-9]\d{0,3}) days?)$/;

function rule(v: unknown, of: Of, fields: readonly Of[]): FieldRule | null {
  if (!isObj(v) || !isObj(v.to) || !(v.op === ">=" || v.op === ">" || v.op === "<=" || v.op === "<")) return null;
  const { number, now, field } = v.to, length = v.length === true, words = of.type === "text" || of.type === "long", other = fields.find((f) => f.name === field && f.name !== of.name);
  if (length !== words || (!words && of.type !== "number" && !isDay(of.type))) return null;
  const to: RuleSide | null = typeof number === "number" && Number.isFinite(number) && !isDay(of.type) ? { number } : now === true && isDay(of.type) ? { now } : other && (isDay(of.type) ? isDay(other.type) : !words && other.type === "number") ? { field: other.name } : null;
  return to && { op: v.op, to, ...(length ? { length } : {}) };
}
function start(v: unknown, of: Of): FieldSays["start"] {
  if (of.type === "yesno") return typeof v === "boolean" ? v : undefined;
  if (of.type === "number") return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string" || !v.trim() || v.length > 120) return undefined;
  return (isDay(of.type) ? IN.test(v) : of.type === "choice" ? !!of.options?.includes(v) : of.type === "text" || of.type === "long") ? v : undefined;
}
/** `says` of a table with these fields; nothing where it says nothing that fits them. */
export function readSays(v: unknown, fields: readonly Of[]): Says | undefined {
  const out = Object.fromEntries((isObj(v) ? fields : []).flatMap((f): [string, FieldSays][] => {
    const said = isObj(v) && Object.hasOwn(v, f.name) ? v[f.name] : null;
    if (!isObj(said)) return [];
    const checks = (Array.isArray(said.checks) ? said.checks.slice(0, 2) : []).flatMap((r) => rule(r, f, fields) ?? []), first = start(said.start, f);
    const was = Object.fromEntries((f.type === "choice" && isObj(said.was) ? Object.entries(said.was).slice(0, 60) : []).filter((e): e is [string, string] => typeof e[1] === "string" && !!f.options?.includes(e[1]) && !f.options.includes(e[0])));
    const one: FieldSays = { ...(checks.length ? { checks } : {}), ...(first === undefined ? {} : { start: first }), ...(Object.keys(was).length ? { was } : {}) };
    return Object.keys(one).length ? [[f.name, one]] : [];
  }));
  return Object.keys(out).length ? out : undefined;
}

/** The fields with what their options were called before, for whoever asks what an option means (recordLinks.ts `doneIn`). */
export const withWas = <F extends { name: string }>(fields: F[], says: Says | undefined): (F & { was?: Record<string, string> })[] =>
  fields.map((f) => { const was = says?.[f.name]?.was; return was ? { ...f, was } : f; });

/** An option by the name it has now. */
export const optionNow = (says: Says | undefined, field: string, v: unknown): unknown => {
  const was = typeof v === "string" ? says?.[field]?.was : undefined;
  return was && Object.hasOwn(was, v as string) ? was[v as string] : v;
};
/** A record with every option under the name it has now; the same one where all are. */
export function optionsNow<T extends Values>(says: Says | undefined, value: T): T {
  const turned = Object.keys(says ?? {}).filter((f) => optionNow(says, f, value[f]) !== value[f]);
  return turned.length ? { ...value, ...Object.fromEntries(turned.map((f) => [f, optionNow(says, f, value[f])])) } : value;
}

const two = (n: number) => String(n).padStart(2, "0");
const clock = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
/** What the form for a new record starts with. */
export function startsWith(says: Says | undefined, fields: readonly Of[], now = new Date()): Record<string, string | number | boolean> {
  return Object.fromEntries(fields.flatMap((f): [string, string | number | boolean][] => {
    const v = says?.[f.name]?.start;
    if (v === undefined || !isDay(f.type)) return v === undefined ? [] : [[f.name, v]];
    const at = new Date(now);
    at.setDate(at.getDate() + Number(IN.exec(String(v))?.[1] ?? 0));
    return [[f.name, clock(at).slice(0, f.type === "date" ? 10 : 16)]];
  }));
}

const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 20 });
const none = (v: unknown) => v === undefined || v === null || v === "";
/**
 * Why the app would not keep this, in the words its own form has for it (apps/builder/src/core/app/records.ts `fits`), or null. Only what
 * is new is held against anything: `before` are the records it may be as before, so a day that has passed since is in nobody's way.
 */
export function misfit(says: Says | undefined, fields: readonly Of[], to: Values, before: readonly Values[], now = new Date()): string | null {
  for (const f of fields) {
    const checks = says?.[f.name]?.checks ?? [], v = to[f.name];
    for (const { op, to: side, length } of checks) {
      const other = "field" in side ? fields.find((o) => o.name === side.field) : undefined, w = "number" in side ? side.number : other ? to[other.name] : clock(now);
      if (none(v) || none(w) || before.some((r) => r[f.name] === v && (!other || r[other.name] === w))) continue;
      const words = typeof v === "string" && !length, most = words ? Math.min(v.length, String(w).length) : 0;
      const a = length ? String(v).length : words ? v.slice(0, most) : Number(v), b = words ? String(w).slice(0, most) : Number(w);
      if (op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : a < b) continue;
      const name = `The ${f.words ?? f.name}`, [low, high] = checks, ends = low && high && "number" in low.to && "number" in high.to ? [number(low.to.number), number(high.to.number)] : null;
      const than = "number" in side ? number(side.number) : other ? `the ${other.words ?? other.name}` : String(v).length > 10 ? "now" : "today";
      if (length) return `${name} takes ${ends ? `${ends[0]} to ${ends[1]}` : `${{ ">=": "at least", ">": "more than", "<=": "at most", "<": "fewer than" }[op]} ${than}`} characters. This has ${number(Number(a))}.`;
      if (ends) return `${name} must be from ${ends[0]} to ${ends[1]}.`;
      if (words) return `${name} ${{ ">=": "cannot be before", ">": "must be after", "<=": "cannot be after", "<": "must be before" }[op]} ${than}.`;
      if (op === ">" || op === "<") return `${name} must be ${op === ">" ? "more" : "less"} than ${than}.`;
      return other ? `${name} cannot be ${op === ">=" ? "less" : "more"} than ${than}.` : `${name} must be ${than} or ${op === ">=" ? "more" : "less"}.`;
    }
  }
  return null;
}
