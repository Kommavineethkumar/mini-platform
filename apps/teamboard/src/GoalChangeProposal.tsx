import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { viewClient } from "./api";
import { GoalProposalSharing } from "./GoalProposalSharing";
import { bare, explain, type Ctx } from "./core";

type Recipient = { id: string; name: string };
type Choice = { workOrderId: string; label: string; status: string; recipient: Recipient };
const sameChoice = (chosen: Choice, incoming: Pick<Choice, "workOrderId" | "recipient">) =>
  chosen.workOrderId === incoming.workOrderId && chosen.recipient.id === incoming.recipient?.id;
type Options = { portfolioId: string; requestingWorkspaceId: string; orders: Choice[]; next: string | null };
type Draft = { proposedGoal: string; requestingWorkspaceId: string; workOrderIds: string[] };
type Preview = {
  portfolioId: string; requestingWorkspaceId: string; proposedGoal: string; latestProposalRevision: number; reviewBinding: string;
  changesApplied: false; approvalsCarriedForward: false;
  impact: { workOrderId: string; recipient: Recipient; status: string; disposition: string; reusableUnderProposedGoal: false }[];
};
type Proposal = { proposalRevision: number; requestId: string; state: "proposed"; preview: Preview };
type Pending = { requestId: string; binding: string; revision: number };
const words: Record<string, string> = {
  review_before_dispatch: "Review before dispatch",
  fresh_team_confirmation: "Needs fresh team confirmation",
  historical_evidence_only: "Historical evidence only",
  closed_no_carry_forward: "Closed; nothing carries forward",
};
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

