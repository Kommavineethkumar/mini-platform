// "The bar knows the pane", numbers and times in plain words (Labs: `labs.bar`; design hub command.html#bar: "Type plain
// words ... the result is previewed in the pane before you commit"). Pure.
//
// barWords.ts puts the words after a pane's verb into the action's one free-text field. A number has no such field: "start
// 25" over Focus, "go to page 12" over the Reader or "open line 40" over the Editor found no row, because the field they
// mean is a number. Here the words after the verb are read as a number or a length of time and put into the action's
// number field that fits them: a time goes into a minutes or seconds field (converted, "1 hour" is 60 minutes), "page 12"
// into a page field, "line 40" into a line field, and a bare number into the action's one plain number field. Only a
// number the field takes (whole for a whole-number field, within its bounds) makes a row. Nothing runs, is stored or is
// sent for it; the row is the action's own form with the number in it, and only the person's press runs it.

/** What the words after the verb say, before any field is chosen. */
export type NumberWords =
  | { kind: "time"; seconds: number; said: string }
  | { kind: "page" | "line"; value: number; said: string }
  | { kind: "plain"; value: number; said: string };

/** The longest number taken (nine digits before the point): a longer run of digits is not a count, a page or a time. */
const NUM = "(\\d{1,9}(?:\\.\\d{1,4})?)";
const SECOND = ["s", "sec", "secs", "second", "seconds"];
const MINUTE = ["m", "min", "mins", "minute", "minutes"];
const HOUR = ["h", "hr", "hrs", "hour", "hours"];
const LINE = ["line", "ln", "ln."];
const UNIT_SECONDS = new Map<string, number>([...SECOND.map((u) => [u, 1] as const), ...MINUTE.map((u) => [u, 60] as const), ...HOUR.map((u) => [u, 3600] as const)]);

const one = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Read the words after the verb as a number or a time, or null. Takes "25", "25 minutes", "25m", "1 hour", "1h30",
 * "1 hour 30 minutes", "hour" (from "an hour", whose "an" is already skipped), "half an hour", "page 12", "p. 12" and
 * "line 40". Never a negative number, never more than nine digits.
 */
export function readNumberWords(words: string): NumberWords | null {
  const said = words.replace(/\s+/g, " ").trim();
  const s = one(words);
  if (!s) return null;
  let m = new RegExp(`^${NUM}$`).exec(s);
  if (m?.[1]) return { kind: "plain", value: Number(m[1]), said };
  if (s === "half an hour" || s === "half hour") return { kind: "time", seconds: 1800, said };
  if (s === "hour") return { kind: "time", seconds: 3600, said };
  if (s === "minute") return { kind: "time", seconds: 60, said };
  // "page 12", "p. 12", "line 40": the unit comes first.
  m = /^(page|p\.?|pg\.?|line|ln\.?)\s*(\d{1,9})$/.exec(s);
  if (m?.[1] && m[2]) return { kind: LINE.includes(m[1]) ? "line" : "page", value: Number(m[2]), said };
  // "1h30", "1h 30m", "1 hour 30 minutes", "1 hour and 30 minutes", "2 hours 5".
  m = new RegExp(`^${NUM}\\s*(?:h|hr|hrs|hour|hours)\\s*(?:and\\s+)?(\\d{1,2})\\s*(?:m|min|mins|minute|minutes)?$`).exec(s);
  if (m?.[1] && m[2] && Number(m[2]) < 60) return { kind: "time", seconds: Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60), said };
  // "25 minutes", "25m", "90 s", "1.5 hours".
  m = new RegExp(`^${NUM}\\s*([a-z.]+)$`).exec(s);
  const unit = m?.[2] ? UNIT_SECONDS.get(m[2]) : undefined;
  if (m?.[1] && unit !== undefined) return { kind: "time", seconds: Math.round(Number(m[1]) * unit), said };
  return null;
}

/** A number field of an action's input schema, as far as the words care. */
interface NumberProp { type: "integer" | "number"; minimum?: number; maximum?: number; title?: string }

/** Which kind of number a field holds, from its name: a length in minutes or seconds, a page, a line, or a plain count. */
export type FieldKind = "minutes" | "seconds" | "page" | "line" | "plain";

/**
 * Number fields that are plumbing, never a number a person types after a verb: ids and hashes, guards (`expected…`,
 * `keptAt`), clocks and offsets, budgets, limits and sizes. A bare number never goes into one; a unit never names one.
 */
const PLUMBING = /(^ids?$|hash|^ref$|expected|kept|since|scheduled|offset|^tz|budget|ttl|depth|threshold|bytes|^limit$|^seq)/i;
/** The same for camel-case names: `taskId`, `sentAt`, `maxSteps`, `minScore`. */
const PLUMBING_CAMEL = /(Ids?$|At$|^max[A-Z]|^min[A-Z])/;

