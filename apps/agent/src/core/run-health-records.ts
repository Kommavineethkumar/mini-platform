// Run health's stored records: the keys, the validators every reader shares and the pure clean-up a chat's deletion runs.
// Type-only imports, so store.ts can import this without a cycle (run-health-store.ts imports store.ts).
import type { Issue, IssueBook } from "./run-health-issues";
import type { RingRow } from "./run-health-rules";
import type { KvStore } from "./types";

export const runStampKey = (runId: string) => `runstamp:${runId}`;
export const RING_KEY = "rh:ring";
export const ISSUES_KEY = "rh:issues";
/** When "Clear run health data" last ran (a number): a sweep does not stamp a run that started before it. */
export const FLOOR_KEY = "rh:floor";
/** What the failure alerts last saw of one bot (a number of ids and times, no text), and when this device last sent one. */
export const alertBotKey = (botId: string) => `rh:alert:${botId}`;
export const ALERT_DEVICE_KEY = "rh:alert-device";
/** The background-model spend ledger of one local day: `{ v: 1, day, spent, reserved }` in integer micro-dollars, numbers and a day string only. Under the manifest's `rh:` retention. */
export const SPEND_PREFIX = "rh:spend:";
export const spendKey = (day: string) => `${SPEND_PREFIX}${day}`;
/** The device's offset from UTC (minutes east) as a view last said it; a worker's clock may be UTC. The daily digests and the spend cap's day both read it. */
export const DEVICE_TZ_KEY = "device-tz";

export interface Ring { v: 1; rows: RingRow[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
// A validator requires everything the engine dereferences: `hits` (each element's `id`), `errTools` when present, `runIds`.
// Extra fields (an older version's `circuitOpened`, say) are tolerated; every number must be finite, so none can poison a sort or a count.
const isRow = (v: unknown): v is RingRow =>
  isObject(v) && typeof v.runId === "string" && typeof v.subject === "string" && typeof v.startedAt === "number" &&
  Array.isArray(v.hits) && v.hits.every((h) => isObject(h) && typeof h.id === "string") &&
  (v.errTools === undefined || Array.isArray(v.errTools)) && (v.ver === undefined || typeof v.ver === "string");
/** A value a newer version of this feature wrote (`v` above ours): left exactly as it is, never read as empty and written over. */
export const isNewerValue = (v: unknown): boolean => isObject(v) && typeof v.v === "number" && v.v > 1;
const STATES: readonly string[] = ["open", "resolved", "snoozed", "muted", "ignored"];
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isIssue = (v: unknown): v is Issue =>
  isObject(v) && typeof v.fp === "string" && typeof v.subject === "string" && typeof v.signal === "string" &&
  typeof v.state === "string" && STATES.includes(v.state) &&
  finite(v.openedAt) && finite(v.lastSeenAt) && finite(v.count) && finite(v.cleanSince) &&
  Array.isArray(v.runIds) && v.runIds.every((id) => typeof id === "string") &&
  (v.key === undefined || typeof v.key === "string") &&
  (v.snoozedUntil === undefined || finite(v.snoozedUntil)) && (v.resolvedAt === undefined || finite(v.resolvedAt)) &&
  (v.reopenedAt === undefined || finite(v.reopenedAt)) && (v.hitVer === undefined || typeof v.hitVer === "string");

// A stored element of the wrong shape is dropped, and a malformed value counts as empty, so one bad value cannot make every
// later stamp (or a deletion) fail.
export const ringOf = (v: unknown): Ring => {
  const ring = v as Partial<Ring> | null | undefined;
  return ring?.v === 1 && Array.isArray(ring.rows) ? { v: 1, rows: ring.rows.filter(isRow) } : { v: 1, rows: [] };
};
export const bookOf = (v: unknown): IssueBook => {
  const book = v as Partial<IssueBook> | null | undefined;
  return book?.v === 1 && Array.isArray(book.issues) ? { v: 1, issues: book.issues.filter(isIssue) } : { v: 1, issues: [] };
};

// Ring and book are two keys, each swapped on its own, so each has its own clean-up.
/** The ring without the rows of `runIds`. */
export function ringWithoutRuns(ring: Ring, runIds: ReadonlySet<string>): Ring {
  return { v: 1, rows: ring.rows.filter((r) => !runIds.has(r.runId)) };
}

/** The book without the Issues of `subject` (a deleted bot's), and every other Issue without the ids of `runIds`. */
export function bookWithoutRuns(book: IssueBook, runIds: ReadonlySet<string>, subject?: string): IssueBook {
  return {
    v: 1,
    issues: book.issues
      .filter((i) => subject === undefined || i.subject !== subject)
      .map((i) => (i.runIds.some((id) => runIds.has(id)) ? { ...i, runIds: i.runIds.filter((id) => !runIds.has(id)) } : i)),
  };
}

/** Removes a key: `delete` where the store has it; otherwise a `null` write, and only when something is there. Readers treat `null` as absent. */
export async function dropKey(kv: Pick<KvStore, "get" | "set" | "delete">, key: string): Promise<void> {
  if (kv.delete) return kv.delete(key);
  if ((await kv.get<unknown>(key)) == null) return;
  await kv.set(key, null);
}
