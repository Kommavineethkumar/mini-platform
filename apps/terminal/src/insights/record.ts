// The record behind command insights: which commands ran, where, when, for how long and how they ended. Pure: no DOM, no SDK.
//
// The same promise as the history (history.ts): in memory only unless the person lets Terminal keep past commands (`persistHistory`), and
// a line that looks like it holds a secret is never in it. It is told only of lines the history kept, and what is read back goes through
// the same filter again. It is small: the newest runs of the last 90 days, and only so much text.
import { isSecretLine } from "../history";

/** The storage.kv key, beside `history/v1`. */
export const INSIGHTS_KEY = "insights/v1";
export const KEEP_DAYS = 90;
export const MAX_RUNS = 3000;
/** Characters of commands and folders together, each counted once. */
export const MAX_TEXT = 120_000;
const MAX_LINE = 2000, MAX_FOLDER = 1024, DAY = 86_400_000;
/** Two views of Terminal are both told of a command, a moment apart: runs this close are the same one. */
const SAME_MS = 1500;

export interface Run {
  command: string;
  /** "" when the shell did not say. */
  folder: string;
  /** When it started, as far as that is known (unix ms). */
  at: number;
  /** Null when it is not known how long it took. */
  ms: number | null;
  /** Null: it was stopped, or the shell did not say. */
  exit: number | null;
}

const CONTROL = /\p{Cc}/u;
const lineOk = (s: unknown): s is string => typeof s === "string" && !!s.trim() && s.length <= MAX_LINE && !CONTROL.test(s.replaceAll("\t", " ")) && !isSecretLine(s);
const folderOk = (s: unknown): s is string => typeof s === "string" && s.length <= MAX_FOLDER && !CONTROL.test(s);
const idOf = (r: Pick<Run, "at" | "command">) => `${r.at} ${r.command}`;
const near = (a: Run, b: Run) => a.command === b.command && a.folder === b.folder && a.exit === b.exit && Math.abs(a.at - b.at) < SAME_MS;

/** The newest runs that fit, oldest first. */
export function bounded(runs: readonly Run[], now: number): Run[] {
  const sorted = [...runs].sort((a, b) => b.at - a.at), out: Run[] = [], known = new Set<string>();
  let text = 0;
  for (const r of sorted) {
    if (out.length >= MAX_RUNS || r.at < now - KEEP_DAYS * DAY) break;
    for (const s of [r.command, r.folder]) if (!known.has(s)) { known.add(s); text += s.length; }
    if (text > MAX_TEXT) break;
    out.push(r);
  }
  return out.reverse();
}

/** Each command and folder once, and a row of numbers for each run. */
export interface Stored { v: 1; commands: string[]; folders: string[]; runs: (number | null)[][] }

export function write(runs: readonly Run[]): Stored {
  const commands = new Map<string, number>(), folders = new Map<string, number>();
  const at = (m: Map<string, number>, s: string) => { const i = m.get(s) ?? m.size; m.set(s, i); return i; };
  const rows = runs.map((r) => [at(commands, r.command), at(folders, r.folder), r.at, r.ms, r.exit]);
  return { v: 1, commands: [...commands.keys()], folders: [...folders.keys()], runs: rows };
}

/** What was stored, without the rows that make no sense. Throws for a record a newer version wrote, so it is left as it is. */
export function read(raw: unknown): Run[] {
  const o = raw as Partial<Stored> | null | undefined;
  if (!o || typeof o !== "object") return [];
  if (typeof o.v === "number" && o.v > 1) throw new Error("A newer version of Terminal wrote this record");
  if (!Array.isArray(o.commands) || !Array.isArray(o.folders) || !Array.isArray(o.runs)) return [];
  const out: Run[] = [], int = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
  for (const row of o.runs.slice(-MAX_RUNS)) {
    if (!Array.isArray(row)) continue;
    const [c, f, at, ms, exit] = row, command = o.commands[c ?? -1], folder = o.folders[f ?? -1];
    if (!lineOk(command) || !folderOk(folder) || !int(at) || at <= 0) continue;
    out.push({ command, folder, at, ms: int(ms) && ms >= 0 ? ms : null, exit: int(exit) ? exit : null });
  }
  return out;
}

