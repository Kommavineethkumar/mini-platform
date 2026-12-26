// Results pinned to a shared page: what one looks like as an entry of a room, and reading it back. A pin is a plain copy of a result,
// words and numbers cut to a size that is said, in the form a script's own drawing has (`asSpec`). Nothing in it is live, and nothing
// here runs it. What is read was written by someone else's device: it is checked and bounded again, and whose it is is the room's word,
// never the entry's. Pure.
import { coverLines } from "@mini/kit/src/secretCover";
import { peekView } from "./peek";
import { specToText } from "./render";
import { calledBy, cleanLine, cleanText, entryBytes } from "./teamPages";
import { sourceMark } from "./teamViews";
import { asSpec, preview, RAW_ID, text, type Tone, type ViewDef, type ViewSpec } from "./views";

export type PinSpec = Extract<ViewSpec, { kind: "text" | "list" | "table" | "bars" | "line" | "treemap" | "graph" }>;
/** `of`: how many rows (points, characters) the result had, when only the first are here. `wide`: the same for columns, lines and links. */
export interface Copy { spec: PinSpec; of?: number; wide?: number }
export interface PinEntry extends Copy { v: 1; /** Which version of the script it came from (`sourceMark`). */ mark: string; /** Which answers on the page it was made with (`answersMark`), for one that comes from any. */ given?: string; /** What the person was called then. */ by: string }
export interface Pin extends Copy {
  key: string; page: string; part: string; mark: string; given?: string; at: number;
  by: string; mine: boolean;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
}

/** The most one pin takes as JSON, and the most pins one person has. */
export const PIN_MOST = 20 * 1024;
export const MINE_MOST = 50;
const COLUMNS = 12, LINES = 6;
/** How many rows go, and how long each word in them may be: the first of these that fits. The last one always does. */
const SIZES: readonly (readonly [rows: number, word: number])[] = [[50, 200], [25, 200], [12, 100], [5, 60]];
const [ROWS, WORD] = SIZES[0] as readonly [number, number];

const KEY = /^r\/([^/\s]{1,80})\/(w_[A-Za-z0-9_-]{1,62})\/([A-Za-z0-9_-]{1,64})$/;
export const pinKey = (person: string, page: string, part: string): string => `r/${person}/${page}/${part}`;

const finite = (n: number): number => (Number.isFinite(n) ? n : 0);

/** The copy of a drawing that a pin holds: bounded, every word cleaned, and only what is drawn. A tree and code become text. */
export function copyOf(s: ViewSpec, rows = ROWS, word = WORD): Copy {
  const w = (x: string): string => { const t = cleanLine(x.slice(0, word * 4), word + 1); return Array.from(t).length > word ? `${cleanLine(t, word - 1)}…` : t; };
  const mark = (r: { tone?: Tone; note?: string }) => ({ ...(r.tone ? { tone: r.tone } : {}), ...(r.note === undefined ? {} : { note: w(r.note) }) });
  const cut = (spec: PinSpec, had: number, most: number, width = 0, widest = 0): Copy => ({ spec, ...(had > most ? { of: had } : {}), ...(width > widest ? { wide: width } : {}) });
  switch (s.kind) {
    case "table": return cut({
      kind: "table", columns: s.columns.slice(0, COLUMNS).map(w),
      rows: s.rows.slice(0, rows).map((r) => ({ cells: r.cells.slice(0, COLUMNS).map(w), value: undefined, ...mark(r) })),
    }, s.rows.length, rows, s.columns.length, COLUMNS);
    case "list": return cut({ kind: "list", rows: s.rows.slice(0, rows).map((r) => ({ label: w(r.label), ...(r.detail === undefined ? {} : { detail: w(r.detail) }), value: undefined, ...mark(r) })) }, s.rows.length, rows);
    case "bars": return cut({ kind: "bars", ...(s.unit ? { unit: w(s.unit) } : {}), items: s.items.slice(0, rows).map((i) => ({ label: w(i.label), n: finite(i.n), value: undefined, ...mark(i) })) }, s.items.length, rows);
    // Its `path` is left out: the drawing shows the name alone.
    case "treemap": return cut({ kind: "treemap", items: s.items.slice(0, rows).map((i) => ({ label: w(i.label), size: finite(i.size), value: undefined })) }, s.items.length, rows);
    case "line": {
      const most = rows * 4;
      return cut({
        kind: "line", ...(s.unit ? { unit: w(s.unit) } : {}), points: s.points.slice(0, most).map((p) => ({ label: w(p.label), value: undefined })),
        series: s.series.slice(0, LINES).map((x) => ({ name: w(x.name), values: x.values.slice(0, most) })),
      }, s.points.length, most, s.series.length, LINES);
    }
    case "graph": {
      // A node's id is not drawn, so it gets a number instead.
      const ids = new Map(s.nodes.slice(0, rows).map((n, i) => [n.id, `n${i}`])), most = rows * 2;
      const all = s.edges.flatMap((e) => { const from = ids.get(e.from), to = ids.get(e.to); return from && to ? [{ from, to, ...(e.kind === undefined ? {} : { kind: w(e.kind) }) }] : []; });
      return cut({ kind: "graph", nodes: s.nodes.slice(0, rows).map((n, i) => ({ id: `n${i}`, label: w(n.label), value: undefined })), edges: all.slice(0, most) }, s.nodes.length, rows, all.length, most);
    }
    case "tree": {
      const lines = specToText(s, rows + 1).split("\n");
      return copyOf(text([...lines.slice(0, rows), ...(lines.length > rows ? ["…"] : [])].join("\n")), rows, word);
    }
    default: {
      const said = Array.from(cleanText(s.kind === "code" ? s.source : s.text)), most = rows * 80;
      return cut({ kind: "text", text: said.slice(0, most).join("") }, said.length, most);
    }
  }
}

