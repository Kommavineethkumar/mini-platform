import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { mini, toPortalError } from "../host";
import { getAccount } from "../portal";

import { GoalReviewHolds, type GoalAcceptanceControl } from "./GoalReviewHolds";

type Choice = "acknowledged" | "changes_requested";
type Decision = { choice: Choice; reason: string | null; changesApplied: false };
type Summary = {
  shareId: string; proposalRevision: number; portfolioName: string; requesterName: string; currentProposal: boolean; decision: Choice | null;
};
type Details = {
  shareId: string; currentProposal: boolean; decision: Decision | null; decisionBinding: string | null;
  acceptanceControls?: GoalAcceptanceControl[];
  proposal: {
    portfolio: { name: string }; requester: { name: string }; recipient: { id: string; name: string }; proposalRevision: number;
    proposedGoal: string; impact: { workOrderId: string; status: string; disposition: string }[]; changesApplied: false;
  };
};
type Page = { workspaceId: string; reviews: Summary[]; next: string | null };
const disposition: Record<string, string> = {
  review_before_dispatch: "Review before dispatch", fresh_team_confirmation: "Needs fresh confirmation",
  historical_evidence_only: "Historical evidence only", closed_no_carry_forward: "Closed; nothing carries forward",
};
const words: Record<Choice, string> = { acknowledged: "Acknowledged", changes_requested: "Changes requested" };

