import { Button, Icon } from "@mini/kit";
import { collapse, diffStats, parseUnified } from "./diff";
import { DiffView } from "./DiffView";
import type { Review } from "./review";

/** A read-only view of a change the Agent proposed. Approve or deny happens in the Agent; this applies nothing. */
export function ReviewPanel({ review, onOpenFile, onClose }: { review: Review; onOpenFile: () => void; onClose: () => void }) {
  const { rows, note } = parseUnified(review.diff);
  const view = collapse(rows);
  const { added, removed } = diffStats(view);
  return (
    <section class="review" role="region" aria-label={`Proposed change to ${review.path}`} data-mini-region="review" data-mini-region-label="Proposed change">
      <div class="ext" role="status"><Icon name="info" size={14} />
        <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Proposed change to <b><bdi>{review.path}</bdi></b> (+{added} −{removed}). Read-only: approve or deny it in Agent. Nothing is applied here.</span>
        <Button size="sm" onClick={onOpenFile}>Open file</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
      </div>
      <dl class="review-meta" style={{ margin: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)" }}>
        {review.sourceUrl && <><dt>Source</dt><dd><bdi>{review.sourceUrl}</bdi></dd></>}
        {review.excerpt && <><dt>Excerpt</dt><dd><blockquote style={{ margin: 0, whiteSpace: "pre-wrap" }}>{review.excerpt}</blockquote></dd></>}
        {(review.project || review.workspace) && <><dt>Project</dt><dd><bdi>{review.project ?? review.workspace}</bdi></dd></>}
        <dt>Run</dt><dd><code>{review.runId}</code></dd>
        {review.stepId && <><dt>Step</dt><dd><code><bdi>{review.stepId}</bdi></code></dd></>}
      </dl>
      <DiffView rows={view} note={note} label={`Proposed change to ${review.path}`} />
    </section>
  );
}
