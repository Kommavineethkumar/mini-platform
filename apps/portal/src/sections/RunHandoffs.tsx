import type { RefObject } from "preact";
import { useState, useRef, useLayoutEffect, useMemo } from "preact/hooks";
import { Button, Pill, Section, Segmented, Select, Sheet, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, useNow, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import { mini, toPortalError } from "../host";
import { boardContext } from "../projects";
import { SnapshotBody } from "./Shared";
import { viewOfSnapshot } from "../collab";
import { handoffStatus, type RunHandoff, type RunHandoffAction } from "../runHandoffs";
import { Rows } from "../moves";
import { useWaiting } from "../waiting";

export function RunHandoffs({ account, org }: { account: string; org: string }) {
  const s = useSession();
  if (s.account !== account || bare(s.org.id) !== bare(org)) return null;
  const scope = JSON.stringify([account, s.portalOrigin ?? s.portalHost, org, s.me.user.id]);
  return <ScopedRunHandoffs key={scope} account={account} org={org} />;
}

/** Links to one offer (a row in Needs you) that were followed: coming back to this tab does not open the offer again. */
const followed = new WeakSet<object>();

type ResponseDraft = { choice: string; step: string };

function focusReviewTitle(source: HTMLButtonElement, title: HTMLSpanElement | null) {
  const doc = source.ownerDocument;
  if (title?.isConnected && title.ownerDocument === doc && source.isConnected && doc.hasFocus() && doc.activeElement === source) title.focus();
}

function ScopedRunHandoffs({ account, org }: { account: string; org: string }) {
  const s = useSession();
  // The receipt identifies a project, but only this viewer's current directory can name its location.
  const projectPlaces = useMemo(() => {
    const places = new Map<string, string | undefined>();
    for (const workspace of s.org.workspaces) for (const project of workspace.projects) {
      const id = typeof project?.id === "string" ? bare(project.id) : "";
      if (!id) continue;
      const w = typeof workspace.name === "string" && workspace.name.trim();
      const p = typeof project.name === "string" && project.name.trim();
      places.set(id, !places.has(id) && w && p ? `${w} › ${p}` : undefined);
    }
    return places;
  }, [s.org.workspaces]);
  const placeOf = (offer: RunHandoff) => projectPlaces.get(bare(offer.projectId)) ?? "Project not confirmed in your current list";
  const [direction, setDirection] = useState<"received" | "sent">("received");
  const [open, setOpen] = useState<{ id: string; selection: number } | null>(null);
  const active = useRef<typeof open>(null);
  const sequence = useRef(0);
  const responseDraft = useRef<{ key: string; draft: ResponseDraft }>();
  const reviewTitle = useRef<HTMLSpanElement>(null);
  const keyboardReviewFrom = useRef<HTMLButtonElement | null>(null);
  const reviewOffer = (id: string | null, source?: HTMLButtonElement) => {
    if (id === active.current?.id) {
      if (source && open === active.current) focusReviewTitle(source, reviewTitle.current);
      return;
    }
    keyboardReviewFrom.current = source ?? null;
    const next = id === null ? null : { id, selection: ++sequence.current };
    active.current = next;
    responseDraft.current = undefined;
    setOpen(next);
  };
  useLayoutEffect(() => {
    const source = keyboardReviewFrom.current;
    keyboardReviewFrom.current = null;
    if (source) focusReviewTitle(source, reviewTitle.current);
  }, [open]);
  const receipts = useRef(new Map<string, RunHandoff>());
  const inboxActive = useRef(false);
  const decisionsInFlight = useRef(new Set<string>());
  const [pendingDecisions, setPendingDecisions] = useState<ReadonlySet<string>>(new Set());
  const unconfirmed = useRef(new Map<string, number>());
  const [, paintUnconfirmed] = useState(0);
  const markUnconfirmed = (offer: RunHandoff) => {
    if (!inboxActive.current) return;
    unconfirmed.current.set(offer.id, offer.version);
    paintUnconfirmed(n => n + 1);
  };
  const beginDecision = (offer: RunHandoff) => {
    if (!inboxActive.current || decisionsInFlight.current.has(offer.id) || unconfirmed.current.get(offer.id) === offer.version ||
        (receipts.current.get(offer.id)?.version ?? 0) > offer.version) return false;
    decisionsInFlight.current.add(offer.id);
    setPendingDecisions(new Set(decisionsInFlight.current));
    return true;
  };
  const endDecision = (id: string) => {
    decisionsInFlight.current.delete(id);
    if (inboxActive.current) setPendingDecisions(new Set(decisionsInFlight.current));
  };
  useLayoutEffect(() => { inboxActive.current = true; return () => { inboxActive.current = false; }; }, []);
  const confirmed = (row: RunHandoff) => {
    const receipt = receipts.current.get(row.id);
    if (!receipt || receipt.version <= row.version || receipt.projectId !== row.projectId ||
      receipt.from.id !== row.from.id || receipt.to.id !== row.to.id) return row;
    // Keep the decision monotonic without copying evidence or permissions from the old receipt.
    return { ...row, version: receipt.version, status: receipt.status, choice: receipt.choice, continueStep: receipt.continueStep };
  };
  const res = useResource(() => api.runHandoffs(account, org, s.me.user.id), [account, org, s.me.user.id]);
  const refreshGeneration = useRef(0);
  const refreshPending = useRef(false);
  const reviewedGeneration = refreshGeneration.current;
  const refresh = async () => {
    if (!inboxActive.current || refreshPending.current || reviewedGeneration !== refreshGeneration.current) return;
    refreshGeneration.current++;
    refreshPending.current = true;
    try { await res.reload(); } finally { refreshPending.current = false; }
  };
  const hidingAfterFailure = useRef(false);
  if (res.error) hidingAfterFailure.current = true;
  else if (!res.loading) hidingAfterFailure.current = false;
  const view = hidingAfterFailure.current ? { ...res, data: undefined, loadedAt: undefined } : res;
  const latestList = useRef(view.data);
  latestList.current = view.data;
  const waiting = useWaiting(), link = s.nav?.params, wanted = link?.handoff;
  const [linkGone, setLinkGone] = useState(false);
  const linked = useRef(false);
  useLayoutEffect(() => {
    if (!wanted || !view.data || res.loading || followed.has(link)) return;
    followed.add(link);
    const side = (["received", "sent"] as const).find(d => view.data?.[d].some(row => row.id === wanted));
    setLinkGone(!side);
    if (side) { setDirection(side); reviewOffer(wanted); linked.current = true; }
  }, [wanted, view.data, res.loading]);
  // The row that was pressed is gone with its page: the keyboard and the eye go to the offer.
  useLayoutEffect(() => {
    const title = reviewTitle.current, doc = title?.ownerDocument;
    if (!linked.current || !title || !doc) return;
    linked.current = false;
    title.scrollIntoView?.({ block: "nearest" });
    if (doc.activeElement === doc.body || !doc.activeElement) title.focus({ preventScroll: true });
  });
  const listed = view.data?.[direction] ?? [];
  const rows = listed.map(confirmed);
  const current = rows.find((row) => row.id === open?.id);
  const behind = current && current.version !== listed.find((row) => row.id === current.id)?.version;
  const currentReview = () => active.current === open && reviewedGeneration === refreshGeneration.current &&
    !refreshPending.current && !res.loading && !res.error && !behind;
  const [lastChecked, setLastChecked] = useState(0);
  const now = Math.max(useNow(15_000), lastChecked);
  const draftKey = current && open && current.status === "offered" && current.expiresAt > now &&
    bare(current.to.id) === bare(s.me.user.id) ? JSON.stringify([open.selection, current.id, current.version, current.projectId,
      current.from.id, current.to.id, mini.context?.workspace, current.decision, current.nextSteps.map(step => step.id)]) : undefined;
  useLayoutEffect(() => {
    const failure = res.error;
    const refused = failure && ([401, 403, 404].includes(failure.status) ||
      ["unauthenticated", "forbidden", "not_found"].includes(failure.code));
    if (refused || (!res.loading && !failure && responseDraft.current?.key !== draftKey)) responseDraft.current = undefined;
  }, [draftKey, res.loading, res.error]);
  const keptDraft = draftKey && responseDraft.current?.key === draftKey ? responseDraft.current.draft : undefined;
  const rememberDraft = (edit: Partial<ResponseDraft>) => {
    if (!draftKey || !currentReview()) return;
    const old = responseDraft.current;
    responseDraft.current = { key: draftKey, draft: { ...(old?.key === draftKey ? old.draft : { choice: "", step: "" }), ...edit } };
  };

  return (
    <Section title="Handed-over work" sub="Look at what a teammate shares with you before you take their agent's work over. Your answer here does not start an agent." gap={12}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
        <Segmented label="Handoff direction" value={direction} onChange={(d) => { reviewOffer(null); setDirection(d); }}
          items={[{ value: "received", label: "Received" }, { value: "sent", label: "Sent" }]} />
        <Button kind="ghost" disabled={res.loading} onClick={() => void refresh()}>Refresh handoffs</Button>
      </div>
      {linkGone && <p role="status">This offer is no longer here. The sender may have taken it back.</p>}
      {res.loading && view.data && !rows.length && <p role="status">Checking {direction} handoffs…</p>}
      <Async res={view} isEmpty={() => !res.loading && !rows.length} empty={<EmptyState icon="agent" title="Nothing handed over" sub={direction === "received" ? "Offers sent to you appear here." : "Offers you send to a teammate appear here."} />}>
        {() => !res.error && rows.length ? (
          <Rows keys={rows.map((offer) => offer.id)} view={direction} class="portal-list" aria-label={direction === "received" ? "Received handoffs" : "Sent handoffs"}>
            {rows.map((offer) => {
              const person = direction === "received" ? offer.from : offer.to;
              const status = offer.status === "offered" && offer.expiresAt <= now ? "expired" : offer.status;
              return (
                <li class="portal-row" key={offer.id}>
                  <button type="button" class="portal-rowbtn" aria-current={offer.id === open?.id ? "true" : undefined} onClick={e => reviewOffer(offer.id, e.detail === 0 ? e.currentTarget : undefined)}>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}><b>{offer.task}</b>
                      <span class="muted" style={{ display: "block" }}>{placeOf(offer)}</span>
                      <span class="muted" style={{ display: "block" }}>{direction === "received" ? "From" : "To"} {person.name ?? s.nameOf(person.id)}</span>
                    </span>
                    <span class="pt-row-tags"><Pill kind={status === "offered" ? "warn" : "neutral"}>{handoffStatus[status]}</Pill></span>
                  </button>
                </li>
              );
            })}
          </Rows>
        ) : null}
      </Async>
      {current && open && <Review key={`${open.selection}:${current.id}:${current.version}`} account={account} offer={current} place={placeOf(current)} now={now} titleRef={reviewTitle}
        refreshing={res.loading || !!behind} refresh={refresh} currentReview={currentReview} onExpired={setLastChecked}
        keptDraft={keptDraft} rememberDraft={rememberDraft}
        decisionPending={pendingDecisions.has(current.id)} onBeginDecision={beginDecision} onEndDecision={endDecision}
        decisionUnconfirmed={unconfirmed.current.get(current.id) === current.version} onUnconfirmed={markUnconfirmed}
        onReceipt={(receipt) => {
          if (!inboxActive.current) return;
          const previous = receipts.current.get(receipt.id);
          if (previous && previous.version >= receipt.version) return;
          receipts.current.set(receipt.id, receipt);
          waiting.lookAtOffers(true);
          const data = latestList.current;
          if (data) {
            const next = { received: data.received.map(confirmed), sent: data.sent.map(confirmed) };
            latestList.current = next;
            res.set(next);
          }
        }} />}
    </Section>
  );
}

