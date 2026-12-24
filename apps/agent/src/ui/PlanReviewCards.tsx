// The plan a plan-mode run produced (approve it, or send it back with feedback) and the report of a review-mode run
// (findings by severity, each with a way to ask for the fix). The callbacks are optional: without them the cards only show.
import { Button, Chip, ChipGroup, type ChipTone, Icon, Pill, StepsBar } from "@mini/kit";
import { Fragment, type JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { stableStringify } from "../core/stall";
import type { Mode, PlanArtifact, PlanStep, ReviewFinding, ReviewReport } from "../core/types";
import { Markdown } from "./markdown";
import { PathName } from "./PathName";

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

const card: JSX.CSSProperties = { border: "1px solid var(--agent-line)", borderRadius: "var(--r-xl)", background: "var(--raised)", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", minWidth: 0 };
const headRow: JSX.CSSProperties = { display: "flex", alignItems: "flex-start", gap: "var(--sp-2)", minWidth: 0 };
const titleStyle: JSX.CSSProperties = { flex: 1, minWidth: 0, fontWeight: 650, fontSize: "var(--fs-body)", overflowWrap: "anywhere" };
const meta: JSX.CSSProperties = { fontSize: "var(--fs-meta)", color: "var(--muted)" };
const filePill: JSX.CSSProperties = { fontFamily: "var(--mono)", fontSize: "var(--fs-micro)", padding: "1px var(--sp-15)", borderRadius: "var(--r-pill)", background: "var(--wash)", color: "var(--muted)", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const toggle: JSX.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5, border: 0, background: "transparent", padding: "var(--sp-05) 0", color: "var(--muted)", fontSize: "var(--fs-meta)", cursor: "pointer" };

// ---------------------------------------------------------------- plan

const PLAN_STATUS: Record<PlanArtifact["status"], { label: string; kind: PillKind }> = {
  draft: { label: "Draft", kind: "agent" },
  approved: { label: "Approved", kind: "ok" },
  executing: { label: "Executing", kind: "progress" },
  completed: { label: "Completed", kind: "ok" },
  revised: { label: "Revised", kind: "neutral" },
};
const STEP_SPOKEN: Record<PlanStep["status"], string> = { done: "done", in_progress: "in progress", pending: "to do", blocked: "blocked" };

function StepMark({ status }: { status: PlanStep["status"] }) {
  const done = status === "done";
  const going = status === "in_progress";
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 14, height: 14, borderRadius: "var(--r-xs)", flex: "none", border: `1.5px solid ${done ? "var(--ok-ink)" : going ? "var(--agent)" : "var(--muted)"}`, background: done ? "var(--ok-wash)" : "transparent", color: "var(--ok-ink)" }}>
      {done ? <Icon name="check" size={9} stroke={2} /> : going ? <span style={{ width: 6, height: 6, borderRadius: "var(--r-round)", background: "var(--agent)" }} /> : null}
    </span>
  );
}

export interface PlanCardProps {
  plan: PlanArtifact;
  /** Approve the draft and run it; `"full"` runs it without asking at each step. */
  onApprovePlan?: (mode?: Mode) => boolean | Promise<boolean>;
  /** Send the draft back with what to change. */
  onRevisePlan?: (feedback: string) => boolean | Promise<boolean>;
  busy?: boolean;
}

const SKILL_RUNNING: { label: string; kind: PillKind } = { label: "Working", kind: "progress" };
const SKILL_STOPPED: { label: string; kind: PillKind } = { label: "Stopped", kind: "neutral" };

export function PlanCard(props: PlanCardProps) {
  const { id, title, summary, createdAt, steps, risks } = props.plan;
  // The approval can be recorded before its follow-up is confirmed; a status update is not a new draft.
  const revision = stableStringify([id, title, summary, createdAt, steps?.map(({ id, text, files, verification }) => ({ id, text, files, verification })), risks]);
  return <PlanDecisionCard key={revision} {...props} />;
}

