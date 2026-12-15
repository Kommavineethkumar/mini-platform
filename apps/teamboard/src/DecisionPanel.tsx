// Decision records in the task sheet (docs/PORTAL_API.md § Decision records).
// On a decision task: the version that applies now, the history (suggestions, approvals, superseded and declined
// versions), the work reviewed under it, and a form to suggest a new version. On any other task: the decisions
// this work was reviewed under, the version that applied then, and whether it still applies.
// The portal enforces every rule (who may suggest, approve or decline, which evidence a reader may open); the
// panel only hides buttons the reader cannot use.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, DateField, EmptyPanel, ErrorNote, Pill, ago } from "@mini/kit";
import { explain } from "./core";
import type { Person, Task } from "./core";
import type { BoardApi } from "./portal";
import { draftFrom, isDecision, versionState, workDecisionState } from "./decisions";
import type { DecisionEvidenceView, DecisionRecord, DecisionVersion, DecisionVersionIn, WorkDecision } from "./decisions";
import { confirmedAffectedWork, decisionImpactBinding, decisionImpactScope, type DecisionImpactBinding, type DecisionImpactScope, type ImpactWork } from "./decisionImpact";

function Evidence({ items }: { items: DecisionEvidenceView[] }) {
  if (items.length === 0) return <span class="muted">No evidence linked</span>;
  return (
    <ul class="dr-evidence">
      {items.map((e) => (
        <li key={`${e.kind}:${e.id}`}>
          {e.readable
            ? <>{e.kind === "task" ? "Task" : "Snapshot"}: {e.title}</>
            : <span class="muted">{e.kind === "task" ? "A task" : "A snapshot"} you can no longer open</span>}
        </li>
      ))}
    </ul>
  );
}

function VersionBody({ v }: { v: DecisionVersion }) {
  return (
    <div class="dr-body">
      <div><b>{v.outcome}</b></div>
      {v.rationale && <div class="dr-rationale">{v.rationale}</div>}
      <div class="muted">Owner {v.owner.name} · written by {v.createdBy.name} {ago(v.createdAt)}{v.reviewDate ? ` · review by ${v.reviewDate}` : ""}</div>
      <Evidence items={v.evidence} />
    </div>
  );
}

type DecisionRecordTarget = { task: string; workspace: string; project: string | null };

function isDecisionVersion(v: DecisionVersion | null | undefined, task: string): v is DecisionVersion {
  return !!v && v.taskId === task && Number.isSafeInteger(v.version) && v.version > 0 &&
    typeof v.owner?.name === "string" && typeof v.createdBy?.name === "string" && typeof v.outcome === "string" &&
    Array.isArray(v.evidence) && v.evidence.every(e => !!e);
}

function exactDecisionEnvelope(record: DecisionRecord | null, target: DecisionRecordTarget): record is DecisionRecord {
  return !!record && record.decision?.taskId === target.task && record.decision.workspaceId === target.workspace &&
    record.decision.projectId === target.project && typeof record.canSuggest === "boolean" &&
    Array.isArray(record.versions) && record.versions.every(v => isDecisionVersion(v, target.task)) &&
    Array.isArray(record.reviewedWork) && record.reviewedWork.every(w => !!w) &&
    (record.current === null ? !record.versions.some(v => v.current) : isDecisionVersion(record.current, target.task));
}

function exactCheckedDecision(record: DecisionRecord | null, scope: DecisionImpactScope): record is DecisionRecord {
  if (!exactDecisionEnvelope(record, scope)) return false;
  const current = record.current;
  const active = record.versions.filter(v => v.current);
  return current === null ||
    current.status === "approved" && current.current === true && current.superseded === false &&
      active.length === 1 && active[0]?.version === current.version && active[0].status === "approved" &&
      record.versions.filter(v => v.version === current.version).length === 1;
}

