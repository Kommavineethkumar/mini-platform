// The values that lines of "See a value when it runs" printed (`coding.values`, @mini/sdk/shown-values), for the Editor. Loaded only
// once the Editor asks (shownValuesLink.ts). Pure: no DOM, no SDK; kept in memory, the last few runs.
//
// It follows what is printed line by line from the terminal's own screen, so colours, wrapped rows and a line that came in pieces are
// settled already, and "ran 12 times" is counted, not guessed. What a program prints is not trusted: a line gives four letters and a
// value, both bounded, and names no file.
import { fitValues, VALUE_MARK, VALUES_LIMITS, type ValuesState } from "@mini/sdk/shown-values";
import { type CmdEntry, type Rows, shortCommand } from "./cmdLog";
import { maskedText } from "./secretCover";

/** What a session has to show for it (live.ts). */
export interface ValueSession {
  term: { onLineFeed(fn: () => void): { dispose(): void }; buffer: { active: Rows & { type: string; baseY: number; cursorY: number } } };
  last: { readonly entry: CmdEntry | null; lines(e: CmdEntry): { lines: readonly string[] } | null };
}
export interface ShownValuesDeps {
  sessions(): Iterable<[id: string, session: ValueSession]>;
  publish(state: ValuesState): void;
  now?(): number;
}

/** The Editor is told at most this often. */
export const TELL_MS = 300;
/** How far up one printed line is followed to where it began, and how many lines one value may have. */
const ROWS = 5_000, MORE_LINES = 40;
const MOST = 2_000;

/** `{ total: 12 }` is how JavaScript prints it, `total = 12` the others. The name is known where it is shown. */
const NAMED = /^\{\s*(?:[\w$]+|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`):\s?([\s\S]*?),?\s*\}$/;
/** How many brackets are open at the end, outside quotes. */
export function openIn(s: string): number {
  let deep = 0, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; }
    else if (c === '"' || c === "`" || (c === "'" && !/\w/.test(s[i - 1] ?? ""))) q = c;
    else if (c === "{" || c === "[" || c === "(") deep++;
    else if (c === "}" || c === "]" || c === ")") deep--;
  }
  return deep;
}
/** The value in what follows the mark: on one line, cut, with what looks like a secret covered. */
export function valueIn(rest: string): string {
  const safe = maskedText(rest.slice(0, MOST)).replace(/[\s\p{Cc}]+/gu, " ").trim(), named = NAMED.exec(safe), eq = safe.indexOf(" = ");
  // Node says where a circle begins; the "Circular" in it is enough.
  const said = (named ? (named[1] ?? "") : safe.endsWith(" =") ? "" : eq >= 0 ? safe.slice(eq + 3) : safe).replace(/^<ref \*\d+> /, "");
  return said.length > VALUES_LIMITS.chars ? `${said.slice(0, VALUES_LIMITS.chars - 1)}…` : said;
}

/** Lines in, values out: a value over several lines (a long object) is read to its last bracket. */
export class ValueReader {
  private held: { id: string; before: string; text: string; first: string; lines: number } | null = null;
  constructor(private readonly found: (id: string, value: string) => void) {}
  line(text: string): void {
    const m = text.includes("mini:") ? VALUE_MARK.exec(text) : null, h = this.held;
    if (h && !m) {
      // `[web] ` and the like stands before every line of a program that was started by another.
      h.text += `\n${h.before && text.startsWith(h.before) ? text.slice(h.before.length) : text}`;
      if (openIn(h.text) <= 0) { this.held = null; this.found(h.id, valueIn(h.text)); }
      else if (++h.lines >= MORE_LINES || h.text.length > MOST) this.flush(h.text.length > MOST);
      return;
    }
    this.flush();
    if (!m) return;
    const rest = text.slice(m.index + m[0].length).trim(), id = m[1] as string;
    if (openIn(rest) > 0) this.held = { id, before: text.slice(0, m.index), text: rest, first: rest, lines: 1 }; else this.found(id, valueIn(rest));
  }
  /** What was held never closed: its first line is what is known, or (`whole`) all of a very long one. */
  flush(whole = false): void {
    const h = this.held;
    this.held = null;
    if (h) this.found(h.id, `${valueIn(whole ? h.text : h.first).slice(0, VALUES_LIMITS.chars - 1).replace(/…$/, "")}…`);
  }
}

interface Place { n: number; values: string[] }
interface Run { id: string; session: string; entry: CmdEntry; n: number; endedAt: number | null; places: Map<string, Place>; reader: ValueReader }

export class ShownValues {
  /** Newest first. */
  private runs: Run[] = [];
  private readonly offs = new Map<string, { of: ValueSession; off: { dispose(): void } }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly born = Math.random().toString(36).slice(2, 8);
  constructor(private readonly d: ShownValuesDeps) {}

