import type { Kv } from "@mini/sdk";
import type { CheckinPayload, ReceiptScope } from "./checkinReceipt";

type Storage = Pick<Kv, "get" | "compareExchange">;
export type PendingCheckin = { v: 1; binding: string; operation: string; payload: CheckinPayload };
const operationId = /^[a-zA-Z0-9_-]{16,128}$/;
const invalid = () => new Error("Mini could not verify the saved check-in.");
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function inspect(value: unknown, binding: string): PendingCheckin | undefined {
  if (value === undefined) return;
  const row = record(value), payload = record(row?.payload);
  if (!row || Object.keys(row).length !== 4 || row.v !== 1 || row.binding !== binding ||
    typeof row.operation !== "string" || !operationId.test(row.operation) || !payload || Object.keys(payload).length !== 2 ||
    typeof payload.body !== "string" || !payload.body.trim() || [...payload.body.trim()].length > 10000 ||
    (payload.health !== "on_track" && payload.health !== "at_risk" && payload.health !== "off_track")) throw invalid();
  return value as PendingCheckin;
}

/** One local hold, not a queue. Callers recheck the authenticated identity before reading or submitting. */
export function checkinJournal(kv: Storage, scope: ReceiptScope) {
  const { account, org, workspace, project, author } = scope;
  let digest: Promise<string> | undefined;
  const bindingOf = () => digest ??= crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(JSON.stringify([account, org, workspace, project, author])))
    .then(bytes => [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, "0")).join(""));
  const keyOf = (binding: string) => `checkin.pending.v1.${binding}`;

  async function exchange(binding: string, expected: PendingCheckin | undefined, replacement: PendingCheckin | undefined) {
    const ok = await kv.compareExchange?.(keyOf(binding), expected, replacement, workspace);
    if (typeof ok !== "boolean") throw new Error("This version of Mini cannot safely save a pending check-in.");
    return ok;
  }

  return {
    async read() {
      const binding = await bindingOf();
      return inspect(await kv.get(keyOf(binding), workspace), binding);
    },
    /** A crash here leaves the operation check-only. Only the CAS winner may make the original POST. */
    async hold(operation: string, payload: CheckinPayload) {
      const reviewed = { ...payload };
      const binding = await bindingOf();
      const next = inspect({ v: 1, binding, operation, payload: reviewed }, binding)!;
      return await exchange(binding, undefined, next) ? next : undefined;
    },
    /** Clear only the exact local marker after a definitive outcome or explicit local discard. */
    async clear(expected: PendingCheckin) {
      const holder = structuredClone(expected);
      const binding = await bindingOf();
      const exact = inspect(holder, binding);
      if (!exact) throw invalid();
      return exchange(binding, exact, undefined);
    },
  };
}
