// The commands of one session, for the Labs experiments that need to know them: Commands in this session, Keep the command in
// sight, Errors you can open. Pure: no DOM, no SDK, no xterm (sessionLog.ts feeds it from the terminal's own marks).
//
// The log is in memory only, holds the newest 200 commands, and exists only while one of those experiments is on. A command's
// text comes from the shell itself (OSC 7771;cmd, docs/terminal-agent-protocol.md); a line the shell kept out of its own
// history (nokeep) and one that looks like it carries a secret are dropped here at once, so such an entry has no text at all.
import { elapsed, outputText, took } from "./cmdStatus";
import { isSecretLine } from "./history";

export const LOG_LIMIT = 200;
/** The shells send at most this much of a line: one that is this long was probably cut, and half a command is not one to run again. */
const TEXT_LIMIT = 4096;

/** A line in the terminal that follows scrolling and trimming (xterm's IMarker). */
export interface LineMark { readonly line: number; readonly isDisposed: boolean; dispose(): void }

export interface CmdEntry {
  /** Stays the same for as long as the entry lives, through a reattach too. */
  readonly n: number;
  /** What was run, or null when there is no text to show (see `untold`). */
  command: string | null;
  /** Why there is no text: `private` (a leading space, left out of the shell's history, looks like a secret), `long` (it may have been cut), `unnamed` (the shell did not say). */
  untold: "private" | "long" | "unnamed" | null;
  /** The folder it started in ("" when the shell never said). */
  cwd: string;
  /** Unix ms; null when not known (a replayed screen repeats old marks, which say nothing about when). */
  startedAt: number | null;
  endedAt: number | null;
  running: boolean;
  exit: number | null;
  /** Where its prompt, the start of its output and the end of its output are. */
  prompt: LineMark | null;
  start: LineMark | null;
  end: LineMark | null;
  /** Rows from the prompt to the output, for when only the prompt's mark is left. */
  gap: number;
  /** Cells of the end's row that belong to the output (0: it ended with a line break). */
  endCol: number;
}

/** What the terminal looks like when a mark arrives. */
export interface Spot {
  now: number;
  cwd: string;
  /** The cursor's column. */
  col: number;
  /** The mark is part of a replayed or caught-up screen: it says nothing about when. */
  late: boolean;
  /** Mark the cursor's line; null in a full-screen program. */
  mark(): LineMark | null;
}

const alive = (m: LineMark | null): m is LineMark => !!m && !m.isDisposed && m.line >= 0;
const cleanText = (raw: string): string => {
  let out = "";
  for (const c of raw.replace(/\r\n?/g, "\n")) {
    const p = c.codePointAt(0) ?? 0;
    if (p === 10 || p === 9 || (p >= 32 && p !== 127 && !(p >= 128 && p < 160))) out += c;
  }
  return out.trim();
};
const drop = (e: CmdEntry) => { e.prompt?.dispose(); e.start?.dispose(); e.end?.dispose(); forget(e); };
const forget = (e: CmdEntry) => { e.prompt = e.start = e.end = null; };

export class CommandLog {
  /** Oldest first. */
  private list: CmdEntry[] = [];
  private current: CmdEntry | null = null;
  private promptMark: LineMark | null = null;
  /** The text named for the next command, until its start mark comes. */
  private next: { text: string; keep: boolean } | null = null;
  /** The entries of before the screen was replaced, until the replay has been read. */
  private before: CmdEntry[] | null = null;
  /** Running when the screen was replaced, while the replay has not said what became of it. */
  private carried: CmdEntry | null = null;
  private count = 0;
  /** A prompt or command mark has arrived, so the shell does report. */
  heard = false;

  /** `limit`: how many of the newest commands are kept. */
  constructor(private readonly limit = LOG_LIMIT) {}

  get entries(): readonly CmdEntry[] { return this.list; }
  /** The running or last command. */
  get last(): CmdEntry | null { return this.list[this.list.length - 1] ?? null; }

  /** The shell names the line it is about to run (or, in some shells, has just started). */
  named(text: string): void {
    const e = this.current;
    if (e?.untold === "unnamed") tell(e, text, true);
    else this.next = { text, keep: true };
  }

  /** ... and asks that it is not kept. */
  noKeep(): void {
    if (this.next) this.next = { text: "", keep: false };
    else if (this.current) tell(this.current, "", false);
  }

