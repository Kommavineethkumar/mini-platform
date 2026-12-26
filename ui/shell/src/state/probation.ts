// Flow LIB-10, probation and rollback: a new version of an app runs on probation for 24 hours, with the version before it kept
// ready on disk (host updates.rs). The shell reads which apps are on probation from GET /updates (state/updates.ts), tells the
// host when an app's first view started after an update (`api.started`, ok), and says so in the Library. The host restores the
// earlier version itself when a start fails (frame/AppFrame.tsx reports that one), and when the person asks for it: Roll back, behind
// labs.librollback, which is a request of its own (`api.rollBackApp`) and is recorded as the person's choice.
import { signal } from "@preact/signals";
import { api, type ShellApp, type UpdatesPayload } from "../api/client";

/** One app on probation, as GET /updates lists it. `at` is when the new version went in. */
export interface ProbationRow { appId: string; version: string; scope?: { kind: string; id?: string | null }; at?: number }

/** How long the host keeps the earlier version ready (host `PROBATION_MS`). */
export const PROBATION_MS = 24 * 60 * 60 * 1000;

export const probation = signal<ProbationRow[]>([]);

/** The probation list from a GET /updates answer; rows that are not well formed are left out. */
export function parseProbation(p: Pick<UpdatesPayload, "probation"> | undefined | null): ProbationRow[] {
  const out: ProbationRow[] = [];
  for (const r of (p?.probation ?? []) as unknown[]) {
    const row = r as Partial<ProbationRow> | null;
    if (!row || typeof row.appId !== "string" || typeof row.version !== "string") continue;
    const scope = row.scope && typeof row.scope.kind === "string" ? { kind: row.scope.kind, ...(row.scope.id ? { id: row.scope.id } : {}) } : undefined;
    out.push({ appId: row.appId, version: row.version, ...(scope ? { scope } : {}), ...(typeof row.at === "number" ? { at: row.at } : {}) });
  }
  return out;
}

const sameScope = (a: { kind: string; id?: string | null } | undefined, b: { kind: string; id?: string | null } | undefined) =>
  !a || !b || (a.kind === b.kind && (a.id ?? "") === (b.id ?? ""));

/** The probation row for the copy of `app` installed here: same app, same version and, when the host names one, same scope. */
export function probationOf(app: Pick<ShellApp, "id" | "version" | "scope">, rows: readonly ProbationRow[]): ProbationRow | undefined {
  return rows.find((r) => r.appId === app.id && r.version === app.version && sameScope(r.scope, app.scope));
}

/** Hours of probation left, rounded up; undefined when the host did not say when it started. */
export function hoursLeft(row: Pick<ProbationRow, "at">, now: number): number | undefined {
  if (typeof row.at !== "number") return undefined;
  return Math.max(0, Math.ceil((row.at + PROBATION_MS - now) / 3_600_000));
}

/** The line the Library shows for an app on probation. */
export function probationLine(name: string, row: ProbationRow, now: number): string {
  const left = hoursLeft(row, now);
  const time = left === undefined ? "for a day" : left <= 1 ? "for less than an hour more" : `for ${left} more hours`;
  return `${name} ${row.version} is new. Mini is trying it out ${time} and keeps the version before it ready, in case it fails to start.`;
}

/** How long the version before is still kept, for a list under a line that says it is kept for a day. Empty when nobody knows. */
export function keptLine(row: ProbationRow, now: number): string {
  const left = hoursLeft(row, now);
  return left === undefined ? "" : left <= 1 ? "less than an hour left" : `${left} hours left`;
}

/** The one line for several apps on probation: "8 apps were updated today." */
export function severalLine(rows: readonly ProbationRow[], now: number): string {
  const today = new Date(now).toDateString();
  return `${rows.length} apps were updated ${rows.every((r) => typeof r.at === "number" && new Date(r.at).toDateString() === today) ? "today" : "in the last day"}.`;
}

// The installs already reported in this session: one report for each installed copy, not one for each view or reload.
const reported = new Set<string>();
const installKey = (a: Pick<ShellApp, "id" | "sha256" | "installedAt">) => `${a.id}|${a.sha256}|${a.installedAt}`;

/** Whether the first start of this copy should be reported: it is on probation, or it was installed or updated within a day. */
export function shouldReport(a: Pick<ShellApp, "id" | "version" | "scope" | "sha256" | "installedAt">, rows: readonly ProbationRow[], now: number): boolean {
  if (!a.sha256 || typeof a.installedAt !== "number" || reported.has(installKey(a))) return false;
  return !!probationOf(a, rows) || now - a.installedAt < PROBATION_MS;
}

/**
 * An app's view started (its frame said ready): tell the host once for this installed copy. A copy the host has on probation
 * stays on it (a handshake does not prove the app works), and the Library lists it if GET /updates has not yet.
 */
export function reportStarted(a: ShellApp, now = Date.now()): void {
  if (!shouldReport(a, probation.peek(), now)) return;
  reported.add(installKey(a));
  const again = () => { reported.delete(installKey(a)); }; // an older host, or offline: the next start tries again
  try {
    void Promise.resolve(api.started(a, true)).then((r) => {
      if (r?.probation && !probationOf(a, probation.peek())) probation.value = [...probation.peek(), { appId: a.id, version: a.version, scope: a.scope }];
    }, again);
  } catch { again(); } // never let the report break the frame that just started
}

/**
 * Roll back by hand (labs.librollback): the person asks the host for the version before, with the access it had. Returns the
 * version now installed, or `needsNewerMini` when this Mini has no such request (then nothing was asked and nothing changed;
 * the new version is never reported as failing instead). Any other refusal is thrown, with the host's own sentence.
 */
export async function rollBack(a: ShellApp): Promise<{ version: string } | { needsNewerMini: true }> {
  let version: string;
  try { ({ version } = await api.rollBackApp(a)); }
  catch (e) {
    const { status, detail } = (e ?? {}) as { status?: number; detail?: { reason?: string } };
    // The host names its reason when the app is gone; a 404 without one is a Mini that does not know the request.
    if ((status === 404 || status === 405) && detail?.reason !== "not_installed") return { needsNewerMini: true };
    throw e;
  }
  probation.value = probation.peek().filter((row) => !(row.appId === a.id && sameScope(row.scope, a.scope)));
  return { version };
}

/** Test hook. */
export function resetProbationForTest(): void { reported.clear(); probation.value = []; }
