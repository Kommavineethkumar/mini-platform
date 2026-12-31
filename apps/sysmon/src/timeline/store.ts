// Where the record is kept (the app's own storage.kv, on this computer) and the one way it grows, used by the open page and by the
// look Mini takes in the background alike.
//
// How it is recorded while the page is closed. The host measures Mini only when somebody asks (crates/mini-host/src/metrics.rs), and
// remembers its last 150 readings. A `schedule` entry runs `sysmon.record.v1` every five minutes while Mini runs, with or without a
// window (docs/CONTRACT.md § 3.3). It asks for `history`, which takes one reading and, unlike `snapshot`, does not walk Mini's
// folders. The processor figure of a reading is the average since the one before, so one reading in five minutes misses nothing.
// The run then ends: only every half hour does it write, so the log and the disk see 48 small writes a day. Readings that were
// not written yet are lost when Mini quits; the page then shows a gap, and says so.
import { HOUR, emptyRecord, fold, GAP, MINUTE, pack, type Sample, unpack, type UseRecord } from "./record";

export type Cap = <T>(capability: string, op: string, args?: unknown) => Promise<T>;
export const RECORD_KEY = "use.record", TURN_KEY = "use.turn", SCHEDULE_ID = "record", RECORD_ACTION = "sysmon.record.v1";
/** The host forgets readings past 150: write before it does. */
const ALMOST_FULL = 130;
export const WRITE_BACKGROUND = 30 * MINUTE, WRITE_OPEN = 4 * MINUTE, DISK_EVERY = 3 * HOUR;

interface HostHistory { samples?: { t: number; cpu: number; rssBytes: number; g?: Record<string, [number, number]> }[] }
interface HostDisk { scannedAt: number | null; totalBytes: number }

export interface Loaded { record: UseRecord | null; turn: unknown }
export async function load(cap: Cap): Promise<Loaded> {
  const { values } = await cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [RECORD_KEY, TURN_KEY] });
  return { record: unpack(values?.[RECORD_KEY]), turn: values?.[TURN_KEY] ?? null };
}

/** Writes only when nobody else wrote since `turn` was read: the page and the background never undo each other. */
async function save(cap: Cap, r: UseRecord, turn: unknown): Promise<boolean> {
  const next = (typeof turn === "number" && Number.isFinite(turn) ? turn : 0) + 1;
  const { swapped } = await cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [TURN_KEY]: turn === null ? { present: false } : { present: true, value: turn } },
    entries: { [RECORD_KEY]: pack(r), [TURN_KEY]: next },
  });
  return swapped;
}

export interface LookResult { record: UseRecord; wrote: boolean }

/**
 * Takes a reading and brings the record up to date; writes it when `every` has passed since the last write, or when the host is
 * about to forget readings that are not in it. `disk`: Mini's size when the caller knows it; the background measures it itself.
 */
export async function look(cap: Cap, o: { now: number; every: number; disk?: { bytes: number } | null }): Promise<LookResult> {
  for (let attempt = 0; ; attempt++) {
    const { record, turn } = await load(cap), was = record ?? emptyRecord();
    if (was.off) return { record: was, wrote: false };
    // A record that ends later than now was written before the clock was put back: what came since is older than its end.
    const after = was.last > o.now + MINUTE ? 0 : was.last;
    // With the last reading that is in the record already: a host that still knows it is the same run of Mini.
    const h = await cap<HostHistory>("host.metrics", "history", after ? { since: after - 1 } : {});
    const samples: Sample[] = (h.samples ?? []).map((s) => ({ t: s.t, cpu: s.cpu, mem: s.rssBytes, g: s.g ?? {} })).filter((s) => s.t > after);
    const due = !record || o.now - was.savedAt >= o.every || was.savedAt > o.now + MINUTE || samples.length >= ALMOST_FULL;
    if (!samples.length && record) return { record, wrote: false };
    if (!due) return { record: fold(was, samples, o.now), wrote: false };
    // After a gap, and only then: when did this run of Mini begin? The host's own count of how long it runs stands still while the
    // computer sleeps, so after a night's sleep it would begin this morning, and Mini would seem to have been closed.
    let startedAt: number | null = null;
    const sameRun = (h.samples ?? []).some((s) => s.t === after);
    if (was.slots.length && !sameRun && (samples[0]?.t ?? 0) - was.last > GAP) {
      const s = await cap<{ t: number; uptimeMs: number }>("host.metrics", "snapshot", {}).catch(() => null);
      if (s) startedAt = s.t - s.uptimeMs;
    }
    let disk = o.disk?.bytes ?? null, diskAt = disk === null ? was.diskAt : o.now;
    if (o.disk === undefined && o.now - was.diskAt >= DISK_EVERY) {
      const d = await cap<HostDisk>("host.metrics", "disk", { wait: true }).catch(() => null);
      if (d?.scannedAt) { disk = d.totalBytes; diskAt = o.now; }
    }
    const next = { ...fold(was, samples, o.now, { startedAt, disk }), savedAt: o.now, diskAt };
    if (await save(cap, next, turn)) return { record: next, wrote: true };
    if (attempt >= 2) return { record: next, wrote: false };
  }
}

/** The person's choice, kept with the record. It goes on from now: what Mini used meanwhile stays out, though the host may still remember it. */
export async function turn(cap: Cap, on: boolean, now: number): Promise<UseRecord> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { record, turn: at } = await load(cap), next = { ...(record ?? emptyRecord()), off: !on, last: now, savedAt: now };
    if (await save(cap, next, at)) return next;
  }
  throw new Error("That could not be saved. Try again.");
}

/** Forgets everything that was recorded, and what the host still remembers from before. */
export async function clear(cap: Cap, now: number): Promise<UseRecord> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { record, turn: at } = await load(cap), none = { ...emptyRecord(now), off: record?.off ?? false };
    if (await save(cap, none, at)) return none;
  }
  throw new Error("The record could not be cleared. Try again.");
}

/** Keeps the one entry in Mini's schedule as the person's choice says, and leaves one that is right as it is. */
export async function keepSchedule(cap: Cap, on: boolean): Promise<void> {
  const { schedules } = await cap<{ schedules?: { id: string; enabled?: boolean; spec?: { minutes?: number } }[] }>("schedule", "list", {});
  const have = schedules?.find((s) => s.id === SCHEDULE_ID);
  if (!on) { if (have) await cap("schedule", "remove", { id: SCHEDULE_ID }); return; }
  if (have && have.enabled !== false && have.spec?.minutes === 5) return;
  await cap("schedule", "set", { id: SCHEDULE_ID, action: RECORD_ACTION, every: 5, label: "Note how much Mini uses" });
}