  prompt(at: Spot): void {
    this.heard = true;
    // A command that never reported its end is over once the shell asks for the next one.
    this.resume();
    if (this.current) this.close(null, at);
    // A line named before this prompt never started here: the next command is another one.
    this.next = null;
    this.promptMark?.dispose();
    this.promptMark = at.mark();
  }

  started(at: Spot): CmdEntry {
    this.heard = true;
    if (this.current) this.close(null, at);
    this.carried = null; // the replay repeats its start: `mergeReplay` pairs the two
    const start = at.mark();
    const prompt = this.promptMark;
    const e: CmdEntry = {
      n: ++this.count, command: null, untold: "unnamed", cwd: at.cwd,
      startedAt: at.late ? null : at.now, endedAt: null, running: true, exit: null,
      prompt, start, end: null, gap: alive(prompt) && alive(start) ? Math.max(1, start.line - prompt.line) : 1, endCol: 0,
    };
    if (this.next) tell(e, this.next.text, this.next.keep);
    this.next = null;
    this.promptMark = null;
    this.current = e;
    this.list.push(e);
    while (this.list.length > this.limit) { const old = this.list.shift(); if (old) drop(old); }
    return e;
  }

  /** The end mark: the command it ends, or null when none was running. */
  finished(exit: number | null, at: Spot): CmdEntry | null {
    this.heard = true;
    this.resume();
    return this.current ? this.close(exit, at) : null;
  }

  /** The shell is over: a command it was running (`exit` itself, often) will not report an end. */
  over(at: Spot): void { if (this.current) this.close(null, at); }

  /** The next mark is about the command that was running before the screen was replaced: its start is above the replay. */
  private resume(): void {
    if (this.carried && !this.current) this.current = this.carried;
    this.carried = null;
  }

  private close(exit: number | null, at: Spot): CmdEntry | null {
    const e = this.current;
    if (!e) return null;
    this.current = null;
    e.running = false;
    e.exit = exit;
    e.endedAt = at.late ? null : at.now;
    e.end = at.mark();
    e.endCol = e.end ? at.col : 0;
    return e;
  }

  /** The screen is being replaced by the host's own copy, which repeats the marks of the commands still in it. */
  wipe(): void {
    const gone = this.before ? mergeReplay(this.before, this.list, this.carried) : this.list;
    // xterm does not dispose the marks of a screen it threw away; they would keep pointing at lines that mean nothing now.
    for (const e of gone) forget(e);
    this.before = gone;
    const last = gone[gone.length - 1];
    this.carried = last?.running ? last : null;
    this.list = [];
    this.current = this.next = this.promptMark = null;
  }

  /** The replacement has been read: put back what the old entries knew. */
  replayed(): void {
    if (!this.before) return;
    this.list = mergeReplay(this.before, this.list, this.carried);
    this.before = null;
    this.resume(); // nothing in the replay ended it, so it still runs
    while (this.list.length > this.limit) { const old = this.list.shift(); if (old) drop(old); }
  }

  /** Forget everything, and take the marks out of the terminal. */
  clear(): void {
    this.promptMark?.dispose();
    this.promptMark = this.current = this.next = this.before = this.carried = null;
    for (const e of this.list) drop(e);
    this.list = [];
  }

  /** The line its command is on, or null when that has scrolled away or was cleared. */
  commandLine(e: CmdEntry): number | null {
    return alive(e.prompt) ? e.prompt.line : alive(e.start) ? Math.max(0, e.start.line - 1) : null;
  }

  /** Where its output is now. `bottom` is the buffer's last line, where a running command still prints. Null: nothing of it is left. */
  span(e: CmdEntry, bottom: number): Span | null {
    const i = this.list.indexOf(e);
    if (i < 0) return null;
    let to: number, endCol = 0, cut = false;
    if (e.running) { to = bottom; endCol = Number.POSITIVE_INFINITY; }
    else if (alive(e.end)) { to = e.end.line; endCol = e.endCol; }
    else {
      // Its end was cleared off the screen: what is left above that stops where the next thing we know starts.
      const later = this.list.slice(i + 1).flatMap((x) => [x.prompt, x.start]).concat(this.promptMark).find(alive);
      if (!later || !(alive(e.start) || alive(e.prompt))) return null;
      to = later.line; cut = true;
    }
    let from: number;
    if (alive(e.start)) from = e.start.line;
    else if (alive(e.prompt)) from = e.prompt.line + e.gap;
    else {
      const prev = this.list.slice(0, i).reverse().map((x) => x.end).find(alive);
      from = prev ? prev.line : 0;
      cut = true;
    }
    return from > to ? null : { from, to, endCol, cut };
  }

