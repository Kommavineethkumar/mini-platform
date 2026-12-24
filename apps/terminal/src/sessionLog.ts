// One session's command log, fed from its terminal (cmdLog.ts holds the rules). Labs only: live.ts makes one while Commands in
// this session, Keep the command in sight or Errors you can open is on, and disposes it when the last of them goes off.
//
// The marks come from the output itself: OSC 133 (prompt, start, end) and OSC 7771;cmd and ;nokeep (what the shell is about to
// run, docs/terminal-agent-protocol.md). That is the same text the host sends as `pty.command`, but in order with the output, so
// a command can never be paired with another one's lines. Both handlers answer "not mine", so the terminal's own still run.
import type { Terminal } from "@xterm/xterm";
import { CommandLog, readLines, readOutput, type CmdEntry, type Spot } from "./cmdLog";
import type { Found } from "./problems";
import { parseOsc133 } from "./shellint";

/** How many of a failed command's last rows are read for errors. */
export const READ_ROWS = 5000;

export interface SessionLogDeps {
  /** The folder the shell is in now. */
  cwd(): string;
  /** Entries, marks or found errors changed. */
  changed(): void;
}

const decode = (b64: string): string | null => {
  try { return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { return null; }
};

export class SessionLog {
  readonly log = new CommandLog();
  /** Errors you can open: what the last command's output pointed at, until the next one starts. */
  found: { entry: CmdEntry; result: Found; words: string } | null = null;
  private looking = false;
  private disposed = false;
  /** For each chunk handed to xterm and not parsed yet: is it a replay (or what was missed while disconnected)? */
  private chunks: boolean[] = [];
  private offs: { dispose(): void }[];

  constructor(private readonly term: Terminal, private readonly deps: SessionLogDeps) {
    this.offs = [
      term.parser.registerOscHandler(133, (data) => { this.mark(data); return false; }),
      term.parser.registerOscHandler(7771, (data) => { this.told(data); return false; }),
    ];
  }

  /** Errors you can open is on. Off: what was found goes away. */
  set errors(on: boolean) {
    this.looking = on;
    if (!on) this.found = null;
  }

  // ---- the stream

  /** A chunk is about to be parsed; `late` when its marks say nothing about when. */
  chunk(late: boolean): void { this.chunks.push(late); }
  /** ... and has been. */
  parsed(): void {
    if (!this.chunks.shift() || this.chunks[0]) return;
    this.log.replayed();
    this.deps.changed();
  }
  /** The screen was dropped for a replay that follows. */
  wipe(): void { this.log.wipe(); this.found = null; }

  /** The shell ended, and everything it printed has been parsed. */
  ended(): void { if (this.disposed) return; this.log.over(this.spot()); this.deps.changed(); }

  private spot(): Spot {
    const b = this.term.buffer.active;
    return { now: Date.now(), cwd: this.deps.cwd(), col: b.cursorX, late: this.chunks[0] === true, mark: () => (b.type === "alternate" ? null : this.term.registerMarker(0) ?? null) };
  }

  private told(data: string): void {
    const at = data.indexOf(";");
    const kind = at < 0 ? data : data.slice(0, at);
    if (kind === "nokeep") this.log.noKeep();
    else if (kind === "cmd") { const text = decode(data.slice(at + 1)); if (text !== null) this.log.named(text); }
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

  dispose(): void {
    this.disposed = true;
    this.found = null;
    for (const o of this.offs) o.dispose();
    this.offs = [];
    this.log.clear();
  }
}
