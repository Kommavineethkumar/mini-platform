// The errors of a command that keeps running (a development server, a watcher), from what it prints: for the line at the foot of its
// pane (serverLine.tsx) and, through `coding.lastrun`, for the marks in the Editor. serverWatch.ts hands over the lines it reads
// anyway, each once. Loaded only while one of the two wants it. Pure: no DOM, no SDK; kept in memory, nothing of what was printed but
// the messages themselves.
//
// Two kinds, because they end differently. What a tool found in the text ("build") is gone once the tool says that it built again.
// Where the running program itself failed ("trace") is gone once the program was started again or took in a change: nothing says that
// it is fixed, only that the text that failed is not the one that runs any more.
import { groupFound, problemReader, type FileProblems, type Found, type Heard } from "@mini/kit/src/problems";
import { liveFormats } from "@mini/kit/src/problemsLive";

export interface ServerSaid {
  /** The same as long as it says the same. A new count is not something new. */
  readonly mark: string;
  readonly found: Found;
  /** How often the one error was printed; 1 when there are several. */
  readonly times: number;
  /** Unix ms from which the text it speaks of is the one on disk: when it was read, or for the program itself when that last took in a change. 0: not known. */
  readonly since: number;
  /** tsc's own watch mode, which the Editor is told of in its own way (lastRun.ts). */
  readonly tsc: boolean;
  /** It said where it serves (serving.ts). */
  readonly server: boolean;
}