  /** The line to show for "go to it": the command itself, else the oldest line of its output that is left. */
  goLine(e: CmdEntry, bottom: number): number | null {
    return this.commandLine(e) ?? this.span(e, bottom)?.from ?? null;
  }

  /**
   * The command whose output the top of the screen is inside, when the command's own line is above it. Null at the bottom of the
   * terminal (nothing is scrolled back) and between two commands.
   */
  reading(top: number, base: number, bottom: number): CmdEntry | null {
    if (top >= base) return null;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      const s = e && this.span(e, bottom);
      if (!e || !s) continue;
      if (top >= s.from && (top < s.to || (top === s.to && s.endCol > 0))) return e;
      if (s.to < top) return null;
    }
    return null;
  }
}

export interface Span {
  from: number;
  /** The last row, of which only `endCol` cells are output. */
  to: number;
  endCol: number;
  /** Part of the output is no longer in the terminal. */
  cut: boolean;
}

function tell(e: CmdEntry, raw: string, keep: boolean): void {
  const long = raw.length >= TEXT_LIMIT;
  const text = keep && !long ? cleanText(raw) : "";
  const untold = !keep || isSecretLine(text) ? "private" : long ? "long" : text ? null : "unnamed";
  e.command = untold ? null : text;
  e.untold = untold;
}

/**
 * The entries after a replay: `fresh` (what the replayed screen told, with live marks) in place of the same commands in `old`,
 * keeping the times, numbers and folders `old` knew; the older ones that are not in the replay stay, without marks.
 * `still` is the one of them that goes on running.
 */
export function mergeReplay(old: readonly CmdEntry[], fresh: readonly CmdEntry[], still: CmdEntry | null = null): CmdEntry[] {
  const same = (a: CmdEntry | undefined, b: CmdEntry | undefined, first: boolean) => !!a && !!b
    && ((a.command === b.command && a.untold === b.untold) || (first && b.untold === "unnamed"))
    && (a.running || a.exit === b.exit);
  // The replay always reaches the newest command, so it can only start where it still covers the rest of `old`.
  let k = Math.max(0, old.length - fresh.length);
  while (k < old.length && !old.slice(k).every((e, i) => same(e, fresh[i], i === 0))) k++;
  return [
    ...old.slice(0, k).map((e) => (e.running && e !== still ? { ...e, running: false } : e)),
    ...fresh.map((f, i) => {
      const was = old[k + i];
      if (!was) return f;
      const n = was.n;
      Object.assign(f, { n, command: was.command, untold: was.untold, cwd: was.cwd || f.cwd, startedAt: was.startedAt, endedAt: was.running ? f.endedAt : was.endedAt });
      return f;
    }),
  ];
}

// ------------------------------------------------------------------ reading the output

export interface Rows { getLine(i: number): { readonly isWrapped: boolean; translateToString(trim?: boolean, from?: number, to?: number): string } | undefined }

/** The rows of a span as the lines the program printed: rows that only wrapped are joined again. At most the last `max` rows, from the start of a line. */
export function readLines(buf: Rows, s: Span, max = Number.POSITIVE_INFINITY): string[] {
  const lines: string[] = [];
  let first = Math.max(s.from, s.to - max + 1);
  if (first > s.from) while (first <= s.to && buf.getLine(first)?.isWrapped) first++;
  for (let i = first; i <= s.to; i++) {
    if (i === s.to && s.endCol <= 0) break;
    const row = buf.getLine(i);
    if (!row) continue;
    const text = i === s.to && Number.isFinite(s.endCol) ? row.translateToString(false, 0, s.endCol) : row.translateToString(!buf.getLine(i + 1)?.isWrapped);
    if (row.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text);
  }
  return lines;
}

export const readOutput = (buf: Rows, s: Span): string => outputText(readLines(buf, s));