  /** The Editor asks: what is still on each screen, and from there on line by line. */
  begin(): void { this.follow(); this.tell(); }

  private follow(): void {
    const here = new Map(this.d.sessions());
    for (const [id, x] of this.offs) if (here.get(id) !== x.of) { x.off.dispose(); this.offs.delete(id); }
    const back: { id: string; s: ValueSession; e: CmdEntry }[] = [];
    for (const [id, s] of here) if (!this.offs.has(id)) {
      this.offs.set(id, { of: s, off: s.term.onLineFeed(() => this.fed(id, s)) });
      if (s.last.entry) back.push({ id, s, e: s.last.entry });
    }
    for (const { id, s, e } of back.sort((a, b) => (a.e.startedAt ?? 0) - (b.e.startedAt ?? 0))) {
      const run = this.runOf(id, e), lines = run && s.last.lines(e)?.lines;
      if (!run || !lines) continue;
      // The line the cursor is on is still being printed.
      for (const l of e.running ? lines.slice(0, -1) : lines) run.reader.line(l);
      if (!e.running) { run.reader.flush(); run.endedAt = e.endedAt; }
    }
  }

  /** The run of this command. Null for one that a replayed screen repeats: it says nothing about when. */
  private runOf(session: string, e: CmdEntry): Run | null {
    const was = this.runs.find((r) => r.session === session && r.n === e.n);
    if (was) return was;
    if (e.startedAt === null) return null;
    const places = new Map<string, Place>();
    const run: Run = { id: `${this.born}-${session.slice(0, 40)}-${e.n}`, session, entry: e, n: e.n, endedAt: null, places, reader: new ValueReader((id, value) => {
      const p = places.get(id) ?? { n: 0, values: [] };
      if (!p.n && places.size >= VALUES_LIMITS.places) return;
      // Again the newest of them.
      places.delete(id); places.set(id, p);
      p.n++;
      p.values.push(value);
      if (p.values.length > VALUES_LIMITS.values) p.values.shift();
      this.soon();
    }) };
    this.runs.unshift(run);
    this.trim();
    return run;
  }
  /** The last few, and of those that showed nothing only the newest: `ls` does not push out what the program said. */
  private trim(): void {
    while (this.runs.length > VALUES_LIMITS.runs) {
      const spare = this.runs.map((r, i) => (i && r.endedAt !== null && !r.places.size ? i : -1)).filter((i) => i > 0).at(-1);
      this.runs.splice(spare ?? this.runs.length - 1, 1);
    }
  }

  /** A line is done: the row above the cursor, and those it wrapped from. */
  private fed(id: string, s: ValueSession): void {
    const e = s.last.entry, b = s.term.buffer.active;
    if (!e?.running || b.type === "alternate") return;
    const run = this.runOf(id, e);
    if (!run) return;
    const end = b.baseY + b.cursorY - 1;
    let y = end, text = "";
    while (end - y < ROWS && b.getLine(y)?.isWrapped) y--;
    // The mark is at its beginning, and more than this of a value is not shown.
    for (; y <= end && text.length < MOST; y++) text += b.getLine(y)?.translateToString(y === end) ?? "";
    run.reader.line(text);
  }

  started(id: string): void {
    this.follow();
    const e = [...this.d.sessions()].find(([k]) => k === id)?.[1].last.entry;
    if (e?.running && this.runOf(id, e)) this.soon();
  }
  ended(id: string): void {
    const e = [...this.d.sessions()].find(([k]) => k === id)?.[1].last.entry, run = e && this.runs.find((r) => r.session === id && r.n === e.n);
    if (!run || e.running) return;
    run.reader.flush();
    run.entry = e;
    run.endedAt = e.endedAt;
    this.soon();
  }

  list(id: unknown, runId: unknown): string[] | null {
    const p = typeof id === "string" ? this.runs.find((r) => r.id === runId)?.places.get(id) : undefined;
    return p ? [...p.values].reverse() : null;
  }

  private soon(): void { this.timer ??= setTimeout(() => { this.timer = null; this.tell(); }, TELL_MS); }
  private tell(): void {
    const seen = new Set<string>(), places: ValuesState["places"] = [];
    for (const r of this.runs) for (const [id, p] of [...r.places].reverse()) if (!seen.has(id)) { seen.add(id); places.push({ id, run: r.id, n: p.n, last: p.values.at(-1) ?? "" }); }
    this.d.publish(fitValues({ v: 1, places, runs: this.runs.map((r) => ({ id: r.id, command: r.entry.command === null ? null : maskedText(shortCommand(r.entry)), folder: r.entry.cwd, startedAt: r.entry.startedAt ?? 0, endedAt: r.endedAt, exit: r.endedAt === null ? null : r.entry.exit })) }));
  }

  close(): void {
    for (const x of this.offs.values()) x.off.dispose();
    this.offs.clear();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