function PlanDecisionCard({ plan, onApprovePlan, onRevisePlan, busy }: PlanCardProps) {
  const [risksOpen, setRisksOpen] = useState(false);
  const [revising, showRevision] = useState(false);
  const revisionOpen = useRef(false);
  const revisionTrigger = useRef<HTMLButtonElement>();
  const setRevising = (open: boolean) => {
    revisionOpen.current = open;
    composingFeedback.current = false;
    if (!open) revisionTrigger.current = undefined;
    showRevision(open);
  };
  const [feedback, setFeedback] = useState("");
  const attemptedFeedback = useRef(false);
  const [sent, setSent] = useState("");
  const [checking, setChecking] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState("");
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const decided = useRef(false);
  const composingFeedback = useRef(false);
  const steps = plan.steps ?? [];
  const done = steps.filter((s) => s.status === "done").length;
  const current = steps.findIndex((s) => s.status === "in_progress");
  // A skill's own steps are shown as progress. Nobody approved a plan, so the plan's words would mislead.
  const st = plan.skill && plan.status !== "completed" ? (busy ? SKILL_RUNNING : done === steps.length ? PLAN_STATUS.completed : SKILL_STOPPED) : PLAN_STATUS[plan.status] ?? PLAN_STATUS.draft;
  const risks = (plan.risks ?? []).filter(Boolean);
  const canAct = plan.status === "draft" && !sent && (!!onApprovePlan || !!onRevisePlan);
  const decide = async (submit: () => boolean | Promise<boolean>, accepted: () => void, action: "approval" | "revision request") => {
    if (!mounted.current) return;
    decided.current = true;
    setChecking(true);
    setUnconfirmed("");
    const uncertain = () => {
      if (!mounted.current) return;
      decided.current = false;
      setUnconfirmed(`Mini couldn’t confirm this ${action}. Check the current plan and chat before deciding again.`);
    };
    try {
      const outcome = await submit();
      if (!mounted.current) return;
      if (outcome === false) uncertain();
      else accepted();
    } catch {
      uncertain();
    } finally {
      if (mounted.current) setChecking(false);
    }
  };
  const approve = (mode?: Mode) => {
    if (!canAct || busy || decided.current || !onApprovePlan) return;
    void decide(() => onApprovePlan(mode), () => {
      setSent(mode === "full" ? "Approved. Starting the plan without asking at each step…" : "Approved. Starting the plan…");
    }, "approval");
  };
  const revise = (value: string) => {
    const t = value.trim();
    if (!canAct || !revisionOpen.current || !t || busy || decided.current || composingFeedback.current || !onRevisePlan) return;
    attemptedFeedback.current = true;
    void decide(() => onRevisePlan(t), () => {
      setSent("Sent back for changes.");
      setRevising(false);
    }, "revision request");
  };
  const decisionStatus = checking ? "Checking the plan…" : unconfirmed || sent;
  return (
    <section class="plan-card" aria-label={`Plan: ${plan.title}`} style={card}>
      <div style={headRow}>
        <Icon name="list" size={14} color="var(--agent)" style={{ marginTop: "var(--sp-05)", flex: "none" }} />
        <div style={titleStyle}>{plan.title || "Plan"}</div>
        <Pill kind={st.kind} dot={plan.status === "executing" && st !== SKILL_STOPPED}>{st.label}</Pill>
      </div>
      {plan.summary && <div style={{ fontSize: "var(--fs-sm)", lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{plan.summary}</div>}
      {steps.length > 0 && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
            <div style={{ flex: 1, minWidth: 0 }} aria-hidden="true"><StepsBar done={done} total={steps.length} current={current >= 0 ? current : undefined} /></div>
            <span class="num" style={meta}>{done} of {steps.length} done</span>
          </div>
          <ol class="plan-steps" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
            {steps.map((s, i) => (
              <li key={s.id ?? i} class={`plan-step ${s.status}`} aria-current={s.status === "in_progress" ? "step" : undefined} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", minWidth: 0 }}>
                <span class="num" aria-hidden="true" style={{ ...meta, width: 16, textAlign: "right", flex: "none", marginTop: 1 }}>{i + 1}.</span>
                <StepMark status={s.status} />
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere", color: s.status === "done" ? "var(--muted)" : "var(--ink)" }}>
                    {s.text}{s.stop && s.status !== "done" && <span class="muted"> · Checks with you</span>}<span class="visually-hidden"> ({STEP_SPOKEN[s.status] ?? "to do"})</span>
                  </div>
                  {s.files && s.files.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)", minWidth: 0 }}>
                      {s.files.slice(0, 8).map((f) => <span key={f} class="plan-file" title={f} style={filePill}><PathName path={f} /></span>)}
                      {s.files.length > 8 && <span style={meta}>+{s.files.length - 8} more</span>}
                    </div>
                  )}
                  {s.verification && <div style={{ ...meta, overflowWrap: "anywhere" }}>Check: {s.verification}</div>}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      {risks.length > 0 && (
        <div>
          <button type="button" class="plan-risks-toggle" aria-expanded={risksOpen} onClick={() => setRisksOpen(!risksOpen)} style={toggle}>
            <Icon name={risksOpen ? "down" : "right"} size={12} />
            <Icon name="warn" size={12} />
            {risks.length} risk{risks.length === 1 ? "" : "s"}
          </button>
          {risksOpen && (
            <ul class="plan-risks" style={{ margin: "var(--sp-1) 0 0", paddingLeft: 30, fontSize: "var(--fs-sm)", color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 }}>
              {risks.map((r, i) => <li key={i} style={{ overflowWrap: "anywhere" }}>{r}</li>)}
            </ul>
          )}
        </div>
      )}
      {canAct && (
        <div class="plan-acts" style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)", alignItems: "center" }}>
          {onApprovePlan && <Button size="sm" kind="primary" icon="play" disabled={busy || checking} onClick={() => approve()}>Approve & execute</Button>}
          {onApprovePlan && <Button size="sm" disabled={busy || checking} onClick={() => approve("full")}>Approve (Full auto)</Button>}
          {onRevisePlan && <Button size="sm" kind="ghost" icon="edit" disabled={busy || checking} expanded={revising} onClick={(e) => {
            const open = !revisionOpen.current;
            if (open && e.currentTarget instanceof HTMLButtonElement) revisionTrigger.current = e.currentTarget;
            setRevising(open);
          }}>Revise…</Button>}
        </div>
      )}
      {canAct && revising && onRevisePlan && (
        <form class="plan-revise" style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }} onSubmit={(e) => {
          e.preventDefault();
          revise(String(new FormData(e.currentTarget).get("feedback") ?? ""));
        }}>
          <input class="inp" style={{ flex: 1, minWidth: 0 }} name="feedback" aria-label="What should change in the plan" placeholder="What should change?" value={feedback} maxLength={2000} disabled={busy || checking}
            ref={(el) => { if (el && !el.dataset.focused) { el.dataset.focused = "1"; el.focus(); } }}
            onInput={(e) => setFeedback(e.currentTarget.value)}
            onCompositionStart={() => { composingFeedback.current = true; }}
            onCompositionEnd={(e) => {
              if (!composingFeedback.current) return;
              composingFeedback.current = false;
              if (revisionOpen.current) setFeedback(e.currentTarget.value);
            }}
            onKeyDown={(e) => {
              if (composingFeedback.current || e.isComposing || e.keyCode === 229) {
                if (e.key === "Escape") e.stopPropagation();
                return;
              }
              if (e.key === "Enter" && e.repeat) e.preventDefault();
              if (e.key === "Escape") {
                e.stopPropagation();
                const trigger = revisionTrigger.current;
                const returnFocus = document.activeElement === e.currentTarget && trigger?.isConnected && !trigger.disabled;
                setRevising(false);
                if (returnFocus) trigger.focus();
              }
            }} />
          <Button type="submit" size="sm" kind="primary" disabled={busy || checking || !feedback.trim()}>Send feedback</Button>
        </form>
      )}
      {plan.status !== "draft" && revising && onRevisePlan && feedback.trim() && !attemptedFeedback.current && (
        <div>
          <p style={{ margin: "0 0 var(--sp-1)", ...meta }}>This plan has moved on. Your feedback from this card was not sent, but you can still copy it.</p>
          <input class="inp" aria-label="Unsent plan feedback" value={feedback} readOnly />
        </div>
      )}
      <div role="status" class={decisionStatus ? "muted" : "visually-hidden"} style={decisionStatus ? { fontSize: "var(--fs-meta)" } : undefined}>{decisionStatus}</div>
    </section>
  );
}

// ---------------------------------------------------------------- review

type Severity = ReviewFinding["severity"];
const SEVERITY_ORDER: Severity[] = ["critical", "warning", "suggestion", "praise"];
const SEVERITY: Record<Severity, { label: string; plural: string; kind: PillKind; icon: string }> = {
  critical: { label: "Critical", plural: "critical", kind: "danger", icon: "warn" },
  warning: { label: "Warning", plural: "warnings", kind: "warn", icon: "warn" },
  suggestion: { label: "Suggestion", plural: "suggestions", kind: "agent", icon: "info" },
  praise: { label: "Praise", plural: "praise", kind: "ok", icon: "check" },
};
const VERDICT: Record<ReviewReport["verdict"], { label: string; kind: PillKind }> = {
  approve: { label: "Approved", kind: "ok" },
  changes_requested: { label: "Changes requested", kind: "danger" },
  comment: { label: "Comment", kind: "neutral" },
};

/** Findings with the most severe first; the order within a severity is kept. */
export function sortFindings(findings: ReviewFinding[]): ReviewFinding[] {
  const rank = (f: ReviewFinding) => {
    const i = SEVERITY_ORDER.indexOf(f.severity);
    return i < 0 ? SEVERITY_ORDER.length : i;
  };
  return findings.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map((x) => x.f);
}

export type ReviewFixOutcome = "accepted" | "not-sent" | "unconfirmed";
type ReviewFixStatus = ReviewFixOutcome | "pending";

export interface ReviewCardProps {
  review: ReviewReport;
  /** Ask about the finding's own prompt; "not-sent" must mean dispatch never began. */
  onApplyFix?: (prompt: string) => ReviewFixOutcome | Promise<ReviewFixOutcome>;
  busy?: boolean;
}

/** "1 critical", "2 warnings": a count with the severity's shipped name. */
export function severityCount(sev: Severity, n: number): string {
  const s = SEVERITY[sev] ?? SEVERITY.suggestion;
  return `${n} ${n === 1 ? s.label.toLowerCase() : s.plural}`;
}

/** What the count chips show, as one line ("Showing 2 warnings of 6 findings."), for the status that a screen reader reads. */
export function filterLine(sev: Severity | null, shown: number, total: number): string {
  if (!sev) return `Showing all ${total} finding${total === 1 ? "" : "s"}.`;
  return `Showing ${severityCount(sev, shown)} of ${total} finding${total === 1 ? "" : "s"}.`;
}

/** Left/Right (and Home/End) move focus between the count chips; Tab still leaves the row. */
function chipKeys(this: HTMLElement, e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const chips = [...this.querySelectorAll<HTMLButtonElement>("button.review-count:not(:disabled)")];
  const at = chips.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0 || !chips.length) return;
  e.preventDefault();
  const next = e.key === "Home" ? 0 : e.key === "End" ? chips.length - 1
    : (at + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + chips.length) % chips.length;
  chips[next]?.focus();
}

