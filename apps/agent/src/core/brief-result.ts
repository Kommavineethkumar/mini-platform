// What an app's list looks like to the model. An app answers for everyone who calls it: its own screens, other apps,
// scripts. The model needs less: every field that is empty, the same value on seventy rows and the whole text of fifty
// notes are paid for again in every step that follows. So the app's answer stays as it is, and only what the model reads
// of it is made shorter, here. First without losing anything; only a list that is still long loses its long texts and its
// last rows, and then it says so and the whole answer is kept for `read_output` (./output-spill.ts).
//
// What names one thing (a note, a file, a trip) is never cut here: it was asked for whole.

import { wordsIn } from "./memory/text";

type Obj = Record<string, unknown>;

/** Shorter answers than this are left as they are: there is little to win. */
export const BRIEF_FROM = 4_000;
/** A list is cut only from this size. Below it, one more step to read the rest would cost more than the cut saves. */
export const BRIEF_CUT_FROM = 12_000;
/** About what the rows in full may take once a list is cut, and the names of the rows after them. */
const ROWS_CHARS = 8_000, NAMES_CHARS = 3_000;
/** How much of a long text in a row stays, the longer one first. */
const TEXT_CHARS = [600, 240] as const;
/** Rows of a list inside a row. */
const INNER_ROWS = 8;
/** From how many rows a value that is the same in all of them is said once. */
const SAME_FROM = 5;

/** Actions that give one thing, or a copy to keep: all of it was asked for. */
const WHOLE = /\.(get|read|export|backup|diff|preview|look|item|transcript|output)\b/;

export interface Brief {
  /** JSON still, one row to a line. */
  text: string;
  /** What was left out, in words, when something was. Mini's own words: no value from the answer is in it. */
  cut?: string;
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const isRows = (v: unknown): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj);
const isEmpty = (v: unknown) => v === null || v === "" || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
const size = (v: unknown) => JSON.stringify(v).length;
const n = (x: number) => x.toLocaleString("en-US");

/** `v` without the fields that hold nothing. */
function full(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(full);
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, full(x)] as const).filter(([, x]) => !isEmpty(x)));
}

const NAMING = ["id", "noteId", "path", "title", "name", "noteTitle", "what", "label"];
const WHEN = ["date", "due", "start", "when", "day", "next"], STATE = ["column", "status", "state"];
/** The short values that are the same in every row: said once, ahead of the list. */
function sameInAll(rows: readonly Obj[]): Obj {
  if (rows.length < SAME_FROM) return {};
  return Object.fromEntries(Object.entries(rows[0]).filter(([k, v]) => {
    const s = JSON.stringify(v);
    return !NAMING.includes(k) && s.length <= 200 && rows.every((r) => k in r && JSON.stringify(r[k]) === s);
  }));
}
const without = (o: Obj, keys: Obj): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => !(k in keys)));

/** Never half of a character that takes two units. */
const slice = (s: string, from: number, to: number) => s.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");

/** The start of a long text and, when the words looked for stand further on, the part around them. */
function shortText(s: string, max: number, words: readonly string[]): string {
  if (s.length <= max * 1.25) return s;
  const low = s.toLowerCase(), at = words.reduce((first, w) => { const i = low.indexOf(w); return i >= 0 && (first < 0 || i < first) ? i : first; }, -1);
  const half = Math.floor(max / 2);
  const kept = at > max - 20
    ? `${slice(s, 0, half)} … ${slice(s, Math.max(half, at - Math.floor(half / 3)), Math.max(half, at - Math.floor(half / 3)) + half)}`
    : slice(s, 0, max);
  return `${kept} [+${n(s.length - max)} chars]`;
}

function shortRow(v: unknown, max: number, words: readonly string[], left: { texts: number; inner: number }): unknown {
  if (typeof v === "string") {
    const s = shortText(v, max, words);
    if (s !== v) left.texts++;
    return s;
  }
  if (isRows(v) && v.length > INNER_ROWS) {
    left.inner++;
    return [...v.slice(0, INNER_ROWS).map((x) => shortRow(x, max, words, left)), `[+${v.length - INNER_ROWS} more]`];
  }
  if (Array.isArray(v)) return v.map((x) => shortRow(x, max, words, left));
  return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortRow(x, max, words, left)])) : v;
}

/** One row by what it is called, when it is and how it stands. */
function nameOf(row: Obj): Obj {
  const has = (keys: readonly string[]) => keys.filter((k) => typeof row[k] === "string" || typeof row[k] === "number");
  const names = has(NAMING).filter((k) => !(k === "name" && typeof row.path === "string"));
  const keys = [...names, ...has(WHEN).slice(0, 1), ...has(STATE).slice(0, 1)];
  const out = Object.fromEntries((keys.length ? keys : Object.keys(row).slice(0, 2)).map((k) => [k, row[k]]));
  return shortRow(out, 80, [], { texts: 0, inner: 0 }) as Obj;
}

/** A field's name as it may stand in Mini's own words: an app chose it, so nothing but a plain name passes. */
const plainName = (k: string) => (/^[\w-]{1,40}$/.test(k) ? k : "rows");
const lines = (rows: readonly unknown[]) => `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]`;

