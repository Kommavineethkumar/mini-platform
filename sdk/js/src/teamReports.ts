// The reports of an app made in Builder that its team shares (docs/design/builder-app-reports.md, "Shared"): a room of their own
// beside the records, `<key>.reports`, one entry each. A report is only what to show, never a number from a record, so who may see
// the records decides what anyone reads in it. The Portal holds this room to the app's levels like every other
// (crates/mini-portal/src/service/collab_roles.rs): who only looks reads it, who may add makes and changes their own.
//
// Opened when somebody opens the reports, not with the app. While the Portal is away nothing is changed, and one that was on its way
// when it went away says so (`waiting`), so that a report nobody else can see is never taken for a shared one.
import type { CollabRoom } from "./collab";
import { CollabConflictError } from "./errors";
import { atLeast, isOwn, type TeamLevel } from "./teamRoles";

type Value = Record<string, unknown>;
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
export interface TeamReportsHost {
  open(): Promise<CollabRoom<Value, unknown>>;
  /** The shared records are open here. */
  on(): boolean;
  offline(): boolean;
  level(): TeamLevel;
  me(): { id: string; name: string };
  nameOf(id: string): string;
  plain(e: unknown): Error;
  words: { readOnly: string; offline: string; closed: string };
}

export const REPORT_ROWS = 40;
const REPORT_BYTES = 16 * 1024;
const CHANGED = "Someone else changed this report first, so yours was not saved. Look at theirs, then change it again.";

export function teamReports(host: TeamReportsHost): TeamReports & { reset(): void } {
  let room: Promise<CollabRoom<Value, unknown>> | null = null, now: CollabRoom<Value, unknown> | null = null;
  const subs = new Set<() => void>();
  const tell = () => { for (const cb of [...subs]) { try { cb(); } catch (e) { console.error("[mini] shared reports listener failed", e); } } };
  const opened = () => {
    if (!host.on()) return Promise.reject(new Error(host.words.closed));
    if (room) return room;
    const mine: Promise<CollabRoom<Value, unknown>> = host.open().then((r) => {
      if (room !== mine) { r.close(); throw new Error(host.words.closed); }
      now = r;
      r.subscribe("change", tell);
      r.subscribe("access", tell);
      r.subscribe("status", tell);
      return r;
    });
    room = mine;
    // Tried again the next time somebody looks.
    mine.catch(() => { if (room === mine) room = null; });
    return mine;
  };
  const makerOf = (e: { value: Value; by: string }) => (typeof e.value.addedById === "string" ? e.value.addedById : e.by);
  const may = (id?: string) => {
    if (!host.on() || now?.readOnly || !atLeast(host.level(), "add")) return false;
    const there = id === undefined ? undefined : now?.get(id);
    return !there || atLeast(host.level(), "edit") || isOwn(there.value, there.by, host.me().id);
  };
  const ready = async (id: string) => {
    const r = await opened();
    if (!may(id)) throw new Error(host.words.readOnly);
    if (host.offline() || r.status !== "live") throw new Error(host.words.offline);
    return r;
  };
  return {
    may,
    async list() {
      const r = await opened();
      return r.entries().filter((e) => !!e.value && typeof e.value === "object").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
        .map((e) => ({ id: e.id, value: e.value, by: host.nameOf(makerOf(e)), mine: makerOf(e) === host.me().id, rev: Number.isSafeInteger(e.seq) ? e.seq : 0, ...(e.pending ? { waiting: true as const } : {}) }));
    },
    async save(id, value, rev = 0) {
      const r = await ready(id);
      // Whose it is stays with it when somebody else changes it: the Portal goes by that too.
      const there = r.get(id);
      const next: Value = { ...value, addedById: there ? makerOf(there) : host.me().id };
      if (new TextEncoder().encode(JSON.stringify(next)).length > REPORT_BYTES) throw new Error("This report is too large. Take some charts out.");
      if (!there && r.entries().length >= REPORT_ROWS) throw new Error(`There is room for ${REPORT_ROWS} shared reports. Remove one nobody needs.`);
      try { await r.update(id, next, { ifSeq: rev }); } catch (e) { throw e instanceof CollabConflictError ? new Error(CHANGED) : host.plain(e); }
    },
    async remove(id, rev) {
      const r = await ready(id);
      if (!r.get(id)) return;
      try { await r.remove(id, rev ? { ifSeq: rev } : undefined); } catch (e) { throw e instanceof CollabConflictError ? new Error(CHANGED) : host.plain(e); }
    },
    onChange(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
    reset() {
      const open = now;
      room = null; now = null;
      open?.close();
      tell();
    },
  };
}