/** Errors kept. A program that fails in more places has one cause, and the first ones tell of it. */
const KEEP = 20;
const TIME = String.raw`^(?:\[[^\]]+\] |\d{1,2}:\d\d:\d\d(?: [AP]M)? )?`;
const re = (s: string) => new RegExp(s);
/** A check begins, whose end is said too: the errors before it stay until then. */
const BEGINS = [re(`${TIME}(?:Starting compilation in watch mode|File change detected\\. Starting incremental compilation)\\.\\.\\.$`), /^\[watch\] build started\b/, /^\s*Compiling\.\.\.$/, /^\s*(?:○ Compiling |wait {2}- compiling)/, /^\[Running '/, /^building\.\.\.$/];
const TSC = /Starting (?:incremental )?compilation/;
/** ... and is over. What it named is all there is. */
const ENDS = [re(`${TIME}Found \\d+ errors?\\. Watching for file changes\\.$`), /^\[watch\] build finished\b/, /^(?:webpack [\d.]+ )?(?:\S+ )?compiled with \d+ (?:error|warning)/, /^webpack compiled with \d+ /, /^\[Finished running\b/];
/** It built, without a word on whether what runs was replaced: Next builds each page as it is asked for. */
const BUILT = [/^\s*(?:✓ |event - )compiled\b/i, /^Compiled (?:successfully|with warnings)\b/, /\bcompiled successfully\b/, /\bBuild success in\b/, /^\s+(?:Finished|Running) `/];
/** What runs is new now. */
const FRESH = [
  /\[vite\](?: \(\w+\))? (?:hmr update|page reload|hot updated|server restarted|program reload)\b/, /^\s*✓ Compiled in \d/, /^webpack [\d.]+ compiled successfully\b/, re(`${TIME}Found 0 errors\\. Watching for file changes\\.$`),
  /^\[nodemon\] (?:restarting|starting)\b/, /^(?:\d\S*(?: [AP]M)? )?\[tsx\] (?:change in|rerunning|restarting)\b/i, /^Restarting '/, /^\[INFO\] \S+ Restarting: /,
  /\bdetected changes? in .+[Rr]eloading\b/, /^\s*\* (?:Detected change in|Restarting with)\b/, /^\S+ changed, reloading\.$/, /^running\.\.\.$/,
];
/** Python tells one failure twice, with this between. */
const CHAINED = /^(?:During handling of the above exception|The above exception was the direct cause)/;
/** One error is one place and one name: its words may hold a number that is another one each time. */
const keyOf = (h: Heard): string => `${h.path}\n${h.problem.line}\n${h.trace ? h.problem.message.split(":")[0] : h.problem.message}`;
const any = (list: readonly RegExp[], l: string) => list.some((r) => r.test(l));

interface Kept { h: Heard; times: number }

export class ServerErrors {
  private builds = new Map<string, Kept>();
  private readonly traces = new Map<string, Kept>();
  /** What the person dismissed, until what runs is new. */
  private readonly dismissed = new Set<string>();
  /** A check is over, or began: the next error it names is the first of a new list. */
  private over = false;
  /** ... that said it will tell its end, and has named nothing yet. */
  private open = false;
  private tsc = false;
  private chained = false;
  private more = false;
  /** Goes up with everything that makes the errors known be about another text. */
  private turn = 0;
  private freshAt: number;
  private heardAt = 0;
  private now = 0;
  private readonly reader: ReturnType<typeof problemReader>;

  /** Rails reads each file again when it is asked for a page, and says nothing of it. */
  private readonly rails: boolean;

  constructor(at: { command: string | null; cwd: string; startedAt: number | null }) {
    this.freshAt = at.startedAt ?? 0;
    this.rails = /\brails\b/.test(at.command ?? "");
    this.reader = problemReader(at, new Map(), { hear: (h) => this.hear(h), also: liveFormats });
  }

  /** Whole lines, as they were printed since the last time. */
  feed(lines: readonly string[], now: number): void {
    this.now = now;
    for (const l of lines) { this.step(l.trimEnd()); this.reader.read(l, 0); }
  }

  private step(l: string): void {
    if (l.length > 400 || !l) return;
    if (CHAINED.test(l)) this.chained = true;
    if (any(FRESH, l)) { this.clear(true); return; }
    if (any(BEGINS, l)) { this.tsc = TSC.test(l); this.over = this.open = true; }
    else if (any(ENDS, l)) { if (this.open && this.over) this.clear(false); this.open = false; this.over = true; }
    else if (any(BUILT, l)) this.clear(false);
  }

  private clear(all: boolean): void {
    if (this.builds.size || (all && this.traces.size)) this.turn++;
    this.builds.clear();
    this.over = this.open = this.more = false;
    if (!all) return;
    this.traces.clear(); this.dismissed.clear();
    this.freshAt = this.now;
  }

  private hear(h: Heard): void {
    if (h.problem.kind === "warning") return;
    const key = keyOf(h), into = h.trace ? this.traces : this.builds, chained = this.chained;
    this.chained = false;
    if (!h.trace && this.over) { if (this.builds.size) this.turn++; this.builds.clear(); this.over = false; }
    this.heardAt = this.now;
    if (this.dismissed.has(key)) return;
    const was = into.get(key);
    if (was) { if (!chained) was.times++; return; }
    if (into.size >= KEEP) { this.more = true; return; }
    into.set(key, { h, times: 1 });
  }

  /** The person has seen them. The same ones do not come back until what runs is new. */
  dismiss(): void {
    for (const key of [...this.builds.keys(), ...this.traces.keys()]) this.dismissed.add(key);
    this.builds.clear(); this.traces.clear(); this.more = false;
  }

  said(serves: boolean): ServerSaid | null {
    // A build that failed comes first: until it builds, what runs is the old program.
    const all = [...this.builds, ...this.traces], [first] = all;
    if (!first) return null;
    const files = new Map<string, FileProblems>();
    for (const [, { h }] of all) {
      const f = files.get(h.path) ?? { name: h.name, path: h.path, problems: [] };
      files.set(h.path, f);
      f.problems.push(h.problem);
    }
    const found = groupFound([...files.values()], all.length, this.more), traced = this.traces.size > 0;
    return { mark: `${this.turn}\n${all.map(([k]) => k).join("\n\n")}`, found, times: all.length === 1 && traced ? first[1].times : 1, since: traced && !this.rails ? this.freshAt : this.heardAt, tsc: this.tsc, server: serves };
  }
}
