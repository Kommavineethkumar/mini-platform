// A document as the text of a note, and that text again after its facts were read once more.
//
//   a fact    its value with a Markdown footnote mark behind it: `€612.40[^spent]`.
//   a block   a list or a table, and under it one line that ends with the mark: `From Bills[^bills]`.
//   a source  one line at the end for each fact: `[^spent]: [Spending](mini://…), 14 amounts added up. Read 24 Dec 2026, 18:05.`
//             With the very thing it is from when the app can open it: `[^rent]: [Rent](mini://…) in Bills, as shown there. …`
//
// So the note says where everything came from wherever it is read, exported or pasted, and needs nothing of ours to do so.
//
// What the person wrote is theirs. A new value takes the place of one only while the words before the mark are still words that
// were written for that fact; anything else stays, and is named. In a list or a table that holds for each row by itself. Pure.
import { isBlock, SLOT, type Fact } from "./ask";
import type { Named, Places } from "./places";
import { NONE, type Block, type Row, type Worked } from "./work";

/** How a fact stood in the text, for finding it there again. The newest last; an undo in Notes brings an older one back. */
export interface Written { seen: string[]; lines: string[]; rows?: RowSet[] }
/** The rows of a list or a table as they were written once, and the ones the person has their own way (changed, or taken out). */
export interface RowSet { rows: Row[]; theirs: string[] }
const KEEP = 6;
const put = (list: readonly string[], s: string): string[] => [...list.filter((x) => x !== s), s].slice(-KEEP);

export interface AppName { id: string; name: string }
export interface Tell { read: string; app: (action: string) => AppName; /** What each fact is about, where its app can open that (places.ts). */ places?: Places }

