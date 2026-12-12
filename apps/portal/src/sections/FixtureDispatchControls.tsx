import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { fmtTime } from "../util";
import { fixtureDispatchControls, getAccount, validFixtureResult, validSharedFixtureResult, type FixtureControlAction, type FixtureControlReceipt,
  type FixtureControlReview, type WorkOrderFixtureDispatch } from "../portal";

type Pending = { action: FixtureControlAction; requestId: string; dispatchId: string; reviewBinding: string; revision?: number; goalReviewId?: string };
const digest = /^[a-f0-9]{64}$/;
const exactId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const positiveInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const validApproval = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const labels = {
  hold: ["Review test job hold", "Confirm test job hold", "Portal recorded the hold."],
  release: ["Review test job release", "Confirm test job release", "Portal recorded the release."],
  "re-review": ["Review stale test job", "Confirm fresh test job review", "Portal recorded the fresh review. The test job remains held."],
  "share-result": ["Review test result to share", "Share checked test result", "Portal recorded the test result share."],
};
function staleGoal(error: unknown): boolean {
  const e = toPortalError(error);
  return e.code === "conflict" && (e.detail as { reason?: string } | null)?.reason === "fixture_goal_review_not_current";
}
function dispatchProblem(error: unknown): string {
  return staleGoal(error)
    ? "The acknowledged goal review no longer applies. Open Goal reviews to review the current proposal. This test job stays blocked."
    : toPortalError(error).message;
}
const scope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);

