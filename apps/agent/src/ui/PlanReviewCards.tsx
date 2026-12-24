// The report of a review-mode run (findings by severity, each with a way to ask for the fix). The callback is optional: without
// it the card only shows. The plan's card is PlanCard.tsx.
import { Button, Chip, ChipGroup, type ChipTone, Icon, Pill } from "@mini/kit";
import { Fragment, type JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReviewFinding, ReviewReport } from "../core/types";
import { Markdown } from "./markdown";
import { PathName } from "./PathName";

export { PlanCard } from "./PlanCard";

type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral";

const card: JSX.CSSProperties = { border: "1px solid var(--agent-line)", borderRadius: "var(--r-xl)", background: "var(--raised)", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", minWidth: 0 };
const headRow: JSX.CSSProperties = { display: "flex", alignItems: "flex-start", gap: "var(--sp-2)", minWidth: 0 };
const titleStyle: JSX.CSSProperties = { flex: 1, minWidth: 0, fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)", overflowWrap: "anywhere" };
const meta: JSX.CSSProperties = { fontSize: "var(--fs-meta)", color: "var(--muted)" };
const filePill: JSX.CSSProperties = { fontFamily: "var(--mono)", fontSize: "var(--fs-micro)", padding: "1px var(--sp-15)", borderRadius: "var(--r-pill)", background: "var(--wash)", color: "var(--muted)", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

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
      {review.summary && <div style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)", overflowWrap: "anywhere" }}><Markdown inert text={review.summary} /></div>}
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
                {f.body && <div style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)", color: "var(--muted)", overflowWrap: "anywhere" }}><Markdown inert text={f.body} /></div>}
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
