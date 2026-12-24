// Where a past command ran (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"): for each line the history keeps, the project
// whose tab ran it, the folder, when, and how it ended. Pure: no DOM, no SDK.
//
// The history stays the one list of lines (history.ts), and this stands beside it: nothing is noted of a line that is not in there, so one
// that looks like a secret, or was typed with a space in front, leaves nothing here either, and what is noted goes when its line does. It
// is stored under a key of its own, so a version that only knows the lines reads them as before. A folder is a fact about the person's
// computer: it is in memory and, while they let Terminal keep past commands, in this app's own storage, and nowhere else.
import { HISTORY_LIMIT, type CommandHistory } from "../history";

/** The storage.kv key, beside `history/v1`. */
export const RAN_KEY = "history-places/v1";
/** Projects one line is remembered in, the newest. */
export const MAX_PLACES = 4;
const MAX_FOLDER = 4096, MAX_ID = 200;

export interface Ran {
  /** The project's id, which stays the same when it is renamed. Absent: it ran in none. */
  project?: string;
  /** Its full path. Absent when the shell did not say: a line typed inside a program (ssh) ran somewhere else. */
  folder?: string;
  /** Unix ms. */
  at: number;
  /** Null: it was stopped. Absent: the shell did not say. */
  exit?: number | null;
}

/** It failed there the last time. One the person stopped (Ctrl+C) did not. */
export const failedThere = (r: Ran | undefined): boolean => typeof r?.exit === "number" && r.exit !== 0 && r.exit !== 130;

function readRan(raw: unknown): Ran | null {
  const o = raw as { project?: unknown; folder?: unknown; at?: unknown; exit?: unknown } | null | undefined;
  if (!o || typeof o.at !== "number" || !Number.isFinite(o.at) || o.at <= 0) return null;
  const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v);
  return {
    ...(text(o.project, MAX_ID) ? { project: o.project } : {}), ...(text(o.folder, MAX_FOLDER) ? { folder: o.folder } : {}), at: o.at,
    ...(o.exit === null || Number.isInteger(o.exit) ? { exit: o.exit as number | null } : {}),
  };
}

/** One place a project, the newest first: the same line run in two projects keeps both. */
const merged = (all: readonly Ran[]): Ran[] => {
  const out: Ran[] = [];
  for (const r of [...all].sort((a, b) => b.at - a.at)) if (out.length < MAX_PLACES && !out.some((x) => x.project === r.project)) out.push(r);
  return out;
};

export class RanLog {
  private places = new Map<string, Ran[]>();
  constructor(private readonly history: Pick<CommandHistory, "has">) {}

  /** The history kept this line, and it ran here. */
  note(line: string, ran: Ran): void {
    const t = line.trim(), read = this.history.has(t) ? readRan(ran) : null;
    if (!read) return;
    this.places.set(t, merged([read, ...(this.places.get(t) ?? [])]));
    if (this.places.size > HISTORY_LIMIT) this.tidy();
  }
  /** Where it ran, the newest first. */
  of(line: string): readonly Ran[] { return (this.history.has(line) && this.places.get(line)) || []; }

  private tidy(): void { for (const line of this.places.keys()) if (!this.history.has(line)) this.places.delete(line); }

  /** For storage: pairs, because a line can be any word, `__proto__` too. */
  toJSON(): [string, Ran[]][] { this.tidy(); return [...this.places]; }
  /** Put what was stored under what is noted here. Only of lines the history has by now, so read those first. */
  restore(stored: unknown): void {
    if (!Array.isArray(stored)) return;
    for (const pair of stored.slice(-HISTORY_LIMIT)) {
      if (!Array.isArray(pair) || typeof pair[0] !== "string" || !Array.isArray(pair[1]) || !this.history.has(pair[0])) continue;
      const read = pair[1].slice(0, MAX_PLACES).map(readRan).filter((r): r is Ran => !!r);
      const all = merged([...(this.places.get(pair[0]) ?? []), ...read]);
      if (all.length) this.places.set(pair[0], all);
    }
  }
}

// ------------------------------------------------------------------ the history picker's list

export interface PastRow { command: string; /** The place this row speaks of. */ ran?: Ran }
export interface PastGroup { /** "" when there is only one list. */ title: string; rows: PastRow[] }

/**
 * The rows of the picker, from lines newest first. In a project its own come first, by when they ran there, and a line that also ran
 * elsewhere is among those only; outside projects it is one list, in the order it always had.
 */
export function groupPast(lines: readonly string[], of: (line: string) => readonly Ran[], here: { id: string; name: string } | null): PastGroup[] {
  const own: (PastRow & { ran: Ran })[] = [], rest: PastRow[] = [];
  for (const command of lines) {
    const all = of(command), ran = here && all.find((r) => r.project === here.id);
    if (ran) own.push({ command, ran }); else rest.push({ command, ...(all[0] ? { ran: all[0] } : {}) });
  }
  if (!here) return [{ title: "", rows: rest }];
  own.sort((a, b) => b.ran.at - a.ran.at);
  return [{ title: `In ${here.name || "this project"}`, rows: own }, { title: "Everywhere else", rows: rest }].filter((g) => g.rows.length);
}