export class InsightsRecord {
  /** Oldest first. */
  private list: Run[] = [];
  /** Seen by this view since it opened. */
  private readonly here = new WeakSet<Run>();
  /** What the storage held after the last write or read: one of these that is gone from there was taken out in another view. */
  private known = new Set<string>();
  /** Taken out here: what is still stored of these does not come back. */
  private out: { command: string | null; until: number }[] = [];
  /** Goes up when something is taken out or put back, so a write under way does not count as having stored it. */
  private turn = 0;

  get runs(): readonly Run[] { return this.list; }

  add(r: Run, now: number): boolean {
    const run: Run = { command: r.command.trim(), folder: folderOk(r.folder) ? r.folder : "", at: Math.round(r.at), ms: r.ms === null ? null : Math.max(0, Math.round(r.ms)), exit: r.exit };
    if (!lineOk(run.command)) return false;
    this.here.add(run);
    this.list = bounded([...this.list, run], now);
    return true;
  }

  /** Take out one command, or everything. What was taken out, for `putBack`. */
  drop(command: string | null, now: number): Run[] {
    const gone = this.list.filter((r) => command === null || r.command === command);
    this.list = command === null ? [] : this.list.filter((r) => r.command !== command);
    this.out.push({ command, until: now });
    this.turn++;
    return gone;
  }
  putBack(gone: readonly Run[], now: number): void {
    this.out = [];
    for (const r of gone) this.known.delete(idOf(r));
    this.turn++;
    this.list = bounded([...gone, ...this.list], now);
  }

  /** Bring together what is stored and what is here: runs new on either side stay, runs taken out on either side go. */
  merge(stored: readonly Run[], now: number): void {
    const there = new Set(stored.map(idOf)), mine = new Set(this.list.map(idOf));
    const kept = this.list.filter((r) => there.has(idOf(r)) || !this.known.has(idOf(r)));
    const fresh = kept.filter((r) => !there.has(idOf(r)));
    const twins = new Set<Run>();
    const come = stored.filter((r) => {
      const id = idOf(r);
      if (mine.has(id) || this.known.has(id) || this.out.some((x) => r.at <= x.until && (x.command === null || x.command === r.command))) return false;
      const twin = fresh.find((m) => !twins.has(m) && near(m, r));
      if (twin) { twins.add(twin); if (this.here.has(twin)) this.here.add(r); }
      return true;
    });
    this.list = bounded([...kept.filter((r) => !twins.has(r)), ...come], now);
    this.known = there;
  }

  /** What to write, and what to call once it is written. */
  pack(): { value: Stored; done: () => void } {
    const ids = new Set(this.list.map(idOf)), { turn } = this;
    return { value: write(this.list), done: () => { if (turn === this.turn) { this.known = ids; this.out = []; } } };
  }

  /** Nothing is stored any more: only what this view saw itself is left. */
  onlyHere(): void {
    this.list = this.list.filter((r) => this.here.has(r));
    this.known = new Set();
    this.turn++;
  }
}

/**
 * How long a command took. The terminal's own marks say when one starts and ends; the shell's word that one finished (`pty.command`)
 * comes by another way, a moment before or after the end mark, and sometimes after the next one has started.
 */
export class Clock {
  private readonly on = new Map<string, { since: number | null; ended?: { at: number; ms: number | null } }>();
  private readonly before = new Map<string, { at: number; ms: number | null }>();

  /** `since` null: it was already running when this view first saw it. */
  began(id: string, since: number | null): void {
    const was = this.on.get(id);
    if (was?.ended) this.before.set(id, was.ended); else this.before.delete(id);
    this.on.set(id, { since });
  }
  ended(id: string, ms: number | null, now: number): void {
    this.on.set(id, { since: null, ended: { at: now, ms } });
  }
  /** The time of the command the shell just reported; each is told once. */
  take(id: string, now: number): number | null {
    const old = this.before.get(id), cur = this.on.get(id);
    this.before.delete(id);
    if (old && now - old.at < SAME_MS) return old.ms;
    if (!cur) return null;
    this.on.delete(id);
    if (cur.ended) return now - cur.ended.at < 10_000 ? cur.ended.ms : null;
    return cur.since === null ? null : now - cur.since;
  }
  forget(id: string): void { this.on.delete(id); this.before.delete(id); }
}
