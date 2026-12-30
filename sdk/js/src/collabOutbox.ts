import type { WireOp } from "@mini/types";
import type { Kv } from "./caps";
import { CollabError } from "./errors";
import { isRecord } from "./protocol";

interface RecordValue { id: string; op: WireOp; rebase?: true; notBefore?: number; roomGeneration?: string }
export interface Draft { key: string; stored: RecordValue; op: WireOp }

// A portal request has a 30 s deadline. Renew before sending a batch so a crashed view's lock can be recovered.
const LEASE_MS = 120_000;
const stamp = (n: number) => n.toString().padStart(15, "0");
const compareOrder = (a: Draft, b: Draft) => a.stored.id < b.stored.id ? -1 : a.stored.id === b.stored.id ? 0 : 1;

/** Rows one `getPrefix` call returns at most (the host clamps `limit` to this). */
const PREFIX_PAGE = 2000;
/** Keys one `getMany` call accepts at most. */
const MANY_KEYS = 500;

/**
 * Every stored `[key, value]` under `prefix`, each call guarded by `workspace` exactly as `get` is, in as few calls as
 * the host offers: one `getPrefix` while the prefix holds fewer than a page of keys; past that, `list` plus `getMany`
 * for the keys the page missed; a host with neither batch op gets one `get` per key. Missing keys are left out.
 */
export async function readKvPrefix(kv: Kv, prefix: string, workspace: string): Promise<Array<[string, unknown]>> {
  const rows = new Map<string, unknown>();
  if (kv.getPrefix) {
    const page = await kv.getPrefix(prefix, PREFIX_PAGE, workspace);
    for (const r of page) rows.set(r.key, r.value);
    if (page.length < PREFIX_PAGE) return [...rows];
  }
  const missing = (await kv.list(prefix, workspace)).filter((k) => !rows.has(k));
  if (kv.getMany) {
    const getMany = kv.getMany.bind(kv);
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += MANY_KEYS) chunks.push(missing.slice(i, i + MANY_KEYS));
    for (const values of await Promise.all(chunks.map((keys) => getMany(keys, workspace)))) {
      for (const [k, v] of Object.entries(values)) rows.set(k, v);
    }
    return [...rows];
  }
  // Bound concurrent host calls on a host without batch reads.
  for (let i = 0; i < missing.length; i += 50) {
    await Promise.all(missing.slice(i, i + 50).map(async (k) => {
      const v = await kv.get(k, workspace);
      if (v !== undefined) rows.set(k, v);
    }));
  }
  return [...rows];
}

const outboxKeys = (prefix: string) => ({
  legacy: `${prefix}/q`, records: `${prefix}/q2/`, lockKey: `${prefix}/q2-lock`, orderKey: `${prefix}/q2-order`,
});

/** Inspect keys only: do not read drafts, acquire a lease, or migrate legacy rows. */
export async function hasUnsettledCollabWrites(kv: Kv, prefix: string, workspace: string): Promise<boolean> {
  const { legacy, records, lockKey } = outboxKeys(prefix);
  const keys = await kv.list(legacy, workspace);
  return keys.some((key) => key === legacy || key === lockKey || key.startsWith(records));
}

