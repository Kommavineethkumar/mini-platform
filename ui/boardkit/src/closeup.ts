// A close-up: one idea of the work, shown low down. The order things happen in, two sides next to each other, the words of a source,
// what a whole is made of, numbers side by side. An agent names the kind and gives real words and values; this reads them, forgives
// small slips, holds them to a size and works out what can be worked out. The drawing is in closeupDraw.ts. An agent never sends a
// drawing, so a small model can fill one in as well as a large one. The kinds are about shapes of thought, not about one trade: a
// kind that only fits one sort of work has no place here.
import { type Mark, markOf, written } from "./amounts";

export interface Moment { name: string; /** A time, a date, or a short word that stands before it. */ when?: string; note?: string }
export type Closeup =
  | { is: "steps"; items: Moment[]; /** The one it is about, from 1. */ pick?: number }
  | { is: "compare"; items: [side: string, points: string[]][]; pick?: string }
  | { is: "quote"; text: string; mark?: string[]; from?: string }
  | { is: "parts"; whole?: string; items: [name: string, amount: number][] | [name: string, holds: string[]][]; unit?: string; pick?: string }
  | { is: "bars"; items: [name: string, amount: number][]; unit?: string; pick?: string; /** A line that none, or all, should pass. */ limit?: { name: string; at: number } }
  | { is: "table"; columns: string[]; rows: string[][]; use?: string[]; /** The row it is about, from 1. */ pick?: number; /** How records are kept together, where that is the point. */ by?: "rows" | "columns" }
  | { is: "lanes"; count: number; label?: string; safe?: number; into?: string }
  | { is: "batches"; total: number; size: number; unit?: string }
  | { is: "sample"; take: number; oneIn: number; unit?: string };
export type CloseupKind = Closeup["is"];