/** What an app answered, as short as it gets for the model. Undefined: show it as it is. */
export function briefResult(action: string, input: unknown, output: unknown): Brief | undefined {
  let chars: number;
  let plain: unknown;
  try {
    const json = JSON.stringify(output);
    chars = json?.length ?? 0;
    if (chars < BRIEF_FROM) return undefined;
    plain = JSON.parse(json);
  } catch {
    return undefined;
  }
  const answer: Obj = isRows(plain) ? { items: plain } : isObj(plain) ? plain : {};
  if (!Object.values(answer).some(isRows)) return undefined;

  const lean = full(answer) as Obj;
  const same = new Map(Object.entries(lean).filter((e): e is [string, Obj[]] => isRows(e[1])).map(([k, rows]) => [k, sameInAll(rows)] as const));
  /** The answer as text. `rows` gives a list's own lines, and more fields after it when some of it is not there. */
  const write = (rows: (key: string, list: Obj[]) => { shown: unknown[]; more?: [string, unknown][] }, other: (key: string, v: unknown) => unknown) =>
    `{${Object.entries(lean).flatMap(([k, v]) => {
      const once = same.get(k);
      if (!once) return [`${JSON.stringify(k)}:${JSON.stringify(other(k, v))}`];
      const { shown, more = [] } = rows(k, (v as Obj[]).map((r) => without(r, once)));
      return [
        ...(Object.keys(once).length ? [`${JSON.stringify(`the same in all ${(v as Obj[]).length} ${k}`)}:${JSON.stringify(once)}`] : []),
        `${JSON.stringify(k)}:${lines(shown)}`,
        ...more.map(([name, x]) => `${JSON.stringify(name)}:${Array.isArray(x) ? lines(x) : JSON.stringify(x)}`),
      ];
    }).join(",")}}`;

  const whole = write((_k, list) => ({ shown: list }), (_k, v) => v);
  const note = "\n[Fields with nothing in them are left out.]";
  const lossless: Brief | undefined = whole.length + note.length < chars * 0.95 ? { text: whole + note } : undefined;
  if (whole.length <= BRIEF_CUT_FROM || WHOLE.test(action)) return lossless;

  const asked = isObj(input) ? [input.query, input.q, input.search].find((x) => typeof x === "string") as string | undefined : undefined;
  const words = wordsIn(asked?.toLowerCase() ?? "").filter((w) => w.length > 2);
  const long = [...same.keys()].filter((k) => size(lean[k]) > 2_000);
  const largest = Math.max(0, ...[...same.keys()].map((k) => size(lean[k])));
  const room = Math.floor(ROWS_CHARS / Math.max(1, long.length)), names = Math.floor(NAMES_CHARS / Math.max(1, long.length));
  let best: Brief | undefined;
  for (const max of TEXT_CHARS) {
    const left = { texts: 0, inner: 0 }, said: string[] = [];
    const text = write((k, list) => {
      if (!long.includes(k)) return { shown: list };
      const shown: unknown[] = [], byName: Obj[] = [];
      let used = 0, i = 0;
      for (; i < list.length; i++) {
        const row = shortRow(list[i], max, words, left);
        used += size(row) + 2;
        if (used > room && shown.length) break;
        shown.push(row);
      }
      // A few rows more than the room there is are not worth a cut.
      for (used = 0; i < list.length; i++) {
        const row = nameOf(list[i]);
        used += size(row) + 2;
        if (used > names) break;
        byName.push(row);
      }
      if (shown.length < list.length) said.push(`${plainName(k)}: ${n(shown.length)} of ${n(list.length)} in full${byName.length ? `, the next ${n(byName.length)} by name` : ""}${i < list.length ? `, ${n(list.length - i)} not shown` : ""}`);
      return { shown, more: [...(byName.length ? [[`more ${k}, by name`, byName] as [string, unknown]] : []), ...(i < list.length ? [[`${k} not shown`, list.length - i] as [string, unknown]] : [])] };
    }, (_k, v) => {
      // The list once more as one text (to copy, to save), beside the list itself.
      if (typeof v !== "string" || v.length < 2_000 || v.length > largest * 2) return v;
      left.texts++;
      return shortText(v, max, words);
    });
    const cut = [...said, ...(left.texts ? ['long texts end in "[+n chars]"'] : []), ...(left.inner ? ['long lists inside a row end in "[+n more]"'] : [])].join("; ");
    if (!cut) return lossless;
    best = { text: text + note, cut };
    // Every row is there with more of its text: better than less text of each.
    if (!said.length) break;
  }
  return best && best.text.length < whole.length * 0.75 ? best : lossless;
}

/** Put ahead of a cut answer. It begins as every shortened result does, so that the reference in it is found again (./compact.ts). */
export function briefHeader(ref: string, total: number, cut: string): string {
  return `[Shortened: this output is ${n(total)} chars and part of it is left out (${cut}). For the rest do not call this tool again: call read_output({ ref: "${ref}", grep: "a word to look for" }). Do not count or add up from what is shown here.]`;
}
