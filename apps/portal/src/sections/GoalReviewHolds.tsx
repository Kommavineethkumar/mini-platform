import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { getAccount } from "../portal";

type Hold = { holdId: string; workOrderId: string; releasedAt: number | null; scope: "new_acceptance_only"; runningWorkStopped: false };
export type GoalAcceptanceControl = { workOrderId: string; canReviewHold: boolean; activeHold: Hold | null };
type HoldReview = { workOrderId: string; proposalRevision: number; holdBinding: string; scope: "new_acceptance_only"; runningWorkStopped: false };

export function GoalReviewHolds({ account, workspace, share, revision, row, refresh }: {
  account: string; workspace: string; share: string; revision: number; row: GoalAcceptanceControl; refresh: () => Promise<void>;
}) {
  const [review, paintReview] = useState<HoldReview>();
  const [release, paintRelease] = useState<Hold>();
  const confirmation = useRef<HoldReview | Hold>();
  const setReview = (next?: HoldReview) => { confirmation.current = next; paintReview(next); };
  const setRelease = (next?: Hold) => { confirmation.current = next; paintRelease(next); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const needsRefresh = useRef(false);
  const active = useRef(false);
  const lock = useRef(false);
  const host = useRef(mini.context?.workspace).current;
  const current = () => active.current && getAccount() === account && mini.context?.workspace === host;
  const order = row.workOrderId;
  const path = `/workspaces/${encodeURIComponent(workspace)}/goal-reviews/${encodeURIComponent(share)}/acceptance-holds/${encodeURIComponent(order)}`;
  const releasePath = (id: string) => `/work-orders/${encodeURIComponent(order)}/goal-acceptance-holds/${encodeURIComponent(id)}`;
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; confirmation.current = undefined; };
  }, []);
  const perform = async (work: () => Promise<void>) => {
    if (lock.current || needsRefresh.current || !current()) return;
    lock.current = true; setBusy(true); setError(undefined); setStatus(undefined);
    try { await work(); }
    catch (err) { if (current()) setError(toPortalError(err).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const report = async (message: string) => {
    setStatus(message);
    try { await refresh(); }
    catch (err) {
      if (!current()) return;
      needsRefresh.current = true;
      throw new Error(`Use Refresh reviews before making another hold change. ${toPortalError(err).message}`);
    }
  };
  const verified = (h: Hold | undefined) => h?.workOrderId === order && !!h.holdId && h.scope === "new_acceptance_only" && h.runningWorkStopped === false;
  const place = (expected: HoldReview) => perform(async () => {
    if (confirmation.current !== expected || !row.canReviewHold || row.activeHold) return;
    setReview(undefined);
    let found: Hold;
    try {
      found = await mini.portal.request<Hold>(account, "POST", path, { holdBinding: expected.holdBinding });
    } catch (err) {
      if (!current()) return;
      found = await mini.portal.request<Hold>(account, "GET", `${path}/receipts/${expected.holdBinding}`).catch(() => { throw err; });
    }
    if (!current()) return;
    if (!verified(found)) throw new Error("Portal did not confirm the exact acceptance hold.");
    await report(found.releasedAt === null ? "Acceptance held." : "This hold was already released.");
  });
  const lift = (expected: Hold) => perform(async () => {
    if (confirmation.current !== expected || row.activeHold?.holdId !== expected.holdId) return;
    setRelease(undefined);
    let found: Hold;
    try {
      found = await mini.portal.request<Hold>(account, "DELETE", releasePath(expected.holdId));
    } catch (err) {
      if (!current()) return;
      found = await mini.portal.request<Hold>(account, "GET", releasePath(expected.holdId)).catch(() => { throw err; });
    }
    if (!current()) return;
    if (!verified(found) || found.holdId !== expected.holdId || typeof found.releasedAt !== "number") {
      throw new Error("Portal did not confirm release of this exact hold.");
    }
    await report("Acceptance hold released. The request was not accepted automatically.");
  });
  return <div>
    <ErrorNote error={error} />
    {status && <p role="status">{status}</p>}
    {!needsRefresh.current && row.activeHold && <p>Acceptance held for goal review. Running work is not affected.</p>}
    {needsRefresh.current ? null : release ? <>
      <p>Release only this hold. This does not accept the request or start work.</p>
      <Button size="sm" disabled={busy} onClick={() => { if (!lock.current && confirmation.current === release) setRelease(undefined); }}>Cancel release</Button>
      <Button size="sm" disabled={busy} onClick={() => void lift(release)}>Confirm hold release</Button>
    </> : review ? <>
      <p>Hold new acceptance for work order {order.slice(-8)} only. Running work is not affected.</p>
      <Button size="sm" disabled={busy} onClick={() => { if (!lock.current && confirmation.current === review) setReview(undefined); }}>Cancel hold</Button>
      <Button size="sm" disabled={busy} onClick={() => void place(review)}>Confirm acceptance hold</Button>
    </> : row.activeHold ? <Button size="sm" disabled={busy} onClick={() => { if (row.activeHold && !lock.current) setRelease({ ...row.activeHold }); }}>Review hold release</Button>
      : row.canReviewHold && <Button size="sm" disabled={busy} onClick={() => void perform(async () => {
        const exact = await mini.portal.request<HoldReview>(account, "GET", path);
        if (!current()) return;
        if (exact?.workOrderId !== order || exact.proposalRevision !== revision || !/^[a-f0-9]{64}$/.test(exact.holdBinding) ||
            exact.scope !== "new_acceptance_only" || exact.runningWorkStopped !== false) {
          throw new Error("Portal did not return a hold preview for this exact request. Refresh the review.");
        }
        setReview(exact);
      })}>Review acceptance hold</Button>}
  </div>;
}