const mark = (name: string) => `[^${name}]`;
const label = (s: string) => s.replace(/[[\]()|\n]/g, " ").replace(/\s+/g, " ").trim();
const link = (a: AppName) => `[${label(a.name)}](mini://open?app=${a.id})`;
/** `[Rent](…) and [Gym](…) in Bills`, or the app alone. */
const from = (a: AppName, things: readonly Named[]) => { const here = things.filter((t) => t.app === a.id && label(t.title)); return here.length ? `${joined(here.map((t) => `[${label(t.title)}](${t.link})`))} in ${label(a.name)}` : link(a); };
const unique = (apps: AppName[]) => [...new Map(apps.map((a) => [a.id, a])).values()];
const joined = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** The line at the end that says where a fact came from. */
export function sourceLine(f: Fact, w: Worked, tell: Tell): string {
  const things = tell.places?.get(f.name) ?? [], apps = joined(unique(w.from.map(tell.app)).map((a) => from(a, things)));
  const how = w.how.replace(/\[\^/g, "[");
  return `${mark(f.name)}: ${f.kind === "of" ? `Worked out from ${apps}: ${how}` : `${apps}, ${how}`}. Read ${tell.read}.`;
}

const caption = (f: Fact, w: Worked, tell: Tell) => `From ${joined(unique(w.from.map(tell.app)).map((a) => a.name))}${mark(f.name)}`;

/** The words of a document with every fact in its place, and what was written for each. `sources` goes at the end. */
export function fill(text: string, facts: readonly Fact[], worked: ReadonlyMap<string, Worked>, tell: Tell): { body: string; sources: string[]; written: Map<string, Written> } {
  const byName = new Map(facts.map((f) => [f.name, f])), written = new Map<string, Written>(), sources: string[] = [];
  // A mark the model wrote itself would name a source there is none of.
  const body = text.replace(/\[\^[^\]\n]*\]:?/g, "").split("\n").map((line) => {
    const alone = /^\s*\{\{\s*([A-Za-z0-9_-]+)\s*\}\}\s*$/.exec(line), f = alone ? byName.get(alone[1]) : undefined, w = f && worked.get(f.name);
    if (f && w?.block) return ["", ...w.block.head, ...w.block.rows.map((r) => r.line), "", caption(f, w, tell), ""].join("\n");
    return line.replace(SLOT, (_, name: string) => { const x = worked.get(name); return x ? `${x.text}${mark(name)}` : ""; });
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  for (const f of facts) {
    const w = worked.get(f.name);
    if (!w || !body.includes(mark(f.name))) continue;
    const line = sourceLine(f, w, tell);
    sources.push(line);
    written.set(f.name, { seen: isBlock(f) ? [] : [w.text], lines: [line], ...(w.block ? { rows: [{ rows: w.block.rows, theirs: [] }] } : {}) });
  }
  return { body, sources, written };
}

export interface Change { name: string; from: string; to: string }
export interface Again {
  text: string;
  written: Map<string, Written>;
  changed: Change[];
  /** Facts the person wrote over: left as they are. */
  kept: string[];
  /** Facts that are no longer in the text. */
  gone: string[];
}

/** Marks a person or the model put round a value: `**€612.40**[^spent]`. */
const TAIL = /[*_~]{0,4}$/;

/** `before` ends with a value that was written for this fact, and not with a longer figure or word that happens to. */
function endsWithOne(before: string, seen: readonly string[]): { at: number; value: string } | undefined {
  for (const value of [...seen].sort((a, b) => b.length - a.length)) {
    if (!value || !before.endsWith(value)) continue;
    const at = before.length - value.length, c = before[at - 1] ?? "", first = /^[^\p{L}\p{N}]*(.)/u.exec(value)?.[1] ?? "", bare = value[0] === first;
    if (bare && /[\p{L}\p{N}]/u.test(c)) continue;
    if (bare && /\d/.test(first) && (c === "-" || (/[.,]/.test(c) && /\d/.test(before[at - 2] ?? "")))) continue;
    return { at, value };
  }
  return undefined;
}

const LIST = /^\s*(?:[-*+]|\d{1,9}[.)])\s/, TABLE = /^\s*\|/;

/** Which of the times it was written the lines are from: an undo in Notes, or an earlier version, brings an older one back. */
function setOf(lines: readonly string[], sets: readonly RowSet[]): RowSet {
  const here = new Set(lines), scoreRows = (s: RowSet) => s.rows.reduce((n, r) => n + (here.has(r.line) ? 1 : -1), 0);
  return [...sets].reverse().reduce((best, s) => (scoreRows(s) > scoreRows(best) ? s : best), sets.at(-1) ?? { rows: [], theirs: [] });
}

/** The new rows in place of the old ones. A row the person changed, added or took out is left the way they have it. */
function rowsAgain(lines: readonly string[], sets: readonly RowSet[], rows: readonly Row[]): { lines: string[]; sets: RowSet[]; kept: boolean } {
  const old = setOf(lines, sets), byLine = new Map<string, string[]>(), next = new Map(rows.map((r) => [r.key, r.line]));
  // Two rows can read the same.
  for (const r of old.rows) byLine.set(r.line, [...(byLine.get(r.line) ?? []), r.key]);
  const here = new Set<string>(), out: { key?: string; line: string }[] = [];
  let first = -1;
  for (const line of lines) {
    const key = byLine.get(line)?.shift();
    if (key === undefined) { out.push({ line }); continue; }
    here.add(key);
    if (first < 0) first = out.length;
    const now = next.get(key);
    if (now !== undefined) out.push({ key, line: now });
  }
  // It was written then and is not there as written: the person has it their own way.
  const theirs = new Set([...old.theirs, ...old.rows.flatMap((r) => (here.has(r.key) || r.key === NONE ? [] : [r.key]))]);
  let after: string | undefined;
  for (const r of rows) {
    if (!here.has(r.key) && !theirs.has(r.key) && !(r.key === NONE && out.length)) {
      const i = after === undefined ? (first < 0 ? out.length : first) : out.findIndex((x) => x.key === after) + 1;
      out.splice(i, 0, { key: r.key, line: r.line });
      here.add(r.key);
    }
    if (here.has(r.key)) after = r.key;
  }
  const made: RowSet = { rows: out.flatMap((x) => (x.key === undefined ? [] : [{ key: x.key, line: x.line }])), theirs: [...theirs].slice(-100) };
  const same = (s: RowSet) => JSON.stringify(s) === JSON.stringify(made);
  return { lines: out.map((x) => x.line), sets: [...sets.filter((s) => !same(s)), made].slice(-KEEP), kept: [...theirs].some((k) => next.has(k)) };
}

/** The text of the note with what the facts say now. A fact that could not be read (not in `worked`) stays as it is. */
export function again(text: string, facts: readonly Fact[], before: ReadonlyMap<string, Written>, worked: ReadonlyMap<string, Worked>, tell: Tell): Again {
  const crlf = text.includes("\r\n"), changed: Change[] = [], kept: string[] = [], gone: string[] = [], written = new Map(before);
  let lines = text.replace(/\r\n/g, "\n").split("\n");
  for (const f of facts) {
    const was = before.get(f.name), w = worked.get(f.name), m = mark(f.name), isSource = (l: string) => l.trimStart().startsWith(`${m}:`);
    if (!was) continue;
    if (!lines.some((l) => l.includes(m) && !isSource(l))) {
      // They took it out of the text: its source line, when it is still ours, has nothing to say any more.
      gone.push(f.name);
      lines = lines.filter((l) => !(isSource(l) && was.lines.includes(l.trimEnd())));
      written.delete(f.name);
      continue;
    }
    if (!w) continue;
    const next: Written = { seen: was.seen, lines: was.lines, ...(was.rows ? { rows: was.rows } : {}) };
    if (w.block && was.rows) {
      const at = lines.findIndex((l) => l.includes(m) && !isSource(l));
      let end = at;
      while (end > 0 && !lines[end - 1]?.trim()) end--;
      const kind = w.block.kind === "table" ? TABLE : LIST;
      let start = end;
      while (start > 0 && kind.test(lines[start - 1] ?? "")) start--;
      // The headings are the first two lines of a table; they may be the person's own words by now.
      const from = w.block.kind === "table" ? Math.min(end, start + w.block.head.length) : start;
      if (from < end || start === end) {
        const r = start === end ? null : rowsAgain(lines.slice(from, end), was.rows, w.block.rows);
        if (!r) kept.push(f.name);
        else {
          const old = lines.slice(from, end);
          if (r.lines.join("\n") !== old.join("\n")) changed.push({ name: f.name, from: rowsSaid(old.length), to: rowsSaid(r.lines.length) });
          lines.splice(from, end - from, ...r.lines);
          next.rows = r.sets;
          if (r.kept) kept.push(f.name);
        }
      }
    } else if (!w.block) {
      let mine = false, theirs = false, from = "";
      lines = lines.map((line) => {
        if (!line.includes(m) || isSource(line)) return line;
        const parts = line.split(m);
        return parts.map((part, i) => {
          if (i === parts.length - 1) return part;
          const tail = TAIL.exec(part)?.[0] ?? "", hit = endsWithOne(part.slice(0, part.length - tail.length), was.seen);
          if (!hit) { theirs = true; return part + m; }
          mine = true;
          if (hit.value !== w.text) from = hit.value;
          return part.slice(0, hit.at) + w.text + tail + m;
        }).join("");
      });
      if (from) changed.push({ name: f.name, from, to: w.text });
      if (theirs) kept.push(f.name);
      if (mine) next.seen = put(was.seen, w.text);
    }
    const line = sourceLine(f, w, tell);
    lines = lines.map((l) => (isSource(l) && was.lines.includes(l.trimEnd()) ? line : l));
    next.lines = put(was.lines, line);
    written.set(f.name, next);
  }
  const out = lines.join("\n");
  return { text: crlf ? out.replace(/\n/g, "\r\n") : out, written, changed, kept, gone };
}
const rowsSaid = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;
export type { Block };
