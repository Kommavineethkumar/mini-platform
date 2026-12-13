import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "./host";
import { getAccount, jointRunReceipt, proposeJointRun, withFreshPortalReads } from "./portal";
import type { JointRun, proposeBody } from "./jointRun";

type Body = ReturnType<typeof proposeBody>;
type Pending = { id: string; order: string; from: string; to: string; sponsor: string; ceiling: number; estimate: string };

async function digest(data: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
const basisHash = (value: { model?: string | null; inputTokens?: number | null; outputTokens?: number | null }) =>
  digest([value.model ?? null, value.inputTokens ?? null, value.outputTokens ?? null]);

export function useJointProposal({ account, person, org }: { account: string; person: string; org: string }) {
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const generation = useRef(0);
  const writing = useRef(false);
  const [ready, setReady] = useState(false);
  const [failedRead, setFailedRead] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [receipt, setReceipt] = useState<JointRun>();
  const [error, setError] = useState("");
  const active = () => !!hostWorkspace && !!person && mini.context?.workspace === hostWorkspace && getAccount() === account;
  const current = (turn: number) => active() && generation.current === turn;
  const key = async () => `joint-proposal:${await digest([account, person, org, hostWorkspace])}`;
  const read = async (address: string) => {
    const raw = await mini.kv.get<Pending>(address, hostWorkspace);
    if (raw == null) return undefined;
    if (!/^jr-[a-f0-9-]{36}$/.test(raw.id) || ![raw.order, raw.from, raw.to, raw.sponsor].every(value => typeof value === "string" && !!value) ||
        !Number.isSafeInteger(raw.ceiling) || raw.ceiling <= 0 || !/^[a-f0-9]{64}$/.test(raw.estimate)) throw new Error("Invalid saved proposal check.");
    return raw;
  };
  const exchange = async (address: string, before: Pending | undefined, after: Pending | undefined) => {
    const swapped = await mini.kv.compareExchange?.(address, before, after, hostWorkspace);
    if (typeof swapped !== "boolean") throw new Error("This Mini cannot protect the saved proposal.");
    return swapped;
  };
  const load = async () => {
    const turn = ++generation.current;
    setReady(false); setFailedRead(undefined); setBusy(false); setPending(undefined); setReceipt(undefined); setError("");
    if (!active()) { if (!hostWorkspace) setError("Open Runs with partners in a connected Mini workspace to save a private proposal check."); return; }
    try {
      const record = await read(await key());
      if (current(turn)) { setPending(record); setReady(true); }
    } catch {
      if (current(turn)) { setFailedRead(turn); setError("Mini couldn’t read the saved proposal check."); }
    }
  };
  useEffect(() => {
    void load();
    const stop = mini.on?.("context", () => { void load(); });
    return () => { generation.current++; stop?.(); };
  }, []);

  const perform = async (body?: Body) => {
    if (!active() || !ready || writing.current || (body ? !!pending : !pending)) return false;
    writing.current = true;
    const turn = generation.current;
    setBusy(true); setError(""); setReceipt(undefined);
    try {
      const address = await key();
      if (!current(turn)) return false;
      let record = pending;
      if (body) {
        record = { id: body.requestId, order: body.workOrder.id, from: body.workOrder.requestingWorkspaceId,
          to: body.workOrder.producingWorkspaceId, sponsor: body.sponsorWorkspaceId, ceiling: body.ceilingMicros,
          estimate: await basisHash(body.estimate) };
        if (!current(turn)) return false;
        if (!(await exchange(address, undefined, record))) {
          const other = await read(address);
          if (current(turn)) { setPending(other); setError("Another view saved a proposal check. Check that proposal before sending."); }
          return false;
        }
        if (!current(turn)) return false;
        setPending(record);
      }
      if (!record || !current(turn)) return false;
      const id = record.id;
      const result = body ? await proposeJointRun(account, org, body) : await withFreshPortalReads(() => jointRunReceipt(account, org, id));
      if (!current(turn)) return false;
      if (result.id !== record.id || result.workOrder?.id !== record.order || result.requestingWorkspace?.id !== record.from ||
          result.producingWorkspace?.id !== record.to || result.sponsorWorkspace?.id !== record.sponsor ||
          result.ceilingMicros !== record.ceiling || result.roles?.requester !== true ||
          result.events?.[0]?.kind !== "proposed" || result.events[0].by !== person ||
          !result.estimate?.basis || await basisHash(result.estimate.basis) !== record.estimate) throw new Error("Different saved proposal.");
      if (!current(turn)) return false;
      const matched = await exchange(address, record, undefined);
      if (!current(turn)) return false;
      if (!matched) {
        const newer = await read(address);
        if (current(turn)) { setPending(newer); setError("Another view changed the saved check. Review the current proposal."); }
        return false;
      }
      setPending(undefined); setReceipt(result);
      return true;
    } catch {
      if (current(turn)) setError("Mini couldn’t verify this proposal. Check the saved receipt before sending again.");
      return false;
    } finally {
      writing.current = false;
      if (current(turn)) setBusy(false);
    }
  };
  return { ready, pending, receipt, busy, error, canRetryLoad: failedRead !== undefined,
    retryLoad: () => { if (failedRead !== undefined && current(failedRead)) void load(); }, send: (body: Body) => perform(body), check: () => perform() };
}
