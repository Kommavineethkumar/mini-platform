// One session's command log, fed from its terminal (cmdLog.ts holds the rules). Labs only: live.ts makes one while Commands in
// this session, Keep the command in sight, Errors you can open or another Lab that reads a command's output is on, and disposes it
// when the last of them goes off.
//
// The marks come from the output itself: OSC 133 (prompt, start, end) and OSC 7771;cmd and ;nokeep (what the shell is about to
// run, docs/terminal-agent-protocol.md). That is the same text the host sends as `pty.command`, but in order with the output, so
// a command can never be paired with another one's lines. Both handlers answer "not mine", so the terminal's own still run.
import type { IDecoration, Terminal } from "@xterm/xterm";
import { CommandLog, readLines, readOutput, type CmdEntry, type LineMark, type Spot } from "./cmdLog";
import { findSites, withSites, type Site } from "./localSite";
import { readNumbered, type OutputLines } from "./outputFilter";
import type { Found } from "./problems";
import { parseOsc133 } from "./shellint";

/** How many of a failed command's last rows are read for errors. */
export const READ_ROWS = 5000;
/** A running command's new rows are read for local addresses at most this often, this many at a time. */
const SITE_WAIT = 150;
const SITE_ROWS = 2000;
/** An address the cursor still touches may not be all there yet ("http://localhost:51"): it counts once nothing followed for this long. */
const SITE_SETTLE = 400;

/** An output as it was read, with a mark that still finds its lines after more was printed. */
export interface ReadOutput extends OutputLines { mark: LineMark | null; /** The line `mark` was on then. */ at: number }

export interface SessionLogDeps {
  /** The folder the shell is in now. */
  cwd(): string;
  /** Entries, marks or found errors changed. */
  changed(): void;
}