/** The kind of number field `key` holds, or null for a field the words never fill. */
export function fieldKind(key: string): FieldKind | null {
  if (PLUMBING.test(key) || PLUMBING_CAMEL.test(key)) return null;
  if (/^(minutes|mins?|duration|durationMin(ute)?s?|lengthMin(ute)?s?)$/i.test(key) || /[a-z]Minutes$/.test(key)) return "minutes";
  if (/^(seconds|secs?)$/i.test(key) || /[a-z](Seconds|Sec|Secs)$/.test(key)) return "seconds";
  if (/^page$/i.test(key)) return "page";
  if (/^line$/i.test(key)) return "line";
  return "plain";
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function numberProp(p: unknown): NumberProp | null {
  if (!isObj(p) || (p.type !== "integer" && p.type !== "number") || p.enum !== undefined || p.const !== undefined) return null;
  return {
    type: p.type,
    minimum: typeof p.minimum === "number" ? p.minimum : undefined,
    maximum: typeof p.maximum === "number" ? p.maximum : undefined,
    title: typeof p.title === "string" && p.title.trim() ? p.title.trim() : undefined,
  };
}

/** The number fields of an input schema the words may fill, by kind, in schema order. */
export function numberFields(input: unknown): { key: string; kind: FieldKind; prop: NumberProp }[] {
  const props = isObj(input) && isObj(input.properties) ? input.properties : null;
  if (!props) return [];
  const out: { key: string; kind: FieldKind; prop: NumberProp }[] = [];
  for (const [key, raw] of Object.entries(props)) {
    const prop = numberProp(raw);
    const kind = prop ? fieldKind(key) : null;
    if (prop && kind) out.push({ key, kind, prop });
  }
  return out;
}

/** What a number seed puts in the form: the field, the value as the form holds it, and how the row and the line say it. */
export interface NumberFill {
  key: string;
  /** The value as text, as the form holds it ("25"). */
  text: string;
  /** How the row's title says it: "25 minutes", "page 12", "line 40", "Importance 3". */
  shown: string;
  /** The words as typed, when they say it another way than the value ("1 hour" for 60 minutes); null otherwise. */
  said: string | null;
  /** Whether the words named a unit or a field ("page 12", "25 minutes"), so they win over a free-text field. */
  named: boolean;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Whether field `prop` takes `n`: a whole number for a whole-number field, and within its bounds. */
function takes(prop: NumberProp, n: number): boolean {
  if (!Number.isFinite(n) || n < 0) return false;
  if (prop.type === "integer" && !Number.isInteger(n)) return false;
  if (prop.minimum !== undefined && n < prop.minimum) return false;
  if (prop.maximum !== undefined && n > prop.maximum) return false;
  return true;
}

/** The plain name of a field for the row, from its title or its key ("fontPx" → "Font px"). */
function fieldName(key: string, prop: NumberProp): string {
  if (prop.title) return prop.title;
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : key;
}

/**
 * The number field `words` fill in an action with input schema `input`, or null. A time fills the one minutes or seconds
 * field; "page 12" the page field and "line 40" the line field; a bare number the one number field the action has that
 * is not plumbing (a plain count, a page, a line, or a length in minutes or seconds). Two fields of the kind asked for,
 * or a number the field does not take, make none.
 */
export function numberFill(input: unknown, words: string): NumberFill | null {
  const read = readNumberWords(words);
  if (!read) return null;
  const fields = numberFields(input);
  const only = <T>(xs: readonly T[]): T | null => (xs.length === 1 ? (xs[0] ?? null) : null);
  if (read.kind === "time") {
    const f = only(fields.filter((x) => x.kind === "minutes" || x.kind === "seconds"));
    if (!f) return null;
    const n = f.kind === "minutes" ? read.seconds / 60 : read.seconds;
    if (!takes(f.prop, n)) return null;
    const shown = f.kind === "minutes" ? plural(n, "minute", "minutes") : plural(n, "second", "seconds");
    return { key: f.key, text: String(n), shown, said: one(read.said) === one(shown) ? null : read.said, named: true };
  }
  if (read.kind === "page" || read.kind === "line") {
    const f = only(fields.filter((x) => x.kind === read.kind));
    if (!f || !takes(f.prop, read.value)) return null;
    return { key: f.key, text: String(read.value), shown: `${read.kind} ${read.value}`, said: null, named: true };
  }
  const f = only(fields);
  if (!f || !takes(f.prop, read.value)) return null;
  const n = read.value;
  const shown = f.kind === "minutes" ? plural(n, "minute", "minutes") : f.kind === "seconds" ? plural(n, "second", "seconds") : f.kind === "page" || f.kind === "line" ? `${f.kind} ${n}` : `${fieldName(f.key, f.prop)} ${n}`;
  return { key: f.key, text: String(n), shown, said: null, named: false };
}
