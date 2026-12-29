// The reports of an app made in Builder that its team shares (docs/design/builder-app-reports.md, "Shared"): a room of their own
// beside the records, `<key>.reports`, one entry each. A report is only what to show, never a number from a record, so who may see
// the records decides what anyone reads in it. The Portal holds this room to the app's levels like every other
// (crates/mini-portal/src/service/collab_roles.rs): who only looks reads it, who may add makes and changes their own.
//
// Opened when somebody opens the reports, not with the app. While the Portal is away nothing is changed, and one that was on its way
// when it went away says so (`waiting`), so that a report nobody else can see is never taken for a shared one.
import { CollabConflictError } from "./errors";
import { teamBeside, type TeamBesideHost } from "./teamBeside";

export interface TeamReport { id: string; value: unknown; /** Who made it. */ by?: string; mine: boolean; /** Which version of it this is: given back when it is changed. */ rev?: number; /** The Portal went away while it was saved: it goes out when the Portal is back. */ waiting?: true }
export interface TeamReports {
  /** Newest last. Waits for the Portal's answer the first time; offline, what this device has. */
  list(): Promise<TeamReport[]>;
  /** `rev`: the version it was changed from; 0 for a new one. Rejects, in words for the person, when it did not hold. */
  save(id: string, value: object, rev?: number): Promise<void>;
  remove(id: string, rev?: number): Promise<void>;
  /** Whether this person may make one, or change this one. */
  may(id?: string): boolean;
  onChange(cb: () => void): () => void;
}
export interface TeamReportsHost extends TeamBesideHost {
  plain(e: unknown): Error;
  words: { readOnly: string; offline: string; closed: string };
}

export const REPORT_ROWS = 40;
const LIMIT = { rows: REPORT_ROWS, bytes: 16 * 1024, full: `There is room for ${REPORT_ROWS} shared reports. Remove one nobody needs.`, large: "This report is too large. Take some charts out." };
const CHANGED = "Someone else changed this report first, so yours was not saved. Look at theirs, then change it again.";

export function teamReports(host: TeamReportsHost): TeamReports & { reset(): void } {
  const { may, ready, list, owned, onChange, reset } = teamBeside(host, "reports", host.words.readOnly);
  const why = (e: unknown): Error => (e instanceof CollabConflictError ? new Error(CHANGED) : host.plain(e));
  return {
    may, onChange, reset,
    list: async () => (await list()).map(({ pending, ...report }) => ({ ...report, ...(pending ? { waiting: true as const } : {}) })),
    async save(id, value, rev = 0) {
      const r = await ready(id), next = owned(r, id, value, LIMIT);
      try { await r.update(id, next, { ifSeq: rev }); } catch (e) { throw why(e); }
    },
    async remove(id, rev) {
      const r = await ready(id);
      if (!r.get(id)) return;
      try { await r.remove(id, rev ? { ifSeq: rev } : undefined); } catch (e) { throw why(e); }
    },
  };
}
