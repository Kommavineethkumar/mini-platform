// The figures of a chart, every one of them from `answer()`, the code that works out the answers to questions. Two columns at once are
// several answers: one for each value of the second, over the same steps. A long table takes a while, so this goes answer by answer
// (a generator) and turns.ts gives the page back in between. Also: which conditions leave a part's rows in the table. Pure.
import type { Answer, Every, Filter, Group, Look, Question, Sheet } from "@mini/tables";
import { answer, find, keep, keysOf, nextOf, NUMBER, once, showDate, showNumber, startOf, todayOf, wordsOf } from "@mini/tables/ask";
import { type Chart, MOST_PARTS, MOST_SERIES, runs } from "./model";

export interface Cell { value: number | null; shown: string; /** Places in the whole sheet. */ rows: readonly number[]; /** As a part of the whole: "23%". */ part?: string }
export interface Step extends Cell { label: string; rest?: boolean; /** Its colour in a ring. */ slot?: number; /** One for each of the series; the step's own figure where there is no split. */ cells: Cell[]; /** The condition that leaves its rows. */ only: Filter | null }
export interface Series { label: string; /** Which colour, dash and shape, or -1 for "Everything else" and a chart of one series. */ slot: number; rest?: boolean; only: Filter | null }
export interface Dot { row: number; x: number; y: number; s: number }
export interface Figures {
  steps: Step[]; series: Series[]; all: Cell;
  /** How the numbers of its axis are written. */
  look?: Look;
  /** And of the one along the bottom, with "dots". */
  look2?: Look;
  /** The steps follow each other, so a line between them says something. */
  runs: boolean; time: boolean;
  /** The conditions of the chart's own question. */
  only: Filter[];
  /** What has to be known about it, each a sentence. */
  notes: string[];
  /** A ring was asked for, and these figures are no parts of a whole. */
  noRing?: boolean;
  /** With "figure": the latest step against the one before. */
  now?: { label: string; cell: Cell; only: Filter | null; before?: string; change?: string; way: -1 | 0 | 1; words: string };
  /** With "dots". */
  dots?: { list: Dot[]; of: number; dates: boolean };
}

/** More dots than this are a cloud no eye tells apart, and slow to draw. */
export const MOST_DOTS = 1500;
/** More steps than there are points across a wide screen. */
const MOST_STEPS = 1200;

/** The rows that Find and the conditions leave, as a sheet of its own, for `answer()` reads whole sheets. */
const partOf = (sheet: Sheet, rows: readonly number[]): Sheet => ({ columns: sheet.columns, rows: rows.length, text: (r, c) => sheet.text(rows[r], c), key: (r, c) => sheet.key(rows[r], c) });
const parts = new WeakMap<readonly number[], Sheet>();
const asSheet = (sheet: Sheet, rows: readonly number[] | null): Sheet => { if (!rows) return sheet; let p = parts.get(rows); if (!p) { p = partOf(sheet, rows); parts.set(rows, p); } return p; };

const EMPTY_CELL = (column: number): Filter => ({ column, is: "empty" });
/** The condition that keeps a group's rows. `others`: the groups beside "Everything else". */
export function filterOf(sheet: Sheet, by: NonNullable<Question["by"]>, g: Pick<Group, "rows" | "rest">, others: readonly Pick<Group, "rows" | "rest">[]): Filter | null {
  const { column, every } = by, c = sheet.columns[column], first = g.rows[0];
  if (first === undefined || !c) return null;
  if (g.rest) {
    const values = others.filter((o) => !o.rest && o.rows.length).flatMap((o) => textsOf(sheet, column, o.rows));
    if (values.length <= 200 && (c.kind === "text" || c.kind === "yesno")) return { column, is: "none", values };
    return anyOf(sheet, column, g.rows);
  }
  const { state, key } = keysOf(sheet, column);
  if (c.kind === "text" ? wordsOf(sheet, column).code[first] === 0 : state[first] !== NUMBER && !sheet.text(first, column).trim()) return EMPTY_CELL(column);
  if (c.kind === "date" && state[first] === NUMBER) {
    if (every === "weekday") return { column, is: "weekday", days: [(((Math.floor(key[first] / 86_400_000) + 3) % 7) + 7) % 7] };
    const from = startOf(key[first], every ?? "day");
    return { column, is: "between", from, to: nextOf(from, every ?? "day") - 1 };
  }
  if (c.kind === "number" && state[first] === NUMBER) {
    let from = key[first], to = from;
    for (const r of g.rows) { if (key[r] < from) from = key[r]; if (key[r] > to) to = key[r]; }
    return { column, is: "between", from, to };
  }
  return anyOf(sheet, column, g.rows);
}
function textsOf(sheet: Sheet, col: number, rows: readonly number[]): string[] {
  const { code, labels } = wordsOf(sheet, col), seen = new Set<number>();
  for (const r of rows) seen.add(code[r]);
  return [...seen].map((c) => labels[c]);
}
const anyOf = (sheet: Sheet, column: number, rows: readonly number[]): Filter | null => { const values = textsOf(sheet, column, rows); return values.length && values.length <= 200 ? { column, is: "any", values } : null; };

