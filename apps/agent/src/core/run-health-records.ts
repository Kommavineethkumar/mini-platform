// Run health's stored records: the keys, the validators every reader shares and the pure clean-up a chat's deletion runs.
// Type-only imports, so store.ts can import this without a cycle (run-health-store.ts imports store.ts).
import type { Issue, IssueBook } from "./run-health-issues";
import type { RingRow } from "./run-health-rules";

export const runStampKey = (runId: string) => `runstamp:${runId}`;
export const RING_KEY = "rh:ring";
export const ISSUES_KEY = "rh:issues";

export interface Ring { v: 1; rows: RingRow[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
// A validator requires everything the engine dereferences: `hits` (each element's `id`), `errTools` when present, `runIds`.
// Extra fields (an older version's `circuitOpened`, say) are tolerated.
const isRow = (v: unknown): v is RingRow =>
  isObject(v) && typeof v.runId === "string" && typeof v.subject === "string" && typeof v.startedAt === "number" &&
  Array.isArray(v.hits) && v.hits.every((h) => isObject(h) && typeof h.id === "string") &&
  (v.errTools === undefined || Array.isArray(v.errTools));
const isIssue = (v: unknown): v is Issue =>
  isObject(v) && typeof v.fp === "string" && typeof v.state === "string" && Array.isArray(v.runIds);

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

