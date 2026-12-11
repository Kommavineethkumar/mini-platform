import { localDay } from "./prompt";
import { THRESHOLDS } from "./run-health";
import { DEVICE_TZ_KEY, spendKey } from "./run-health-records";
import { updateKvAtomic } from "./store";
import type { KvStore } from "./types";

const MICRO = 1_000_000;
/** USD to whole micro-dollars, rounded up (a tiny epsilon keeps 0.005 at 5000); a non-zero amount is at least 1. */
export const toMicros = (usd: number): number => Math.max(0, Math.ceil(usd * MICRO - 1e-6));

export interface SpendLedger {
  v: 1;
  day: string;
  spent: number;
  reserved: number;
}
export interface BgReservation {
  readonly day: string;
  readonly key: string;
  readonly micros: number;
  closed: boolean;
  pending: Promise<boolean> | undefined;
}
export type BgWhy = "cap" | "off" | "unreadable" | "unavailable";
/** A call that may not go ahead: the day's cap is reached, the cap is off, or the ledger cannot be read or changed atomically. The call ends as "skipped". */
export class BgCapReached extends Error {
  constructor(readonly why: BgWhy) {
    super(`Background AI is skipped: ${why}.`);
    this.name = "BgCapReached";
  }
}

/** Minutes east of UTC as this device's views last said it (`DEVICE_TZ_KEY`, the key the worker uses for the daily digests), else this runtime's clock. A failing read rejects: the cap's day is then unknown. */
export async function deviceOffsetMinutes(kv: KvStore): Promise<number> {
  const v = await kv.get<unknown>(DEVICE_TZ_KEY);
  return typeof v === "number" && Number.isFinite(v) ? v : -new Date().getTimezoneOffset();
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
/** The ledger for `day`, or `undefined` when it is malformed, newer, or another day's: never read as empty and written over. */
function ledgerOf(v: unknown, day: string): SpendLedger | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  return r.v === 1 && r.day === day && isCount(r.spent) && isCount(r.reserved) ? { v: 1, day, spent: r.spent, reserved: r.reserved } : undefined;
}
const fresh = (day: string): SpendLedger => ({ v: 1, day, spent: 0, reserved: 0 });

export interface ReserveOptions {
  usd: number;
  capUsd: number;
  now: number;
  overCap?: boolean;
}
/**
 * Holds `usd` (the call's upper bound) against today's cap before the call. The limit is the cap, or 2x the cap for a manual
 * "Run anyway" (`overCap`). Throws `BgCapReached`; any failure to read or atomically swap the ledger is a refusal.
 * A free call (`usd` 0) reads the ledger and writes nothing.
 */
export async function reserveBackground(kv: KvStore, o: ReserveOptions): Promise<BgReservation> {
  if (!(o.capUsd > 0)) throw new BgCapReached("off");
  if (!Number.isFinite(o.usd) || o.usd < 0) throw new BgCapReached("unreadable"); // a price that is not a number is not a price: never write NaN
  const limit = toMicros(o.capUsd) * (o.overCap ? THRESHOLDS.bgOverCapMultiple : 1);
  const need = toMicros(o.usd);
  const out: { refused?: BgCapReached } = {};
  let day = "";
  try {
    day = localDay(o.now, await deviceOffsetMinutes(kv));
    await updateKvAtomic<SpendLedger>(kv, spendKey(day), (cur) => {
      delete out.refused; // a lost swap runs this again: nothing an earlier attempt decided may survive
      const l = cur === undefined ? fresh(day) : ledgerOf(cur, day);
      if (!l) {
        out.refused = new BgCapReached("unreadable");
        return undefined;
      }
      if (l.spent + l.reserved + need > limit) {
        out.refused = new BgCapReached("cap");
        return undefined;
      }
      return need === 0 ? undefined : { ...l, reserved: l.reserved + need };
    });
  } catch (e) {
    throw new BgCapReached((e as { code?: string })?.code === "atomic_unavailable" ? "unavailable" : "unreadable");
  }
  if (out.refused) throw out.refused;
  return { day, key: spendKey(day), micros: need, closed: false, pending: undefined };
}

async function apply(kv: KvStore, r: BgReservation, charge: number): Promise<boolean> {
  const out = { applied: false };
  try {
    await updateKvAtomic<SpendLedger>(kv, r.key, (cur) => {
      out.applied = false;
      const l = ledgerOf(cur, r.day);
      if (!l) return undefined;
      out.applied = true;
      return { v: 1, day: l.day, spent: l.spent + charge, reserved: Math.max(0, l.reserved - r.micros) };
    });
  } catch {
    return false;
  }
  if (out.applied) r.closed = true;
  return out.applied;
}
/** One close per reservation: while one is in flight every other caller gets its answer, so a settle and a release (or two settles) never both apply and never free another call's hold. A failed close clears itself so a later one can try again. */
function close(kv: KvStore, r: BgReservation, charge: number): Promise<boolean> {
  if (r.closed) return Promise.resolve(true);
  if (r.pending) return r.pending;
  if (r.micros === 0 && charge === 0) {
    r.closed = true;
    return Promise.resolve(true);
  }
  const p = apply(kv, r, charge).then((ok) => {
    if (!ok) r.pending = undefined;
    return ok;
  });
  r.pending = p;
  return p;
}
/** After the call: the held amount becomes spend. Unknown or unreadable usage charges the whole reservation. Idempotent; never throws; `false` when it could not be written (the hold stays, so the cap errs toward spent). */
export const settleBackground = (kv: KvStore, r: BgReservation, actualUsd?: number): Promise<boolean> =>
  close(kv, r, actualUsd === undefined || !Number.isFinite(actualUsd) || actualUsd < 0 ? r.micros : toMicros(actualUsd));
/** The call never went out: the hold is given back and nothing is spent. Idempotent; never throws. */
export const releaseBackground = (kv: KvStore, r: BgReservation): Promise<boolean> => close(kv, r, 0);

/** What the spend line shows: today's settled plus held USD. `undefined` when the ledger cannot be read. */
export async function readSpendToday(kv: KvStore, now: number): Promise<{ day: string; spentUsd: number; reservedUsd: number; usedUsd: number } | undefined> {
  try {
    const day = localDay(now, await deviceOffsetMinutes(kv));
    const cur = await kv.get<unknown>(spendKey(day));
    const l = cur === undefined ? fresh(day) : ledgerOf(cur, day);
    return l ? { day, spentUsd: l.spent / MICRO, reservedUsd: l.reserved / MICRO, usedUsd: (l.spent + l.reserved) / MICRO } : undefined;
  } catch {
    return undefined;
  }
}