/** Portal appends a numbered suggestion and echoes the fields as stored. A fulfilled POST alone is not a receipt. */
function confirmsSuggestion(reply: unknown, taskId: string, authorId: string, prior: number, sent: DecisionVersionIn): boolean {
  const v = (reply as { version?: Partial<DecisionVersion> } | null)?.version;
  // Match Portal's trim, optional date, and first-occurrence ordering for unique evidence links.
  const trim = (value: string) => value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
  const evidence = [...new Set(sent.evidence.map(e => JSON.stringify([e.kind, trim(e.id)])))];
  const rows = v?.evidence;
  return !!v && v.taskId === taskId && v.createdBy?.id === authorId &&
    typeof v.version === "number" && Number.isSafeInteger(v.version) && v.version > prior &&
    v.status === "suggested" && v.baseVersion === sent.baseVersion && v.owner?.id === trim(sent.ownerId) &&
    v.outcome === trim(sent.outcome) && v.rationale === trim(sent.rationale) && v.reviewDate === (trim(sent.reviewDate ?? "") || null) &&
    Array.isArray(rows) && evidence.length === rows.length &&
    evidence.every((link, i) => JSON.stringify([rows[i]?.kind, rows[i]?.id]) === link);
}

/** The record of a task labelled "Decision". */
type RecordProps = { task: Task; api: BoardApi; meId: string; people: Person[]; tasks: Task[];
  draftDirty?: { current: boolean }; maySubmitDraft?: () => boolean;
};

export function DecisionRecordPanel(p: RecordProps) {
  return <DecisionRecordView key={JSON.stringify([p.task.workspaceId, p.task.projectId, p.task.id, p.meId])} {...p} />;
}