const decode = (b64: string): string | null => {
  try { return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { return null; }
};

/** What the shell says about the line it runs (the payload of OSC 7771), told to a log. */
export function tellLog(log: CommandLog, data: string): void {
  const at = data.indexOf(";");
  const kind = at < 0 ? data : data.slice(0, at);
  if (kind === "nokeep") log.noKeep();
  else if (kind === "cmd") { const text = decode(data.slice(at + 1)); if (text !== null) log.named(text); }
}

export class SessionLog {
  readonly log = new CommandLog();
  /** Errors you can open: what the last command's output pointed at, until the next one starts. */
  found: { entry: CmdEntry; result: Found; words: string } | null = null;
  private looking = false;
  /** Open what just started: the local addresses the running command has printed. */
  sites: readonly Site[] = [];
  private watching = false;
  private siteTimer: ReturnType<typeof setTimeout> | null = null;
  /** Read up to here already; and nothing above here counts (the lab was turned on while the command ran). */
  private readTo: LineMark | null = null;
  private readFrom: LineMark | null = null;
  private disposed = false;
  /** For each chunk handed to xterm and not parsed yet: is it a replay (or what was missed while disconnected)? */
  private chunks: boolean[] = [];
  private offs: { dispose(): void }[];

  constructor(private readonly term: Terminal, private readonly deps: SessionLogDeps) {
    this.offs = [
      term.parser.registerOscHandler(133, (data) => { this.mark(data); return false; }),
      term.parser.registerOscHandler(7771, (data) => { tellLog(this.log, data); return false; }),
    ];
  }

  /** Errors you can open is on. Off: what was found goes away. */
  set errors(on: boolean) {
    this.looking = on;
    if (!on) this.found = null;
  }

  /** Open what just started is on. What a running command printed before that is not looked at. */
  set localSites(on: boolean) {
    if (on === this.watching) return;
    this.watching = on;
    this.forgetSites();
    if (on && this.log.last?.running) this.readFrom = this.spot().mark();
  }

  // ---- the stream

  /** A chunk is about to be parsed; `late` when its marks say nothing about when. */
  chunk(late: boolean): void { this.chunks.push(late); }
  /** ... and has been. */
  parsed(): void {
    const late = this.chunks.shift();
    this.lookForSites(SITE_WAIT);
    if (!late || this.chunks[0]) return;
    this.log.replayed();
    this.deps.changed();
  }
  /** The screen was dropped for a replay that follows. */
  wipe(): void { this.log.wipe(); this.found = null; this.forgetSites(); }

  /** The shell ended, and everything it printed has been parsed. */
  ended(): void { if (this.disposed) return; this.log.over(this.spot()); this.forgetSites(); this.deps.changed(); }

  private spot(): Spot {
    const b = this.term.buffer.active;
    return { now: Date.now(), cwd: this.deps.cwd(), col: b.cursorX, late: this.chunks[0] === true, mark: () => (b.type === "alternate" ? null : this.term.registerMarker(0) ?? null) };
  }


  private mark(data: string): void {
    const m = parseOsc133(data);
    if (!m) return;
    if (m.kind === "promptStart") this.log.prompt(this.spot());
    else if (m.kind === "commandExecuted") { this.found = null; this.log.started(this.spot()); }
    else if (m.kind === "commandFinished") {
      const spot = this.spot();
      const e = this.log.finished(m.exitCode, spot);
      if (e && this.looking && !spot.late) this.look(e);
    } else return;
    this.forgetSites();
    this.deps.changed();
  }

  // ---- reading

  /** The last row of the normal screen that can hold output. */
  private get bottom(): number { const b = this.term.buffer.normal; return b.baseY + b.cursorY; }

  /** What a command printed: null when nothing of it is left, "" when it printed nothing. */
  output(e: CmdEntry): { text: string; cut: boolean } | null {
    const s = this.log.span(e, this.bottom);
    return s && { text: readOutput(this.term.buffer.normal, s), cut: s.cut };
  }

  /** The last lines of what a command printed, from at most `rows` rows. Null when nothing of it is left. */
  tail(e: CmdEntry, rows: number): string[] | null {
    const s = this.log.span(e, this.bottom);
    return s && readLines(this.term.buffer.normal, s, rows);
  }

  /** Only the lines that match: what a command printed, line by line. Null when nothing of it is left. The reader disposes `mark`. */
  numbered(e: CmdEntry): ReadOutput | null {
    const b = this.term.buffer.normal, s = this.log.span(e, this.bottom);
    if (!s) return null;
    const mark = this.spot().mark();
    return { ...readNumbered(b, s), mark, at: b.baseY + b.cursorY };
  }

  /** Where a line of `o` is now, or null when it has scrolled out or was cleared. */
  lineOf(o: ReadOutput, i: number): number | null {
    const row = o.rows[i], b = this.term.buffer.normal;
    if (row === undefined) return null;
    // Read behind a full-screen program there is no mark; the rows are the same until something more is printed.
    const line = o.mark ? (o.mark.isDisposed ? -1 : o.mark.line + row - o.at) : row;
    return line >= 0 && line < b.length ? line : null;
  }

  /** How many rows that line takes. */
  heightOf(o: ReadOutput, i: number): number {
    const from = this.lineOf(o, i), b = this.term.buffer.normal;
    let n = 1;
    if (from !== null) while (n < this.term.rows && b.getLine(from + n)?.isWrapped) n++;
    return n;
  }

  private lit: { mark: LineMark; look: IDecoration | undefined } | null = null;
  /** Mark one line of the terminal until `unlight` or the next one. */
  light(line: number, height: number, color: string): void {
    this.unlight();
    const b = this.term.buffer.active;
    const mark = b.type === "alternate" ? undefined : this.term.registerMarker(line - (b.baseY + b.cursorY));
    if (mark) this.lit = { mark, look: this.term.registerDecoration({ marker: mark, width: this.term.cols, height, backgroundColor: color }) };
  }
  unlight(): void { this.lit?.look?.dispose(); this.lit?.mark.dispose(); this.lit = null; }

  /** Scroll to a command. False when it is no longer in the terminal. */
  goTo(e: CmdEntry): boolean {
    if (this.term.buffer.active.type === "alternate") return false;
    const line = this.log.goLine(e, this.bottom);
    if (line === null) return false;
    this.term.scrollToLine(line);
    return true;
  }

  /** The command the top of the screen is inside the output of, or null (also in a full-screen program). */
  reading(): CmdEntry | null {
    const b = this.term.buffer.active;
    return b.type === "alternate" ? null : this.log.reading(b.viewportY, b.baseY, this.bottom);
  }

  /** Read a failed command's output for errors with a place, after the terminal has taken in the chunk that ended it. */
  private look(e: CmdEntry): void {
    void import("./problems").then(({ countWords, findProblems, worthReading }) => {
      const still = () => !this.disposed && this.looking && this.log.last === e;
      if (!still() || !worthReading(e.command, e.exit)) return;
      const s = this.log.span(e, this.bottom);
      if (!s) return;
      const result = findProblems(readLines(this.term.buffer.normal, s, READ_ROWS), { command: e.command, cwd: e.cwd });
      if (!result.total) return;
      this.found = { entry: e, result, words: countWords(result) };
      this.deps.changed();
    }, () => { /* the reader did not load: no button */ });
  }

  // ---- Open what just started

  private forgetSites(): void {
    if (this.siteTimer !== null) { clearTimeout(this.siteTimer); this.siteTimer = null; }
    this.readTo?.dispose(); this.readFrom?.dispose();
    this.readTo = this.readFrom = null;
    this.sites = [];
  }

  /** Something was printed: read it soon. A flood asks many times and is read a few times a second. */
  private lookForSites(wait: number, settled = false): void {
    if (!this.watching || !this.log.last?.running) return;
    if (this.siteTimer !== null) { if (!this.settling) return; clearTimeout(this.siteTimer); }
    this.settling = settled;
    this.siteTimer = setTimeout(() => { this.siteTimer = null; this.settling = false; this.readSites(settled); }, wait);
  }
  private settling = false;

  private readSites(settled: boolean): void {
    const e = this.log.last, b = this.term.buffer.active;
    // In a full-screen program there are no lines to read; the ones above it were read, or are once it closes.
    if (this.disposed || !e?.running || b.type === "alternate") return;
    const bottom = this.bottom, span = this.log.span(e, bottom);
    if (!span) return;
    // What is on screen is read again each time: a server that redraws its screen prints over rows that were read before.
    const read = this.readTo && !this.readTo.isDisposed ? Math.min(this.readTo.line, b.baseY) : span.from;
    const first = Math.max(span.from, this.readFrom && !this.readFrom.isDisposed ? this.readFrom.line : 0);
    let from = Math.max(first, read, bottom - SITE_ROWS);
    while (from > first && b.getLine(from)?.isWrapped) from--;
    const lines = readLines(b, { ...span, from });
    let open = false;
    const found = lines.flatMap((line, i) => findSites(line).filter((s) => {
      const half = !settled && i === lines.length - 1 && s.end >= line.length;
      open ||= half;
      return !half;
    }));
    this.readTo?.dispose();
    this.readTo = this.term.registerMarker(0) ?? null;
    if (open) this.lookForSites(SITE_SETTLE, true);
    const next = withSites(this.sites, found);
    if (next === this.sites) return;
    this.sites = next;
    this.deps.changed();
  }

  dispose(): void {
    this.disposed = true;
    this.forgetSites();
    this.unlight();
    this.found = null;
    for (const o of this.offs) o.dispose();
    this.offs = [];
    this.log.clear();
  }
}