function Review({ account, offer, place, now, titleRef, refreshing, refresh, currentReview, onExpired, onReceipt, decisionPending, onBeginDecision, onEndDecision, decisionUnconfirmed, onUnconfirmed, keptDraft, rememberDraft }: {
  account: string; offer: RunHandoff; place: string; now: number; titleRef: RefObject<HTMLSpanElement>; refreshing: boolean; refresh: () => Promise<void>; currentReview: () => boolean; onExpired: (at: number) => void;
  onReceipt: (offer: RunHandoff) => void;
  decisionPending: boolean; decisionUnconfirmed: boolean; onUnconfirmed: (offer: RunHandoff) => void; onBeginDecision: (offer: RunHandoff) => boolean; onEndDecision: (id: string) => void;
  keptDraft?: ResponseDraft | undefined;
  rememberDraft: (edit: Partial<ResponseDraft>) => void;
}) {
  const s = useSession();
  const [choice, paintChoice] = useState(keptDraft?.choice ?? "");
  const [step, paintStep] = useState(keptDraft?.step ?? "");
  const draft = useRef({ choice, step });
  const composing = useRef(false);
  const [answerUnfinished, setAnswerUnfinished] = useState(false);
  const setChoice = (value: string) => {
    if (deciding.current) return;
    draft.current.choice = value; paintChoice(value);
    if (!composing.current) rememberDraft({ choice: value });
  };
  const setStep = (value: string) => {
    if (deciding.current) return;
    draft.current.step = value; paintStep(value);
    rememberDraft({ step: value });
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deciding = useRef(false);
  const evidenceRequest = useRef<object | null>(null);
  const [evidence, setEvidence] = useState<{ state: "loading" } | { state: "unavailable"; id: string; request: object } |
    { state: "ready"; content: unknown } | null>(null);
  const closeEvidence = () => { evidenceRequest.current = null; setEvidence(null); };
  useLayoutEffect(() => { if (refreshing && evidenceRequest.current) closeEvidence(); }, [refreshing]);
  const opening = useRef(false);
  const [openingPreview, setOpeningPreview] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const status = offer.status === "offered" && offer.expiresAt <= now ? "expired" : offer.status;
  const recipient = bare(offer.to.id) === bare(s.me.user.id);
  const sender = bare(offer.from.id) === bare(s.me.user.id);
  const missingEvidence = offer.evidence.some((item) => item.accessible !== true);
  const disabled = busy || refreshing || decisionPending || decisionUnconfirmed;
  const recipientWorkspace = s.org.workspaces?.find((ws) => ws.projects.some((p) => bare(p.id) === offer.projectId));

  async function decide(action: RunHandoffAction) {
    if (!live.current || deciding.current || evidenceRequest.current || disabled || !currentReview() || status !== "offered" || s.account !== account || bare(s.org.id) !== offer.orgId) return;
    if (action === "withdraw" ? !sender : !recipient || (action === "accept" && (missingEvidence || composing.current))) return;
    const checked = Date.now();
    if (offer.expiresAt <= checked) { onExpired(checked); return; }
    if (!onBeginDecision(offer)) return;
    deciding.current = true; setBusy(true); setError(null);
    try {
      const receipt = await api.decideRunHandoff(account, offer, action, draft.current.choice.trim() || undefined, draft.current.step || undefined);
      onReceipt(receipt);
      await refresh();
    } catch (e) {
      const failure = toPortalError(e);
      if (!failure.status || failure.status === 408 || failure.status >= 500) onUnconfirmed(offer);
      if (live.current) setError(failure.message);
      // Refresh what Portal recorded; never replay a refusal, a race, or a lost response.
      await refresh();
    } finally {
      deciding.current = false;
      onEndDecision(offer.id);
      if (live.current) setBusy(false);
    }
  }

  async function checkDecision() {
    if (!live.current || !currentReview() || !decisionUnconfirmed || deciding.current || decisionPending) return;
    deciding.current = true; setBusy(true); setError(null);
    try {
      const exact = await api.checkRunHandoffDecision(account, offer);
      if (!live.current || !currentReview()) return;
      if (exact.version > offer.version) {
        onReceipt(exact);
        await refresh();
      } else {
        setError(exact.status === "expired" ? "Portal reports that this offer expired. Nothing was resent."
          : "Portal still lists the handoff as offered. It has not confirmed an outcome. Nothing was resent.");
      }
    } catch {
      if (live.current && currentReview()) setError("Could not confirm this handoff decision. Nothing was resent.");
    } finally {
      deciding.current = false;
      if (live.current) setBusy(false);
    }
  }

  async function openEvidence(id: string, retry?: object, retryFrom?: EventTarget | null) {
    if (!live.current || evidenceRequest.current !== (retry ?? null) || !currentReview() || s.account !== account ||
        bare(s.org.id) !== offer.orgId || (!recipient && !sender)) return;
    const request = {};
    evidenceRequest.current = request;
    const current = () => live.current && evidenceRequest.current === request && currentReview();
    // The focused retry is replaced by the loading state; keep the keyboard in its own sheet.
    if (retry && retryFrom instanceof HTMLButtonElement && retryFrom.isConnected && retryFrom.ownerDocument.hasFocus() &&
        retryFrom.ownerDocument.activeElement === retryFrom) retryFrom.closest<HTMLElement>('aside[role="dialog"]')?.focus({ preventScroll: true });
    setEvidence({ state: "loading" });
    try {
      const content = await api.readHandoffEvidence(account, offer, id, current);
      if (current()) setEvidence({ state: "ready", content });
    } catch {
      if (current()) setEvidence({ state: "unavailable", id, request });
    }
  }

  async function openAgentPreview() {
    if (!live.current || opening.current || !currentReview() || !recipient || !recipientWorkspace || missingEvidence || status !== "accepted") return;
    opening.current = true; setOpeningPreview(true); setError(null);
    try {
      await mini.ui.openView({
        app: "dev.mini.agent", view: "handoff-preview", slot: "pane", newInstance: true,
        context: boardContext(account, offer.orgId, recipientWorkspace.id, offer.projectId),
        params: { account, org: offer.orgId, project: offer.projectId, handoffId: offer.id },
      });
    } catch {
      if (live.current && currentReview()) setError("Mini couldn’t open the Agent preview. Try again.");
    } finally {
      opening.current = false;
      if (live.current) setOpeningPreview(false);
    }
  }

  const evidenceLabel = (item: RunHandoff["evidence"][number]) => {
    const label = item.title ?? "Open evidence";
    const matches = offer.evidence.filter(e => e.accessible && (e.title ?? "Open evidence") === label);
    return matches.length > 1 ? `${label} (${matches.indexOf(item) + 1} of ${matches.length})` : label;
  };

  return (
    <Section title={<span ref={titleRef} tabIndex={-1}>{offer.task}</span>} sub={`${place} · ${status === "offered" ? `Respond by ${fmtTime(offer.expiresAt)}` : handoffStatus[status]}`} gap={10}>
      {offer.note && <div style={{ whiteSpace: "pre-wrap" }}>{offer.note}</div>}
      {offer.completedSteps.length > 0 && <div><b>Completed steps</b><ul>{offer.completedSteps.map((item) => <li key={item.id}>{item.title}</li>)}</ul></div>}
      {offer.evidence.length > 0 && <div><b>Shared evidence</b><ul>{offer.evidence.map((item) => (
        <li key={item.snapshotId}>{item.accessible
          ? <Button class="pt-flush" size="sm" kind="ghost" disabled={refreshing} onClick={() => void openEvidence(item.snapshotId)}>{evidenceLabel(item)}</Button>
          : <span>You don’t have access to this evidence.</span>}</li>
      ))}</ul></div>}
      <div><b>Decision needed</b><p>{offer.decision.question}</p></div>
      {(!recipient || status !== "offered") && offer.nextSteps.length > 0 && <div><b>Next steps</b><ul>{offer.nextSteps.map((item) => <li key={item.id}>{item.title}{offer.continueStep === item.id ? " (selected)" : ""}</li>)}</ul></div>}
      {offer.localOnlySteps.length > 0 && <div><b>Stays on the original device</b><ul>{offer.localOnlySteps.map((item) => <li key={item.id}>{item.title}</li>)}</ul></div>}
      {status === "offered" && recipient && (
        <>
          {offer.decision.options.length > 0 ? <Select label="Your decision" value={choice} disabled={disabled} onChange={setChoice}
            options={[{ value: "", label: "Leave undecided" }, ...offer.decision.options.map((x) => ({ value: x, label: x }))]} />
            : <div onCompositionStart={() => { composing.current = true; setAnswerUnfinished(true); }}
              onCompositionEnd={e => {
                composing.current = false; setAnswerUnfinished(false);
                if (e.target instanceof HTMLTextAreaElement) setChoice(e.target.value);
              }}>
              <TextArea label="Answer to share (optional)" value={choice} disabled={disabled} maxLength={1000} onInput={setChoice}
                hint="Your answer is visible to the sender. Leave it blank to decide later." />
            </div>}
          {offer.nextSteps.length > 0 && <Select label="Next step for later" value={step} disabled={disabled} onChange={setStep}
            options={[{ value: "", label: "No step selected" }, ...offer.nextSteps.map((item) => ({ value: item.id, label: item.title }))]} />}
          {missingEvidence && <Note icon="eye">You can decline, but you need access to the shared evidence before you can accept. Accepting never grants access.</Note>}
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Button disabled={disabled} onClick={() => void decide("decline")}>Decline handoff</Button>
            <Button kind="primary" disabled={disabled || missingEvidence || answerUnfinished} onClick={() => void decide("accept")}>Accept handoff</Button>
          </div>
        </>
      )}
      {status === "offered" && sender && <Button disabled={disabled} onClick={() => void decide("withdraw")}>Withdraw offer</Button>}
      {status === "accepted" && <Note icon="check">Portal recorded the handoff. No Agent run was started by this decision.</Note>}
      {status === "accepted" && offer.choice && <div><b>Recorded decision:</b> {offer.choice}</div>}
      {status === "accepted" && recipient && (recipientWorkspace && !missingEvidence ? (
        <Button disabled={refreshing || openingPreview} onClick={() => void openAgentPreview()}>
          {openingPreview ? "Opening Agent preview…" : "Preview in Agent"}
        </Button>
      ) : !refreshing && <p class="muted" role="status">{!recipientWorkspace
        ? "Agent preview needs this project in your current workspace list."
        : "Agent preview needs access to all shared evidence. Refresh handoffs after access changes."}</p>)}
      {evidence && !refreshing && <Sheet title="Shared evidence" onClose={closeEvidence}
        footer={<Button onClick={closeEvidence}>Back to handoff</Button>}>
        {evidence.state === "loading" ? <p role="status">Checking shared evidence…</p>
          : evidence.state === "ready" ? <SnapshotBody view={viewOfSnapshot(evidence.content)} reviewsUnavailable />
          : <><p role="alert">Shared evidence could not be confirmed.</p>
            <Button size="sm" onClick={e => void openEvidence(evidence.id, evidence.request, e.detail === 0 ? e.currentTarget : null)}>Retry shared evidence</Button></>}
      </Sheet>}
      {decisionUnconfirmed && status === "offered" && <>
        <p role="status">Portal did not confirm this handoff decision. Check what Portal recorded without sending it again.</p>
        <Button size="sm" disabled={busy || refreshing || decisionPending} onClick={() => void checkDecision()}>Check handoff decision</Button>
      </>}
      {error && <div role="alert">{error}</div>}
    </Section>
  );
}