function DecisionRecordView({ task, api, meId, people, tasks, draftDirty, maySubmitDraft }: RecordProps) {
  const [rec, setRec] = useState<DecisionRecord | null>(null);
  const confirmedVersion = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  type Check = "draft" | "record";
  type Read = { status: "loading" | "ready" } | { status: "failed"; message: string; check?: Check };
  const [read, paintRead] = useState<Read>({ status: "loading" });
  const currentRead = useRef<Read>(read);
  const readFlight = useRef(false);
  const setRead = (value: Read) => { currentRead.current = value; paintRead(value); };
  const [draft, renderDraft] = useState<DecisionVersionIn | null>(null);
  const live = useRef(true);
  useLayoutEffect(() => () => { live.current = false; if (draftDirty) draftDirty.current = false; }, [draftDirty]);
  const latest = useRef<DecisionVersionIn | null>(null);
  const baseline = useRef<DecisionVersionIn | null>(null);
  const composing = useRef(new Set<"outcome" | "rationale">());
  const acting = useRef(false);
  type ConfirmedRecord = { scope: DecisionImpactScope; value: DecisionRecord };
  type ImpactRequest = { from: ConfirmedRecord; binding: DecisionImpactBinding; waiting: boolean };
  type Impact = { state: "closed" } | { state: "waiting" | "unavailable"; request: ImpactRequest } |
    { state: "ready"; request: ImpactRequest; rows: ImpactWork[] };
  const recordForImpact = useRef<ConfirmedRecord>();
  const impactRequest = useRef<ImpactRequest>();
  const scopeVisit = useRef(0);
  type DraftVisit = { scope: DecisionImpactScope; visit: number };
  const draftVisit = useRef<DraftVisit>();
  const [impact, setImpact] = useState<Impact>({ state: "closed" });
  const scopeNow = () => decisionImpactScope(mini.context, task, meId);
  const currentDraftVisit = (from: DraftVisit) => draftVisit.current === from && latest.current !== null &&
    scopeVisit.current === from.visit && scopeNow()?.key === from.scope.key;
  const closeImpact = () => { impactRequest.current = undefined; setImpact({ state: "closed" }); };
  useLayoutEffect(() => {
    let key = scopeNow()?.key;
    const off = mini.on("context", () => {
      const next = scopeNow()?.key;
      if (next === key) return;
      key = next;
      scopeVisit.current++;
      recordForImpact.current = undefined;
      closeImpact();
    });
    return () => { off(); scopeVisit.current++; impactRequest.current = undefined; recordForImpact.current = undefined; };
  }, [api]);

  const setDraft = (next: DecisionVersionIn | null) => {
    if (!next) { composing.current.clear(); baseline.current = null; draftVisit.current = undefined; }
    if (draftDirty) draftDirty.current = !!next && (composing.current.size > 0 || JSON.stringify(next) !== JSON.stringify(baseline.current));
    latest.current = next;
    renderDraft(next);
  };
  const editDraft = (update: (draft: DecisionVersionIn) => DecisionVersionIn) => {
    if (!acting.current && latest.current) setDraft(update(latest.current));
  };

  const beginText = (field: "outcome" | "rationale") => {
    if (!latest.current || acting.current) return;
    composing.current.add(field);
    if (draftDirty) draftDirty.current = true;
  };
  const finishText = (field: "outcome" | "rationale", text: string) => {
    if (composing.current.delete(field)) editDraft(d => ({ ...d, [field]: text }));
  };

  const load = async (check?: Check) => {
    if (!live.current || readFlight.current) return;
    const scope = scopeNow(), visit = scopeVisit.current;
    const origin = check === "draft" ? draftVisit.current : undefined;
    if (check && (!scope || acting.current || typeof mini.request !== "function")) return;
    if (check === "draft" && (!origin || !currentDraftVisit(origin))) return;
    if (check === "record" && latest.current) return;
    readFlight.current = true;
    const active = () => live.current && (!check || (origin ? currentDraftVisit(origin) :
      !latest.current && visit === scopeVisit.current && scopeNow()?.key === scope?.key));
    recordForImpact.current = undefined;
    closeImpact();
    const waiting: Read = { status: "loading" };
    setRead(waiting);
    try {
      const value = check && scope
        ? await mini.request<DecisionRecord>("GET", `/api/v1/portal/${encodeURIComponent(scope.account)}/tasks/${encodeURIComponent(scope.task)}/decision`, undefined, { cache: "no-store" })
        : await api.decision(task.id);
      if (!active()) return;
      const exact = check && scope ? exactCheckedDecision(value, scope) :
        exactDecisionEnvelope(value, { task: task.id, workspace: task.workspaceId, project: task.projectId });
      if (!exact) throw new Error("Mini could not confirm the current version for this decision.");
      if (scope && visit === scopeVisit.current && scopeNow()?.key === scope.key) recordForImpact.current = { scope, value };
      confirmedVersion.current = value.current?.version ?? null;
      setRec(value); setRead({ status: "ready" });
    } catch (e) {
      if (active()) setRead({ status: "failed", message: explain(e), check });
    } finally {
      readFlight.current = false;
      if (check && live.current && currentRead.current === waiting) {
        setRead({ status: "failed", check, message: check === "draft"
          ? "The draft or its decision view changed while checking. Nothing was sent."
          : "The decision view changed while checking." });
      }
    }
  };
  useEffect(() => { void load(); }, []);

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    if (!live.current || acting.current || currentRead.current.status !== "ready") return;
    acting.current = true;
    closeImpact();
    setBusy(true);
    setError(null);
    try {
      try { await fn(); if (live.current) after?.(); }
      catch (e) {
        if (live.current) await load();
        if (live.current) setError(explain(e));
        return;
      }
      if (live.current) await load();
    } finally { acting.current = false; if (live.current) setBusy(false); }
  };

  const impactRecord = recordForImpact.current;
  const exactScope = impactRecord && impactRecord.value === rec && scopeNow()?.key === impactRecord.scope.key ? impactRecord : undefined;
  const shownImpact = impact.state !== "closed" && impact.request === impactRequest.current && impact.request.from === exactScope
    ? impact : undefined;
  const previewImpact = async (from: ConfirmedRecord, binding: DecisionImpactBinding) => {
    if (!live.current || acting.current || currentRead.current.status !== "ready" || recordForImpact.current !== from ||
        scopeNow()?.key !== from.scope.key || typeof mini.request !== "function" ||
        (impactRequest.current?.from === from && impactRequest.current.binding.version === binding.version && impactRequest.current.waiting)) return;
    const request = { from, binding, waiting: true };
    impactRequest.current = request;
    setImpact({ state: "waiting", request });
    const current = () => live.current && !acting.current && currentRead.current.status === "ready" &&
      impactRequest.current === request && recordForImpact.current === from && scopeNow()?.key === from.scope.key;
    try {
      const reply = await mini.request<unknown>("GET", `/api/v1/portal/${encodeURIComponent(from.scope.account)}/tasks/${encodeURIComponent(from.scope.task)}/decision`, undefined, { cache: "no-store" });
      if (!current()) return;
      const rows = confirmedAffectedWork(reply, from.scope, binding);
      setImpact(rows ? { state: "ready", request, rows } : { state: "unavailable", request });
    } catch {
      if (current()) setImpact({ state: "unavailable", request });
    } finally { request.waiting = false; }
  };

  const readStatus = read.status === "failed" ? <>
    <ErrorNote error={read.message} />
    {(read.check !== "draft" || !draft) && <Button size="sm" disabled={busy} onClick={() => {
      const current = currentRead.current;
      if (!acting.current && current.status === "failed" && (current.check !== "draft" || !latest.current)) {
        void load(current.check === "record" ? "record" : undefined);
      }
    }}>Retry decision record</Button>}
  </> : read.status === "loading" ? <span class="muted" role="status">Checking decision record…</span> : null;
  if (!rec) return <section class="dr" aria-label="Decision record"><div class="cap">Decision record</div>{readStatus}</section>;
  const unavailable = read.status !== "ready";

  const cur = rec.current;
  const currentVersion = cur?.version ?? null;
  const draftNeedsBaseReview = !!draft && draft.baseVersion !== currentVersion;
  const canCheckDraft = !!draftVisit.current && currentDraftVisit(draftVisit.current);
  const draftVisitExpired = !!draftVisit.current && !canCheckDraft;
  const evidenceChoices = tasks.filter((t) => t.id !== task.id);
  const visibleEvidenceIds = new Set(evidenceChoices.map(t => t.id));
  const unavailableEvidence = draft?.evidence.filter(e => e.kind === "task" && !visibleEvidenceIds.has(e.id)) ?? [];
  const removeTaskEvidence = (id: string) => editDraft(d => ({
    ...d, evidence: d.evidence.filter(e => e.kind !== "task" || e.id !== id),
  }));
  const toggleEvidence = (id: string) => editDraft(d => ({
    ...d,
    evidence: d.evidence.some((e) => e.kind === "task" && e.id === id) ? d.evidence.filter((e) => !(e.kind === "task" && e.id === id)) : [...d.evidence, { kind: "task", id }],
  }));

  return (
    <section class="dr" aria-label="Decision record">
      <div class="cap">Decision record</div>
      {!draft && !unavailable && scopeNow() && typeof mini.request === "function" &&
        <Button size="sm" disabled={busy} onClick={() => void load("record")}>Check current decision</Button>}
      {unavailable && <div><span class="muted">Last confirmed decision record. </span>{readStatus}</div>}
      {cur
        ? <div class={`approval ok${cur.reviewDue ? " due" : ""}`} role="status"><span class="approval-note">{unavailable ? "Last confirmed" : "Applies now"} · version {cur.version}</span><VersionBody v={cur} />{cur.reviewDue && <span>Review date {cur.reviewDate} has passed. Revisit this decision.</span>}</div>
        : <EmptyPanel size="inline" icon={null} class="tb-flush" title={unavailable ? "No approved version in the last confirmed record." : "No version has been approved yet."} />}

      {rec.versions.length > 0 && (
        <details class="dr-history" open={rec.versions.some((v) => v.status === "suggested")}>
          <summary>History · {rec.versions.length} version{rec.versions.length === 1 ? "" : "s"}</summary>
          <ol reversed>
            {rec.versions.map((v) => {
              const binding = exactScope && v.status === "suggested" ? decisionImpactBinding(rec, exactScope.scope, v.version) : undefined;
              const ownImpact = shownImpact?.request.binding.version === v.version ? shownImpact : undefined;
              return <li key={v.version} class={`dr-version ${v.status}`}>
                <div><Pill kind={v.current ? "ok" : v.status === "suggested" ? "warn" : "neutral"}>Version {v.version}</Pill> {unavailable && v.current ? "Last confirmed approved version" : versionState(v)}</div>
                {!v.current && <VersionBody v={v} />}
                {v.status === "suggested" && v.canDecide && (
                  <div class="t-labels">
                    {!v.stale && <Button size="sm" kind="primary" icon="check" disabled={busy || unavailable} onClick={() => void act(() => api.decideDecision(task.id, v.version, "approve"))}>Approve</Button>}
                    <Button size="sm" disabled={busy || unavailable} onClick={() => void act(() => api.decideDecision(task.id, v.version, "decline"))}>Decline</Button>
                    {binding && exactScope && <Button size="sm" disabled={busy || unavailable || ownImpact?.state === "waiting"}
                      onClick={() => void previewImpact(exactScope, binding)}>Preview affected work</Button>}
                  </div>
                )}
                {ownImpact && <section class="dr-work" aria-label="Affected work preview">
                  {ownImpact.state === "waiting" ? <p role="status">Checking affected work…</p> :
                    ownImpact.state === "ready" ? <>
                      <p>Approving version {ownImpact.request.binding.version} would supersede version {ownImpact.request.binding.base}.</p>
                      {ownImpact.rows.length ? <ul>{ownImpact.rows.map(row => <li key={row.id}>{row.title}</li>)}</ul>
                        : <p>No visible task reviews on this version.</p>}
                      <p class="muted">Read-only preview. Nothing was changed.</p>
                    </> : <p role="status">Affected work is unavailable for this suggestion.</p>}
                  <Button size="sm" onClick={() => { if (impactRequest.current === ownImpact.request) closeImpact(); }}>Close preview</Button>
                </section>}
              </li>;
            })}
          </ol>
        </details>
      )}

      {rec.reviewedWork.length > 0 && (
        <div class="dr-work">
          <div class="muted">Work reviewed under this decision</div>
          <ul>
            {rec.reviewedWork.map((w) => (
              <li key={`${w.kind}:${w.id}:${w.version}`}>
                {w.title} · version {w.version} · {unavailable
                  ? (w.stillApplies ? "Last confirmed: applied" : "Last confirmed: superseded")
                  : (w.stillApplies ? "still applies" : "superseded since")}
              </li>
            ))}
          </ul>
        </div>
      )}

      {rec.canSuggest && !draft && <Button size="sm" icon="edit" disabled={busy || unavailable} onClick={() => {
        if (acting.current || currentRead.current.status !== "ready") return;
        const next = draftFrom(cur, meId);
        baseline.current = next;
        draftVisit.current = exactScope ? { scope:exactScope.scope, visit:scopeVisit.current } : undefined;
        setDraft(next);
      }}>{cur ? "Suggest a change" : "Suggest the decision"}</Button>}
      {draft && (
        <form class="dr-form" onSubmit={(e) => {
          e.preventDefault();
          const exact = latest.current;
          if ((!draftVisit.current || currentDraftVisit(draftVisit.current)) && (maySubmitDraft?.() ?? true) &&
            rec.canSuggest && composing.current.size === 0 && exact?.outcome.trim() && exact.baseVersion === confirmedVersion.current) {
            const prior = rec.versions.reduce((latest, version) => Math.max(latest, version.version), exact.baseVersion ?? 0);
            void act(async () => {
              const reply = await api.suggestDecision(task.id, exact);
              if (!confirmsSuggestion(reply, task.id, meId, prior, exact)) {
                throw new Error("Team Board could not confirm your suggestion. Your draft is still here. Check History before trying again.");
              }
            }, () => { if (latest.current === exact) setDraft(null); });
          }
        }}>
          {canCheckDraft && <Button size="sm" type="button" disabled={busy || read.status === "loading"}
            onClick={() => void load("draft")}>Check current decision</Button>}
          {draftNeedsBaseReview && <>
            <p role="status">The current decision changed. Review it above before updating the base of this draft. Your edits will stay.</p>
            <Button size="sm" type="button" disabled={busy || unavailable || draftVisitExpired || !rec.canSuggest} onClick={() => {
              if (currentRead.current.status !== "ready" || confirmedVersion.current !== currentVersion ||
                  (draftVisit.current && !currentDraftVisit(draftVisit.current))) return;
              editDraft(d => ({ ...d, baseVersion: currentVersion }));
              setError(null);
            }}>{currentVersion === null ? "Use current decision record as draft base" : `Use version ${currentVersion} as draft base`}</Button>
          </>}
          <label class="lbl" for="dr-outcome">Outcome</label>
          <input id="dr-outcome" class="inp" readOnly={busy} required maxLength={2000} value={draft.outcome}
            onCompositionStart={() => beginText("outcome")} onCompositionEnd={e => finishText("outcome", e.currentTarget.value)} onInput={(e) => editDraft(d => ({ ...d, outcome: (e.target as HTMLInputElement).value }))} />
          <label class="lbl" for="dr-rationale">Rationale</label>
          <textarea id="dr-rationale" class="inp notes" readOnly={busy} rows={3} maxLength={10000} value={draft.rationale}
            onCompositionStart={() => beginText("rationale")} onCompositionEnd={e => finishText("rationale", e.currentTarget.value)} onInput={(e) => editDraft(d => ({ ...d, rationale: (e.target as HTMLTextAreaElement).value }))} />
          <label class="lbl" for="dr-owner">Owner</label>
          <select id="dr-owner" class="inp" disabled={busy} value={draft.ownerId} onChange={(e) => editDraft(d => ({ ...d, ownerId: (e.target as HTMLSelectElement).value }))}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.id === meId ? `${p.name} (you)` : p.name}</option>)}
          </select>
          <DateField width={200} label="Review by (optional)" value={draft.reviewDate ?? ""} disabled={busy} onInput={(v) => editDraft(d => ({ ...d, reviewDate: v || null }))} />
          {(evidenceChoices.length > 0 || unavailableEvidence.length > 0) && (
            <fieldset class="dr-pick" disabled={busy}>
              <legend class="lbl">Evidence from this board</legend>
              {evidenceChoices.map((t) => (
                <Checkbox key={t.id} checked={draft.evidence.some((e) => e.kind === "task" && e.id === t.id)} onChange={() => toggleEvidence(t.id)} label={t.title} />
              ))}
              {unavailableEvidence.map((e, index) => (
                <div key={e.id}>
                  <span>A selected task is no longer listed on this board.</span>{" "}
                  <Button type="button" size="sm" onClick={() => removeTaskEvidence(e.id)}>
                    Remove unavailable task evidence{unavailableEvidence.length > 1 ? ` ${index + 1}` : ""}
                  </Button>
                </div>
              ))}
            </fieldset>
          )}
          <div class="t-labels">
            <Button size="sm" kind="primary" type="submit" disabled={busy || unavailable || draftVisitExpired || draftNeedsBaseReview || !rec.canSuggest || !draft.outcome.trim()}>Suggest</Button>
            <Button size="sm" disabled={busy} onClick={() => { if (!acting.current) setDraft(null); }}>Cancel</Button>
          </div>
        </form>
      )}
      <ErrorNote error={error} />
    </section>
  );
}

