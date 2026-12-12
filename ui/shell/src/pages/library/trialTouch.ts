// "What it can touch", round sixty-one: what the newest update added, while Mini is trying it out (portal.html#touch, update
// mode: "Updated. On probation for 24 hours, then it stays."; flow LIB-10). An update review marks what a new version adds,
// but once it is accepted the app's Library page draws the map as if it had always held that access, and the Library's
// probation note says only that the version is new. The host already keeps, per app, an update history whose newest line
// names the capabilities that update added (GET /apps/{id} `updateHistory`), and lists the apps on probation (GET /updates).
// This file reads both: which held tiles the update to this version added, and one note in words. Pure data. It only
// shows; nothing here revokes, rolls back or grants.
import { PROBATION_MS, hoursLeft, probationOf, type ProbationRow } from "../../state/probation";
import type { HistoryRow } from "../../state/updatesModel";
import { andList, tileName, type TouchLine } from "../common/touchMap";

/** The update that put this version in, as the host's history says. */
export interface RecentUpdate {
  /** The version it moved from, when the history says. */
  from?: string;
  to: string;
  /** When it went in, when the history says. */
  at?: number;
  /** The capability ids it added or widened, once each, as the host recorded them. */
  added: string[];
  /** The host still lists it on probation: the version before is kept ready. */
  probation?: ProbationRow;
}

/**
 * The update that put `version` in, while it is recent: the newest history line that ends on this version must be an
 * update (a roll back to it, or a failed update, is not), and either the host lists the copy on probation or the line is
 * less than a day old. Older updates are just the app's access, and the map draws them plainly.
 */
export function recentUpdate(
  history: readonly HistoryRow[] | undefined,
  app: Parameters<typeof probationOf>[0],
  probation: readonly ProbationRow[],
  now: number,
): RecentUpdate | undefined {
  const row = (history ?? []).find((h) => h && typeof h === "object" && h.to === app.version);
  if (!row || row.result !== "updated") return undefined;
  const onTrial = probationOf(app, probation);
  const fresh = typeof row.at === "number" && now - row.at >= 0 && now - row.at < PROBATION_MS;
  if (!onTrial && !fresh) return undefined;
  const added = [...new Set((Array.isArray(row.added) ? row.added : []).filter((id): id is string => typeof id === "string" && id.trim() !== ""))];
  return { ...(row.from ? { from: row.from } : {}), to: app.version, ...(typeof row.at === "number" ? { at: row.at } : {}), added, ...(onTrial ? { probation: onTrial } : {}) };
}

/**
 * The installed map's lines with what the update added marked by its version. Only access the app still holds is marked;
 * automatic access is never marked (it was never asked for). Lines are copied, never widened.
 */
export function withUpdateMarks(lines: readonly TouchLine[], u: RecentUpdate | undefined): TouchLine[] {
  if (!u || !u.added.length) return [...lines];
  const added = new Set(u.added);
  return lines.map((l) => (l.on && !l.autoGranted && added.has(l.id) ? { ...l, since: u.to } : l));
}

const inSentence = (id: string): string => { const n = tileName(id); return /^[A-Z][a-z]/.test(n) && !/^(Mini|AI)\b/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n; };

function ago(at: number | undefined, now: number): string {
  if (typeof at !== "number") return "";
  const h = Math.floor((now - at) / 3_600_000);
  if (h < 1) return " less than an hour ago";
  return h === 1 ? " an hour ago" : ` ${h} hours ago`;
}

export interface UpdateNote {
  /** What the update added, and what of it the app still holds. */
  lead: string;
  /** While on probation: what Mini keeps and when it goes back. */
  trial?: string;
}

/**
 * The note above the map. `held` is what the app holds now (the map's lit lines), so access the update asked for that the
 * person declined in its review, or revoked or denied since, is said as not allowed. `rollBack` says whether Roll back shows in the Library
 * (labs.librollback); the note itself never offers it.
 */
export function updateNote(u: RecentUpdate, appName: string, held: readonly TouchLine[], now: number, rollBack: boolean): UpdateNote {
  const on = new Set(held.filter((l) => l.on).map((l) => l.id));
  const kept = u.added.filter((id) => on.has(id));
  const gone = u.added.filter((id) => !on.has(id));
  const when = ago(u.at, now);
  let lead: string;
  if (!u.added.length) lead = `${appName} ${u.to} came in${when}. It asked for no new access.`;
  else {
    const head = when ? `${when.trim().charAt(0).toUpperCase()}${when.trim().slice(1)}, the` : "The";
    lead = `${head} update to ${u.to} asked for more access: ${andList(u.added.map(tileName))}.`;
    if (kept.length && gone.length) lead += ` ${appName} holds ${andList(kept.map(inSentence))}, marked Added on the map.`;
    else if (kept.length) lead += ` ${appName} holds ${kept.length === 1 ? "it" : "all of it"}, marked Added on the map.`;
    if (gone.length) lead += ` ${andList(gone.map(tileName))} ${gone.length === 1 ? "is" : "are"} not allowed.`;
  }
  if (!u.probation) return { lead };
  const left = hoursLeft(u.probation, now);
  const time = left === undefined ? "for a day" : left <= 1 ? "for less than an hour more" : `for ${left} more hours`;
  const before = u.from ?? "the version before it";
  const goes = kept.length ? `, so ${andList(kept.map(inSentence))} would go` : "";
  const trial = `Mini is trying ${u.to} out ${time} and keeps ${before} ready. If ${u.to} fails to start, Mini puts ${before} back with the access it had then${goes}.`
    + (rollBack ? " Roll back in the Library's Installed list does the same, on your press." : "");
  return { lead, trial };
}
