import { useEffect, useRef, useState } from "preact/hooks";
import { mini, toPortalError } from "./host";
import { decideJointRun, getAccount, jointRunReceipt, reconcileReviewedJointRun } from "./portal";
import type { JointRun } from "./jointRun";

type Review = { order: string; from: string; to: string; sponsor: string; ceiling: number; settlement?: string };
type Decision = "approval" | "settlement";
const reviewKey = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function review(r: JointRun, decision: Decision): Review | undefined {
  const allowed = r.roles?.sponsor || (decision === "settlement" && r.roles?.requester);
  if (!allowed || !r.sponsorWorkspace || r.ceilingMicros == null) return undefined;
  return { order: r.workOrder.id, from: r.requestingWorkspace.id, to: r.producingWorkspace.id,
    sponsor: r.sponsorWorkspace.id, ceiling: r.ceilingMicros };
}

function isReview(r: Review | undefined): r is Review {
  return !!r && [r.order, r.from, r.to, r.sponsor].every(s => typeof s === "string" && !!s) &&
    Number.isSafeInteger(r.ceiling) && r.ceiling > 0;
}

export const useJointApproval = (account: string, person: string, org: string, id: string, authorized: boolean) =>
  useJointDecision(account, person, org, id, authorized, "approval");
export const useJointSettlement = (account: string, person: string, org: string, id: string, authorized: boolean) =>
  useJointDecision(account, person, org, id, authorized, "settlement");

function useJointDecision(account: string, person: string, org: string, id: string, authorized: boolean, decision: Decision) {
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const generation = useRef(0);
  const working = useRef(false);
  const [ready, setReady] = useState(false);
  const [failedRead, setFailedRead] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Review>();
  const [receipt, setReceipt] = useState<{ reviewed: Review; result: JointRun }>();
  const [refused, setRefused] = useState<string>();
  const [error, setError] = useState("");
  const active = () => authorized && !!hostWorkspace && !!person && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const current = (turn: number) => active() && generation.current === turn;
  const key = async () => {
    const scope = new TextEncoder().encode(JSON.stringify([account, person, org, hostWorkspace, id]));
    const bytes = await crypto.subtle.digest("SHA-256", scope);
    return `joint-${decision}:${Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("")}`;
  };
  const read = async (key: string) => {
    const value = await mini.kv.get<Review>(key, hostWorkspace);
    if (value != null && (!isReview(value) || (decision === "settlement" ? !reviewKey(value.settlement) : value.settlement !== undefined))) throw new Error("Invalid decision check.");
    return value ?? undefined;
  };
  const exchange = async (key: string, before: Review | undefined, after: Review | undefined) => {
    const swapped = await mini.kv.compareExchange?.(key, before, after, hostWorkspace);
    if (typeof swapped !== "boolean") throw new Error("This Mini cannot save a decision check.");
    return swapped;
  };
  const load = async () => {
    const turn = ++generation.current;
    setReady(false); setFailedRead(undefined); setBusy(false); setPending(undefined); setReceipt(undefined); setRefused(undefined); setError("");
    if (!active()) return;
    try {
      const saved = await read(await key());
      if (current(turn)) { setPending(saved); setReady(true); }
    } catch {
      if (current(turn)) { setFailedRead(turn); setError(`Mini couldn’t read the saved ${decision} check.`); }
    }
  };
  useEffect(() => {
    void load();
    const stop = mini.on?.("context", () => { void load(); });
    return () => { generation.current++; stop?.(); };
  }, [authorized]);

  const perform = async (r?: JointRun) => {
    if (!active() || !ready || working.current || (r ? !!pending : !pending)) return false;
    working.current = true;
    const turn = generation.current;
    setBusy(true); setError(""); setReceipt(undefined);
    try {
      const address = await key();
      if (!current(turn)) return false;
      let saved = pending;
      if (r) {
        saved = review(r, decision);
        if (!isReview(saved) || r.id !== id) return false;
        if (decision === "approval") {
          if (r.state !== "proposed" || r.capacity?.fits === false) return false;
        } else {
          if (!reviewKey(r.settlementReview) || refused === r.settlementReview ||
              !r.statement?.complete || r.statement.closed || r.statement.reservedMicros !== saved.ceiling) return false;
          saved = { ...saved, settlement: r.settlementReview };
        }
        if (!(await exchange(address, undefined, saved))) {
          const existing = await read(address);
          if (current(turn)) { setPending(existing); setError(`Another view saved a ${decision} check. Check the receipt first.`); }
          return false;
        }
        if (!current(turn)) return false;
        setPending(saved);
      }
      if (!saved || !current(turn)) return false;
      let result: JointRun;
      try {
        result = !r ? await jointRunReceipt(account, org, id) : saved.settlement
          ? await reconcileReviewedJointRun(account, org, id, saved.settlement)
          : await decideJointRun(account, org, id, "approve");
      } catch (error) {
        const e = toPortalError(error);
        const detail = e.detail as { reason?: string; review?: string; portalStatus?: number } | undefined;
        // Only the reviewed POST's own definitive refusal can clear this check, never a missing lookup.
        if (!r || !saved.settlement || (detail?.portalStatus ?? e.status) !== 409 || e.code !== "conflict" ||
            detail?.reason !== "settlement_review_changed" || detail.review !== saved.settlement || !current(turn)) throw error;
        if (!(await exchange(address, saved, undefined))) throw error;
        if (!current(turn)) return false;
        setPending(undefined); setRefused(saved.settlement);
        setError("The settlement changed. Review the refreshed amounts before reconciling.");
        return true;
      }
      if (!current(turn)) return false;
      const actual = review(result, decision);
      if (result.id !== id || !actual || actual.order !== saved.order || actual.from !== saved.from ||
          actual.to !== saved.to || actual.sponsor !== saved.sponsor || actual.ceiling !== saved.ceiling ||
          result.statement?.reservedMicros !== saved.ceiling) throw new Error("Different recorded run.");
      if (saved.settlement) {
        if (result.state !== "reconciled" || !result.statement.closed || !result.statement.complete ||
            result.settlementReceipt?.review !== saved.settlement || !result.settlementReceipt.by) {
          throw new Error("No matching settlement receipt.");
        }
      } else if (!result.events?.some(ev => ev.kind === "approved" && ev.by === person)) {
        throw new Error("No matching approval receipt.");
      }
      if (!(await exchange(address, saved, undefined))) {
        const existing = await read(address);
        if (current(turn)) setPending(existing);
      } else if (current(turn)) {
        setPending(undefined); setReceipt({ reviewed: saved, result });
      }
      return current(turn);
    } catch {
      if (current(turn)) setError(decision === "approval"
        ? "Mini couldn’t verify your approval. Checking the receipt won’t approve or reserve again."
        : "Mini couldn’t verify settlement. Checking the receipt won’t reconcile again.");
      return false;
    } finally {
      working.current = false;
      if (current(turn)) setBusy(false);
    }
  };
  return { ready, busy, pending, receipt, error, refused, canRetryLoad: failedRead !== undefined,
    retryLoad: () => { if (failedRead !== undefined && current(failedRead)) void load(); }, submit: (r: JointRun) => perform(r), check: () => perform() };
}