/** On ordinary work: the decisions it was reviewed under, and a way to record a review under a board decision. */
type WorkDecisionProps = { task: Task; api: BoardApi; tasks: Task[]; canEdit: boolean };

export function WorkDecisionsPanel(p: WorkDecisionProps) {
  return <WorkDecisionsView key={JSON.stringify([p.task.workspaceId, p.task.projectId, p.task.id, p.canEdit])} {...p} />;
}

function WorkDecisionsView({ task, api, tasks, canEdit }: WorkDecisionProps) {
  const [items, setItems] = useState<WorkDecision[] | null>(null);
  const [recordedReview, setRecordedReview] = useState<{ title: string; version: number; added: boolean }>();
  const [error, setError] = useState<string | null>(null);
  // A failed background load is secondary to the sheet, so it is a quiet status line rather than an alert;
  // only a failed action the person took (recording a review) is announced with ErrorNote.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pick, renderPick] = useState("");
  const selected = useRef("");
  const setPick = (id: string) => { selected.current = id; renderPick(id); };
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const live = useRef(true);
  const readFlight = useRef(false);
  const verifiedRead = useRef(false);
  const [reading, setReading] = useState(true);
  const retryFresh = useRef(false);
  const viewKey = () => {
    const c = mini.context;
    return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
  };
  const openedView = useRef(viewKey()).current;
  const visit = useRef(0);
  const currentApi = useRef(api);
  currentApi.current = api;
  useLayoutEffect(() => {
    let key = viewKey();
    const off = mini.on("context", () => {
      const next = viewKey();
      if (next !== key) { key = next; visit.current++; }
    });
    return () => { live.current = false; off(); };
  }, []);
  const historyAccount = () => {
    const c = mini.context;
    const orgId = (task as Task & { orgId?: string }).orgId;
    if (!c?.account || !c.org || !task.id || !task.workspaceId || typeof mini.request !== "function" || viewKey() !== openedView ||
        (c.workspace !== task.workspaceId && c.workspace !== `${c.account}/${task.workspaceId}`) ||
        (orgId && c.org !== orgId && c.org !== `${c.account}/${orgId}`) ||
        (task.projectId ? c.project !== task.projectId && c.project !== `${c.account}/${task.projectId}` : !!c.project)) return;
    return c.account;
  };

  const load = async (fresh = false) => {
    if (!live.current || readFlight.current) return;
    const account = fresh ? historyAccount() : undefined;
    if (fresh && (!account || currentApi.current !== api)) return;
    const fromVisit = visit.current;
    const current = () => live.current && (!fresh ||
      (fromVisit === visit.current && currentApi.current === api && historyAccount() === account));
    readFlight.current = true;
    retryFresh.current = fresh;
    verifiedRead.current = false;
    setReading(true);
    try {
      // An explicit check must not borrow an already in-flight Relay read from another view.
      const d = account
        ? (await mini.request<{ decisions: WorkDecision[] }>("GET", `/api/v1/portal/${encodeURIComponent(account)}/tasks/${encodeURIComponent(task.id)}/decisions`,
          undefined, { cache: "no-store" }))?.decisions
        : await api.taskDecisions(task.id);
      if (!Array.isArray(d)) throw new Error("Portal did not return the task’s review history.");
      if (current()) { verifiedRead.current = true; setItems(d); setLoadError(null); }
    } catch (e) { if (current()) setLoadError(explain(e)); }
    finally {
      readFlight.current = false;
      if (live.current) {
        if (!current()) setLoadError("The task view changed while checking review history.");
        setReading(false);
      }
    }
  };
  useEffect(() => { void load(); }, []);

  const decisions = tasks.filter((t) => t.id !== task.id && isDecision(t));
  const canRecord = canEdit && decisions.length > 0;
  const availablePick = decisions.some(d => d.id === pick) ? pick : "";
  useLayoutEffect(() => {
    // A previously removed decision should not come back as an already chosen option.
    if (pick && !availablePick && selected.current === pick) setPick("");
  }, [pick, availablePick]);
  if ((items?.length ?? 0) === 0 && !canRecord && !recordedReview && !error && !loadError) return null;

  const record = async () => {
    const exact = selected.current;
    if (!live.current || !canEdit || active.current || !verifiedRead.current) return;
    const decision = decisions.find(d => d.id === exact);
    if (!decision) return;
    const title = decision.title;
    active.current = true;
    setBusy(true);
    setError(null);
    setRecordedReview(undefined);
    try {
      const reply = await api.recordDecisionReview(exact, "task", task.id) as {
        review?: { kind?: unknown; id?: unknown; version?: unknown; added?: unknown };
      } | null | undefined;
      if (live.current) {
        const receipt = reply?.review;
        // The request URL selects the decision; the reply acknowledges the exact work target and version.
        if (receipt?.kind === "task" && receipt.id === task.id && typeof receipt.version === "number" &&
            Number.isSafeInteger(receipt.version) && receipt.version > 0 && typeof receipt.added === "boolean") {
          setPick("");
          setRecordedReview({ title, version: receipt.version, added: receipt.added });
        } else {
          setError("Team Board could not confirm this review. Your selection is still here. Check the review history before recording it again.");
        }
      }
    } catch (e) { if (live.current) setError(explain(e)); }
    finally {
      if (live.current) await load();
      active.current = false;
      if (live.current) setBusy(false);
    }
  };

  const historyCurrent = !reading && !loadError;
  const hasHistoryToCheck = items !== null && (items.length > 0 || canRecord);
  return (
    <section class="dr" aria-label="Decisions this work follows">
      <div class="cap">Decisions</div>
      {hasHistoryToCheck && !loadError && historyAccount() && <Button size="sm" disabled={busy || reading}
        onClick={() => { if (!active.current && verifiedRead.current) void load(true); }}>Check review history</Button>}
      {recordedReview && <div class="muted" role="status">Review {recordedReview.added ? "recorded" : "already recorded"} under decision “{recordedReview.title}”, version {recordedReview.version}.</div>}
      {reading && !loadError && hasHistoryToCheck && (
        <div class="muted" role="status">{items?.length ? "Checking review history. Showing the last confirmed reviews." : "Checking review history…"}</div>
      )}
      {items && items.length > 0 && (
        <ul class="dr-work">
          {items.map((w) => {
            const s = historyCurrent ? workDecisionState(w) : undefined;
            return (
              <li key={w.decision.taskId}>
                <b>{w.decision.title}</b> <Pill kind={s ? (s.applies ? "ok" : "warn") : "neutral"}>{s ? (s.applies ? "Applies" : "Changed") : "Last confirmed"}</Pill>
                <div class="muted">{s?.text ?? `Reviewed under version ${w.reviewedUnder.version}`} · reviewed {ago(w.reviewedAt)}</div>
                <details>
                  <summary>Version that applied when reviewed</summary>
                  <VersionBody v={w.reviewedUnder} />
                </details>
                {w.current && !w.stillApplies && <div><span class="muted">{historyCurrent ? "Applies now:" : "Last confirmed applied version:"}</span><VersionBody v={w.current} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      {canRecord && (
        <div class="t-labels">
          <select class="inp" aria-label="Decision this work was reviewed under" value={availablePick} disabled={busy} onChange={(e) => { if (!active.current) setPick(e.currentTarget.value); }}>
            <option value="">Reviewed under a decision…</option>
            {decisions.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
          <Button size="sm" disabled={busy || reading || !!loadError || !availablePick} onClick={() => void record()}>Record review</Button>
        </div>
      )}
      {loadError && <>
        <div class="muted" role="status">Decisions could not be loaded: {loadError}{items?.length ? " Showing the last confirmed reviews." : ""}</div>
        <Button size="sm" disabled={busy || reading} onClick={() => { if (!active.current && !verifiedRead.current) void load(retryFresh.current); }}>Retry review history</Button>
      </>}
      <ErrorNote error={error} />
    </section>
  );
}