/** A result as a drawing: the one it has under the script, else its parts by name, else its words. What was printed when there is no result. */
export async function drawn(views: readonly ViewDef[], value: unknown, printed: readonly string[]): Promise<ViewSpec> {
  if (value === undefined) return text(printed.join("\n"));
  const view = peekView(views);
  if (view) try { return asSpec(await view.build(value)); } catch { /* a view that fails is said in the inspector */ }
  if (typeof value === "string" && value) return text(value);
  const raw = value !== null && typeof value === "object" && views.find((v) => v.id === RAW_ID);
  const parts = raw ? asSpec(await raw.build(value)) : undefined;
  return parts?.kind === "tree" && parts.roots.length ? parts : text(preview(value, 2000));
}

/** What goes into the room for a result, all but the name. */
export function entryOf(spec: ViewSpec, source: string, given?: string): Omit<PinEntry, "by"> {
  let out: Omit<PinEntry, "by"> | undefined;
  for (const [rows, word] of SIZES) {
    // Through JSON, so that what is shown before it goes is to the letter what arrives.
    out = JSON.parse(JSON.stringify({ v: 1, ...copyOf(spec, rows, word), mark: sourceMark(source), given }));
    // Leaves room for the name.
    if (entryBytes(out) <= PIN_MOST - 512) break;
  }
  return out as Omit<PinEntry, "by">;
}

/** Why the room must not take this entry, or null. */
export function pinProblem(key: string, value: unknown): string | null {
  const e = value as Record<string, unknown> | null;
  if (!KEY.test(key) || !e || typeof e !== "object" || e.v !== 1 || typeof e.mark !== "string" || typeof e.by !== "string") return "not a pinned result";
  const kind = (e.spec as { kind?: unknown } | null | undefined)?.kind;
  return typeof kind === "string" && Object.hasOwn(NAMES, kind) && entryBytes(e) <= PIN_MOST ? null : "not a pinned result";
}

const more = (n: unknown, than: number): number | undefined => (typeof n === "number" && Number.isSafeInteger(n) && n > than ? n : undefined);

/** What was read of a pin, kept as long as its value: a room tells of all of its entries at each change, and hundreds of drawings take a while. */
type Read = Copy & Pick<Pin, "mark" | "given" | "by">;
const readings = new WeakMap<object, Read | null>();
function reading(key: string, value: unknown): Read | null {
  if (value === null || typeof value !== "object") return null;
  let read = readings.get(value);
  if (read === undefined) {
    read = null;
    if (!pinProblem(key, value)) {
      const e = value as PinEntry, { spec } = copyOf(asSpec(e.spec)), [had, across] = sizeOf(spec), of = more(e.of, had), wide = more(e.wide, across);
      read = { spec, ...(of ? { of } : {}), ...(wide ? { wide } : {}), mark: e.mark, ...(typeof e.given === "string" ? { given: e.given } : {}), by: calledBy(e.by) };
    }
    readings.set(value, read);
  }
  return read;
}

