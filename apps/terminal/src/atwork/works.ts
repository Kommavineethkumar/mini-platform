// Labs: Sessions by what they are doing. Keeps, for every session, what it is doing now (model.ts holds the rules). It is told when
// something changed (a shell's own marks, the host's list and its `pty.command` events) and looks then: it never asks on a clock.
// A session on a tab that was opened is read from its terminal; one that was not is known by what the host says about it, and what
// its command printed is asked for once, when that command is one whose output says more (tests, a check, a server).
import type { PtySession } from "@mini/sdk";
import { READ_ROWS } from "../sessionLog";
import type { SessionView } from "../sessions";
import type { SessionLog } from "../sessionLog";
import { findSites } from "../localSite";
import { countWords, findProblems, stripAnsi } from "../problems";
import type { CmdEntry } from "../cmdLog";
import { serverName } from "./know";
import { dress, readKept, workFromList, pickRun, type Facts, type Kept, type Pick, type Ran, type Read, type Work } from "./model";
import { projectHint, projectOf, type Repo } from "./place";
import { findTests } from "@mini/kit/src/testResults";
import { countFailed, watching } from "./results";
import { factsOf } from "./list";

/** How much of what a command printed is looked at for its result, and how long a runner that stays must be quiet first. */
const TAIL_ROWS = 400;
const QUIET_MS = 400;
const QUIET_MAX_MS = 2000;
const RUNS_MAX = 30;
const ROOTS_MAX = 100;

export interface WorksDeps {
  /** The log of a session whose terminal is here, or null. */
  log(id: string): SessionLog | null;
  /** The folder its shell is in now, as that terminal heard it; "" when there is none. */
  cwd(id: string): string;
  /** What the host still has of a session's output. */
  snapshot(id: string): Promise<string>;
  /** Some session is called something else now. */
  changed(): void;
  /** Something worth keeping changed. */
  keep(): void;
}

interface Heard { runs: Ran[]; reads: WeakMap<Ran, Read>; asked: WeakSet<Ran> }

export class Works {
  private facts = new Map<string, Facts & { cwd: string; repo?: Repo | null }>();
  private views: readonly SessionView[] = [];
  private works = new Map<string, Work>();
  private said = new Map<string, string>();
  private kept: Record<string, Kept> = {};
  private roots: string[] = [];
  /** What the host said about sessions whose terminal is not here. */
  private heard = new Map<string, Heard>();
  /** What was read from the output of a command, by session and number (a replay makes new entries with the same numbers). */
  private reads = new Map<string, { n: number; read: Read }>();
  private wakes = new Map<string, number>();
  /** The command in its log that a session is named after. */
  private ends = new Map<string, number>();
  private wake: ReturnType<typeof setTimeout> | null = null;
  private quiet = new Map<string, { t: ReturnType<typeof setTimeout>; since: number }>();
  private disposed = false;

  constructor(private readonly d: WorksDeps, kept: unknown) { const k = readKept(kept); this.kept = k.sessions; this.roots = k.roots; }

  // ---- what happened

  /** The host's list, before it is drawn. */
  listed(list: readonly PtySession[]): void {
    const now = Date.now(), was = this.facts;
    this.facts = new Map(list.map((s) => [String(s.id), factsOf(s)]));
    for (const m of [this.works, this.said, this.heard, this.reads, this.wakes, this.ends]) for (const id of [...m.keys()]) if (!this.facts.has(id)) m.delete(id);
    for (const id of Object.keys(this.kept)) if (!this.facts.has(id)) delete this.kept[id];
    for (const [id, f] of this.facts) {
      if (this.d.log(id)?.log.heard) { this.heard.delete(id); continue; }
      const h = this.heard.get(id), last = h?.runs.at(-1);
      if (f.commandRunning && !last?.running) this.hear(id, { command: f.command ?? null, cwd: f.cwd, running: true, exit: null, startedAt: h ? now : null, endedAt: null });
      else if (!f.commandRunning && last?.running) { last.running = false; last.exit = f.lastExitCode ?? null; last.endedAt = now; }
    }
    // Another branch is all that may have changed, and then the list the app has stays the one it had.
    const moved = [...this.facts].filter(([id, f]) => was.has(id) && JSON.stringify(was.get(id)?.repo) !== JSON.stringify(f.repo)).map(([id]) => id);
    if (moved.length) this.look(moved);
  }

  /** `pty.command`: a command ended, in any session. The ones here tell it themselves, in order with what they printed. */
  finished(id: string, e: { command?: unknown; exitCode?: unknown; cwd?: unknown }): void {
    if (this.d.log(id)?.log.heard) return;
    const h = this.heard.get(id), last = h?.runs.at(-1), now = Date.now();
    const exit = typeof e.exitCode === "number" ? e.exitCode : null, command = typeof e.command === "string" ? e.command : null;
    if (last?.running) Object.assign(last, { running: false, exit, endedAt: now, command: last.command ?? command });
    else this.hear(id, { command, cwd: typeof e.cwd === "string" ? e.cwd : this.facts.get(id)?.cwd ?? "", running: false, exit, startedAt: null, endedAt: now });
    const f = this.facts.get(id);
    if (f) { f.commandRunning = false; f.command = null; f.lastExitCode = exit; f.commandsEnded = (f.commandsEnded ?? 0) + 1; }
    this.look([id]);
  }