export function GoalReviews({ account, workspace, workspaceName, onClose }: {
  account: string; workspace: string; workspaceName: string; onClose: () => void;
}) {
  const [page, setPage] = useState<Page>();
  const [open, setOpen] = useState<{ entry: Summary; detail: Details }>();
  const list = useRef<HTMLUListElement>(null);
  const returnFocus = useRef<Summary>();
  const [review, paintReview] = useState<{ choice: Choice; binding: string }>();
  const activeReview = useRef<typeof review>();
  const composingReason = useRef(false);
  const setReview = (choice?: Choice, binding?: string | null) => {
    const next = choice && binding ? { choice, binding } : undefined;
    composingReason.current = false;
    activeReview.current = next;
    paintReview(next);
  };
  const [reason, paintReason] = useState("");
  const [dismissBlocked, setDismissBlocked] = useState(false);
  const [backPrompt, paintBackPrompt] = useState<{ review: NonNullable<typeof open>; restoreFocus: boolean }>();
  const activeBackPrompt = useRef<typeof backPrompt>();
  const setBackPrompt = (next?: typeof backPrompt) => { activeBackPrompt.current = next; paintBackPrompt(next); };
  const currentReason = useRef("");
  const setReason = (text: string) => {
    currentReason.current = text;
    paintReason(text);
    if (!text.trim()) setDismissBlocked(false);
  };
  const [recheck, paintRecheck] = useState<"current" | "blocked" | "refused">("current");
  const recheckRequired = useRef(false);
  const setRecheck = (status: typeof recheck) => { recheckRequired.current = status !== "current"; paintRecheck(status); };
  const [responseCheck, paintResponseCheck] = useState<Summary>();
  const pendingResponse = useRef<Summary>();
  const setResponseCheck = (entry?: Summary) => { pendingResponse.current = entry; paintResponseCheck(entry); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [retryCursor, setRetryCursor] = useState<string>();
  const [refreshFailed, setRefreshFailed] = useState(false);
  const active = useRef(false);
  const lock = useRef(false);
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const current = () => active.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  useLayoutEffect(() => {
    const target = returnFocus.current;
    if (open || !target) return;
    returnFocus.current = undefined;
    if (!current()) return;
    const rows = page?.reviews ?? [];
    const matches = rows.flatMap((row, index) => row.shareId === target.shareId && row.proposalRevision === target.proposalRevision ? [index] : []);
    const button = matches.length === 1 ? list.current?.children.item(matches[0])?.querySelector<HTMLButtonElement>("button") : undefined;
    (button ?? list.current)?.focus();
  }, [open, page]);
  const path = `/workspaces/${encodeURIComponent(workspace)}/goal-reviews`;
  const perform = async (work: () => Promise<void>, response?: Summary) => {
    if (lock.current || !current() || pendingResponse.current !== response) return;
    lock.current = true; setBusy(true); setError(undefined);
    try { await work(); }
    catch (err) { if (current()) setError(toPortalError(err).message); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const load = (after?: string) => perform(async () => {
    setOpen(undefined); setReview(undefined); setReason(""); setRecheck("current"); setRetryCursor(undefined);
    try {
      const found = await mini.portal.request<Page>(account, "GET", path + (after ? `?after=${encodeURIComponent(after)}` : ""));
      if (!current()) return;
      if (found?.workspaceId !== workspace || !Array.isArray(found.reviews)) throw new Error("Portal did not return this workspace’s goal reviews.");
      setPage(found);
      setRefreshFailed(false);
    } catch (err) {
      if (current()) {
        if (after) setRetryCursor(after);
        else setRefreshFailed(true);
      }
      throw err;
    }
  });
  useEffect(() => {
    active.current = true; void load();
    return () => { active.current = false; };
  }, []);

  const get = async (entry: Summary, fresh = false) => {
    const target = `${path}/${encodeURIComponent(entry.shareId)}`;
    const found = fresh
      ? await mini.request<Details>("GET", `/api/v1/portal/${encodeURIComponent(account)}${target}`, undefined, { cache: "no-store" })
      : await mini.portal.request<Details>(account, "GET", target);
    if (found?.shareId !== entry.shareId || found.proposal?.proposalRevision !== entry.proposalRevision ||
        found.proposal?.recipient?.id !== workspace || found.proposal.changesApplied !== false ||
        (fresh && found.decisionBinding !== null && (typeof found.decisionBinding !== "string" || !/^[0-9a-f]{64}$/i.test(found.decisionBinding)))) {
      throw new Error("Portal did not return the exact goal review for this workspace.");
    }
    return found;
  };
  const preview = (entry: Summary) => perform(async () => {
    setOpen(undefined); setReview(undefined); setReason(""); setRecheck("current");
    const detail = await get(entry);
    if (current()) setOpen({ entry, detail });
  });
  const recheckOpen = (reviewed: NonNullable<typeof open>) => {
    if (composingReason.current) return;
    return perform(async () => {
      const { entry } = reviewed;
      if (recheck !== "refused") setRecheck("blocked");
      try {
        const detail = await get(entry, true);
        if (!current()) return;
        const bindingChanged = detail.decisionBinding !== reviewed.detail.decisionBinding;
        if (!detail.currentProposal || detail.decision || bindingChanged) setReview();
        if (bindingChanged && detail.currentProposal && !detail.decision && detail.decisionBinding) {
          setError("The review changed. Review it again before responding.");
        }
        setOpen({ entry, detail });
        setRecheck("current");
      } catch (err) {
        if (current() && [401, 403, 404].includes(toPortalError(err).status)) {
          setReview();
          setRecheck("refused");
        }
        throw err;
      }
    });
  };
  const showDecision = (entry: Summary, detail: Details) => {
    setOpen({ entry, detail });
    setPage(prior => prior && { ...prior, reviews: prior.reviews.map(r => r.shareId === entry.shareId
      ? { ...r, currentProposal: detail.currentProposal, decision: detail.decision?.choice ?? null } : r) });
  };
  const unavailable = (err: unknown) => {
    const { status, code } = toPortalError(err);
    return [401, 403, 404].includes(status) || ["unauthenticated", "forbidden", "not_found"].includes(code);
  };
  const checkResponse = (entry: Summary) => perform(async () => {
    try {
      const detail = await get(entry, true);
      if (!current() || pendingResponse.current !== entry) return;
      if (!detail.decision) return;
      if (!Object.hasOwn(words, detail.decision.choice) || detail.decision.changesApplied !== false ||
          (detail.decision.reason !== null && typeof detail.decision.reason !== "string")) {
        throw new Error("Portal did not return a valid team response for this review.");
      }
      showDecision(entry, detail);
      setReason("");
      setRecheck("current");
      setResponseCheck();
    } catch (err) {
      if (current() && pendingResponse.current === entry && unavailable(err)) setRecheck("refused");
      throw err;
    }
  }, entry);

  const confirm = (entry: Summary, detail: Details, reviewed: NonNullable<typeof review>) => composingReason.current ? undefined : perform(async () => {
    if (pendingResponse.current || recheckRequired.current || activeReview.current !== reviewed || !detail.currentProposal || reviewed.binding !== detail.decisionBinding) return;
    const { choice } = reviewed;
    const comment = choice === "changes_requested" ? currentReason.current.trim() : null;
    if (choice === "changes_requested" && !comment) return;
    setReview(undefined);
    let sentError: unknown;
    try {
      await mini.portal.request(account, "POST", `${path}/${encodeURIComponent(entry.shareId)}/decision`,
        { decisionBinding: detail.decisionBinding, choice, ...(comment ? { reason: comment } : {}) });
    } catch (err) { sentError = err; }
    if (!current()) return;
    let fresh: Details;
    try { fresh = await get(entry); }
    catch (err) {
      if (current()) {
        setResponseCheck(entry);
        setRecheck(unavailable(err) ? "refused" : "blocked");
      }
      throw err;
    }
    if (!current()) return;
    const status = sentError === undefined ? 0 : toPortalError(sentError).status;
    // A readable review with no decision is not evidence that a submitted response did not arrive.
    if (fresh.decision === null && (!status || status === 408 || status >= 500)) {
      setResponseCheck(entry);
      setRecheck("blocked");
      return;
    }
    showDecision(entry, fresh);
    if (fresh.decision?.choice !== choice || (fresh.decision?.reason ?? null) !== comment || fresh.decision.changesApplied !== false) {
      throw sentError ?? new Error("Portal did not confirm the exact decision. Refresh the review before deciding again.");
    }
    setReason("");
  });

  const close = () => { setReview(); setResponseCheck(); onClose(); };
  const hasDraft = () => current() && !!open && !responseCheck && recheck !== "refused" &&
    (composingReason.current || !!currentReason.current.trim());
  const backToList = (opened: NonNullable<typeof open>, restoreFocus: boolean) => {
    if (!current() || lock.current || pendingResponse.current) return;
    if (restoreFocus) returnFocus.current = opened.entry;
    setBackPrompt();
    setOpen(undefined);
    setReview(undefined);
    setReason("");
  };
  const dismiss = () => {
    if (hasDraft()) { setDismissBlocked(true); return; }
    close();
  };
  const dismissNow = useRef(dismiss);
  dismissNow.current = dismiss;
  return <Dialog title="Goal reviews" sub={`Goal proposals shared explicitly with ${workspaceName}.`} width={720} onClose={() => dismissNow.current()}
    footer={<><Button onClick={close}>Close</Button>
      {responseCheck
        ? <Button key="response-check" disabled={busy} onClick={() => void checkResponse(responseCheck)}>Check team response</Button>
        : <Button key="review-refresh" disabled={busy} onClick={() => void (open ? recheckOpen(open) : load())}>{open ? "Recheck this review" : "Refresh reviews"}</Button>}
    </>}>
    <p>A team response does not apply the proposed goal, pause orders, or start any work.</p>
    {dismissBlocked && hasDraft() && <p role="status">Your unsent feedback is still here. Keep reviewing or use Close to leave.</p>}
    <ErrorNote error={error} />
    {busy && <p role="status">Checking Portal…</p>}
    {page && !open && <>
      {refreshFailed && page.reviews.length > 0 && <p role="status">Showing the last loaded reviews.</p>}
      {!busy && !refreshFailed && page.reviews.length === 0 && <p>No goal reviews are shared with this workspace.</p>}
      <ul ref={list} tabIndex={-1} class="portal-list gap" aria-label="Received goal reviews">{page.reviews.map(entry => <li key={entry.shareId}>
        <Button disabled={busy} onClick={() => void preview(entry)}>Review {entry.portfolioName} · revision {entry.proposalRevision} · {entry.requesterName}</Button>
        <span>{entry.decision ? words[entry.decision] : entry.currentProposal ? " Awaiting review" : " Older proposal"}</span>
      </li>)}</ul>
      {page.next && <Button disabled={busy} onClick={() => void load(page.next ?? undefined)}>{page.next === retryCursor ? "Retry more reviews" : "More reviews"}</Button>}
    </>}
    {responseCheck && <p role="status">{recheck === "refused"
      ? "This goal review is not available. The team response remains unconfirmed."
      : "Portal has not confirmed the team response. Checking does not send it again."}</p>}
    {!responseCheck && open && recheck === "refused" && <>
      <p role="status">This goal review is not available. No team response was sent by this check.</p>
      <Button size="sm" disabled={busy} onClick={event => backToList(open,
        event.detail === 0 && document.activeElement === event.currentTarget)}>Back to reviews</Button>
    </>}
    {!responseCheck && open && recheck !== "refused" && <section aria-label="Exact team goal review">
      <Button size="sm" disabled={busy} onClick={event => {
        if (!current() || lock.current || pendingResponse.current) return;
        const restoreFocus = event.detail === 0 && document.activeElement === event.currentTarget;
        if (hasDraft()) { setBackPrompt({ review: open, restoreFocus }); return; }
        backToList(open, restoreFocus);
      }}>Back to reviews</Button>
      {backPrompt?.review === open && <div>
        <p role="status">Your unsent feedback is still here. Keep editing or discard it to go back.</p>
        <Button size="sm" disabled={busy} onClick={() => { if (activeBackPrompt.current === backPrompt) setBackPrompt(); }}>Keep editing</Button>
        <Button size="sm" disabled={busy} onClick={event => {
          if (activeBackPrompt.current !== backPrompt) return;
          backToList(open, backPrompt.restoreFocus || (event.detail === 0 && document.activeElement === event.currentTarget));
        }}>Discard feedback and go back</Button>
      </div>}
      <h3>{open.detail.proposal.portfolio.name} · revision {open.entry.proposalRevision}</h3>
      <p>{open.detail.proposal.proposedGoal}</p>
      <ul>{open.detail.proposal.impact.map(item => {
        const control = open.detail.acceptanceControls?.find(c => c.workOrderId === item.workOrderId);
        return <li key={item.workOrderId}>
          Work order {item.workOrderId.slice(-8)} · {item.status} · {disposition[item.disposition] ?? "Needs review"}
          {control && recheck === "current" && <GoalReviewHolds account={account} workspace={workspace} share={open.entry.shareId}
            revision={open.entry.proposalRevision} row={control} refresh={async () => {
              const entry = open.entry;
              const detail = await get(entry);
              if (current()) {
                if (detail.decisionBinding !== open.detail.decisionBinding) setReview();
                setOpen(cur => cur?.entry.shareId === entry.shareId ? { entry, detail } : cur);
              }
            }} />}
        </li>;
      })}</ul>
      {open.detail.decision ? <p role="status">{words[open.detail.decision.choice]}{open.detail.decision.reason && `: ${open.detail.decision.reason}`}</p>
        : !open.detail.decisionBinding ? <p>{open.detail.currentProposal ? "The work has changed. A new share is needed before deciding." : "This proposal was superseded. It is available as history only."}</p>
        : review ? <>
          <p>Record your team’s response for revision {open.entry.proposalRevision} only.</p>
          {review.choice === "changes_requested" && <div
            onCompositionStart={() => { if (activeReview.current === review) composingReason.current = true; }}
            onCompositionEnd={event => {
              if (activeReview.current !== review || !(event.target instanceof HTMLTextAreaElement)) return;
              setReason(event.target.value);
              composingReason.current = false;
            }}>
            <TextArea label="Reason for requested changes" disabled={busy} value={reason} onInput={setReason} maxLength={500} />
          </div>}
          <Button disabled={busy} onClick={() => setReview(undefined)}>Cancel decision</Button>
          <Button kind="primary" disabled={busy || recheck !== "current" || (review.choice === "changes_requested" && !reason.trim())}
            onClick={() => void confirm(open.entry, open.detail, review)}>Record team response</Button>
        </> : <>
          <Button disabled={busy || recheck !== "current"} onClick={() => setReview("acknowledged", open.detail.decisionBinding)}>Review acknowledgement</Button>
          <Button disabled={busy || recheck !== "current"} onClick={() => setReview("changes_requested", open.detail.decisionBinding)}>Review request for changes</Button>
        </>}
    </section>}
  </Dialog>;
}
