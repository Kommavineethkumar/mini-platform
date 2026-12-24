import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Select, TextArea } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { TaskGraph } from "../core/task-graph";
import type { KvStore } from "../core/types";
import { activeHandoffScope, checkGraphHandoff, discardUnsentHandoff, handoffMembers, returnAfterClosedOffer, sendGraphHandoff, type OfferReceipt, type OfferText } from "./graphHandoffPortal";

export function GraphHandoffOffer({ mini, store, graph, onSaved }: {
  mini: Pick<Mini, "context" | "portal">; store: KvStore; graph: TaskGraph; onSaved: (g: TaskGraph) => void;
}) {
  const scope = graph.handoffDraft?.scope, offering = graph.handoffDraft?.offering;
  const [members, setMembers] = useState<Awaited<ReturnType<typeof handoffMembers>> | null>(null);
  const currentMembers = useRef<typeof members>(null);
  type Draft = { to: string; text: OfferText };
  const [draft, paintDraft] = useState<Draft>({ to: "", text: { task: "", note: "", question: "" } });
  const currentDraft = useRef(draft);
  const changeDraft = (patch: Partial<OfferText>, to = currentDraft.current.to) => {
    currentDraft.current = { to, text: { ...currentDraft.current.text, ...patch } };
    paintDraft(currentDraft.current);
  };
  const composing = useRef(false);
  const [isComposing, paintComposing] = useState(false);
  const setComposing = (active: boolean) => {
    composing.current = active;
    paintComposing(active);
  };
  const composition = (field: keyof OfferText) => ({
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: (event: CompositionEvent) => {
      const input = event.target;
      if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) changeDraft({ [field]: input.value });
      setComposing(false);
    },
  });
  const [reviewing, paintReviewing] = useState<Draft>();
  const currentReview = useRef<Draft>();
  const setReviewing = (review?: Draft) => {
    currentReview.current = review;
    paintReviewing(review);
  };
  const scopeKey = (target: typeof scope) => JSON.stringify([target?.account, target?.org, target?.workspace, target?.project]);
  const receiptKey = (attempt: string, to: string) => JSON.stringify([scopeKey(scope), graph.id, graph.handoffDraft?.id, attempt, to]);
  const key = offering?.state === "dispatching" ? receiptKey(offering.attempt, offering.to) : undefined;
  const activeOffer = useRef(key);
  activeOffer.current = key;
  const [confirmed, setConfirmed] = useState<{ key: string; receipt: OfferReceipt }>();
  const confirmedNow = useRef<typeof confirmed>();
  const saveReceipt = (next?: OfferReceipt) => {
    const saved = next && { key: receiptKey(next.runId, next.to.id), receipt: next };
    confirmedNow.current = saved;
    setConfirmed(saved);
  };
  const receipt = confirmed?.key === key && scopeKey(activeHandoffScope(mini.context)) === scopeKey(scope) ? confirmed?.receipt : undefined;
  const [checkingOffer, setCheckingOffer] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef(false);
  const visible = useRef(true);
  useLayoutEffect(() => () => {
    visible.current = false;
    currentReview.current = undefined;
  }, []);
  const section = useRef<HTMLElement>(null);
  const [checkingRoster, setCheckingRoster] = useState<string>();
  const rosterKey = JSON.stringify([scopeKey(scope), graph.id, graph.handoffDraft?.id]);
  const reviewIntro = useRef<HTMLParagraphElement>(null);
  const reviewControl = useRef<HTMLSpanElement>(null);
  const focusTransition = useRef<{ from: HTMLButtonElement; toReview: boolean }>();
  const navigateReview = (from: EventTarget | null, next?: Draft) => {
    focusTransition.current = from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from
      ? { from, toReview: !!next } : undefined;
    setReviewing(next);
  };
  useLayoutEffect(() => {
    const transition = focusTransition.current;
    focusTransition.current = undefined;
    if (!transition || transition.toReview !== !!reviewing) return;
    const doc = transition.from.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== transition.from) return;
    const target = reviewing ? reviewIntro.current : reviewControl.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    target?.focus({ preventScroll: true });
  }, [reviewing]);
  if (!scope) return null;

  async function work(fn: () => Promise<void>, owns = () => visible.current) {
    if (!visible.current || operation.current) return;
    operation.current = true; setBusy(true); setError("");
    try { await fn(); }
    catch (e) { if (visible.current && owns()) setError(e instanceof Error ? e.message : String(e)); }
    finally { operation.current = false; if (visible.current) setBusy(false); }
  }

  const ownsOffer = () => !!key && visible.current && activeOffer.current === key &&
    scopeKey(activeHandoffScope(mini.context)) === scopeKey(scope);
  const checkOffer = () => {
    if (!ownsOffer() || operation.current) return;
    void work(async () => {
      saveReceipt();
      setCheckingOffer(key);
      try {
        const found = await checkGraphHandoff(mini, graph);
        if (!ownsOffer()) return;
        saveReceipt(found);
        if (!found) setError("Portal hasn’t confirmed this offer. The plan stays parked.");
      } finally { if (visible.current) setCheckingOffer(prev => prev === key ? undefined : prev); }
    }, ownsOffer);
  };

  const checkMembers = (event: MouseEvent) => {
    if (composing.current || !visible.current || operation.current) return;
    const from = event.currentTarget;
    if (!members && event.detail === 0 && from instanceof HTMLButtonElement && from.ownerDocument.hasFocus()
      && from.ownerDocument.activeElement === from) section.current?.focus({ preventScroll: true });
    void work(async () => {
      setCheckingRoster(rosterKey);
      currentMembers.current = null;
      setReviewing();
      try {
        const found = await handoffMembers(mini, scope);
        if (!visible.current) return;
        changeDraft({}, "");
        currentMembers.current = found;
        setMembers(found);
      } finally { if (visible.current) setCheckingRoster(prev => prev === rosterKey ? undefined : prev); }
    });
  };

  const member = members?.find(m => m.userId === (reviewing?.to ?? draft.to));
  const text = reviewing?.text ?? draft.text;
  const rosterCurrent = members === currentMembers.current;
  const ready = (candidate: Draft) => members === currentMembers.current && !!members?.some(m => m.userId === candidate.to) &&
    candidate.text.task.trim().length > 0 && candidate.text.task.trim().length <= 200 && !!candidate.text.question.trim();
  return (
    <section ref={section} tabIndex={-1} class="ag-doc" aria-label="Teammate handoff offer" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {offering?.state === "prepared" ? (
        <>
          <p role="status">This offer was prepared locally. It hasn’t been sent.</p>
          <Button size="sm" disabled={busy} onClick={() => void work(async () => onSaved(await discardUnsentHandoff(mini, store, graph)))}>
            Discard unsent offer
          </Button>
        </>
      ) : offering ? (
        <>
          <p role="status">{checkingOffer !== undefined && checkingOffer === key ? "Checking this offer in Portal…" : receipt
            ? `Portal: ${receipt.status}. The original plan is still parked.`
            : "An offer send is recorded locally. Check Portal for its outcome. Mini won’t send it again."}</p>
          <Button size="sm" disabled={busy} onClick={checkOffer}>Check Portal</Button>
          {receipt && ["declined", "withdrawn", "expired"].includes(receipt.status) && (
            <Button size="sm" disabled={busy} onClick={() => {
              if (!ownsOffer() || confirmedNow.current?.key !== key || confirmedNow.current?.receipt !== receipt) return;
              void work(async () => {
                saveReceipt();
                onSaved(await returnAfterClosedOffer(mini, store, graph));
              }, ownsOffer);
            }}>
              Return closed offer to local review
            </Button>
          )}
        </>
      ) : !members ? (
        <>
          {checkingRoster === rosterKey && scopeKey(activeHandoffScope(mini.context)) === scopeKey(scope)
            && <p role="status">Checking for project teammates…</p>}
          <Button key="prepare-roster" size="sm" disabled={busy} onClick={checkMembers}>Prepare teammate offer</Button>
        </>
      ) : reviewing && member ? (
        <>
          <p ref={reviewIntro} tabIndex={-1}>Review for {member.name} ({member.email}). Nothing from the run is copied automatically.</p>
          <div><b>{text.task.trim()}</b></div>
          {text.note.trim() && <div style={{ whiteSpace: "pre-wrap" }}>{text.note.trim()}</div>}
          <div><b>Decision:</b> {text.question.trim()}</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Button size="sm" disabled={busy} onClick={(event) => navigateReview(event.currentTarget)}>Edit offer</Button>
            <Button kind="primary" size="sm" disabled={busy} onClick={() => void work(async () => {
              if (currentReview.current !== reviewing) return;
              setReviewing();
              saveReceipt(await sendGraphHandoff(mini, store, graph, reviewing.to, reviewing.text, onSaved));
            })}>Send offer</Button>
          </div>
        </>
      ) : (
        <>
          {!rosterCurrent ? (busy && <p role="status">Checking for project teammates…</p>) : members.length ? (
            <Select label="Project teammate" value={draft.to} disabled={busy} onChange={to => changeDraft({}, to)}
              options={[{ value: "", label: "Choose a teammate" }, ...members.map((m) => ({ value: m.userId, label: `${m.name} · ${m.email}` }))]} />
          ) : <p role="status">There is no other member or manager in this project to receive the offer.</p>}
          <Button size="sm" disabled={busy || isComposing} onClick={checkMembers}>Check teammates again</Button>
          {(members.length > 0 || Object.values(text).some(Boolean)) && <>
            <div {...composition("task")}><Field label="Title to share" value={text.task} disabled={busy} onInput={(task) => changeDraft({ task })} /></div>
            <div {...composition("note")}><TextArea label="What’s already done (optional)" value={text.note} disabled={busy} maxLength={4000} hint={`${text.note.length.toLocaleString()} of 4,000 characters`} onInput={(note) => changeDraft({ note })} /></div>
            <div {...composition("question")}><TextArea label="Decision you need" value={text.question} disabled={busy} maxLength={1000} hint={`${text.question.length.toLocaleString()} of 1,000 characters`} onInput={(question) => changeDraft({ question })} /></div>
            <span ref={reviewControl}><Button size="sm" disabled={busy || isComposing || !ready(draft)}
              onClick={(event) => { if (composing.current || !ready(currentDraft.current)) return; setError(""); navigateReview(event.currentTarget, { ...currentDraft.current }); }}>Review offer</Button></span>
          </>}
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