  private hear(id: string, run: Ran): void {
    const h = this.heard.get(id) ?? { runs: [], reads: new WeakMap(), asked: new WeakSet() };
    h.runs = [...h.runs, run].slice(-RUNS_MAX);
    this.heard.set(id, h);
  }

  /** A session's own log changed: a command started or ended, or a server said where it is. */
  logChanged(id: string): void { this.look([id]); }

  /** Something was printed. Only a test runner that stays is read again, once it is quiet. */
  printed(id: string): void {
    const w = this.works.get(id);
    if (w?.kind !== "tests" || (w.state !== "running" && w.state !== "up" && w.state !== "failed") || !this.d.log(id)?.log.last?.running) return;
    const was = this.quiet.get(id), now = Date.now(), since = was?.since ?? now;
    if (was) clearTimeout(was.t);
    this.quiet.set(id, { since, t: setTimeout(() => {
      this.quiet.delete(id);
      const log = this.d.log(id), e = log?.log.last;
      if (!log || !e?.running) return;
      const lines = log.tail(e, 80) ?? [];
      this.reads.set(id, { n: e.n, read: watching(lines) ? { watching: true, failed: countFailed(lines) } : {} });
      this.look([id]);
    }, Math.max(0, Math.min(QUIET_MS, since + QUIET_MAX_MS - now))) });
  }

  // ---- looking

  /** Work out these sessions again, and say so when one is called something else. */
  private look(ids: readonly string[]): void {
    if (this.disposed) return;
    let changed = false;
    const now = Date.now();
    for (const id of ids) { const v = this.views.find((x) => x.id === id); if (v && this.one(v, now)) changed = true; }
    this.sleep();
    if (changed) this.d.changed();
  }

  private one(view: SessionView, now: number): boolean {
    const log = this.d.log(view.id), cwd = this.d.cwd(view.id), v = cwd && cwd !== view.cwd ? { ...view, cwd } : view, f = this.facts.get(v.id) ?? { cwd: v.cwd };
    // The shell's own log is ahead of the host's list.
    const entries = log?.log.heard ? log.log.entries : null, h = entries ? undefined : this.heard.get(v.id), runs: readonly Ran[] = entries ?? h?.runs ?? [];
    const facts: Facts = entries ? { ...f, commandRunning: entries.at(-1)?.running === true, lastOutputAt: entries.at(-1)?.endedAt ?? f.lastOutputAt ?? null } : f;
    this.learn(runs);
    const pick = v.agent || v.ended ? null : pickRun(runs, v.cwd, now, v.fg).pick;
    const read = !pick ? undefined : entries && log ? this.readHere(v.id, log, pick, entries[pick.at]) : h?.reads.get(pick.run);
    if (h && pick) this.ask(v.id, h, pick);
    if (entries && pick) this.ends.set(v.id, entries[pick.at]?.n ?? 0); else this.ends.delete(v.id);
    const was = this.kept[v.id], got = workFromList(v, facts, was, projectOf(v.cwd, this.roots, f.repo), runs, now, read), { wake } = got;
    // A replayed screen, and the host, say what runs but not since when.
    const work = got.work.at === null && was?.kind === got.work.kind && was.n === (f.commandsEnded ?? 0) ? { ...got.work, at: was.at } : got.work;
    if (wake === null) this.wakes.delete(v.id); else this.wakes.set(v.id, wake);
    this.keepOne(v, work, f.commandsEnded ?? 0, facts.commandRunning === true);
    const said = JSON.stringify(work);
    if (said === this.said.get(v.id)) return false;
    this.works.set(v.id, work); this.said.set(v.id, said);
    return true;
  }

  /** An agent's words are the host's, which has them for the launcher too; nothing of those is kept. */
  private keepOne(v: SessionView, w: Work, n: number, running: boolean): void {
    const was = this.kept[v.id], next: Kept | undefined = v.agent || v.ended ? undefined : { title: w.title, kind: w.kind, state: w.state, at: w.at, cwd: v.cwd, n, running };
    if (JSON.stringify(was) === JSON.stringify(next)) return;
    if (next) this.kept[v.id] = next; else delete this.kept[v.id];
    this.d.keep();
  }

  /** Folders where a project's own command ran. */
  private learn(runs: readonly Ran[]): void {
    const last = runs.at(-1), hint = last && last.exit !== 127 ? projectHint(last.cwd, last.command, this.roots) : null;
    if (hint && !this.roots.includes(hint)) this.roots = [...this.roots, hint].slice(-ROOTS_MAX);
  }

