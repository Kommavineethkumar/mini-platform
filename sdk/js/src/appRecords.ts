// The records that apps made in Builder share with the workspace, live, for one of Mini's own apps that shows several of them together:
//
//   const stop = mini.appRecords.kinds((kinds) => …);                         // which apps share what; null: could not be asked
//   const stop = mini.appRecords.watch({ app, table }, (read) => …);          // the records of one kind, now and when they change
//   await mini.appRecords.change({ app, table, id, fields: { status: "Done" }, expect: { status: "Open" } });
//
// Mini's window reads and writes them with the person's own access to the workspace (ui/shell/src/state/appRecords.ts), and answers only
// the apps that came with Mini. An app somebody made reads other apps through `mini.sharedData`, which asks the person.
import { NO_APP_RECORDS, parseAppRecordKinds, parseAppRecordChanged, parseAppRecordsRead, type AppFieldValue, type AppRecordKind, type AppRecordChanged, type AppRecordsRead } from "@mini/types/appRecords";

export type { AppField, AppFieldType, AppFieldValue, AppRecordKind, AppRecord, AppRecordChanged, AppRecordState, AppRecordsRead } from "@mini/types/appRecords";
export interface AppTable { app: string; table: string }
export interface MiniAppRecords {
  /** The kinds of record the team's own apps share here, now and when that changes. `null` when it could not be asked. Returns the stop function. */
  kinds(on: (kinds: readonly AppRecordKind[] | null) => void): () => void;
  /** The shared records of one kind, now and when they change. Returns the stop function. */
  watch(of: AppTable, on: (read: AppRecordsRead) => void): () => void;
  /**
   * Changes some fields of one shared record, as this person, in its app. `expect` says what those fields were: when a teammate changed one
   * meanwhile nothing is written, and `says` tells the person. Never rejects.
   */
  change(o: AppTable & { id: string; fields: Record<string, AppFieldValue>; expect?: Record<string, unknown> }): Promise<AppRecordChanged>;
}

const KINDS_MS = 20_000, READ_MS = 20_000, CHANGE_MS = 25_000;
export interface AppRecordsRuntime {
  api: MiniAppRecords;
  /** `appRecords.changed` from the window: of one table, or of which apps share what. */
  changed(of: { app?: unknown; table?: unknown }): void;
  /** The window started over: it knows nothing of what is watched here. */
  connected(): void;
}

export function makeAppRecords(ask: (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>): AppRecordsRuntime {
  type Watch = { of: AppTable | null; look: () => void };
  const watches = new Set<Watch>();
  /** Asks now, and once more when something changed while it was asked. An answer after `stop` is nobody's. */
  const live = <T>(of: AppTable | null, read: () => Promise<T>, on: (v: T) => void): (() => void) => {
    let busy = false, again = false, over = false;
    const look = () => {
      if (busy) { again = true; return; }
      busy = true;
      void read().then((v) => { if (!over) try { on(v); } catch (e) { console.error("[mini] appRecords listener failed", e); } }).finally(() => { busy = false; if (again && !over) { again = false; look(); } });
    };
    const w: Watch = { of, look };
    watches.add(w);
    look();
    return () => { over = true; watches.delete(w); };
  };
  return {
    api: {
      kinds: (on) => live(null, () => ask("appRecords.kinds", {}, KINDS_MS).then((r) => parseAppRecordKinds(r.kinds), () => null), on),
      watch: ({ app, table }, on) => live({ app, table }, () => ask("appRecords.read", { app, table }, READ_MS).then((r) => parseAppRecordsRead(r.read), () => NO_APP_RECORDS), on),
      change: ({ app, table, id, fields, expect }) => ask("appRecords.change", { app, table, record: id, fields, ...(expect ? { expect: Object.fromEntries(Object.entries(expect).map(([k, v]) => [k, v ?? ""])) } : {}) }, CHANGE_MS)
        .then((r) => parseAppRecordChanged(r.answer), () => parseAppRecordChanged(null)),
    },
    changed: ({ app, table }) => { for (const w of [...watches]) if (app === undefined ? !w.of : w.of?.app === app && w.of?.table === table) w.look(); },
    connected: () => { for (const w of [...watches]) w.look(); },
  };
}
