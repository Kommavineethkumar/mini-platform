import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote } from "@mini/kit";
import { viewClient } from "./api";
import { explain } from "./core";

type Team = { id: string; name: string };
type Row = {
  recipient: Team; share: { shareId: string; reviewBinding: string } | null;
  decision: { choice: "acknowledged" | "changes_requested"; reason: string | null } | null;
};
type State = { portfolioId: string; requestingWorkspaceId: string; proposalRevision: number; currentProposal: boolean; teams: Row[] };
type Review = {
  reviewBinding: string; shared: false;
  proposal: { portfolio: Team; requester: Team; recipient: Team; proposedGoal: string; proposalRevision: number; changesApplied: false;
    impact: { workOrderId: string; status: string; disposition: string }[] };
};
const disposition: Record<string, string> = {
  review_before_dispatch: "Review before dispatch", fresh_team_confirmation: "Needs fresh confirmation",
  historical_evidence_only: "Historical evidence only", closed_no_carry_forward: "Closed; nothing carries forward",
};

export function GoalProposalSharing({ account, portfolio, workspace, revision, goal, checkScope }: {
  account: string; portfolio: string; workspace: string; revision: number; goal: string; checkScope: () => void;
}) {
  const [state, setState] = useState<State>();
  const [review, showReview] = useState<Review>();
  const activeReview = useRef<Review>();
  const setReview = (next: Review | undefined) => {
    activeReview.current = next;
    showReview(next);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const live = useRef(false);
  const path = `/portfolios/${encodeURIComponent(portfolio)}/goal-proposals/${encodeURIComponent(workspace)}/${revision}/review-shares`;
  const client = viewClient(account);
  const request = async <T,>(method: "GET" | "POST", dest: string, body?: unknown) => {
    if (!live.current) throw new Error("Open this goal proposal again.");
    checkScope();
    const r = await client.request<T>(method, dest, body);
    checkScope();
    return r;
  };
  const perform = async (work: () => Promise<void>) => {
    if (lock.current || !live.current) return;
    lock.current = true; setBusy(true); setError(undefined);
    try { await work(); } catch (err) { if (live.current) setError(explain(err)); }
    finally { lock.current = false; if (live.current) setBusy(false); }
  };
  const refresh = async () => {
    try {
      const r = await request<State>("GET", path);
      if (r?.portfolioId !== portfolio || r.requestingWorkspaceId !== workspace || r.proposalRevision !== revision || !Array.isArray(r.teams)) {
        throw new Error("Portal did not return the exact proposal’s sharing status.");
      }
      if (live.current) setState(r);
      return r;
    } catch (err) {
      if (live.current) setState(undefined);
      throw err;
    }
  };
  useEffect(() => {
    live.current = true;
    // Status remains private; merely reopening a proposal never shares it.
    void perform(async () => { await refresh(); });
    return () => { live.current = false; };
  }, []);

  const preview = (recipient: Team) => perform(async () => {
    setReview(undefined);
    const r = await request<Review>("GET", `${path}/${encodeURIComponent(recipient.id)}`);
    if (r?.shared !== false || !/^[a-f0-9]{64}$/.test(r.reviewBinding) ||
        r.proposal?.portfolio?.id !== portfolio || r.proposal.requester?.id !== workspace ||
        r.proposal.recipient?.id !== recipient.id || r.proposal.proposalRevision !== revision ||
        r.proposal.proposedGoal !== goal || r.proposal.changesApplied !== false || !Array.isArray(r.proposal.impact)) {
      throw new Error("Portal did not return the exact proposal and receiving workspace.");
    }
    if (live.current) setReview(r);
  });
  const send = (r: Review) => perform(async () => {
    if (activeReview.current !== r) return;
    setReview(undefined);
    const id = r.proposal.recipient.id;
    let sentError: unknown;
    try { await request("POST", `${path}/${encodeURIComponent(id)}`, { reviewBinding: r.reviewBinding }); }
    catch (err) { sentError = err; }
    const fresh = await refresh();
    if (fresh.teams.find(team => team.recipient.id === id)?.share?.reviewBinding !== r.reviewBinding) {
      throw sentError ?? new Error("Portal did not confirm the exact share.");
    }
  });
  return <section aria-label="Share a goal proposal with affected teams">
    <h4>Team review</h4>
    <p>Recording the proposal was private. Choose one team and review what they will receive before sharing.</p>
    <ErrorNote error={error} />
    {busy && <p role="status">Checking Portal…</p>}
    <Button size="sm" disabled={busy} onClick={() => void perform(async () => { setReview(undefined); await refresh(); })}>Refresh team review status</Button>
    {!busy && state && !state.currentProposal && <p>This proposal was superseded. Shares and responses are historical.</p>}
    {review ? <>
      <h5>Share revision {revision} with {review.proposal.recipient.name}?</h5>
      <p>{review.proposal.proposedGoal}</p>
      <ul>{review.proposal.impact.map(r => <li key={r.workOrderId}>
        Work order {r.workOrderId.slice(-8)} · {r.status} · {disposition[r.disposition] ?? "Needs review"}
      </li>)}</ul>
      <div class="work-acts">
        <Button disabled={busy} onClick={() => setReview(undefined)}>Cancel sharing review</Button>
        <Button disabled={busy} kind="primary" onClick={() => void send(review)}>Share reviewed proposal</Button>
      </div>
    </> : state && <ul class="move-list" aria-label="Affected teams" aria-busy={busy}>{state.teams.map(row => <li key={row.recipient.id}>
      <span><strong>{row.recipient.name}</strong>
      {!busy && (row.share ? <> · Shared{row.decision?.choice === "acknowledged" ? " · Acknowledged" : row.decision?.choice === "changes_requested"
        ? ` · Changes requested: ${row.decision.reason ?? ""}` : " · Awaiting response"}</> : " · Not shared")}</span>
      {!row.share && state.currentProposal && <Button size="sm" disabled={busy} onClick={() => void preview(row.recipient)}><span class="ell">Review share with {row.recipient.name}</span></Button>}
    </li>)}</ul>}
  </section>;
}