export function GoalChangeProposal({ ctx, portfolio, owner, onClose }: { ctx: Ctx; portfolio: string; owner: string; onClose: () => void }) {
  const [options, setOptions] = useState<Options>();
  const currentPage = useRef<Options>();
  const readingOptions = useRef(false);
  const [discard, paintDiscard] = useState<symbol>();
  const discardReview = useRef<symbol>();
  const setDiscard = (review?: symbol) => { discardReview.current = review; paintDiscard(review); };
  const [selected, setSelected] = useState<Choice[]>([]);
  const currentSelection = useRef<Choice[]>([]);
  const changeSelection = (row: Choice, on: boolean) => {
    const old = currentSelection.current;
    if (on && (old.length >= 24 || old.some(r => r.workOrderId === row.workOrderId))) return;
    if (!on && !old.some(previous => sameChoice(previous, row))) return;
    const next = on ? [...old, row] : old.filter(previous => !sameChoice(previous, row));
    currentSelection.current = next;
    setSelected(next);
  };
  const [text, setText] = useState("");
  const currentText = useRef("");
  const composing = useRef(false);
  const [goalComposing, setGoalComposing] = useState(false);
  const changeText = (value: string) => { currentText.current = value; setText(value); };
  const [review, showReview] = useState<{ draft: Draft; preview: Preview }>();
  const activeReview = useRef<typeof review>();
  const setReview = (next: typeof review) => {
    activeReview.current = next;
    showReview(next);
  };
  const [pending, setPending] = useState<Pending>();
  const [result, setResult] = useState<{ kind: "submitted" | "existing"; proposal: Proposal }>();
  type MissingCheck = { pending: Pending; dismiss: boolean };
  const [missing, paintMissing] = useState<MissingCheck>();
  const currentMissing = useRef<MissingCheck>();
  const setMissing = (check?: MissingCheck) => {
    currentMissing.current = check;
    paintMissing(check);
  };
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const live = useRef(false);
  const ctxKey = useRef(JSON.stringify([mini.context?.account, mini.context?.workspace, mini.context?.org])).current;
  const current = () => live.current && ctxKey === JSON.stringify([mini.context?.account, mini.context?.workspace, mini.context?.org]);
  const checkScope = () => { if (!current()) throw new Error("Return to the original workspace to manage this proposal."); };
  const account = ctx.account ?? "";
  const workspace = bare(ctx.workspace);
  const client = viewClient(account);
  const root = `/portfolios/${encodeURIComponent(portfolio)}`;
  const proposals = `${root}/goal-proposals`;
  const slot = `teamboard.goal-proposal-pending.v1:${JSON.stringify([account,ctx.workspace,portfolio,owner])}`;

  const readPending = async () => {
    checkScope();
    const value = await mini.kv.get<Pending>(slot, ctx.workspace);
    checkScope();
    if (value == null) return undefined;
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(value.requestId) || !hash(value.binding) ||
        !Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error("Mini could not read the saved goal proposal check.");
    return value;
  };
  const showOptions = async (after?: string) => {
    checkScope();
    readingOptions.current = true;
    try {
      const page = await client.request<Options>("GET", `${root}/goal-change-options?requestingWorkspaceId=${encodeURIComponent(workspace)}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      checkScope();
      if (page?.portfolioId !== portfolio || page.requestingWorkspaceId !== workspace || !Array.isArray(page.orders)) {
        throw new Error("Portal did not return work orders for this portfolio and workspace.");
      }
      currentPage.current = page;
      const chosen = currentSelection.current;
      const refreshed = chosen.map(previous => {
        const rows = page.orders.filter(row => row.workOrderId === previous.workOrderId);
        const exact = rows.length === 1 ? rows[0] : undefined;
        return exact && sameChoice(previous, exact) ? exact : previous;
      });
      if (refreshed.some((row, index) => row !== chosen[index])) {
        currentSelection.current = refreshed;
        setSelected(refreshed);
      }
      setOptions(page);
    } finally {
      readingOptions.current = false;
    }
  };
  const run = async (operation: () => Promise<void>) => {
    if (lock.current || discardReview.current || !current()) return;
    lock.current = true; setBusy(true); setError(undefined);
    try { await operation(); }
    catch (err) { if (current()) setError(explain(err)); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  const loadInitial = () => void run(async () => {
    const saved = await readPending();
    setPending(saved); setReady(true);
    if (!saved) await showOptions();
  });
  useEffect(() => {
    live.current = true;
    loadInitial();
    return () => { live.current = false; };
  }, []);

  const matches = (v: Proposal | undefined, r: Pending): v is Proposal =>
    v?.requestId === r.requestId && v.proposalRevision === r.revision && v.state === "proposed" &&
    v.preview?.reviewBinding === r.binding && v.preview.portfolioId === portfolio &&
    v.preview.requestingWorkspaceId === workspace && v.preview.changesApplied === false;

  const complete = async (v: Proposal, r: Pending) => {
    checkScope();
    if (!matches(v, r)) throw new Error("Portal did not confirm the exact goal proposal.");
    await mini.kv.compareExchange?.(slot, r, undefined, ctx.workspace);
    checkScope();
    if (await readPending()) throw new Error("Mini could not clear the local check. Check the saved proposal again without resubmitting.");
    setPending(undefined); setResult({ kind:"submitted", proposal:v }); setReview(undefined); setMissing();
  };
  const lookup = async (r: Pending) => {
    const path = `${proposals}/${encodeURIComponent(workspace)}/receipts/${encodeURIComponent(r.requestId)}?reviewBinding=${r.binding}`;
    const value = await client.request<{ state: string; proposal?: Proposal }>("GET", path);
    checkScope();
    if (value?.state === "unconfirmed") return undefined;
    if (value?.state !== "recorded" || !matches(value.proposal, r)) throw new Error("Portal did not return the exact proposal status.");
    return value.proposal;
  };
  const draftFromForm = (): Draft => ({
    proposedGoal: currentText.current.trim(), requestingWorkspaceId: workspace,
    workOrderIds: currentSelection.current.map(r => r.workOrderId).sort(),
  });
  const preview = () => run(async () => {
    if (composing.current) return;
    setReview(undefined);
    const draft = draftFromForm();
    const chosen = currentSelection.current;
    if (!draft.proposedGoal || !draft.workOrderIds.length) return;
    const found = await client.request<Preview>("POST", `${root}/goal-change-preview`, draft);
    checkScope();
    if (found?.portfolioId !== portfolio || found.requestingWorkspaceId !== workspace || found.proposedGoal !== draft.proposedGoal ||
        !hash(found.reviewBinding) || !Number.isSafeInteger(found.latestProposalRevision) || found.latestProposalRevision < 0 ||
        found.changesApplied !== false || found.approvalsCarriedForward !== false || !Array.isArray(found.impact) ||
        JSON.stringify(found.impact.map(i => i.workOrderId).sort()) !== JSON.stringify(draft.workOrderIds)) {
      throw new Error("Portal did not return the exact impact of this goal draft.");
    }
    if (found.impact.some(row => !chosen.some(previous => sameChoice(previous, row)))) {
      throw new Error("A selected work order’s receiving team changed. Remove that selection and choose the current work order before previewing again.");
    }
    const currentDraft = draftFromForm();
    if (composing.current || currentDraft.proposedGoal !== draft.proposedGoal ||
        JSON.stringify(currentDraft.workOrderIds) !== JSON.stringify(draft.workOrderIds) ||
        currentSelection.current.some(row => !chosen.some(previous => sameChoice(previous, row)))) {
      throw new Error("The goal draft changed while Portal checked it. Your edits are still here. Preview the current draft again.");
    }
    setReview({ draft, preview: found });
  });
  const submit = (reviewed: NonNullable<typeof review>) => run(async () => {
    if (activeReview.current !== reviewed) return;
    const receipt: Pending = { requestId: crypto.randomUUID(), binding: reviewed.preview.reviewBinding, revision: reviewed.preview.latestProposalRevision + 1 };
    if (await mini.kv.compareExchange?.(slot, undefined, receipt, ctx.workspace) !== true) {
      setPending(await readPending());
      throw new Error("Mini could not save a private proposal check. Nothing was submitted.");
    }
    if (!current()) {
      // No proposal was sent; clear only this view's unused reservation in its original workspace.
      await mini.kv.compareExchange?.(slot, receipt, undefined, ctx.workspace);
      return;
    }
    setPending(receipt); setReview(undefined);
    const v = await client.request<Proposal>("POST", proposals, { draft: reviewed.draft, requestId: receipt.requestId,
      reviewBinding: receipt.binding, expectedProposalRevision: reviewed.preview.latestProposalRevision });
    await complete(v, receipt);
  });

  const leave = () => {
    if (lock.current || !live.current) return;
    live.current = false;
    onClose();
  };
  const close = () => {
    if (lock.current || !live.current || discardReview.current) return;
    if (!pending && result?.kind !== "submitted" && (currentText.current.trim() || currentSelection.current.length || composing.current)) {
      setDiscard(Symbol());
      return;
    }
    leave();
  };

  const openLatest = () => {
    if (composing.current) return;
    void run(async () => {
      const answer = await client.request<{ proposal: Proposal | null }>("GET", `${proposals}/${encodeURIComponent(workspace)}/latest`);
      checkScope();
      if (answer?.proposal === null) throw new Error("No goal proposal has been recorded for this workspace.");
      const saved = answer?.proposal;
      if (!saved || !Number.isSafeInteger(saved.proposalRevision) || saved.proposalRevision < 1 ||
          !/^[a-zA-Z0-9_-]{16,80}$/.test(saved.requestId) || !hash(saved.preview?.reviewBinding) ||
          !matches(saved, { requestId: saved.requestId, binding: saved.preview.reviewBinding, revision: saved.proposalRevision })) throw new Error("Portal did not return the latest proposal for this workspace.");
      setResult({ kind:"existing", proposal:saved });
    });
  };

  const returnToDraft = () => {
    if (!current() || lock.current || discardReview.current || result?.kind !== "existing") return;
    setResult(shown => shown === result ? undefined : shown);
  };

  const offPage = options ? selected.filter(row => !options.orders.some(current => sameChoice(row, current))) : [];
  const recipientChanged = (row: Choice) => selected.some(previous => previous.workOrderId === row.workOrderId && !sameChoice(previous, row));

  return <Dialog title="Propose a goal change" sub="Review selected work orders for this workspace before recording a proposal." width={720}
    onClose={close} footer={discard ? <>
      <span role="status">Discard your unsent goal proposal?</span>
      <Button onClick={() => {
      if (discardReview.current !== discard) return;
      setDiscard();
      returnToDraft();
    }}>Keep editing</Button>
      <Button kind="danger" onClick={() => { if (discardReview.current === discard) leave(); }}>Discard proposal</Button>
    </> : <Button disabled={busy} onClick={close}>Close</Button>}>
    <p>Saving a proposal does not change the goal, pause work, or carry approvals forward.</p>
    <ErrorNote error={error} />
    {busy && <p role="status">Checking Portal…</p>}
    {!ready && error && <Button disabled={busy} onClick={loadInitial}>Retry saved proposal check</Button>}
    {result ? <>
        <p role="status">Proposal revision {result.proposal.proposalRevision} recorded: {result.proposal.preview.proposedGoal}</p>
        {result.kind === "existing" && <Button disabled={!!discard} onClick={returnToDraft}>Return to goal draft</Button>}
        <GoalProposalSharing key={result.proposal.proposalRevision} account={account} portfolio={portfolio} workspace={workspace}
          revision={result.proposal.proposalRevision} goal={result.proposal.preview.proposedGoal} checkScope={checkScope} />
      </>
      : pending ? <>
        <Button disabled={busy} onClick={() => void run(async () => {
          setMissing();
          const found = await lookup(pending);
          if (found) await complete(found, pending); else setMissing({ pending, dismiss: false });
        })}>Check proposal status</Button>
        {missing?.pending === pending && <>
          <p>Portal has not confirmed this proposal. The original send could still arrive.</p>
          {!missing.dismiss ? <Button disabled={busy} onClick={() => {
            if (!lock.current && current() && currentMissing.current === missing) setMissing({ ...missing, dismiss: true });
          }}>Dismiss local check</Button> : <>
            <p>This does not cancel the original send.</p>
            <Button disabled={busy} onClick={() => {
              if (currentMissing.current !== missing) return;
              void run(async () => {
                setMissing();
                const found = await lookup(pending);
                if (found) { await complete(found, pending); return; }
                if (await mini.kv.compareExchange?.(slot, pending, undefined, ctx.workspace) !== true) throw new Error("The local check changed.");
                checkScope(); setPending(undefined); await showOptions();
              });
            }}>Confirm local dismissal</Button>
          </>}
        </>}
      </> : review ? <>
        <h4>{review.preview.proposedGoal}</h4>
        <ul>{review.preview.impact.map(i => <li key={i.workOrderId}>
          {selected.find(s => s.workOrderId === i.workOrderId)?.label} · {i.recipient.name} · {words[i.disposition] ?? "Needs review"}
        </li>)}</ul>
        <Button disabled={busy || !!discard} onClick={() => { if (!discardReview.current) setReview(undefined); }}>Edit goal proposal</Button>
        <Button disabled={busy || !!discard} kind="primary" onClick={() => void submit(review)}>Record reviewed proposal</Button>
      </> : ready && <>
        <Button disabled={busy || goalComposing} onClick={openLatest}>Open latest proposal</Button>
        <div onCompositionStart={() => { composing.current = true; setGoalComposing(true); }}
          onCompositionEnd={(e) => {
            if (e.target instanceof HTMLTextAreaElement) changeText(e.target.value);
            composing.current = false;
            setGoalComposing(false);
          }}>
          <TextArea label="Proposed goal" value={text} onInput={changeText} disabled={busy || !!discard} maxLength={1800} />
        </div>
        <p>{selected.length} selected (up to 24)</p>
        {offPage.length > 0 && <section aria-label="Selected from other pages">
          <h4>Selected from other pages</h4>
          <ul>{offPage.map(row => <li key={row.workOrderId}>
            {row.label} · {row.recipient.name} · {row.workOrderId.slice(-8)}{" "}
            <Button size="sm" label={`Remove ${row.label} for ${row.recipient.name} (${row.workOrderId.slice(-8)})`}
              disabled={busy || !!discard} onClick={() => {
                if (!current() || lock.current || discardReview.current || activeReview.current ||
                    currentPage.current !== options || currentSelection.current !== selected) return;
                changeSelection(row, false);
              }}>Remove</Button>
          </li>)}</ul>
        </section>}
        {options && <ul aria-label="Work orders available to review">{options.orders.map(row => <li key={row.workOrderId}>
          <Checkbox label={`${row.label} · ${row.recipient.name} · ${row.status} · ${row.workOrderId.slice(-8)}`}
            checked={selected.some(previous => sameChoice(previous, row))} disabled={busy || !!discard || recipientChanged(row)}
            sub={recipientChanged(row) ? "Remove the earlier selection before choosing this receiving team." : undefined}
            onChange={on => {
              if (!current() || readingOptions.current || discardReview.current || activeReview.current || currentPage.current !== options) return;
              changeSelection(row, on);
            }} />
        </li>)}</ul>}
        {options?.next && <Button disabled={busy} onClick={() => void run(() => showOptions(options.next ?? undefined))}>More work orders</Button>}
        <Button disabled={busy} onClick={() => void run(() => showOptions())}>First work-order page</Button>
        <Button disabled={busy || goalComposing || !text.trim() || !selected.length} onClick={() => void preview()}>Preview goal impact</Button>
      </>}
  </Dialog>;
}