// ------------------------------------------------------------------ words

export type EndKind = "progress" | "ok" | "danger" | "neutral";

/** How a command stands, in the status pill's own words. */
export function ending(e: Pick<CmdEntry, "running" | "exit">): { word: string; kind: EndKind; icon: "clock" | "check" | "danger" | "stop" } {
  if (e.running) return { word: "Running", kind: "progress", icon: "clock" };
  if (e.exit === null) return { word: "Stopped", kind: "neutral", icon: "stop" };
  return e.exit === 0 ? { word: "Done", kind: "ok", icon: "check" } : { word: "Failed", kind: "danger", icon: "danger" };
}

/** How long an ended command took, by its own two marks: every place that says it says the same. Null when that is not known. */
export const tookOf = (e: CmdEntry | null | undefined): number | null => !e || e.running || e.startedAt === null || e.endedAt === null ? null : e.endedAt - e.startedAt;

/** "Failed · 12s", "Running 0:07", or just the word when the times are not known. */
export function endingLine(e: CmdEntry, now?: number): string {
  const { word } = ending(e);
  if (e.startedAt === null) return word;
  if (e.running) return now === undefined ? word : `${word} ${elapsed(now - e.startedAt)}`;
  return e.endedAt === null ? word : `${word} · ${took(e.endedAt - e.startedAt)}`;
}

/** The first line of a command, for a row; "…" says there is more. */
export function shortCommand(e: Pick<CmdEntry, "command" | "untold">): string {
  if (e.command === null) return e.untold === "private" ? "Command not kept" : e.untold === "long" ? "Command too long to list" : "Command with no name";
  const [first = "", ...rest] = e.command.split("\n");
  return rest.length ? `${first} …` : first;
}

/** Why a row has no command, for its tooltip. */
export const untoldReason = (e: Pick<CmdEntry, "untold">): string =>
  e.untold === "private" ? "It started with a space, was left out of the shell's history, or looks like it holds a secret."
    : e.untold === "long" ? "It is too long to keep in full, so it cannot be copied or used again from here." : "The shell did not say what it ran.";

export const failed = (e: Pick<CmdEntry, "running" | "exit">) => !e.running && e.exit !== null && e.exit !== 0;

/** The rows to list, newest first. */
export function listed(entries: readonly CmdEntry[], opts: { failedOnly?: boolean; query?: string } = {}): CmdEntry[] {
  const terms = (opts.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => (!opts.failedOnly || failed(e)) && (!terms.length || (e.command !== null && terms.every((t) => e.command?.toLowerCase().includes(t))))).reverse();
}

/** Runs of rows in the same folder. With one folder in the whole log there is nothing to tell apart, so no names. */
export function byFolder(rows: readonly CmdEntry[], all: readonly CmdEntry[]): { folder: string | null; rows: CmdEntry[] }[] {
  const names = new Set(all.map((e) => e.cwd).filter(Boolean)).size > 1;
  const out: { folder: string | null; rows: CmdEntry[] }[] = [];
  for (const e of rows) {
    const folder = names && e.cwd ? e.cwd : null;
    const last = out[out.length - 1];
    if (last && last.folder === folder) last.rows.push(e); else out.push({ folder, rows: [e] });
  }
  return out;
}

// ------------------------------------------------------------------ what a selection becomes

/** The commands of the ticked entries, in the order they ran. */
export const inRunOrder = (entries: readonly CmdEntry[], ticked: ReadonlySet<number>): string[] =>
  entries.flatMap((e) => (ticked.has(e.n) && e.command !== null ? [e.command] : []));

/** A numbered Markdown list with each command as code. */
export function asSteps(commands: readonly string[]): string {
  return commands.map((c, i) => {
    const lead = `${i + 1}. `;
    const run = Math.max(0, ...[...c.matchAll(/`+/g)].map((m) => m[0].length));
    if (c.includes("\n")) {
      const fence = "`".repeat(Math.max(3, run + 1)), pad = " ".repeat(lead.length);
      return `${lead}${fence}sh\n${c.split("\n").map((l) => (l ? pad + l : l)).join("\n")}\n${pad}${fence}`;
    }
    const tick = "`".repeat(run + 1);
    return `${lead}${tick}${run ? ` ${c} ` : c}${tick}`;
  }).join("\n");
}