/** A colour for each value of a split that stays when conditions come and go: by how common it is in the whole table. */
function slotsFor(sheet: Sheet, col: number, labels: readonly string[]): number[] {
  const place = once(sheet, `charts:slots:${col}`, () => { const { folds, counts } = wordsOf(sheet, col); return new Map(folds.map((f, i) => ({ f, n: counts[i] })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || (a.f < b.f ? -1 : 1)).map((x, i) => [x.f, i])); });
  const free = new Set(Array.from({ length: MOST_SERIES }, (_, i) => i)), want = labels.map((l, i) => ({ i, at: place.get(l.trim().toLowerCase()) ?? place.get("") ?? i })), out = labels.map(() => -1);
  for (const w of [...want].sort((a, b) => a.at - b.at)) { let s = w.at % MOST_SERIES; while (!free.has(s) && free.size) s = (s + 1) % MOST_SERIES; free.delete(s); out[w.i] = s; }
  return out;
}

export function* figures(base: Sheet, rows: readonly number[] | null, c: Chart, today = todayOf(Date.now())): Generator<void, Figures> {
  const sheet = asSheet(base, rows), real = (list: readonly number[]): readonly number[] => (rows ? list.map((r) => rows[r]) : list), { q } = c, m = q.measure, notes: string[] = [];
  const cell = (g: Group): Cell => ({ value: g.value, shown: g.shown, rows: real(g.rows), ...(g.partShown ? { part: g.partShown } : {}) });
  const column = m.of === "rows" || m.of === "different" ? undefined : base.columns[m.column], look = column?.kind === "number" ? column.look : undefined, by = q.by, date = !!by && base.columns[by.column].kind === "date";
  const told = (a: Answer): Figures => {
    if (column && a.left.other) notes.push(`${a.left.other === 1 ? "One cell" : `${a.left.other.toLocaleString("en-US")} cells`} in ${column.name} ${a.left.other === 1 ? "is not a number and is" : "are not numbers and are"} not counted.`);
    if (column && a.left.empty && m.of !== "sum") notes.push(`${a.left.empty.toLocaleString("en-US")} ${a.left.empty === 1 ? "row has" : "rows have"} no ${column.name}, and ${a.left.empty === 1 ? "is" : "are"} not in these figures.`);
    return { steps: [], series: [{ label: "", slot: -1, only: null }], all: cell(a.all), look, runs: runs(base, by), time: date && by?.every !== "weekday", only: q.only, notes };
  };

  if (c.kind === "dots" && c.dots) {
    const { x, y } = c.dots, kept = keep(sheet, q.only), kx = keysOf(sheet, x), ky = keysOf(sheet, y), both = kept.filter((r) => kx.state[r] === NUMBER && ky.state[r] === NUMBER), f = told(answer(sheet, { measure: { of: "rows" }, only: q.only }));
    yield;
    let of: (row: number) => number = () => 0;
    if (c.split !== undefined) {
      // Three colours any two of which can be told apart next to each other, each with a shape of its own.
      const { series, code, at } = partsOf(sheet, c.split, answer(sheet, { measure: { of: "rows" }, by: { column: c.split }, only: q.only, order: "most", top: 3 }), base, true);
      f.series = series; of = (r) => at.get(code[r]) ?? series.length - 1;
    }
    // Evenly picked, and always with the ones at the edges, which are what a person looks for.
    const step = Math.max(1, both.length / MOST_DOTS), pick = new Set<number>();
    for (let i = 0; i < both.length; i += step) pick.add(both[Math.floor(i)]);
    if (both.length > MOST_DOTS) for (const k of [kx.key, ky.key]) { let lo = both[0], hi = both[0]; for (const r of both) { if (k[r] < k[lo]) lo = r; if (k[r] > k[hi]) hi = r; } pick.add(lo); pick.add(hi); }
    f.dots = { list: [...pick].sort((a, b) => a - b).map((r) => ({ row: rows ? rows[r] : r, x: kx.key[r], y: ky.key[r], s: of(r) })), of: both.length, dates: base.columns[x].kind === "date" };
    f.look = base.columns[y].look; f.look2 = base.columns[x].kind === "number" ? base.columns[x].look : undefined;
    if (kept.length > both.length) notes.push(`${(kept.length - both.length).toLocaleString("en-US")} ${kept.length - both.length === 1 ? "row lacks" : "rows lack"} one of the two numbers and can't be shown.`);
    if (pick.size < both.length) notes.push(`${pick.size.toLocaleString("en-US")} of ${both.length.toLocaleString("en-US")} rows are drawn, evenly picked.`);
    return f;
  }

  if (c.kind === "figure") {
    const main = answer(sheet, { ...q, ...(by ? { order: "own" as const } : {}) }), f = told(main);
    let cmp: Answer | null = q.compare ? main : null, last: number | undefined;
    if (by) {
      f.steps = main.groups.map((g) => ({ ...cell(g), label: g.label, cells: [cell(g)], only: filterOf(sheet, by, g, main.groups) }));
      const { state, key } = keysOf(sheet, by.column), unit = by.every as Every;
      // The last step that holds anything; rows without a date are at the end and are no step.
      const dates = main.groups.filter((g) => g.rows.length && state[g.rows[0]] === NUMBER);
      f.steps = f.steps.filter((_, i) => { const g = main.groups[i]; return !g.rows.length || state[g.rows[0]] === NUMBER; });
      const at = dates.at(-1);
      if (at) {
        last = startOf(key[at.rows[0]], unit);
        yield;
        cmp = answer(sheet, { measure: m, only: q.only, compare: { column: by.column, of: [{ from: startOf(last - 1, unit), to: last - 1 }, { from: last, to: nextOf(last, unit) - 1 }] } });
        if (last <= today && nextOf(last, unit) - 1 >= today + 86_400_000) notes.push(`${showDate(last, unit)} is not over yet.`);
        if (dates.length < 2) { const g = cmp.groups[1]; f.now = { label: g.label, cell: cell(g), only: filterOf(sheet, by, g, []), way: 0, words: "" }; return f; }
      }
    }
    if (cmp?.change && cmp.question.compare) {
      const [before, now] = cmp.groups, { change } = cmp, { column: on, of } = cmp.question.compare;
      f.now = { label: now.label, cell: cell(now), only: { column: on, is: "between", from: of[1].from, to: of[1].to }, before: `${before.label}: ${before.shown}`, ...(change.value === null ? {} : { change: change.percent && change.value ? `${change.percent} ${change.shown.split(" ").at(-1)}` : change.shown }), way: change.value === null ? 0 : Math.sign(change.value) as -1 | 0 | 1, words: change.words };
    }
    return f;
  }

  if (!by) return told(answer(sheet, q));
  const main = answer(sheet, c.kind === "donut" ? { ...q, share: true } : q), f = told(main);
  if (main.groups.length > MOST_STEPS) notes.push(`Only the first ${MOST_STEPS.toLocaleString("en-US")} of ${main.groups.length.toLocaleString("en-US")} are drawn. Take longer steps, or the first few and everything else.`);
  const groups = main.groups.slice(0, MOST_STEPS);
  f.steps = groups.map((g) => ({ ...cell(g), label: g.label, ...(g.rest ? { rest: true } : {}), cells: [cell(g)], only: filterOf(sheet, by, g, main.groups) }));
  if (c.kind === "donut") f.noRing = !!main.unshared || f.steps.length > MOST_PARTS || f.steps.some((s) => (s.value ?? 0) < 0);
  if (c.kind === "donut") { const own = f.steps.filter((s) => !s.rest), slots = own.length > MOST_SERIES ? own.map((_, i) => i % MOST_SERIES) : slotsFor(base, by.column, own.map((s) => s.label)); own.forEach((s, i) => { s.slot = slots[i]; }); }
  // Between days that run on, a row without a day has no place on a line.
  if ((c.kind === "line" || c.kind === "area") && f.steps.length) {
    const { state } = keysOf(sheet, by.column), odd = base.columns[by.column].kind === "text" ? [] : groups.filter((g) => g.rows.length && state[g.rows[0]] !== NUMBER);
    if (odd.length) { const n = odd.reduce((s, g) => s + g.rows.length, 0); f.steps = f.steps.filter((_, i) => !odd.includes(groups[i])); notes.push(`${n.toLocaleString("en-US")} ${n === 1 ? "row has" : "rows have"} no ${base.columns[by.column].name} to go by, and ${n === 1 ? "is" : "are"} not on this line.`); }
  }
  if (c.split === undefined) return f;

  yield;
  const { series } = partsOf(sheet, c.split, answer(sheet, { measure: m, by: { column: c.split }, only: q.only, order: "most", top: MOST_SERIES }), base, false);
  // Nothing in a step is nought for a sum or a count, and no figure at all for an average.
  const nothing = (): Cell => (m.of === "sum" || m.of === "rows" || m.of === "different" ? { value: 0, shown: column ? showNumber(column, 0) : "0", rows: [] } : { value: null, shown: "–", rows: [] });
  // A value that reads "No Shop" is not the rows where Shop is empty, though both are called that.
  const nameOf = (label: string, only: Filter | null): string => (only?.is === "empty" ? `\n${label}` : label), emptyAt = (g: Group): Filter | null => (g.rows.length && !sheet.text(g.rows[0], by.column).trim() ? EMPTY_CELL(by.column) : null);
  const rest = f.steps.find((s) => s.rest), columnsOf: Cell[][] = [];
  for (const s of series) {
    yield;
    const only = s.only ? [...q.only, s.only] : q.only, a = answer(sheet, { measure: m, by, only, order: "own" }), at = new Map(a.groups.map((g) => [nameOf(g.label, emptyAt(g)), g]));
    if (rest) yield;
    const others = rest?.only ? answer(sheet, { measure: m, only: [...only, rest.only] }).all : null;
    columnsOf.push(f.steps.map((step) => { const g = step.rest ? others : at.get(nameOf(step.label, step.only)); return g?.rows.length ? cell(g) : nothing(); }));
  }
  f.series = series;
  f.steps = f.steps.map((step, i) => ({ ...step, cells: columnsOf.map((col) => col[i]) }));
  return f;
}

