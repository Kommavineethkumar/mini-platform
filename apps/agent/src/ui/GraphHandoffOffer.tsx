import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Select, TextArea } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import type { TaskGraph } from "../core/task-graph";
import type { KvStore } from "../core/types";
import { checkGraphHandoff, discardUnsentHandoff, handoffMembers, returnAfterClosedOffer, sendGraphHandoff, type OfferReceipt, type OfferText } from "./graphHandoffPortal";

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
  const [receipt, setReceipt] = useState<OfferReceipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef(false);
  const visible = useRef(true);
  useLayoutEffect(() => () => {
    visible.current = false;
    currentReview.current = undefined;
  }, []);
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

  async function work(fn: () => Promise<void>) {
    if (!visible.current || operation.current) return;
    operation.current = true; setBusy(true); setError("");
    try { await fn(); }
    catch (e) { if (visible.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { operation.current = false; if (visible.current) setBusy(false); }
  }

  const checkMembers = () => {
    if (composing.current) return;
    void work(async () => {
      currentMembers.current = null;
      setReviewing();
      const found = await handoffMembers(mini, scope);
      if (!visible.current) return;
      changeDraft({}, "");
      currentMembers.current = found;
      setMembers(found);
    });
  };

  const member = members?.find(m => m.userId === (reviewing?.to ?? draft.to));
  const text = reviewing?.text ?? draft.text;
  const ready = (candidate: Draft) => members === currentMembers.current && !!members?.some(m => m.userId === candidate.to) &&
    candidate.text.task.trim().length > 0 && candidate.text.task.trim().length <= 200 && !!candidate.text.question.trim();
  return (
    <section aria-label="Teammate handoff offer" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {offering?.state === "prepared" ? (
        <>
          <p role="status">This offer was prepared locally. It hasn’t been sent.</p>
          <Button size="sm" disabled={busy} onClick={() => void work(async () => onSaved(await discardUnsentHandoff(mini, store, graph)))}>
            Discard unsent offer
          </Button>
        </>
      ) : offering ? (
        <>
          <p role="status">{receipt
            ? `Portal: ${receipt.status}. The original plan is still parked.`
            : "An offer send is recorded locally. Check Portal for its outcome. Mini won’t send it again."}</p>
          <Button size="sm" disabled={busy} onClick={() => void work(async () => {
            const found = await checkGraphHandoff(mini, graph);
            setReceipt(found);
            if (!found) setError("Portal hasn’t confirmed this offer. The plan stays parked.");
          })}>Check Portal</Button>
          {receipt && ["declined", "withdrawn", "expired"].includes(receipt.status) && (
            <Button size="sm" disabled={busy} onClick={() => void work(async () => onSaved(await returnAfterClosedOffer(mini, store, graph)))}>
              Return closed offer to local review
            </Button>
          )}
        </>
      ) : !members ? (
        <Button size="sm" disabled={busy} onClick={checkMembers}>Prepare teammate offer</Button>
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
              setReceipt(await sendGraphHandoff(mini, store, graph, reviewing.to, reviewing.text, onSaved));
            })}>Send offer</Button>
          </div>
        </>
      ) : (
        <>
          {members.length ? (
            <Select label="Project teammate" value={draft.to} disabled={busy || members !== currentMembers.current} onChange={to => changeDraft({}, to)}
              options={[{ value: "", label: "Choose a teammate" }, ...members.map((m) => ({ value: m.userId, label: `${m.name} · ${m.email}` }))]} />
          ) : <p role="status">{busy ? "Checking for project teammates…" : error ? "No eligible teammates were found in the last completed check."
            : "There is no other member or manager in this project to receive the offer."}</p>}
          <Button size="sm" disabled={busy || isComposing} onClick={checkMembers}>Check teammates again</Button>
          {(members.length > 0 || Object.values(text).some(Boolean)) && <>
            <div {...composition("task")}><Field label="Title to share" value={text.task} disabled={busy} onInput={(task) => changeDraft({ task })} /></div>
            <div {...composition("note")}><TextArea label="What’s already done (optional)" value={text.note} disabled={busy} maxLength={4000} onInput={(note) => changeDraft({ note })} /></div>
            <div {...composition("question")}><TextArea label="Decision you need" value={text.question} disabled={busy} maxLength={1000} onInput={(question) => changeDraft({ question })} /></div>
            <span ref={reviewControl}><Button size="sm" disabled={busy || isComposing || !ready(draft)}
              onClick={(event) => { if (composing.current || !ready(currentDraft.current)) return; setError(""); navigateReview(event.currentTarget, { ...currentDraft.current }); }}>Review offer</Button></span>
          </>}
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
