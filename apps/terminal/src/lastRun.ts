// The errors of the last run, for the Editor (`coding.lastrun`, @mini/sdk/last-run): of all sessions, the last command that failed
// and named places in files, what came of it when it is run again, and tsc's watch mode, which never ends. Loaded only once the
// Editor asks (lastRunLink.ts). Pure: no DOM, no SDK; kept in memory, one run.
//
// It says no more than Terminal shows: a command that was not kept has no text here either, and what looks like a secret is
// covered whether or not the person covers it on screen, because it leaves this app.
import type { TestRunFound } from "@mini/kit/src/testResults";
import { fitLastRun, type LastRun, type LastRunState, type RunFile, type RunTests } from "@mini/sdk/last-run";
import { afterCommand, type Runs } from "./afterFail";
import { shortCommand, type CmdEntry } from "./cmdLog";
import type { LastCommand } from "./lastCommand";
import { findProblems, worthReading, type Found } from "./problems";
import { maskedText } from "./secretCover";
import { READ_ROWS } from "./sessionLog";
import type { ServerSaid } from "./serverErrors";
import { TestTries, type TestTry } from "./testTries";

export interface RunSession { last: Pick<LastCommand, "entry" | "lines" | "tail"> }

export interface LastRunsDeps {
  sessions(): Iterable<[id: string, session: RunSession]>;
  publish(state: LastRunState): void;
  /** Find the files a Go run names without their folder (goPackages.ts). True when there were some. */
  place?(run: TestRunFound, e: CmdEntry): Promise<boolean>;
  now?(): number;
}

/** Where the published run is: the session, and the command itself. */
export interface RunPlace { session: string; entry: CmdEntry }
interface Current extends RunPlace { key: string | null; run: LastRun; /** Of a command that keeps running (`server`): which errors. */ live?: string }

/** How often a running command's end is looked at while it prints. */
const WATCH_MS = 300;
// tsc -w, in its own words: a cycle is everything between the two.
const CYCLE_FROM = /^\[[^\]]+\] (?:Starting compilation in watch mode|File change detected\. Starting incremental compilation)\.\.\.$/;
const CYCLE_TO = /^\[[^\]]+\] Found (\d+) errors?\. Watching for file changes\.$/;

export interface Cycle { /** The same for the same cycle. */ mark: string; found: Found | null; /** Still checking. */ busy: boolean }

/** The newest cycle of `tsc -w` in these lines. Null when they end in anything else, or the errors read are not as many as tsc counted. */
export function watchCycle(lines: readonly string[], at: { command: string | null; cwd: string }): Cycle | null {
  let to = lines.length - 1;
  while (to >= 0 && !lines[to]?.trim()) to--;
  const last = lines[to]?.trim() ?? "";
  if (CYCLE_FROM.test(last)) return { mark: last, found: null, busy: true };
  const said = CYCLE_TO.exec(last);
  if (!said) return null;
  let from = to - 1;
  while (from >= 0 && !CYCLE_FROM.test(lines[from]?.trim() ?? "")) from--;
  if (from < 0) return null;
  const found = findProblems(lines.slice(from + 1, to), at);
  return found.errors === Number(said[1]) && !found.more ? { mark: `${lines[from]}\n${last}\n${JSON.stringify(found.files)}`, found, busy: false } : null;
}

const keyOf = (e: CmdEntry): string | null => (e.command === null ? null : `${e.command}\n${e.cwd}`);
const listed = (f: Found): RunFile[] => f.files.map((file) => ({
  path: file.path,
  problems: file.problems.map((p) => ({ line: p.line, ...(p.col ? { column: p.col } : {}), words: maskedText(p.message).replace(/\p{Cc}+/gu, " "), ...(p.kind === "warning" ? { warning: true as const } : {}) })),
}));

/** What the Editor marks beside its tests. A test whose file is not known by its full path is left out, and then no file counts as whole. */
export function toldTests(t: TestTry | null): RunTests | null {
  const words = (s: string) => maskedText(s).replace(/\p{Cc}+/gu, " ");
  if (t?.passed) return { failed: 0, whole: [], list: t.passed.flatMap((x) => (x.path === null ? [] : [{ name: words(x.titles.join(" > ")), path: x.path, passed: true as const }])) };
  if (!t?.run) return null;
  const list = t.run.tests.flatMap((x) => (x.path === null || x.kind === "file" ? [] : [{ name: words(x.titles.join(" > ")), path: x.path, ...(x.line ? { line: x.line } : {}), ...(x.why ? { words: words(x.why) } : {}) }]));
  return { failed: t.run.failed, list, whole: t.run.missing || t.run.tests.some((x) => x.path === null) ? [] : t.run.whole };
}