/** What the guide says of each kind: when to use it, and an example an agent can copy. Each example is from another sort of work. */
export const CLOSEUPS: Readonly<Record<CloseupKind, { for: string; example: string }>> = {
  steps: { for: "things in order: how it happens, a plan, a path. Put a time or date in front where there is one", example: '{"is": "steps", "items": {"May 3": "Posters go up", "May 20": "Sign-up closes", "Jun 5": "The fair"}, "pick": "May 20"}' },
  compare: { for: "two or three sides in words: before and after, or options", example: '{"is": "compare", "items": {"Now": ["Seven screens", "Asks for a phone number"], "New": ["Three screens", "Email only"]}, "pick": "New"}' },
  quote: { for: "the exact words of a document, page or message, with the words that matter in mark", example: '{"is": "quote", "text": "Either party may end this lease with 90 days\' notice.", "mark": ["90 days"], "from": "Lease, clause 12"}' },
  parts: { for: "what a whole is made of. Amounts, and Mini works out the shares; or a list of what each part holds", example: '{"is": "parts", "whole": "Budget", "items": {"Hall": 3200, "Food": 1900, "Printing": 400}, "unit": "$"}' },
  bars: { for: "two to six numbers side by side, with a limit if there is one", example: '{"is": "bars", "items": {"Large photos": 480, "Small photos": 38}, "unit": "MB", "limit": {"name": "Room on the phone", "at": 256}}' },
  table: { for: "a few rows with the same facts. use names the columns that matter, pick the row", example: '{"is": "table", "columns": ["Place", "Price", "Train"], "rows": [["Farm stay", "$4,100", "2 h 45"], ["City hotel", "$6,900", "50 min"]], "pick": "Farm stay"}' },
  lanes: { for: "work that several do at once, up to 24. safe is how many is still fine", example: '{"is": "lanes", "count": 3, "safe": 4, "label": "writers", "into": "One report"}' },
  batches: { for: "many small things handled in groups; Mini works out how many groups", example: '{"is": "batches", "total": 9200, "size": 500, "unit": "letters"}' },
  sample: { for: "checking a few of many; Mini works out how often that would notice a mistake", example: '{"is": "sample", "take": 200, "oneIn": 50, "unit": "answers"}' },
};
export const CLOSEUP_KINDS = Object.keys(CLOSEUPS) as CloseupKind[];
/** The most of each thing in one drawing, and the longest texts, in characters. */
export const CLOSEUP_MAX = { steps: 8, sides: 3, points: 5, parts: 8, holds: 5, bars: 6, rows: 8, columns: 8, marks: 4, quote: 320, text: 90, name: 40, short: 22, unit: 44, lanes: 24, number: 1e15 } as const;
const M = CLOSEUP_MAX;
/** What is left of a total when its parts do not fill it. */
export const REST = "The rest";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** One line of text, cut with a dot at its end when it is too long. */
function clip(v: unknown, most: number): string {
  const t = (typeof v === "string" ? v.slice(0, 4000) : typeof v === "number" && Number.isFinite(v) ? String(v) : "").replace(/\s+/g, " ").trim();
  return t.length <= most ? t : `${t.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}
/** What is known of an amount from what stands around it, and who hears when it could be read in two ways. */
interface How { mark?: Mark; money?: boolean; told?: (what: string) => void }
const hold = (n: number): number => Math.max(-M.number, Math.min(M.number, n));
const isMoney = (v: unknown): boolean => typeof v === "string" && /\p{Sc}|\bEUR\b|\beuros?\b/iu.test(v.slice(0, 200));
const PERCENT = /\d\s*(?:%|per\s?cent\b)/i;
/** A number, however it was written: 50000, "50,000", "1.234,50 €", "50k rows", "2.3 million", "-$8". "800 m" is a distance and not millions. */
export function count(v: unknown, how: How = {}): number {
  if (typeof v === "number") return hold(v);
  if (typeof v !== "string") return Number.NaN;
  const t = v.slice(0, 200), big = /\d\s*(thousand|million|billion|[kKMB])\b/.exec(t)?.[1] ?? /(?:\p{Sc}\s*[\d.,]*\d[mb]\b|\d[mb](?=\s+\p{L}))/u.exec(t)?.[0].slice(-1);
  const read = written(t, { mark: how.mark, money: how.money || isMoney(t), big: big !== undefined }), n = read.n * ({ t: 1e3, k: 1e3, m: 1e6, b: 1e9 }[big?.[0].toLowerCase() ?? ""] ?? 1);
  const signed = hold(/^\s*(?:\p{Sc}\s*)?[-\u2212\u2013]\s*\p{Sc}?\s*[\d.,]/u.test(t) ? -n : n);
  if (read.unsure) how.told?.(`"${clip(t, M.name)}" was read as ${signed}`);
  return signed;
}
/** The unit that a list of amounts was written with, when it is the same for all: "$" in "$3,200", "€" in "2.000 €", "MB" in "480 MB". */
function unitIn(values: unknown[]): string {
  const units = values.map((v) => (typeof v !== "string" || v.length > 200 ? "" : /^\s*[-\u2212\u2013+]?\s*(\p{Sc})/u.exec(v)?.[1] ?? /\d\s*(?:thousand|million|billion|[kKMB]\b)?\s*(%|[\p{Sc}\p{L}][^\d]{0,15})$/u.exec(v)?.[1]?.trim() ?? ""));
  return units.length && units.every((u) => u === units[0]) ? units[0] : "";
}

const NAME = ["name", "label", "title", "side", "option", "step", "part"], VALUE = ["value", "amount", "count", "number", "points", "holds", "has", "items", "parts", "children", "list", "text", "note", "description"];
const first = (o: Obj, keys: readonly string[]): unknown => { for (const k of keys) if (o[k] != null && o[k] !== "") return o[k]; return undefined; };
/** Text to be split: held to a length, and with no long run of blanks in it, which would make each split slow. */
const plain = (t: string): string => t.slice(0, 4000).replace(/[^\S\n]+/g, " ").replace(/\n[\n ]*/g, "\n").trim();
/** The entries of a list that came as text: one on a line, or parted by a semicolon, an arrow or a comma. */
function entries(t: string): string[] {
  const text = plain(t);
  for (const by of [/\n+/, /\s*;\s*/, /\s*(?:->|→|⇒|=>)\s*/, /,\s+/]) { const out = text.split(by).map((s) => s.replace(/^\s*(?:[-*•]\s+|(?:step\s*)?\d+\s*[.):]\s+)/i, "").trim()).filter(Boolean); if (out.length > 1) return out; }
  return text ? [text] : [];
}
/** A list of names with something each, however it was written: an object, pairs, objects in a list, or lines like "Food: $1,900". */
function pairs(v: unknown, most: number): [unknown, unknown][] {
  if (isObj(v)) return Object.entries(v).slice(0, most);
  return (typeof v === "string" ? entries(v) : Array.isArray(v) ? v.slice(0, most) : []).map((x): [unknown, unknown] => {
    if (Array.isArray(x)) return [x[0], x.length > 2 ? x.slice(1) : x[1]];
    if (isObj(x)) { const name = first(x, NAME), keys = Object.keys(x); return name === undefined && keys.length === 1 ? [keys[0], x[keys[0]]] : [name, first(x, VALUE)]; }
    const m = typeof x === "string" ? /^(.{1,60}?):\s+(.+)$/s.exec(x) : null;
    return m ? [m[1], m[2]] : [x, undefined];
  });
}
/** Short lines out of a list, some text, or an object of facts. What lies deeper than a few levels is left out: a line has no room for it. */
function points(v: unknown, most: number, level = 0): string[] {
  if (level > 3) return [];
  const inner = (x: unknown): string => points(x, most, level + 1).join(", ");
  const list = isObj(v) ? Object.entries(v).slice(0, 40).map(([k, x]) => `${k}: ${isObj(x) || Array.isArray(x) ? inner(x) : clip(x, most)}`) : typeof v === "string" ? plain(v).split(/\n|\s?;\s/) : Array.isArray(v) ? v.slice(0, 40).map((x) => (isObj(x) ? clip(first(x, NAME), most) || inner(x) : Array.isArray(x) ? x.slice(0, 40).map((y) => clip(y, most)).filter(Boolean).join(": ") : x)) : [v];
  return list.map((x) => clip(typeof x === "string" ? x.replace(/^\s*[-*•]\s+/, "") : x, most)).filter(Boolean);
}
/** Which of these was meant, by name, by a part of its name, or by its number from 1. -1: none. */
function which(names: readonly string[], v: unknown): number {
  if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= names.length) return v - 1;
  const say = clip(isObj(v) ? first(v, NAME) : Array.isArray(v) ? v[0] : v, M.text).toLowerCase(), low = names.map((n) => n.toLowerCase());
  if (!say) return -1;
  const same = low.indexOf(say), inside = same < 0 ? low.flatMap((n, i) => (n && (n.includes(say) || say.includes(n)) ? [i] : [])) : [], n = Number(/^(?:step |row |no\.? |#)?(\d{1,2})$/.exec(say)?.[1] ?? 0);
  return same >= 0 ? same : n >= 1 && n <= names.length ? n - 1 : inside.length === 1 ? inside[0] : -1;
}
/** A step as it was written: only words, "08:11 The site went down", ["May 3", "Posters go up"], or an object. */
function moment(sent: unknown): Moment {
  let x = sent;
  for (let i = 0; i < 3 && Array.isArray(x) && x.length === 1; i++) x = x[0];
  if (Array.isArray(x)) return { when: clip(x[0], M.text), name: clip(x[1], M.text), note: clip(x[2], M.text) };
  if (isObj(x)) {
    const when = first(x, ["when", "time", "date", "at", "day"]), name = first(x, NAME) ?? first(x, ["text", "what", "event", "say"]), note = first(x, ["note", "detail", "details", "description", "text", "what"]), keys = Object.keys(x);
    if (name === undefined && keys.length === 1) return { when: clip(keys[0], M.text), name: clip(x[keys[0]], M.text) };
    return { when: clip(when, M.text), name: clip(name, M.text), note: note === name ? "" : clip(note, M.text) };
  }
  const t = clip(x, 200), m = /^(\d{1,2}[:.]\d\d(?:\s?[ap]\.?m\.?)?)\s*[-–—:]?\s+(.+)$/i.exec(t) ?? /^(?=[^:]*\d)([^:]{1,18}(?::\d\d)?):\s+(.+)$/.exec(t);
  return m ? { when: m[1], name: clip(m[2], M.text) } : { name: clip(t, M.text) };
}

/** Other names that models give the kinds. */
const ALSO: Readonly<Record<string, CloseupKind>> = {
  step: "steps", timeline: "steps", path: "steps", process: "steps", sequence: "steps", order: "steps", plan: "steps", schedule: "steps", stages: "steps", phases: "steps", milestones: "steps", journey: "steps", history: "steps", flow: "steps",
  comparison: "compare", versus: "compare", vs: "compare", before_after: "compare", "before/after": "compare", beforeafter: "compare", sides: "compare", options: "compare", pros_cons: "compare", diff: "compare",
  passage: "quote", excerpt: "quote", clause: "quote", citation: "quote", text: "quote", message: "quote", highlight: "quote",
  part: "parts", whole: "parts", breakdown: "parts", split: "parts", tree: "parts", outline: "parts", pie: "parts", donut: "parts", share: "parts", shares: "parts", structure: "parts", composition: "parts",
  rows: "table", columns: "table", records: "table", grid: "table", matrix: "table", workers: "lanes", threads: "lanes", parallel: "lanes", batch: "batches", crates: "batches", groups: "batches",
  chart: "bars", bar: "bars", bar_chart: "bars", numbers: "bars", check: "sample", sampling: "sample",
};
/** The kind that a word stands for. */
export const closeupKind = (word: string): CloseupKind | undefined => (Object.hasOwn(CLOSEUPS, word) ? (word as CloseupKind) : Object.hasOwn(ALSO, word) ? ALSO[word] : undefined);
/** The kind that the fields give away, when none is named. */
const kindOf = (v: Obj): CloseupKind | undefined => (v.columns && v.rows ? "table" : v.mark || v.quote ? "quote" : (v.before && v.after) || (v.left && v.right) ? "compare" : v.whole ? "parts" : v.oneIn ? "sample" : v.total && v.size ? "batches" : undefined);

/** Words between ** and **, or == and ==. In "x**2 + y**2" and "a == b" the same marks are part of the words, and stay. */
const MARKED = [/(?<![\p{L}\p{N}_*)\]])\*\*(?!\s)([^*=]{1,120})(?<!\s)\*\*(?![\p{L}\p{N}_*])/gu, /(?<![\p{L}\p{N}_=)\]])==(?!\s)([^*=]{1,120})(?<!\s)==(?![\p{L}\p{N}_=])/gu];
/** The close-up in what an agent sent, or a sentence it can act on. `left` hears what found no room or could not be read. */
export function readCloseup(v: unknown, left: (what: string) => void = () => {}): Closeup | string {
  if (!isObj(v)) return `closeup must be an object, like ${CLOSEUPS.bars.example}.`;
  const said = clip(v.is ?? v.type ?? v.kind, 40).toLowerCase(), is = said ? closeupKind(said) : kindOf(v);
  const wants = (kind: CloseupKind, what: string): string => `closeup ${kind} needs ${what}, like ${CLOSEUPS[kind].example}.`;
  const room = <T>(list: T[], most: number, what: string): T[] => { if (list.length > most) left(`only the first ${most} ${what} were kept`); return list.slice(0, most); };
  const unit = (values: unknown[], most: number): { unit?: string } => { const u = clip(v.unit, most) || clip(unitIn(values), most); return u ? { unit: u } : {}; };
  /** How these amounts are written, taken together. */
  const how = (values: unknown[]): How => ({ mark: markOf(values), money: [v.unit, ...values].some(isMoney), told: left });
  /** The names with their amounts. What has no number, or no name, is left out and told. */
  const amounts = (list: [unknown, unknown][], as: How): [string, number][] => list.map(([k, n]): [string, number] => [clip(k, M.name), count(n, as)]).filter(([k, n]) => {
    if (k && Number.isNaN(n)) left(`"${k}" has no number, so it was left out`);
    if (!k && Number.isFinite(n)) left("an amount without a name was left out");
    return k && Number.isFinite(n);
  });
  /** How many there are. A share of something is no such number. */
  const many = (x: unknown): number => (typeof x === "string" && PERCENT.test(x.slice(0, 200)) ? Number.NaN : count(x, { told: left }));

  if (is === "steps") {
    const sent = v.items ?? v.steps ?? v.list ?? v.events ?? v.moments, keyed = isObj(sent) ? Object.entries(sent).slice(0, 40).map(([k, x]): unknown => (isObj(x) ? { name: k, ...x } : x == null || x === "" ? k : [k, Array.isArray(x) ? points(x, M.text).join(", ") : x])) : typeof sent === "string" ? entries(sent) : Array.isArray(sent) ? sent.slice(0, 40) : [];
    let items = keyed.map(moment).map((m): Moment => (m.name ? m : { name: m.when ?? "", note: m.note })).filter((m) => m.name);
    // What stands before it is short. Longer words are its name, and the rest is a note.
    if (items.some((m) => (m.when?.length ?? 0) > M.short)) items = items.map((m) => (m.when ? { name: m.when, note: [m.name, m.note].filter(Boolean).join(". ") } : m));
    if (items.length < 2) return wants("steps", "items, two at least");
    items = room(items, M.steps, "steps").map((m) => ({ ...(m.when ? { when: m.when } : {}), name: m.name, ...(m.note ? { note: clip(m.note, M.text) } : {}) }));
    const by = v.pick ?? v.now ?? v.current ?? v.mark ?? v.highlight, name = which(items.map((m) => m.name), by), pick = name >= 0 ? name : which(items.map((m) => m.when ?? ""), by);
    return { is, items, ...(pick >= 0 ? { pick: pick + 1 } : {}) };
  }
  if (is === "compare") {
    if (Array.isArray(v.columns) && Array.isArray(v.rows)) return readCloseup({ ...v, is: "table" }, left);
    let sides = pairs(v.items ?? v.sides ?? v.options, 40);
    for (const [a, b] of [["before", "after"], ["left", "right"], ["old", "new"], ["a", "b"], ["pros", "cons"]]) if (!sides.length && v[a] != null && v[b] != null) sides = [a, b].map((k) => { const x = v[k], own = isObj(x) ? clip(first(x, NAME), M.name) : ""; return [own || k[0].toUpperCase() + k.slice(1), own ? first(x as Obj, VALUE) : x]; });
    if (sides.length > 1 && sides.every(([, x]) => typeof x === "number")) return readCloseup({ ...v, is: "bars", items: sides }, left);
    const items = room(sides, M.sides, "sides").map(([k, x]): [string, string[]] => [clip(k, M.name), room(points(x, M.text), M.points, `points of "${clip(k, M.name)}"`)]).filter(([k, x]) => k && x.length);
    if (items.length < 2) return wants("compare", "items, two sides with a few words each");
    const pick = which(items.map(([k]) => k), v.pick ?? v.better ?? v.chosen);
    return { is, items, ...(pick >= 0 ? { pick: items[pick][0] } : {}) };
  }
  if (is === "quote") {
    const sent = v.text ?? v.quote ?? v.passage ?? v.content ?? v.body, marked: string[] = [];
    let text = (Array.isArray(sent) ? sent.slice(0, 40).filter((x) => typeof x === "string").join(" ") : typeof sent === "string" ? sent : "").slice(0, 8000).replace(/\s+/g, " ").trim();
    // Twice, for one inside the other.
    for (const by of [...MARKED, ...MARKED]) text = text.replace(by, (_, t: string) => { marked.push(t); return t; });
    text = text.replace(/^["“](.*)["”]$/, "$1");
    if (!text) return wants("quote", "text, the exact words");
    const asked = [...marked, ...(Array.isArray(v.mark) ? v.mark : [v.mark ?? v.highlight ?? v.marks]).flat().slice(0, 20).map((m) => clip(m, 160))].filter(Boolean), at = marks(text, asked);
    if (text.length > M.quote) {
      // The part with the words that matter is the part to keep.
      const from = at.length && at[0][1] > M.quote - 20 ? Math.max(0, text.lastIndexOf(" ", at[0][0] - 40)) : 0;
      text = clip(`${from ? "…" : ""}${text.slice(from).trim()}`, M.quote);
      left(`the quote was cut to ${M.quote} characters`);
    }
    const mark = room([...new Set(asked.filter((m) => marks(text, [m]).length))], M.marks, "marks"), from = clip(v.from ?? v.source ?? v.by ?? v.who, 60);
    if (mark.length < new Set(asked).size && asked.length <= M.marks) left("a mark that is not in the quote was left out");
    return { is, text, ...(mark.length ? { mark } : {}), ...(from ? { from } : {}) };
  }
  if (is === "parts") {
    const listed = pairs(v.items ?? v.parts ?? v.children ?? v.shares, 41), sent = listed.filter(([k]) => clip(k, M.name)), whole = clip(v.whole ?? v.title ?? v.name ?? (typeof v.of === "string" && !(count(v.of) > 0) ? v.of : ""), M.name), head = whole ? { whole } : {};
    const isAmount = (x: unknown): boolean => typeof x === "number" || (typeof x === "string" && x.length < 24 && /^\s*(?:about |~|≈)?\p{Sc}?\s*\d/u.test(x));
    const pickOf = (names: string[]): { pick?: string } => { const i = which(names, v.pick); return i >= 0 ? { pick: names[i] } : {}; };
    if (sent.length && sent.every(([, x]) => isAmount(x))) {
      const as = how([...sent.map(([, x]) => x), v.total]), sum = (l: [string, number][]): number => l.reduce((s, [, n]) => s + n, 0), total = count(v.total ?? v.of, as);
      const all = amounts(room(listed, 40, "parts"), as).filter(([k, n]) => { if (n <= 0) left(`"${k}" is ${n < 0 ? "below 0, and no part of a whole can be. It was left out: use bars to show it" : "0, so it was left out"}`); return n > 0; });
      if (total > sum(all) * 1.0001) all.push([REST, total - sum(all)]);
      else if (v.total != null && !(total >= sum(all) * 0.9999)) left(Number.isNaN(total) ? "the total has no number, so it was left out" : "the total is less than its parts together, so it was left out");
      const items = all.length > M.parts ? [...all.slice(0, M.parts - 1), [`${all.length - M.parts + 1} others`, sum(all.slice(M.parts - 1))] as [string, number]] : all;
      if (items.length < 2) return wants("parts", "items, two at least, or a total");
      return { is, ...head, items, ...unit(sent.map(([, x]) => x), 16), ...pickOf(items.map(([k]) => k)) };
    }
    const items = room(sent, M.parts, "parts").map(([k, x]): [string, string[]] => [clip(k, M.name), room(points(x, M.name), M.holds, `things in "${clip(k, M.name)}"`)]);
    if (items.length < 2) return wants("parts", "items, two at least");
    return { is, ...head, items, ...pickOf(items.map(([k]) => k)) };
  }
  if (is === "bars") {
    const raw = pairs(v.items ?? v.bars ?? v.values ?? v.data, 40), line = isObj(v.limit) ? v.limit.at ?? v.limit.value : v.limit, as = how([...raw.map(([, x]) => x), line]), items = room(amounts(raw, as), M.bars, "bars"), pick = which(items.map(([k]) => k), v.pick);
    if (items.length < 2) return wants("bars", "items, two names with a number each at least");
    const at = count(line, as), name = (isObj(v.limit) && clip(v.limit.name ?? v.limit.label, M.name)) || "Limit";
    if (v.limit != null && !(at > 0)) left("the limit has no number above 0, so it was left out");
    return { is, items, ...unit(raw.map(([, x]) => x), M.unit), ...(pick >= 0 ? { pick: items[pick][0] } : {}), ...(at > 0 && Number.isFinite(at) ? { limit: { name, at } } : {}) };
  }
  if (is === "table") {
    const sent = room(Array.isArray(v.rows) ? v.rows.slice(0, 40) : isObj(v.rows) ? Object.entries(v.rows).slice(0, 40).map(([k, x]) => [k, ...(Array.isArray(x) ? x : isObj(x) ? Object.values(x) : [x])]) : [], M.rows, "rows"), top = sent[0];
    const heads = (Array.isArray(v.columns) ? v.columns : isObj(top) ? Object.keys(top) : []).slice(0, 40).map((c) => (isObj(c) ? c.name ?? c.title : c));
    // A row that starts with its name, under a heading that was left out.
    if (Array.isArray(top) && heads.length && top.length === heads.length + 1) heads.unshift("");
    const kept = room(heads, M.columns, "columns"), columns = kept.map((c) => clip(c, M.name));
    if (columns.filter(Boolean).length < (columns.length > 2 ? 2 : 1) || columns.length < 2) return wants("table", "columns, two at least");
    const rows = sent.map((r) => kept.map((c, i) => clip(Array.isArray(r) ? r[i] : isObj(r) && typeof c === "string" ? r[c] : "", M.text))).filter((r) => r.some(Boolean));
    const use = [...new Set((Array.isArray(v.use) ? v.use : v.use == null ? [] : [v.use]).slice(0, 20).flatMap((u) => { const i = which(columns, u); return i >= 0 ? [columns[i]] : []; }))], pick = which(rows.map((r) => r[0]), v.pick), by = /^(col|row)/i.exec(clip(v.by, 20) || (said === "columns" || said === "rows" ? said : ""))?.[1].toLowerCase();
    return { is, columns, rows, ...(use.length ? { use } : {}), ...(pick >= 0 ? { pick: pick + 1 } : {}), ...(by ? { by: by === "col" ? "columns" : "rows" } : {}) };
  }
  if (is === "lanes") {
    const n = many(v.count ?? v.lanes ?? v.number), safe = many(v.safe ?? v.max ?? v.limit), label = clip(v.label ?? v.name, M.short), into = clip(v.into ?? v.to, M.short);
    if (!(n >= 1)) return wants("lanes", "count, a number from 1");
    if ((v.safe ?? v.max ?? v.limit) != null && !(safe >= 1)) left("safe is not a number from 1, so it was left out");
    return { is, count: Math.min(M.lanes, Math.round(n)), ...(safe >= 1 ? { safe: Math.round(safe) } : {}), ...(label ? { label } : {}), ...(into ? { into } : {}) };
  }
  if (is === "batches") {
    const total = many(v.total ?? v.count), size = many(v.size ?? v.each ?? v.per);
    if (!(total >= 1) || !(size >= 1)) return wants("batches", "total and size, two numbers");
    return { is, total: Math.round(total), size: Math.round(Math.min(size, total)), ...unit([], M.short) };
  }
  if (is === "sample") {
    const take = many(v.take ?? v.size), sent = v.oneIn ?? v.one_in ?? v.in, t = typeof sent === "string" ? sent.slice(0, 60) : "";
    // "1 in 50" is what it says, and "2%" is one in 50 too.
    const oneOf = /^\s*(?:1|one)\s?(?:in|of|out of|\/|:)\s?(\d.*)$/i.exec(t)?.[1], share = oneOf === undefined && PERCENT.test(t), oneIn = share ? Math.min(M.number, 100 / count(t)) : count(oneOf ?? sent, { told: left });
    if (!(take >= 1) || !(oneIn >= 2) || (share && !count(t))) return wants("sample", "take and oneIn, two numbers");
    if (share) left(`"${clip(t, M.name)}" was read as 1 in ${Math.round(oneIn)}`);
    return { is, take: Math.round(take), oneIn: Math.round(oneIn), ...unit([], M.short) };
  }
  return said ? `closeup has the kind "${said.slice(0, 30)}". Use one of: ${CLOSEUP_KINDS.join(", ")}.` : `closeup needs "is": one of ${CLOSEUP_KINDS.join(", ")}.`;
}

/** Where these words stand in a text, first to last and never one over another. Case and the shape of a quote mark do not count. */
export function marks(text: string, words: readonly string[]): [from: number, to: number][] {
  // Letter for letter, so that a place in one is the same place in the other.
  const flat = (t: string): string => Array.from(t, (c) => { const l = /[‘’]/.test(c) ? "'" : /[“”]/.test(c) ? '"' : c.toLowerCase(); return l.length === c.length ? l : c; }).join("");
  const low = flat(text), found = words.flatMap((w): [number, number][] => { const f = flat(w), i = f ? low.indexOf(f) : -1; return i < 0 ? [] : [[i, i + f.length]]; }).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return found.filter(([from], i) => !found.slice(0, i).some(([, to]) => to > from));
}
/** How often a check of `take` would notice a mistake that sits in one of `oneIn`, in percent. */
export const noticed = (take: number, oneIn: number): number => (1 - (1 - 1 / Math.max(2, oneIn)) ** Math.max(0, take)) * 100;
export const trips = (total: number, size: number): number => Math.ceil(total / Math.max(1, size));