export function collabOutbox(kv: Kv, prefix: string, workspace: string, validOp: (value: unknown) => value is WireOp) {
  const { legacy, records, lockKey, orderKey } = outboxKeys(prefix);
  const writer = globalThis.crypto?.randomUUID?.().replaceAll("-", "") ?? `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  const known = new Map<string, Draft>();
  /** The changes being stored now, by the id of their draft. A run that reads one before its writer hears that it is stored sends that very change. */
  const storing = new Map<string, WireOp>();

  function parse(value: unknown): RecordValue | undefined {
    if (!isRecord(value) || typeof value.id !== "string" || !validOp(value.op)) return;
    return { id: value.id, op: value.op, ...(value.rebase === true ? { rebase: true } : {}),
      ...(typeof value.notBefore === "number" ? { notBefore: value.notBefore } : {}),
      ...(typeof value.roomGeneration === "string" ? { roomGeneration: value.roomGeneration } : {}),
    };
  }

  function bind(key: string, stored: RecordValue): Draft {
    const old = known.get(key), writing = old?.stored.id === stored.id ? undefined : storing.get(stored.id);
    const draft = { key, stored, op: old?.stored.id === stored.id ? old.op : writing ?? { ...stored.op } };
    // What it was made on can have been sent since, and is then its base.
    if (writing?.op === "set" && stored.op.op === "set" && stored.op.base !== undefined) writing.base = stored.op.base;
    if (old?.stored.id === stored.id && draft.op.op === "set" && stored.op.op === "set" && old.stored.op.op === "set"
      && JSON.stringify(old.stored.op.base) !== JSON.stringify(stored.op.base)) {
      draft.op.base = stored.op.base;
    }
    known.set(key, draft);
    return draft;
  }

  async function swap(key: string, expected: unknown, replacement: unknown): Promise<boolean> {
    const swapped = await kv.compareExchange?.(key, expected, replacement, workspace);
    if (swapped !== undefined) return swapped;
    const locks = globalThis.navigator?.locks;
    if (!locks) throw new CollabError("collab_offline", "This host cannot coordinate the shared offline queue.");
    return locks.request(`mini:${workspace}:${key}`, async () => {
      if (JSON.stringify(await kv.get(key, workspace)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) await kv.delete(key, workspace);
      else await kv.set(key, replacement, workspace);
      return true;
    });
  }

  async function reserve(count: number): Promise<number> {
    for (;;) {
      const current = await kv.get(orderKey, workspace);
      const start = Math.max(Date.now(), typeof current === "number" && Number.isSafeInteger(current) ? current + 1 : 1);
      if (await swap(orderKey, current, start + count - 1)) return start;
    }
  }

  function legacyRows(value: unknown): { key: string; stored: RecordValue }[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((op, index) => {
      const id = `0-${stamp(index)}`;
      return validOp(op) ? [{ key: `${records}${id}`, stored: { id, op } }] : [];
    });
  }

  async function read(): Promise<Draft[]> {
    const before = new Map(known);
    // One read of everything the queue keeps: the drafts, and beside them the old array (with the lock and the order).
    const saved = new Map(await readKvPrefix(kv, legacy, workspace)), old = saved.get(legacy);
    const rows = new Map(legacyRows(old).map(({ key, stored }) => [key, stored]));
    for (const [key, value] of saved) {
      const stored = key.startsWith(records) ? parse(value) : undefined;
      if (stored) rows.set(key, stored);
    }
    if (Array.isArray(old) && !Array.isArray(await kv.get(legacy, workspace))) return read();
    for (const [key, draft] of before) if (!rows.has(key) && known.get(key) === draft) known.delete(key);
    return [...rows].map(([key, stored]) => {
      const current = known.get(key);
      return current && current.stored.id > stored.id ? current : bind(key, stored);
    }).sort(compareOrder);
  }

  /** Put `stored` in the place of a draft this view already observed, if that one still waits. What it was made on may have arrived meanwhile: then it goes on from that too. */
  async function replace(prior: Draft, stored: RecordValue, op: WireOp): Promise<boolean> {
    for (let was = prior.stored;;) {
      if (await swap(prior.key, was, stored)) return true;
      const now = parse(await kv.get(prior.key, workspace));
      if (now?.id !== was.id) return was.id.startsWith("0-") && !now && await swap(prior.key, undefined, stored);
      was = now;
      if (stored.rebase && op.op === "set" && now.op.op === "set" && now.op.base !== undefined) { op.base = now.op.base; stored.op = { ...op }; }
    }
  }

  /** `renew`: the change it was made on was sent before it could be put in its place, and is what it goes on from now. */
  async function enqueue(order: number, op: WireOp, prior: Draft | undefined, rebase: boolean, retryAt: number, stage: (draft: Draft) => void, roomGeneration?: string, renew?: (op: WireOp) => void): Promise<Draft> {
    const notBefore = Math.max(retryAt, prior?.stored.notBefore ?? 0);
    const stored: RecordValue = { id: `1-${stamp(order)}-${writer}`, op: { ...op }, ...(rebase ? { rebase: true } : {}),
      ...(notBefore > Date.now() ? { notBefore } : {}),
      ...(roomGeneration ? { roomGeneration } : {}),
    };
    const key = `${records}${stored.id}`;
    const draft = { key, stored, op };
    stage(draft);
    storing.set(stored.id, op);
    try {
      if (prior && await replace(prior, stored, op)) draft.key = prior.key;
      else {
        if (rebase && renew) { renew(op); stored.op = { ...op }; }
        await kv.set(key, stored, workspace);
      }
    } finally { storing.delete(stored.id); }
    known.set(draft.key, draft);
    return draft;
  }

  async function* batches(size: number): AsyncGenerator<Draft[]> {
    for (let queue = await read(); queue.length; queue = await read()) {
      for (let i = 0; i < queue.length; i += size) {
        const current = await Promise.all(queue.slice(i, i + size).map(async (draft) => {
          const stored = parse(await kv.get(draft.key, workspace));
          // A replacement gets its new position on the next scan.
          return stored?.id === draft.stored.id ? bind(draft.key, stored) : undefined;
        }));
        const part = current.filter((draft) => draft !== undefined);
        if (part.length) yield part;
      }
    }
  }

  async function complete(draft: Draft, applied: boolean) {
    // A newer operation may have replaced this slot while the POST was in flight.
    for (;;) {
      const current = parse(await kv.get(draft.key, workspace));
      if (!current) return;
      if (current.id === draft.stored.id) {
        if (await swap(draft.key, current, undefined)) return;
      } else if (applied && current.rebase && current.op.op === "set" && draft.stored.op.op === "set") {
        const updated = { ...current, op: { ...current.op, base: draft.stored.op.value } };
        if (await swap(draft.key, current, updated)) { bind(draft.key, updated); return; }
      } else return;
    }
  }

  /** Take a draft out before it is sent. False when it was sent, or changed, meanwhile. */
  async function drop(draft: Draft): Promise<boolean> {
    const current = parse(await kv.get(draft.key, workspace));
    if (current?.id !== draft.stored.id || !await swap(draft.key, current, undefined)) return false;
    if (known.get(draft.key) === draft) known.delete(draft.key);
    return true;
  }

  async function drain(run: (renew: () => Promise<boolean>) => Promise<number | undefined>): Promise<boolean> {
    const previous = await kv.get(lockKey, workspace);
    if (isRecord(previous) && typeof previous.until === "number" && previous.until > Date.now()) return false;
    let lease = { owner: writer, until: Date.now() + LEASE_MS };
    if (!await swap(lockKey, previous, lease)) return false;
    const renew = async () => {
      const next = { owner: writer, until: Date.now() + LEASE_MS };
      if (!await swap(lockKey, lease, next)) return false;
      lease = next;
      return true;
    };
    try {
      // No operation is posted until every legacy slot exists and the original array is retired. A partial import
      // is retried by index, so simultaneous opens and restarts cannot duplicate its drafts.
      const old = await kv.get(legacy, workspace);
      const rows = legacyRows(old);
      for (let i = 0; i < rows.length; i += 50) {
        if (!await renew()) return false;
        await Promise.allSettled(rows.slice(i, i + 50).map(({ key, stored }) => swap(key, undefined, stored))).then((results) => {
          for (const result of results) if (result.status === "rejected") throw result.reason;
        });
      }
      if (Array.isArray(old) && (!await renew() || !await swap(legacy, old, undefined))) return false;
      const retryAt = await run(renew);
      if (retryAt && retryAt > Date.now()) await swap(lockKey, lease, { owner: "", until: retryAt });
      return true;
    } finally {
      await swap(lockKey, lease, undefined).catch(() => {});
    }
  }

  return { read, reserve, enqueue, batches, complete, drop, drain };
}