export function FixtureDispatchControls({ account, viewer, order, dispatchId, state, requesting, canShareResult, onRecorded }: {
  account: string; viewer: string; order: string; dispatchId: string;
  requesting: { id: string; name: string }; canShareResult: boolean;
  state: WorkOrderFixtureDispatch["state"]; onRecorded: (message: string) => void;
}) {
  const startedIn = useRef(scope()).current;
  const workspace = useRef(mini.context?.workspace).current;
  const active = useRef(false);
  const busyRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const [staged, paintStaged] = useState<FixtureControlReview>();
  const currentReview = useRef<FixtureControlReview>();
  const setStaged = (review?: FixtureControlReview) => { currentReview.current = review; paintStaged(review); };
  const [offerGoalChoice, setOfferGoalChoice] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [message, setMessage] = useState("");
  const current = () => active.current && getAccount() === account && scope() === startedIn;
  const available: FixtureControlAction[] = state === "held" ? ["release"]
    : state === "held_needs_review" ? ["re-review"] : state === "needs_review" ? ["re-review", "hold"]
    : state === "queued" ? ["hold"] : state === "finished" && canShareResult ? ["share-result"] : [];
  const key = async () => {
    const bytes = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(JSON.stringify([account, viewer, order, dispatchId, startedIn])));
    return `fixture-control:v1:${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")}`;
  };
  const exchange = async (expected: Pending | undefined, next: Pending | undefined) => {
    if (!workspace) throw new Error("Open a Mini workspace to save a private receipt check.");
    const ok = await mini.kv.compareExchange?.(await key(), expected, next, workspace);
    if (typeof ok !== "boolean") throw new Error("Update Mini to save a private receipt check.");
    return ok;
  };
  const read = async () => {
    if (!workspace) throw new Error("Open a Mini workspace to save a private receipt check.");
    const raw = await mini.kv.get<Pending>(await key(), workspace);
    if (raw == null) return undefined;
    if (!["hold", "release", "re-review", "share-result"].includes(raw.action) || raw.dispatchId !== dispatchId ||
        !digest.test(raw.reviewBinding) || !exactId(raw.requestId) ||
        (raw.goalReviewId !== undefined && (raw.action !== "re-review" || !exactId(raw.goalReviewId))) ||
        (raw.action === "re-review" ? !positiveInt(raw.revision) || Object.keys(raw).length !== (raw.goalReviewId === undefined ? 5 : 6)
          : raw.action === "share-result" ? !validApproval(raw.revision) || Object.keys(raw).length !== 5
          : raw.revision !== undefined || Object.keys(raw).length !== 4)) throw new Error("This device could not read the saved test dispatch check.");
    return raw;
  };
  useEffect(() => {
    active.current = true;
    void read().then(record => { if (current()) { setPending(record); setReady(true); } },
      e => { if (current()) setMessage(toPortalError(e).message); });
    return () => { active.current = false; };
  }, []);
  const run = async (work: () => Promise<void>) => {
    if (!current() || busyRef.current) return;
    busyRef.current = true; setBusy(true); setMessage("");
    try { await work(); }
    catch (e) { if (current()) setMessage(dispatchProblem(e)); }
    finally { busyRef.current = false; if (current()) setBusy(false); }
  };
  const stage = (review: FixtureControlReview | undefined, action: FixtureControlAction, replacingGoal = false) => {
    if (review?.action !== action || review.workOrderId !== order || review.dispatchId !== dispatchId ||
        review.runningWorkAffected !== false || !digest.test(review.reviewBinding) ||
        (action === "re-review" && (!positiveInt(review.revision) || review.onConfirm !== "held" ||
          review.fixture?.id !== "three-counts-v1" || review.fixture.kind !== "data.summarize" ||
          typeof review.pool?.name !== "string" || !positiveInt(review.poolPolicy?.maxConcurrent) ||
          !positiveInt(review.poolPolicy?.maxQueued) || !positiveInt(review.poolPolicy?.leaseMs))) ||
        (replacingGoal ? review.previewOnly !== true || review.confirmAvailable !== true || review.grantsAccess !== false ||
          !positiveInt(review.replacesGoalRevision) || !exactId(review.goalReview?.reviewId) ||
          !positiveInt(review.goalReview?.proposalRevision) || review.goalReview.proposalRevision <= review.replacesGoalRevision ||
          review.goalReview.goalApplied !== false : review.replacesGoalRevision !== undefined) ||
        (action === "share-result" && (review.requestingWorkspaceId !== requesting.id || review.published !== false ||
          review.grantsAccess !== false || !validApproval(review.approvalRevision) || !validFixtureResult(review.result)))) {
      throw new Error("Portal returned a different test dispatch review.");
    }
    setStaged(review);
  };
  const preview = (action: FixtureControlAction) => run(async () => {
    setStaged(undefined);
    setOfferGoalChoice(false);
    try {
      const review = await fixtureDispatchControls.preview(account, order, action);
      if (current()) stage(review, action);
    } catch (e) {
      if (current() && action === "re-review" && staleGoal(e)) setOfferGoalChoice(true);
      throw e;
    }
  });
  const chooseGoal = () => run(async () => {
    setStaged(undefined);
    try {
      const response = await fixtureDispatchControls.replacementGoalChoice(account, order);
      if (!current()) return;
      if (response?.preview === null) {
        setMessage("No current acknowledged replacement was found. Open Goal reviews to review the current proposal. This test job stays blocked.");
        return;
      }
      stage(response?.preview, "re-review", true);
    } catch (e) {
      const problem = toPortalError(e);
      if (problem.status === 404 && problem.message === "No such endpoint.") {
        throw new Error("This Portal does not support replacement goal reviews. This test job stays blocked.");
      }
      throw e;
    }
  });
  const capture = async (record: Pending, got: FixtureControlReceipt) => {
    if (got?.workOrderId !== order || got.dispatchId !== record.dispatchId || got.action !== record.action ||
        got.reviewBinding !== record.reviewBinding || got.requestId !== record.requestId ||
        got.runningWorkAffected !== false || got.replacementGoalReviewId !== record.goalReviewId ||
        (record.action === "share-result" ? got.transitionedTo !== "shared" || got.approvalRevision !== record.revision ||
          !validSharedFixtureResult(got.result, record.dispatchId)
          : !Number.isSafeInteger(got.recordedAt) || got.transitionedTo !== (record.action === "release" ? "queued" : "held") ||
            (record.action === "re-review" && got.revision !== record.revision))) {
      throw new Error("Portal did not confirm this exact action. Check the original receipt.");
    }
    const cleared = await exchange(record, undefined);
    if (!current()) return;
    if (!cleared) {
      const newer = await read();
      if (current()) setPending(newer);
    }
    if (current()) onRecorded(record.goalReviewId
      ? "Portal recorded the replacement goal review. The test job remains held." : labels[record.action][2]);
  };
  const confirm = (review: FixtureControlReview) => {
    if (!ready || pending || currentReview.current !== review || !available.includes(review.action)) return;
    return run(async () => {
      setStaged(undefined);
      const goalReviewId = review.replacesGoalRevision === undefined ? undefined : review.goalReview?.reviewId;
      const body = { dispatchId, reviewBinding: review.reviewBinding, requestId: crypto.randomUUID(),
        ...(goalReviewId === undefined ? {} : { goalReviewId }) };
      const record: Pending = { ...body, action: review.action,
        ...(review.action === "re-review" ? { revision: review.revision }
          : review.action === "share-result" ? { revision: review.approvalRevision } : {}) };
      let reserved: boolean;
      try { reserved = await exchange(undefined, record); }
      catch {
        throw new Error("Mini could not save the confirmation check on this device. Nothing was sent.");
      }
      if (!reserved) {
        const latest = await read();
        if (current()) setPending(latest);
        throw new Error("Another view is checking a test dispatch action for this order.");
      }
      if (!current()) { await exchange(record, undefined); return; }
      setPending(record);
      try { await capture(record, await fixtureDispatchControls.confirm(account, order, record.action, body)); }
      catch (e) {
        if (current()) setMessage(`${dispatchProblem(e)} Check Portal for this action. Mini will not send it again automatically.`);
      }
    });
  };
  const check = (record: Pending) => run(async () => {
    setNotFound(false);
    try { await capture(record, await fixtureDispatchControls.receipt(account, order, record.action, record.requestId)); }
    catch (e) {
      if (!current()) return;
      const error = toPortalError(e);
      const missing = record.action === "re-review"
        ? "No matching fixture re-review has been confirmed."
        : record.action === "share-result" ? "No matching fixture result share has been confirmed."
          : "No matching fixture control has been confirmed.";
      if (error.status === 404 && error.message === missing) {
        setNotFound(true);
        setMessage("Portal has not confirmed this action. Nothing was resent.");
      } else throw e;
    }
  });
  const dismiss = (record: Pending) => run(async () => {
    if (!(await exchange(record, undefined))) throw new Error("The saved check changed. Reopen this work order.");
    if (current()) onRecorded("The local check was dismissed. Nothing was resent.");
  });

  if (!available.length && !pending && !message) return null;
  return <>
    {message && <p role="status">{message}</p>}
    {pending ? <>
      <p>A test dispatch action is waiting for confirmation. Checking will not send it again.</p>
      <Button size="sm" disabled={busy} onClick={() => void check(pending)}>Check Portal for this action</Button>{" "}
      {notFound && <Button size="sm" disabled={busy} onClick={() => void dismiss(pending)}>Dismiss local dispatch check</Button>}
    </> : staged && available.includes(staged.action) ? <>
      <p>{staged.action === "hold" ? "Hold this test job before a runner starts it? This does not interrupt running work."
        : staged.action === "release" ? "Return this exact test job to the queue? This does not start it directly."
        : staged.action === "re-review" ? "Approve a fresh review of the same test job? It stays held until you separately release it."
        : `Share the checked sum (${staged.result!.sum}) and test completion time with ${requesting.name}? Private runner details are not included.`}</p>
      {staged.action === "share-result" && <p>Test completed {fmtTime(staged.result!.observedAt)}.</p>}
      {staged.replacesGoalRevision !== undefined && <p>
        Goal revision {staged.goalReview?.proposalRevision} replaces revision {staged.replacesGoalRevision} for this job review only.
      </p>}
      {staged.action === "re-review" && <p>
        {staged.pool!.name} · {staged.poolPolicy!.maxQueued} queued · {staged.poolPolicy!.maxConcurrent} concurrent ·
        {" "}{staged.poolPolicy!.leaseMs / 1000}s lease. Test: summarize three counts.
      </p>}
      <Button size="sm" disabled={busy} onClick={() => setStaged(undefined)}>Cancel review</Button>{" "}
      <Button size="sm" kind="primary" disabled={busy} onClick={() => void confirm(staged)}>
        {staged.replacesGoalRevision !== undefined ? "Confirm replacement goal review" : labels[staged.action][1]}
      </Button>
    </> : ready && <>
      {available.map(action => <Button key={action} size="sm" disabled={busy} onClick={() => void preview(action)}>
        {labels[action][0]}
      </Button>)}
      {offerGoalChoice && available.includes("re-review") && <Button size="sm" disabled={busy} onClick={() => void chooseGoal()}>
        Find acknowledged replacement
      </Button>}
    </>}
  </>;
}
