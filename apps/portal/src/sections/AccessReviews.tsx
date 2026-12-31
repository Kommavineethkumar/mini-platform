// Access reviews (PO7): an admin starts a review of who can reach the organisation or one workspace, records keep or
// remove for each person with a reason, and closes it. Removals are carried out by the portal when the review closes.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, DateField, Dialog, Field, KV, Pill, SegBar, Select, Sheet, TextArea, ago, agoInline } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, ErrorState, LoadingRows, Note, Who, confirmDialog, run, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { REVIEW_NOTE_MAX, canCloseReview, decisionError, reviewProgress, reviewScopeLabel, reviewScopes } from "../governance";
import { ROLE_LABEL, mayChangeMember, type OrgRole } from "../perms";
import { bare, fmtDate, plural } from "../util";
import type { AccessReview, AccessReviewItem, ReviewDecision } from "../types";
import { Rows } from "../moves";

export function AccessReviews({ org }: { org: string }) {
  const s = useSession();
  const res = useResource(() => api.accessReviews(org), [org]);
  const [starting, setStarting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const scopes = reviewScopes(s.org);

  if (res.data === null) return <Note icon="info">This portal version does not run access reviews yet. Ask your operator to update it.</Note>;
  const list = [...(res.data ?? [])].sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed") || b.createdAt - a.createdAt);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)", minWidth: 200 }}>Confirm, at least every quarter, that everyone who can reach your data still needs to. Each decision needs a reason for the activity log.</span>
        {scopes.length > 0 && !(res.data && list.length === 0) && <Button kind="primary" icon="shield" onClick={() => setStarting(true)}>Start access review</Button>}
      </div>
      <Async res={res} rows={3} isEmpty={(d) => !d || d.length === 0}
        empty={<EmptyState icon="shield" title="No access reviews yet" sub="Start one to go through who has access, person by person." action={scopes.length ? <Button kind="primary" onClick={() => setStarting(true)}>Start access review</Button> : undefined} />}>
        {() => (
          <Rows keys={list.map((r) => r.id)} class="portal-list" aria-label="Access reviews">
            {list.map((r) => {
              const p = reviewProgress(r.items, r);
              return (
                <li key={r.id} class="portal-row">
                  <button type="button" class="portal-rowbtn" onClick={() => setOpenId(r.id)}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span class="ell" style={{ display: "block", fontWeight: "var(--fw-semibold)" }}>{r.title || reviewScopeLabel(r, s.org)}</span>
                      <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>
                        {reviewScopeLabel(r, s.org)} · started {agoInline(r.createdAt)}{r.createdBy?.name ? ` by ${r.createdBy.name}` : ""}{r.dueAt && r.status !== "closed" ? ` · due ${fmtDate(r.dueAt)}` : ""}
                      </span>
                    </span>
                    {p.total > 0 && <span class="num muted portal-hide-narrow" style={{ fontSize: "var(--fs-meta)" }}>{p.decided} of {p.total}</span>}
                    {r.status === "closed" ? <Pill kind="neutral" icon="check">Closed</Pill> : <Pill kind="warn" dot>Open</Pill>}
                  </button>
                </li>
              );
            })}
          </Rows>
        )}
      </Async>
      {starting && <StartReview org={org} scopes={scopes} onClose={() => setStarting(false)} onStarted={async (r) => { setStarting(false); await res.reload(); setOpenId(r.id); }} />}
      {openId && <ReviewSheet key={JSON.stringify([s.account, s.me.user.id, org, openId])} org={org} id={openId} onClose={() => setOpenId(null)} onChanged={res.reload} />}
    </div>
  );
}

function StartReview({ org, scopes, onClose, onStarted }: { org: string; scopes: { value: string; label: string }[]; onClose: () => void; onStarted: (r: AccessReview) => Promise<void> }) {
  const [scope, setScope] = useState(scopes[0]?.value ?? "org");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, wrap] = useBusy();
  const closed = useRef(false);
  const starting = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };
  const start = () => {
    if (closed.current || starting.current) return;
    starting.current = true;
    return wrap(async () => {
      try {
        const r = await api.startAccessReview(org, {
          scopeKind: scope === "org" ? "org" : "workspace", ...(scope.startsWith("ws:") ? { scopeId: scope.slice(3) } : {}),
          ...(title.trim() ? { title: title.trim() } : {}), ...(due ? { dueAt: Date.parse(`${due}T23:59:59`) } : {}),
        });
        if (closed.current) return;
        toast("Access review started");
        await onStarted(r);
      } catch (e) {
        if (!closed.current) toast((e as Error).message, "error");
      } finally { starting.current = false; }
    });
  };
  return (
    <Dialog title="Start an access review" sub="Everyone with access is listed. Nothing changes until you close the review." width={460} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={start}>Start review</Button></>}>
      <Select label="Review access to" value={scope} options={scopes} disabled={busy} onChange={setScope} />
      <Field label="Name (optional)" disabled={busy} value={title} onInput={setTitle} placeholder="For example Q4 review" />
      <DateField label="Finish by (optional)" disabled={busy} value={due} onInput={setDue} />
    </Dialog>
  );
}