export function ReviewCard({ review, onApplyFix, busy }: ReviewCardProps) {
  const [fixes, setFixes] = useState<ReadonlyMap<string, ReviewFixStatus>>(() => new Map());
  const requested = useRef(new Map<string, ReviewFixStatus>());
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const mark = (key: string, status: ReviewFixStatus) => {
    requested.current.set(key, status);
    setFixes(new Map(requested.current));
  };
  const requestFix = async (key: string, prompt?: string) => {
    const prior = requested.current.get(key);
    if (!mounted.current || busy || !onApplyFix || !prompt || (prior && prior !== "not-sent")) return;
    mark(key, "pending");
    let outcome: ReviewFixOutcome = "unconfirmed";
    try {
      const result = await onApplyFix(prompt);
      if (result === "accepted" || result === "not-sent") outcome = result;
    } catch { /* No confirmation: the request must not be offered for replay. */ }
    if (mounted.current) mark(key, outcome);
  };
  const findings = sortFindings(review.findings ?? []);
  const v = VERDICT[review.verdict] ?? VERDICT.comment;
  const counts = SEVERITY_ORDER.map((sev) => ({ sev, n: findings.filter((f) => f.severity === sev).length })).filter((x) => x.n > 0);
  // The chip pressed, if any: only that severity's findings show. A severity no longer in the report shows them all.
  const [picked, setPicked] = useState<Severity | null>(null);
  const filter = picked && counts.some((x) => x.sev === picked) ? picked : null;
  const reviewRegion = useRef<HTMLElement>(null);
  // The row's arrow keys, on the chips' own keydown as it bubbles (the row itself is not a control).
  const countsRow = useRef<HTMLDivElement>(null);
  const beforeRemoval = picked && !filter ? countsRow.current : null;
  const focused = beforeRemoval?.ownerDocument.activeElement;
  const retiringControl = focused && beforeRemoval?.contains(focused) &&
    focused.matches("button.review-count[aria-pressed=true], button.review-show-all") ? focused : undefined;
  useLayoutEffect(() => {
    if (!picked || filter) return;
    if (retiringControl && !retiringControl.isConnected && retiringControl.ownerDocument.activeElement === retiringControl.ownerDocument.body) {
      (countsRow.current?.querySelector<HTMLButtonElement>("button.review-count:not(:disabled)") ?? reviewRegion.current)?.focus({ preventScroll: true });
    }
    setPicked(null);
  }, [picked, filter, retiringControl]);
  const shown = filter ? findings.filter((f) => f.severity === filter) : findings;
  const showAll = (event: MouseEvent) => {
    const row = countsRow.current;
    // Only return focus when the control we are removing currently owns it.
    if (row && row.ownerDocument.activeElement === event.currentTarget)
      row.querySelector<HTMLButtonElement>("button.review-count[aria-pressed=true]")?.focus();
    setPicked(null);
  };
  const hasCounts = counts.length > 0;
  useEffect(() => {
    const row = countsRow.current;
    if (!row) return;
    row.addEventListener("keydown", chipKeys);
    return () => row.removeEventListener("keydown", chipKeys);
  }, [hasCounts]);
  return (
    <section ref={reviewRegion} tabIndex={-1} class="review-card" aria-label={`Review${review.target ? ` of ${review.target}` : ""}: ${v.label}`} style={card}>
      <div style={headRow}>
        <Icon name="search" size={14} color="var(--agent)" style={{ marginTop: "var(--sp-05)", flex: "none" }} />
        <div style={titleStyle}>Review{review.target && <span style={{ color: "var(--muted)", fontWeight: "var(--fw-medium)" }}> · {review.target}</span>}</div>
        <Pill kind={v.kind}>{v.label}</Pill>
      </div>
      {review.summary && <div style={{ fontSize: "var(--fs-sm)", lineHeight: 1.5, overflowWrap: "anywhere" }}><Markdown inert text={review.summary} /></div>}
      {counts.length > 0 ? (
        <div class="review-counts" ref={countsRow}>
          <ChipGroup label="Show findings by severity">
            {counts.map(({ sev, n }, i) => (
              <Fragment key={sev}>
                {i > 0 && <span class="review-count-dot" aria-hidden="true">·</span>}
                <Chip class="review-count" size="sm" tone={SEVERITY[sev].kind as ChipTone}
                  pressed={filter === sev} title={filter === sev ? "Show all findings" : `Show only ${SEVERITY[sev].plural}`}
                  onClick={() => setPicked(filter === sev ? null : sev)}>{severityCount(sev, n)}</Chip>
              </Fragment>
            ))}
          </ChipGroup>
          {filter && <Button size="sm" kind="ghost" class="review-show-all" onClick={showAll}>Show all</Button>}
          <span role="status" class="visually-hidden">{filterLine(filter, shown.length, findings.length)}</span>
        </div>
      ) : (
        <div style={meta}>No findings.</div>
      )}
      {shown.length > 0 && (
        <ul class="review-findings" aria-label={filter ? `Findings: ${SEVERITY[filter].plural}` : "Findings"} style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          {shown.map((f) => {
            const sev = SEVERITY[f.severity] ?? SEVERITY.suggestion;
            const key = f.id ?? String(findings.indexOf(f));
            const requestKey = JSON.stringify([key, f.fixPrompt]);
            const status = fixes.get(requestKey);
            const locked = !!status && status !== "not-sent";
            return (
              <li key={key} class={`review-finding ${f.severity}`} style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)", padding: "var(--sp-2) var(--sp-25)", display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)", minWidth: 0 }}>
                  <Pill kind={sev.kind} icon={sev.icon}>{sev.label}</Pill>
                  {f.file && <span class="review-loc" title={f.file} style={filePill}><PathName path={`${f.file}${typeof f.line === "number" ? `:${f.line}` : ""}`} /></span>}
                </div>
                <div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{f.title}</div>
                {f.body && <div style={{ fontSize: "var(--fs-sm)", lineHeight: 1.5, color: "var(--muted)", overflowWrap: "anywhere" }}><Markdown inert text={f.body} /></div>}
                {f.fixPrompt && onApplyFix && (
                  <div>
                    <Button size="sm" icon="wand" disabled={busy || locked} label={locked ? undefined : `Ask for the fix: ${f.title}`} onClick={() => void requestFix(requestKey, f.fixPrompt)}>
                      {status === "pending" ? "Requesting the fix…" : status === "accepted" ? "Asked for the fix"
                        : status === "unconfirmed" ? "Fix request unconfirmed" : "Ask for the fix"}
                    </Button>
                    {status === "not-sent" && <div role="status" style={meta}>The fix request was not sent. You can try again.</div>}
                    {status === "unconfirmed" && <div role="status" style={meta}>Could not confirm the fix request. Check this chat before sending another request.</div>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
