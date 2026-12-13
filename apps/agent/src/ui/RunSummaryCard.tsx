/**
 * AGT-18: the card in the thread before a reviewed run starts, "This run will receive 7 items · about 12.4k tokens",
 * with a way down to the review. Built only from the open review; it reads, fetches and sends nothing.
 */
import { Button, Pill, reducedMotion } from "@mini/kit";
import { REVIEW_REGION_ID, runSummary, summaryDetail, summaryHeadline, TOKEN_NOTE } from "./contextSummary";
import type { ContextReviewState } from "./uiState";

/** Bring the review panel into view and put focus on it, so a keyboard or screen reader lands where the list is. */
export function goToReview(doc: Document = document): void {
  const el = doc.getElementById(REVIEW_REGION_ID);
  if (!el) return;
  el.scrollIntoView?.({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  el.focus({ preventScroll: true });
}

export function RunSummaryCard({ review }: { review: ContextReviewState }) {
  // A review that could not be built (no message yet, or the preview failed) has nothing true to sum up.
  if (review.error) return null;
  const s = runSummary(review);
  const detail = summaryDetail(s);
  return (
    <section aria-label="Run summary" class="ag-run-summary" data-run-summary=""
      style={{ border: "1px solid var(--line)", borderRadius: "var(--r-xl)", padding: "var(--sp-2) var(--sp-25)", margin: "var(--sp-2) 0", background: "var(--raised)" }}>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <strong title={s.tokens === undefined ? undefined : TOKEN_NOTE}>{summaryHeadline(s)}</strong>
        <Button size="sm" kind="ghost" onClick={() => goToReview()}>Review below</Button>
      </div>
      {detail && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginBlockStart: "var(--sp-05)" }}>{detail}</div>}
      {s.stale && <div style={{ marginBlockStart: "var(--sp-1)" }}><Pill kind="warn">Changed since review: review again before it runs</Pill></div>}
    </section>
  );
}
