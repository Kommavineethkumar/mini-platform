// Private on-device references for resuming checks, never a queue that can send invites.
import type { Kv } from "@mini/sdk";

type Storage = Pick<Kv, "get" | "compareExchange">;
export type InviteBatchScope = { account: string; org: string; issuer: string; hostWorkspace: string };
type Phase = "planned" | "uncertain" | "confirmed";
type Entry = { operation: string; phase: Phase };
export type InviteBatch = { v: 1; binding: string; batch: string; entries: Entry[] };

/** Nothing in it is left to check: every invitation was confirmed, or was never made. The next batch may take its place. */
export const settledBatch = (b: InviteBatch): boolean => b.entries.every(e => e.phase !== "uncertain");

const CAP = 100;
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.-]{1,160}$/.test(v);
const workspace = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.:/-]{1,240}$/.test(v);
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const fail = () => new Error("Mini could not verify the saved invitation references.");

function exact(v: unknown, properties: string[]): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v)
    && Object.keys(v).length === properties.length && properties.every(k => Object.hasOwn(v, k));
}

async function bindingOf(scope: InviteBatchScope): Promise<string> {
  const { account, org, issuer, hostWorkspace } = scope;
  if (!id(account) || !id(org) || !id(issuer) || !workspace(hostWorkspace)) throw fail();
  const bytes = new TextEncoder().encode(JSON.stringify(["mini-invite-batch-v1", account, org, issuer, hostWorkspace]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map(n => n.toString(16).padStart(2, "0")).join("");
}

function inspect(raw: unknown, binding: string): InviteBatch | undefined {
  if (raw === undefined) return undefined;
  if (!exact(raw, ["v", "binding", "batch", "entries"]) || raw.v !== 1 || raw.binding !== binding
    || !uuid(raw.batch) || !Array.isArray(raw.entries) || !raw.entries.length || raw.entries.length > CAP) throw fail();
  const seen = new Set<string>();
  for (const entry of raw.entries) {
    if (!exact(entry, ["operation", "phase"]) || !uuid(entry.operation) || seen.has(entry.operation)
      || typeof entry.phase !== "string" || !["planned", "uncertain", "confirmed"].includes(entry.phase)) throw fail();
    seen.add(entry.operation);
  }
  return raw as InviteBatch;
}

/** One batch per exact device/account/org/human. The caller must re-verify the signed-in human
 * before displaying any receipt. The store keeps no address, message, role, link or code. */
export function inviteBatchJournal(kv: Storage, scope: InviteBatchScope) {
  // Capture scope by value; navigation must never retarget a pending request.
  const storageWorkspace = scope.hostWorkspace;
  const captured = { ...scope };
  let memo: Promise<string> | undefined;
  const bound = () => memo ??= bindingOf(captured);
  const storageKey = (binding: string) => `portal.invite-batch.v1.${binding}`;

  async function exchange(before: InviteBatch | undefined, after: InviteBatch | undefined, binding: string): Promise<boolean> {
    const changed = await kv.compareExchange?.(storageKey(binding), before, after, storageWorkspace);
    if (typeof changed !== "boolean") throw new Error("This version of Mini cannot safely keep invitation references.");
    return changed;
  }
  async function advance(expected: InviteBatch, operation: string, from: Phase, to: Phase): Promise<InviteBatch | undefined> {
    // Copy before waiting so callers cannot mutate a snapshot under the compare-and-swap.
    const previous = structuredClone(expected);
    const binding = await bound();
    if (!inspect(previous, binding)) throw fail();
    if (previous.entries.find(e => e.operation === operation)?.phase !== from) return undefined;
    const next = { ...previous, entries: previous.entries.map(e => e.operation === operation ? { ...e, phase: to } : e) };
    return await exchange(previous, next, binding) ? next : undefined;
  }

  return {
    async read(): Promise<InviteBatch | undefined> {
      const binding = await bound();
      return inspect(await kv.get(storageKey(binding), storageWorkspace), binding);
    },
    async prepare(operations: readonly string[]): Promise<InviteBatch | undefined> {
      const entries = operations.map(operation => ({ operation, phase: "planned" as const }));
      const binding = await bound();
      const next: InviteBatch = { v: 1, binding, batch: crypto.randomUUID(), entries };
      inspect(next, binding);
      return await exchange(undefined, next, binding) ? next : undefined;
    },
    /** Save suspicion BEFORE an explicit create, then only the winning view may send. A crash after
     * this write makes the entry check-only, even if the HTTP request had not actually left. */
    beforeCreate: (expected: InviteBatch, operation: string) => advance(expected, operation, "planned", "uncertain"),
    /** Only the original sending view may use this, when it knows it never called create for this reservation, or the portal
     * answered it with a plain no, so nothing was made. */
    notDispatched: (expected: InviteBatch, operation: string) => advance(expected, operation, "uncertain", "planned"),
    /** Call only after the exact operation was confirmed by Portal. Does not expose the returned code. */
    confirmed: (expected: InviteBatch, operation: string) => advance(expected, operation, "uncertain", "confirmed"),
    async discard(expected: InviteBatch): Promise<boolean> {
      const previous = structuredClone(expected);
      const binding = await bound();
      if (!inspect(previous, binding)) throw fail();
      return exchange(previous, undefined, binding);
    },
  };
}
