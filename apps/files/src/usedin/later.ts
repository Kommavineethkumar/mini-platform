// Files moved while nobody was looking at Files: from Mini's bar, by the Agent, by another app. The worker that moves them never
// tells other apps, because it may be working for an agent, and an agent that may rename a file may not change the person's notes
// (and could not learn which of them name it). It only writes down, on this device, what went where; the view, which acts for the
// person, goes on from there (useUsedIn.tsx):
//
//   by the person themselves (Mini's bar)   the links follow the next time Files is open
//   by an agent or another app              Files says so in one line, and the links follow only when the person presses it
//
// Nothing is written while the switch is off. Paths only, the newest 100, for 30 days. Pure.
import { filePathCovers, movedPath, parseFilePath, type FileMove } from "@mini/sdk/fileUses";

export const LATER_KEY = "files:moved-elsewhere";
export const LATER_MOST = 100;
export const LATER_MS = 30 * 24 * 60 * 60 * 1000;

export interface Later extends FileMove { by: "person" | "other"; at: number }

export function readLater(stored: unknown, now: number): Later[] {
  return (Array.isArray(stored) ? stored : []).flatMap((raw): Later[] => {
    const row = raw as Partial<Later> | null, from = parseFilePath(row?.from), to = parseFilePath(row?.to), at = row?.at;
    return from && to && from !== to && typeof at === "number" && now - at < LATER_MS && (row?.by === "person" || row?.by === "other") ? [{ from, to, by: row.by, at }] : [];
  }).slice(-LATER_MOST);
}

/** Who made a move, from the caller the host vouched for. "files" is Files' own view, which tells the other apps itself. */
export function moverOf(actor: { kind?: string; appId?: string } | undefined, task: unknown): Later["by"] | "files" {
  if (task) return "other";
  return actor?.kind === "user" ? "person" : actor?.kind === "app" && actor.appId === "dev.mini.files" ? "files" : "other";
}

/** The list after `moves`: what already waits goes on to where it is now, and new moves join it unless the view tells of them itself. */
export function laterAfter(rows: readonly Later[], moves: readonly FileMove[], by: Later["by"] | "files", at: number): Later[] {
  const on = rows.map((row) => ({ ...row, to: moves.reduce((to, m) => movedPath(to, [m]) ?? to, row.to) }));
  const fresh = by === "files" ? [] : moves.map((m): Later => ({ from: m.from, to: m.to, by, at }));
  // Back where it was is no move, and only the last word on a path counts.
  const kept = [...on, ...fresh].filter((row, i, all) => row.from !== row.to && !all.slice(i + 1).some((next) => next.from === row.from));
  return kept.slice(-LATER_MOST);
}

/**
 * The moves that still hold: the file is where it went, and nothing has its old name now. A note that names a path in use again
 * may mean the new file, so it is left as it is.
 */
export async function stillTrue(rows: readonly Later[], there: (path: string) => Promise<boolean>): Promise<Later[]> {
  const known = new Map<string, Promise<boolean>>();
  const ask = (path: string) => { const had = known.get(path) ?? there(path).catch(() => false); known.set(path, had); return had; };
  const out: Later[] = [];
  for (const row of rows) if (await ask(row.to) && !await ask(row.from)) out.push(row);
  return out;
}

/** How many files or folders the moves are about, a file inside a moved folder not counted again. */
export const placesMoved = (rows: readonly FileMove[]): number => rows.filter((row) => !rows.some((other) => other !== row && other.from !== row.from && filePathCovers(other.from, row.from))).length;