export class LastRuns {
  private current: Current | null = null;
  private readonly runs: Runs = new Map();
  /** The failed tests of each session, until they pass. */
  private readonly tests = new Map<string, TestTries>();
  private readonly seen = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The watch cycle read last in a session, and when the one now running began (null once it is done). */
  private readonly cycles = new Map<string, { mark: string; since: number | null }>();
  /** What was told before a server's errors took its place, and is again once those are gone. */
  private under: Current | null = null;
  /** The errors of a server told last, by session. */
  private readonly told = new Map<string, string>();
  private count = 0;
  private readonly born = Math.random().toString(36).slice(2, 8);
  private readonly now: () => number;

  constructor(private readonly d: LastRunsDeps) { this.now = d.now ?? Date.now; }

  /** Somebody asks: what the sessions ended with until now. The newest that named something counts. */
  begin(): void {
    const done: { id: string; s: RunSession; e: CmdEntry; at: number }[] = [];
    for (const [id, s] of this.d.sessions()) {
      const e = s.last.entry;
      if (e?.running) this.watch(id);
      else if (e && e.endedAt !== null) done.push({ id, s, e, at: e.endedAt });
    }
    for (const x of done.sort((a, b) => a.at - b.at)) this.ended(x.id, false);
    this.tell();
  }

  private session(id: string): RunSession | undefined { for (const [k, s] of this.d.sessions()) if (k === id) return s; return undefined; }
  private tell(): void { this.d.publish(fitLastRun(this.current?.run ?? null)); }
  private patch(next: Partial<LastRun>): void {
    if (!this.current) return;
    this.current = { ...this.current, run: { ...this.current.run, ...next } };
    this.tell();
  }

  /** A command began in this session. */
  started(id: string): void {
    const e = this.session(id)?.last.entry, c = this.current;
    if (!e?.running) return;
    this.cycles.delete(id);
    this.printed(id); // its first words may have come along with its start
    if (c && !c.run.running && ((c.key !== null && c.key === keyOf(e)) || (c.session === id && this.tests.get(id)?.about(e)))) this.patch({ running: true, watching: undefined });
  }

  /** ... and ended. */
  ended(id: string, tell = true): void {
    const s = this.session(id), e = s?.last.entry;
    if (!s || !e || e.running || this.seen.get(id) === e.n) return;
    this.seen.set(id, e.n);
    this.cycles.delete(id);
    if (this.under && (this.under.key === keyOf(e) || this.under.session === id)) this.under = null; // it has another end now
    if (e.startedAt === null || e.endedAt === null) return; // a screen that was replayed is not news
    const key = keyOf(e), c = this.current, tries = this.tests.get(id) ?? new TestTries();
    this.tests.set(id, tries);
    // Only the failed tests of it again is the same run going on.
    const about = !!c && c.session === id && tries.about(e), same = about || (!!c && key !== null && c.key === key);
    const stopped = e.exit === null || e.exit === 130 || e.exit === 143;
    if (stopped || (e.exit !== 0 && !worthReading(e.command, e.exit))) {
      // The watch ended, or the try was stopped: what it said before stays said.
      if (same && tell && (c.run.running || c.run.watching)) this.patch({ running: false, watching: undefined });
      return;
    }
    const said = e.exit === 0 && !about ? null : s.last.lines(e)?.lines ?? null, lines = e.exit === 0 ? null : said;
    const tried = said && tries.ended(e, said), tests = toldTests(tried);
    const found = lines && findProblems(lines, { command: e.command, cwd: e.cwd });
    this.take(id, e, { exit: e.exit ?? 1, found, endedAt: e.endedAt, took: e.endedAt - e.startedAt, tell, same, tests });
    if (tried?.run && tests && this.current?.entry === e) void this.d.place?.(tried.run, e).then((more) => { if (more && this.current?.entry === e) this.patch({ tests: toldTests(tried) ?? undefined }); }, () => {});
  }