/** The pins in a room's entries, newest first. One that stands under another person's name is left out. */
export function pinsOf(entries: readonly { id: string; value: unknown; by: string; at: number; pending?: boolean }[], me: string | undefined): Pin[] {
  const count = new Map<string, number>(), out: Pin[] = [];
  for (const e of [...entries].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))) {
    const [, owner, page, part] = KEY.exec(e.id) ?? [], n = count.get(e.by) ?? 0;
    const read = page && part && owner === e.by && n < MINE_MOST ? reading(e.id, e.value) : null;
    if (!page || !part || !read) continue;
    count.set(e.by, n + 1);
    out.push({ key: e.id, page, part, ...read, at: e.at, mine: e.by === me, waiting: !!e.pending });
  }
  return out;
}

function sizeOf(s: PinSpec): [rows: number, across: number] {
  switch (s.kind) {
    case "table": return [s.rows.length, s.columns.length];
    case "list": return [s.rows.length, 0];
    case "line": return [s.points.length, s.series.length];
    case "graph": return [s.nodes.length, s.edges.length];
    case "text": return [Array.from(s.text).length, 0];
    default: return [s.items.length, 0];
  }
}

const NAMES: Record<PinSpec["kind"], [rows: string, across: string]> = {
  table: ["row", "column"], list: ["row", ""], bars: ["bar", ""], treemap: ["part", ""], line: ["point", "line"], graph: ["item", "link"], text: ["character", ""],
};
/** "First 50 of 240 rows and first 12 of 20 columns", or "" when all of it is here. */
export function cutSaid({ spec, of, wide }: Copy): string {
  const [rows, across] = sizeOf(spec), [row, col] = NAMES[spec.kind];
  const part = (n: number, all: number | undefined, name: string) => (all ? [`first ${n.toLocaleString()} of ${all.toLocaleString()} ${name}s`] : []);
  const said = [...part(rows, of, row), ...part(across, wide, col)].join(" and ");
  return said && `${said[0]?.toUpperCase()}${said.slice(1)}`;
}

/** Every line of a drawing, with what names it beside it as a config file would have it, and where it stands. */
function linesOf(s: PinSpec): { at: string; line: string }[] {
  const named = (name: string, x: string) => `${name.trim().replace(/\s+/g, "_")}: ${x}`;
  const row = (i: number, ...lines: (string | undefined)[]) => lines.flatMap((line) => (line ? [{ at: `Row ${i + 1}`, line }] : []));
  const name = (line: string) => ({ at: "A name in it", line }), unit = (u: string | undefined) => (u ? [name(u)] : []);
  switch (s.kind) {
    case "text": return s.text.split("\n").map((line, i) => ({ at: `Line ${i + 1}`, line }));
    case "list": return s.rows.flatMap((r, i) => row(i, r.label, r.detail, r.detail && named(r.label, r.detail), r.note));
    case "table": return [...s.columns.map(name), ...s.rows.flatMap((r, i) => row(i, r.note, ...r.cells.flatMap((c, k) => [c, named(s.columns[k] ?? "", c), k ? named(r.cells[0] ?? "", c) : undefined])))];
    case "line": return [...unit(s.unit), ...s.series.map((x) => name(x.name)), ...s.points.flatMap((p, i) => row(i, p.label))];
    case "graph": return [...s.nodes.map((n) => name(n.label)), ...s.edges.flatMap((e) => (e.kind ? [name(e.kind)] : []))];
    case "bars": return [...unit(s.unit), ...s.items.flatMap((x, i) => row(i, x.label, x.note))];
    default: return s.items.flatMap((x, i) => row(i, x.label));
  }
}

/** Where something in what would go looks like a secret, in words for the screen, or null. Long words are read further than they go. */
export function secretIn(spec: ViewSpec): string | null {
  const goes = copyOf(spec, ROWS, WORD * 10).spec, count = linesOf(goes).length;
  // A text is cut anywhere, also in the middle of a secret: its last line is read to its end.
  const lines = goes.kind === "text" ? linesOf(copyOf(spec, ROWS * 2, WORD * 10).spec).slice(0, count) : linesOf(goes);
  const at = coverLines(lines.map((l) => l.line)).findIndex((ranges) => ranges.length > 0);
  return at < 0 ? null : `${lines[at]?.at} looks like a secret, so this result cannot be pinned.`;
}