  private readHere(id: string, log: SessionLog, pick: Pick, e: CmdEntry | undefined): Read | undefined {
    if (!e) return undefined;
    const had = this.reads.get(id), was = had?.n === e.n ? had.read : null;
    if (e.running) {
      const site = here(log.sites[0]?.label);
      if (!site || was?.site === site) return was ?? undefined;
      const read: Read = { ...was, site, ...named(serverName(log.tail(e, 200) ?? [])) };
      this.reads.set(id, { n: e.n, read });
      return read;
    }
    if (had?.n === e.n && ENDED.has(had.read)) return had.read;
    // What was known while it ran (the server's name) still says what it was.
    const read = pick.state === "failed" ? { ...was, ...result(pick, (rows) => log.tail(e, rows) ?? [], e.cwd) } : { ...was };
    delete read.watching;
    ENDED.add(read);
    this.reads.set(id, { n: e.n, read });
    return read;
  }

  /** The same for a session whose terminal is not here: its output is the host's, asked for once per command. */
  private ask(id: string, h: Heard, pick: Pick): void {
    const { run, doing } = pick;
    if (h.asked.has(run) || !(run.running ? doing.kind === "server" : pick.state === "failed" && /^(?:tests|check|build)$/.test(doing.kind))) return;
    h.asked.add(run);
    void this.d.snapshot(id).then((text) => {
      if (this.disposed || this.heard.get(id) !== h) return;
      const lines = stripAnsi(text).split("\n");
      const site = run.running ? here(lines.flatMap((l) => findSites(l)).at(-1)?.label) : undefined;
      h.reads.set(run, run.running ? { ...(site ? { site } : {}), ...named(serverName(lines.slice(-200))) } : result(pick, (rows) => lines.slice(-rows), run.cwd));
      this.look([id]);
    }, () => { /* the host could not say: the plain name stays */ });
  }

  private sleep(): void {
    if (this.wake !== null) { clearTimeout(this.wake); this.wake = null; }
    const next = Math.min(...this.wakes.values());
    if (Number.isFinite(next)) this.wake = setTimeout(() => { this.wake = null; const now = Date.now(); this.look([...this.wakes].filter(([, at]) => at <= now).map(([id]) => id)); }, Math.max(0, next - Date.now()) + 5);
  }

  // ---- telling

  /**
   * The sessions, named by what they are doing. `ahead`: asked for before they are drawn. A name that is found out then has to be
   * told, for the list may be the one that is on screen already, and nobody would look again.
   */
  name(views: readonly SessionView[], ahead = false): SessionView[] {
    this.views = views;
    const now = Date.now();
    let changed = false;
    for (const v of views) if (this.one(v, now)) changed = true;
    this.sleep();
    if (ahead && changed) this.d.changed();
    return dress(views, (v) => this.works.get(v.id));
  }

  /** What a session is called this moment, with a command that has just ended counted in. */
  titleNow(id: string): string | null { const v = this.views.find((x) => x.id === id); if (!v) return null; this.look([id]); return v.customName?.trim() || this.works.get(id)?.title || null; }

  /** What the command a session is named after printed last, or null when its terminal is not here or has let go of it. */
  lines(id: string, rows: number): string[] | null {
    const log = this.d.log(id), n = this.ends.get(id), e = n === undefined ? undefined : log?.log.entries.find((x) => x.n === n);
    return log && e ? log.tail(e, rows) : null;
  }

  /** When the host last heard something from a session. */
  stamp(id: string): number { return this.facts.get(id)?.lastOutputAt ?? 0; }

  toKeep(): { sessions: Record<string, Kept>; roots: string[] } { return { sessions: this.kept, roots: this.roots }; }

  dispose(): void {
    this.disposed = true;
    if (this.wake !== null) clearTimeout(this.wake);
    for (const q of this.quiet.values()) clearTimeout(q.t);
    this.quiet.clear();
  }
}

/** Reads of commands that are over: they are not made again. */
const ENDED = new WeakSet<Read>();
/** This computer by one name, as the status pill says it. */
const here = (site: string | undefined): string | undefined => site?.replace(/^(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):/, "localhost:");
const named = (server: string | null): Read => (server ? { server } : {});

/** What a failed command's output says about how it failed. */
function result(p: Pick, tail: (rows: number) => string[], cwd: string): Read {
  if (p.doing.kind === "tests") {
    // As the line after a failure counts them; that reader knows fewer runners than there are.
    const lines = tail(TAIL_ROWS);
    return { failed: findTests(lines, { command: p.run.command, cwd })?.failed || countFailed(lines) };
  }
  if (p.doing.kind !== "check" && p.doing.kind !== "build") return {};
  const found = findProblems(tail(READ_ROWS), { command: p.run.command, cwd });
  return found.errors ? { errors: countWords({ errors: found.errors, warnings: 0, more: found.more }) } : {};
}