  private take(id: string, e: CmdEntry, r: { exit: number; found: Found | null; endedAt: number; took: number; tell: boolean; watching?: true; same?: boolean; tests?: RunTests | null }): void {
    const { exit, found } = r, key = keyOf(e), c = this.current, same = r.same ?? (!!c && key !== null && c.key === key);
    const said = afterCommand(this.runs, { key, exit, errors: found && !found.more ? found.errors : null });
    // A command that passes, or names no place, is worth a word only when it is the one the Editor knows about.
    if (!same && !(exit !== 0 && (found?.total || r.tests))) return;
    const command = e.command === null ? null : maskedText(shortCommand(e));
    this.current = {
      session: id, entry: e, key,
      run: {
        id: `${this.born}-${++this.count}`, command, folder: e.cwd, endedAt: r.endedAt, took: Math.max(0, r.took), exit,
        errors: found?.errors ?? 0, warnings: found?.warnings ?? 0, ...(found?.more ? { more: true as const } : {}), files: found ? listed(found) : [],
        left: said?.kind === "failed" ? said.left : null, tries: said?.kind === "fixed" ? said.tries : (key !== null && this.runs.get(key)?.tries) || 1,
        running: false, ...(r.watching ? { watching: true as const } : {}), ...(r.tests ? { tests: r.tests } : {}),
      },
    };
    if (r.tell) this.tell();
  }

  /**
   * The errors of a command that keeps running, as serverErrors.ts reads them; null: none any more. A program that runs is not a run
   * that failed: there is no end, no count of tries and no "2 of 5 left", and when its errors go, what was told before is back.
   */
  server(id: string, said: ServerSaid | null): void {
    const e = this.session(id)?.last.entry, c = this.current, mine = !!c?.live && c.session === id;
    if (!said) {
      this.told.delete(id);
      if (mine) { this.current = this.under; this.under = null; this.tell(); }
      return;
    }
    // Told once: a newer run that took the place keeps it when a server prints the same error again.
    if (!e?.running || said.tsc || this.cycles.has(id) || this.told.get(id) === said.mark) return;
    this.told.set(id, said.mark);
    if (!c?.live) this.under = c && c.session !== id ? c : null;
    const now = this.now(), { found } = said;
    this.current = {
      session: id, entry: e, key: keyOf(e), live: said.mark,
      run: {
        id: `${this.born}-${++this.count}`, command: e.command === null ? null : maskedText(shortCommand(e)), folder: e.cwd, endedAt: now, took: Math.max(0, now - said.since), exit: 1,
        errors: found.errors, warnings: 0, ...(found.more ? { more: true as const } : {}), files: listed(found), left: null, tries: 1, running: false, watching: true, ...(said.server ? { server: true as const } : {}),
      },
    };
    this.tell();
  }

  /** The session printed something. Cheap: a running command's end is looked at a few times a second at most. */
  printed(id: string): void { if (!this.timers.has(id)) this.watch(id); }

  private watch(id: string): void {
    if (!this.session(id)?.last.entry?.running) return;
    const heard = this.now();
    this.timers.set(id, setTimeout(() => { this.timers.delete(id); this.lookAtWatch(id, heard); }, WATCH_MS));
  }

  /** `heard`: when what is looked at began to come in. */
  private lookAtWatch(id: string, heard: number): void {
    const s = this.session(id), e = s?.last.entry;
    if (!s || !e?.running) return;
    const end = s.last.tail(6).filter((l) => l.trim()).at(-1)?.trim() ?? "";
    if (!CYCLE_FROM.test(end) && !CYCLE_TO.test(end)) return;
    const cycle = watchCycle(s.last.tail(READ_ROWS), { command: e.command, cwd: e.cwd }), was = this.cycles.get(id);
    const now = this.now(), mine = this.current?.session === id && this.current.entry === e;
    // It counted errors this could not read: the ones of the check before may be gone, so nothing is said at all.
    if (!cycle) { if (mine) { this.current = null; this.tell(); } return; }
    if (was?.mark === cycle.mark) return;
    this.cycles.set(id, { mark: cycle.mark, since: cycle.busy ? heard : null });
    if (cycle.busy) { if (mine) this.patch({ running: true }); return; }
    const since = was?.since ?? heard; // the Editor compares it with when a file was written, so never earlier than it was
    this.take(id, e, { exit: cycle.found?.errors ? 1 : 0, found: cycle.found, endedAt: now, took: now - since, tell: true, watching: true });
    if (mine && this.current?.run.running) this.patch({ running: false });
  }

  /** The run with this id, only while it is the one published. */
  place(runId: unknown): RunPlace | null { return typeof runId === "string" && this.current?.run.id === runId ? this.current : null; }

  close(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