/** The values of a split as series, each with the condition that keeps its rows and a colour that stays. */
function partsOf(sheet: Sheet, col: number, a: Answer, base: Sheet, few: boolean): { series: Series[]; code: Int32Array; at: Map<number, number> } {
  const { code } = wordsOf(sheet, col), named = a.groups.filter((g) => !g.rest && g.rows.length), slots = few ? named.map((_, i) => i) : slotsFor(base, col, named.map((g) => (code[g.rows[0]] ? g.label : "")));
  const list = named.map((g, i): Series => ({ label: g.label, slot: slots[i], only: filterOf(sheet, { column: col }, g, a.groups) })), order = few ? list.map((_, i) => i) : list.map((_, i) => i).sort((x, y) => slots[x] - slots[y]), series = order.map((i) => list[i]), at = new Map<number, number>();
  order.forEach((i, s) => { for (const r of named[i].rows) at.set(code[r], s); });
  const rest = a.groups.find((g) => g.rest);
  if (rest) series.push({ label: rest.label, slot: -1, rest: true, only: filterOf(sheet, { column: col }, rest, a.groups) });
  return { series, code, at };
}

/** All of it at once, for a short table and for tests. */
export function finished(g: Generator<void, Figures>): Figures { let r = g.next(); while (!r.done) r = g.next(); return r.value; }

/** The conditions that leave exactly these rows in the table, going by the ones that are set already, or null where no conditions do. */
export function narrowed(sheet: Sheet, words: string, only: readonly Filter[], more: readonly (Filter | null)[], rows: readonly number[]): Filter[] | null {
  if (more.some((f) => !f)) return null;
  const list = [...only, ...(more as Filter[])].filter((f, i, all) => all.findIndex((x) => JSON.stringify(x) === JSON.stringify(f)) === i), kept = keep(sheet, list), found = words.trim() ? find(sheet, words, kept) : kept;
  return found.length === rows.length && new Set(rows).size === rows.length && found.every(((have) => (r: number) => have.has(r))(new Set(rows))) ? list : null;
}
