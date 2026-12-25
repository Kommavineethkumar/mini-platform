// The last commands of a session, kept whether or not a lab is on. The newest is what most use: Run the last command again, Ask the Agent about it and (Labs) the
// line after a failure need its text, folder and how it ended; so does sharing it with a team workspace (teamShare.tsx), where
// the ones before it can become the steps of a runbook (RunbookPick.tsx). In memory only, and nothing of what they printed: the marks
// are the ones live.ts already keeps for Copy last command's output, so it costs no more than the text of these lines. The rules (what is withheld, what a replay repeats) are the log's own (cmdLog.ts).
import type { IBufferCell, IBufferLine, Terminal } from "@xterm/xterm";
import { CommandLog, readLines, readOutput, type CmdEntry, type LineMark, type Rows, type Spot } from "./cmdLog";
import { READ_ROWS, tellLog } from "./sessionLog";
import type { Mark } from "./shellint";

/** Commands kept: more than a stretch of work, and less than a list nobody would read. */
export const KEPT = 100;
/** How long one reading of a finished command's output is shared. */
const SHARED_MS = 500;

/**
 * The rows with their tabs back (`lines`, `tabs`), for a reader that needs to know where a field ends. The screen has none: a tab only
 * moves the cursor to the next eighth column, over cells that nothing was written to.
 */
function withTabs(buf: { getLine(i: number): IBufferLine | undefined }, cell: IBufferCell): Rows {
  const read = (line: IBufferLine, trim?: boolean, from = 0, to = line.length): string => {
    const text = line.translateToString(trim, from, to);
    if (!text.includes(" ")) return text;
    let out = "", gap = -1;
    for (let x = from; x < to; x++) {
      const c = line.getCell(x, cell), code = c?.getCode() ?? 0;
      if (!c || (code === 0 && c.getWidth() !== 0)) { if (gap < 0) gap = x; continue; }
      if (gap >= 0) { out += x % 8 ? " ".repeat(x - gap) : "\t".repeat((x >> 3) - (gap >> 3)); gap = -1; }
      if (c.getWidth() !== 0) out += c.getChars();
    }
    return gap >= 0 && !trim ? out + " ".repeat(to - gap) : out;
  };
  return { getLine: (i) => { const line = buf.getLine(i); return line && { isWrapped: line.isWrapped, translateToString: (trim, from, to) => read(line, trim, from, to) }; } };
}

export class LastCommand {
  readonly log = new CommandLog(KEPT);
  /** For each chunk handed to xterm and not parsed yet: is it a replay (or what was missed while disconnected)? */
  private chunks: boolean[] = [];

  /** The newest command that took over the screen (an editor, a pager), by its number in the log. */
  private screenOf = 0;

  constructor(private readonly term: Terminal, private readonly cwd: () => string) {
    term.buffer.onBufferChange?.((b) => { const e = this.entry; if (b.type === "alternate" && e?.running) this.screenOf = e.n; });
  }

  /** The running or last command used the whole screen. */
  get usedScreen(): boolean { const e = this.entry; return !!e && e.n === this.screenOf; }

  /** The running or last command. */
  get entry(): CmdEntry | null { return this.log.last; }

  chunk(late: boolean): void { this.chunks.push(late); }
  parsed(): void { if (this.chunks.shift() && !this.chunks[0]) this.log.replayed(); }
  wipe(): void { this.log.wipe(); }
  told(data: string): void { tellLog(this.log, data); }

  private spot(mark: LineMark | null): Spot {
    return { now: Date.now(), cwd: this.cwd(), col: this.term.buffer.active.cursorX, late: this.late, mark: () => mark };
  }

  /** What is read now was printed earlier, so its marks do not say when. */
  get late(): boolean { return this.chunks[0] === true; }

  /** A mark of the shell; `at` is the pane's own marker of where the output starts or ends. */
  mark(m: Mark, at: LineMark | null): void {
    if (m.kind === "promptStart") this.log.prompt(this.spot(null));
    else if (m.kind === "commandExecuted") this.log.started(this.spot(at));
    else if (m.kind === "commandFinished") this.log.finished(m.exitCode, this.spot(at));
  }

  /** The shell ended. */
  over(): void { this.log.over(this.spot(null)); }

  /** All of what it printed that is still in the terminal, or null when none is. */
  output(e: CmdEntry): { text: string; cut: boolean } | null {
    const b = this.term.buffer.normal, s = this.log.span(e, b.baseY + b.cursorY);
    return s && { text: readOutput(b, s), cut: s.cut };
  }

  /** What was read of the command that ended last, for everyone who asks at its end (the line after a failure, the Editor's errors, a repeat, the Agent's check). */
  private read: { e: CmdEntry; at: string; until: number; said: { lines: string[]; cut: boolean } } | null = null;

  /** What it printed, line by line (its last rows); null when that is no longer in the terminal. `tabs`: with the tabs it printed. Read only: the same rows go to whoever asks next. */
  lines(e: CmdEntry, tabs = false): { lines: readonly string[]; cut: boolean } | null {
    const b = this.term.buffer.normal, s = this.log.span(e, b.baseY + b.cursorY);
    if (!s) return null;
    if (tabs) return { lines: readLines(withTabs(b, b.getNullCell()), s, READ_ROWS), cut: s.cut || s.to - s.from >= READ_ROWS };
    // A finished command prints nothing more, so for a moment one reading does for all. Not for long: a screen can be cleared, and what is kept takes room.
    const at = `${s.from} ${s.to} ${s.endCol} ${s.cut}`, was = this.read, now = Date.now();
    if (was && was.e === e && was.at === at && now < was.until && !e.running) return was.said;
    const said = { lines: readLines(b, s, READ_ROWS), cut: s.cut || s.to - s.from >= READ_ROWS };
    this.read = e.running ? null : { e, at, until: now + SHARED_MS, said };
    clearTimeout(this.letGo);
    if (this.read) this.letGo = setTimeout(() => { this.read = null; }, SHARED_MS);
    return said;
  }
  private letGo: ReturnType<typeof setTimeout> | undefined;
  /** The newest rows of the terminal, line by line, whatever printed them: a watch mode clears its screen, and with it the marks. */
  tail(rows: number): string[] {
    const b = this.term.buffer.normal, to = b.baseY + b.cursorY;
    return readLines(b, { from: Math.max(0, to - rows + 1), to, cut: false, endCol: Number.POSITIVE_INFINITY }, rows);
  }
}
