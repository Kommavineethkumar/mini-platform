import { Button, Icon } from "@mini/kit";
import { collapse, diffStats, parseUnified } from "./diff";
import { DiffView } from "./DiffView";
import type { Review } from "./review";

/**
 * A read-only view of a change the Agent proposed (approve or deny happens in the Agent), or, for a review of kind
 * "rewind", of what a Replay rewind would do to the file as it is now (rewinding happens in the Agent). Applies nothing.
 */
export function ReviewPanel({ review, onOpenFile, onClose, ghost }: {
  review: Review; onOpenFile: () => void; onClose: () => void;
  /** A rewind review only: draw it over the file's code (App.tsx `toggleGhost`, rewindGhost.ts), or take it off again. */
  ghost?: { drawn: boolean; note?: string; onToggle: () => void };
}) {
  const { rows, note } = parseUnified(review.diff);
  const view = collapse(rows);
  const { added, removed } = diffStats(view);
  const rewind = review.kind === "rewind";
  const label = rewind ? `What a rewind would do to ${review.path}` : `Proposed change to ${review.path}`;
  return (
    <section class="review" role="region" aria-label={label} data-mini-region="review" data-mini-region-label={rewind ? "What a rewind would do" : "Proposed change"}>
      <div class="ext" role="status"><Icon name="info" size={14} />
        {rewind ? (
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>What a rewind would do to <b><bdi>{review.path}</bdi></b> (+{added} −{removed}): back to how it was{review.where ? <> <bdi>{review.where}</bdi></> : " then"}. Read-only: rewinding stays in Agent's Replay. Nothing is applied here.</span>
        ) : (
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Proposed change to <b><bdi>{review.path}</bdi></b> (+{added} −{removed}). Read-only: approve or deny it in Agent. Nothing is applied here.</span>
        )}
        <Button size="sm" onClick={onOpenFile}>Open file</Button>
        {rewind && ghost && <Button size="sm" pressed={ghost.drawn} onClick={ghost.onToggle}>{ghost.drawn ? "Hide from the code" : "Show over the code"}</Button>}
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
      </div>
      {rewind && ghost?.note && <p class="review-ghost-note muted" role="status">{ghost.note}</p>}
      <dl class="review-meta" style={{ margin: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)" }}>
        {review.sourceUrl && <><dt>Source</dt><dd><bdi>{review.sourceUrl}</bdi></dd></>}
        {review.excerpt && <><dt>Excerpt</dt><dd><blockquote style={{ margin: 0, whiteSpace: "pre-wrap" }}>{review.excerpt}</blockquote></dd></>}
        {(review.project || review.workspace) && <><dt>Project</dt><dd><bdi>{review.project ?? review.workspace}</bdi></dd></>}
        <dt>Run</dt><dd><code>{review.runId}</code></dd>
        {review.stepId && <><dt>Step</dt><dd><code><bdi>{review.stepId}</bdi></code></dd></>}
      </dl>
      <DiffView rows={view} note={note} label={label} />
    </section>
  );
}