type DecisionDraft = { userId: string; context: string; decision: ReviewDecision; note: string };
const decisionContext = (review: AccessReview, item: AccessReviewItem) => JSON.stringify([
  review.scopeKind, review.scopeId, review.status, item.userId, item.name, item.email, item.role,
  item.decision, item.note, item.decidedAt, item.decidedBy?.id,
]);

function ReviewSheet({ org, id, onClose, onChanged }: { org: string; id: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const s = useSession();
  const res = useResource(async () => {
    const review = await api.accessReview(id);
    if (review.id !== id || (review.orgId && bare(review.orgId) !== bare(org))) {
      throw new Error("Portal did not return this access review.");
    }
    return review;
    // Only a change of the people here makes it look again: while it does, the reason that is being typed is out of sight.
  }, [id, org], false, ["members"]);
  const [deciding, setDeciding] = useState<DecisionDraft | null>(null);
  const [filter, setFilter] = useState<"all" | "left">("left");
  const [busy, wrap] = useBusy();
  const r = res.error || res.loading ? undefined : res.data;
  const decidingItem = deciding && r?.items?.find(item => item.userId === deciding.userId);
  const exactDecision = !!(deciding && r && r.status !== "closed" && decidingItem &&
    decisionContext(r, decidingItem) === deciding.context);
  useLayoutEffect(() => {
    if (r && deciding && !exactDecision) setDeciding(null);
  }, [r, deciding, exactDecision]);
  const beginDecision = (item: AccessReviewItem, decision: ReviewDecision) => {
    if (!r || r.status === "closed") return;
    setDeciding({ userId: item.userId, context: decisionContext(r, item), decision,
      note: item.decision === decision ? item.note ?? "" : "" });
  };

  const account = api.getAccount();
  const lifetime = useMemo(() => ({ controller: new AbortController(), pending: false }), [account, id]);
  useLayoutEffect(() => () => lifetime.controller.abort(), [lifetime]);
  const dismiss = () => { lifetime.controller.abort(); onClose(); };
  const items = r?.items ?? [];
  const p = reviewProgress(r?.items, r);
  const open = r?.status !== "closed";
  const shown = filter === "left" && open ? items.filter((i) => !i.decision) : items;
  const after = async () => { await res.reload(); await onChanged(); };

  const close = async () => {
    const { signal } = lifetime.controller;
    if (!r || !canCloseReview(r, r.items) || signal.aborted || lifetime.pending || account !== api.getAccount()) return;
    lifetime.pending = true;
    try {
      const confirmed = await confirmDialog({ title: "Close this review?", body: p.remove ? `${plural(p.remove, "person loses", "people lose")} access as recorded. The decisions and reasons stay in the activity log.` : "Everyone keeps their access. The decisions and reasons stay in the activity log.", confirmLabel: "Close review", danger: p.remove > 0, signal });
      if (!confirmed || signal.aborted || account !== api.getAccount()) return;
      await wrap(() => run({ done: "Access review closed", signal }, () => api.closeAccessReview(r.id), after));
    } finally { lifetime.pending = false; }
  };

  return (
    <Sheet title={r?.title || (r ? reviewScopeLabel(r, s.org) : "Access review")} sub={r ? `${reviewScopeLabel(r, s.org)} · started ${agoInline(r.createdAt)}` : undefined} width={560} onClose={dismiss}
      footer={r ? <>
        <span class="muted num" style={{ fontSize: "var(--fs-sm)" }}>{p.left ? `${p.left} left to decide` : open ? "Everyone is decided" : `Closed ${r.closedAt ? ago(r.closedAt) : ""}`}</span>
        <span style={{ flex: 1 }} />
        {open && <Button kind="primary" disabled={busy || !canCloseReview(r, r.items)} onClick={close}>Close review</Button>}
      </> : undefined}>
      {res.error && !r ? <ErrorState error={res.error} onRetry={res.reload} /> : !r ? <LoadingRows rows={5} /> : (
        <>
          <div class="portal-meter">
            <div role="img" aria-label={`${p.decided} of ${p.total} decided: ${p.keep} keep, ${p.remove} remove`}>
              <SegBar height={6} parts={[[p.keep, "var(--ok)"], [p.remove, "var(--danger)"], [p.left, "var(--fill2)"]]} />
            </div>
            <div class="muted num" style={{ fontSize: "var(--fs-meta)", display: "flex", gap: "var(--sp-25)" }} aria-hidden="true">
              <span>{p.keep} keep</span><span>{p.remove} remove</span><span style={{ marginLeft: "auto" }}>{p.decided} of {p.total} decided</span>
            </div>
          </div>
          {r.dueAt && open && <KV keyWidth={100} rows={[["Finish by", fmtDate(r.dueAt)]]} />}
          {open && items.length > 0 && (
            <div class="portal-toolbar">
              <Select<"all" | "left"> ariaLabel="People shown" width={180} value={filter} onChange={setFilter} options={[{ value: "left", label: "Left to decide" }, { value: "all", label: "Everyone" }]} />
            </div>
          )}
          {shown.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{items.length ? "Everyone here has a decision." : "Nobody has access in this scope."}</div> : (
            <Rows keys={shown.map((i) => i.userId)} view={filter} class="portal-list" aria-label="People in this review">
              {shown.map((i) => (
                <li key={i.userId} class="portal-row" style={{ alignItems: "flex-start", flexWrap: "wrap", padding: "var(--sp-2) 0" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                    <Who name={i.name || i.email} sub={`${i.email} · ${ROLE_LABEL[i.role as OrgRole] ?? i.role}`} />
                    {i.decision && (
                      <span class="muted" style={{ fontSize: "var(--fs-meta)", paddingLeft: "var(--sp-8)" }}>
                        <Pill kind={i.decision === "keep" ? "ok" : "danger"}>{i.decision === "keep" ? "Keep" : "Remove"}</Pill> {i.note}{i.decidedBy?.name ? ` · ${i.decidedBy.name}` : ""}
                      </span>
                    )}
                  </div>
                  {open && (
                    <span style={{ display: "inline-flex", gap: "var(--sp-2)", flex: "none" }}>
                      <Button size="sm" kind={i.decision === "keep" ? "primary" : undefined} onClick={() => beginDecision(i, "keep")} label={`Keep ${i.name || i.email}${i.decision === "keep" ? " (chosen)" : ""}`}>Keep</Button>
                      {(r.scopeKind === "workspace" || mayChangeMember(s.role, s.isOperator, i.role)) && <Button size="sm" kind={i.decision === "remove" ? "danger" : undefined} onClick={() => beginDecision(i, "remove")} label={`Remove ${i.name || i.email}${i.decision === "remove" ? " (chosen)" : ""}`}>Remove</Button>}
                    </span>
                  )}
                </li>
              ))}
            </Rows>
          )}
        </>
      )}
      {deciding && r && decidingItem && exactDecision && <DecideDialog review={r} item={decidingItem} draft={deciding} onClose={() => setDeciding(null)} onDone={async () => { setDeciding(null); await after(); }} />}
    </Sheet>
  );
}

function DecideDialog({ review, item, draft, onClose, onDone }: { review: AccessReview; item: AccessReviewItem; draft: DecisionDraft; onClose: () => void; onDone: () => Promise<void> }) {
  const { decision } = draft;
  const [note, paintNote] = useState(draft.note);
  const currentNote = useRef(note);
  const composing = useRef(false);
  const setNote = (value: string) => { draft.note = value; currentNote.current = value; paintNote(value); };
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const err = decisionError(decision, note);
  const who = item.name || item.email;
  const account = api.getAccount();
  const life = useMemo(() => ({ abort: new AbortController(), sending: false }), [account, review.id, item.userId, decision]);
  useLayoutEffect(() => () => life.abort.abort(), [life]);
  const close = () => { life.abort.abort(); onClose(); };
  const save = async () => {
    if (life.abort.signal.aborted || life.sending || composing.current || account !== api.getAccount()) return;
    setShow(true);
    const reason = currentNote.current.trim();
    if (decisionError(decision, reason)) return;
    life.sending = true;
    try {
      await wrap(() => run({ signal: life.abort.signal, done: decision === "keep" ? `${who} keeps access` : `${who} marked for removal` },
        () => api.decideAccessReview(review.id, item.userId, { decision, note: reason }), onDone));
    } finally { life.sending = false; }
  };
  return (
    <Dialog title={decision === "keep" ? `Keep ${who}?` : `Remove ${who}?`} sub={decision === "remove" ? "They lose access when the review is closed, not now." : undefined} width={440} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind={decision === "remove" ? "danger" : "primary"} disabled={busy} onClick={save}>{decision === "keep" ? "Record keep" : "Record removal"}</Button></>}>
      <div onCompositionStart={() => { if (!life.sending) composing.current = true; }}
        onCompositionEnd={event => {
          composing.current = false;
          if (!life.sending && event.target instanceof HTMLTextAreaElement) setNote(event.target.value);
        }}>
        <TextArea label="Reason" required invalid={show && !!err} describedBy="review-reason-e" rows={3} value={note} onInput={setNote} disabled={busy} placeholder={decision === "keep" ? "For example: on the support rota" : "For example: moved to another team"} />
      </div>
      <div class="hint" style={{ display: "flex", gap: "var(--sp-2)" }}>
        {show && err ? <span id="review-reason-e" role="alert" style={{ color: "var(--danger-ink)" }}>{err}</span> : <span>Kept in the activity log with your name.</span>}
        <span class="num" style={{ marginLeft: "auto" }}>{note.length} of {REVIEW_NOTE_MAX}</span>
      </div>
    </Dialog>
  );
}
