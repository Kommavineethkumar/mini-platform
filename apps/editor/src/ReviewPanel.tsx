import { Button, Disclosure, Icon } from "@mini/kit";
import { collapse, diffStats, parseUnified, type DiffRow } from "./diff";
import { DiffView } from "./DiffView";
import type { Review } from "./review";
import { digitsMasked, numbersMasked } from "./stainNumber";

/**
 * Round two hundred and seventy-eight: the rows of a proposed change as this view shows them, each line with the digits of
 * a card or routing number hidden in place but its last four (a routing number's last three), as the Agent's request card
 * shows the same diff (`digitsMasked`), so a line keeps its characters, its line numbers and its place. The rows given are
 * never changed.
 */
export const rowsShown = (rows: readonly DiffRow[]): DiffRow[] => rows.map((r) => (r.kind === "gap" ? r : { ...r, text: digitsMasked(r.text) }));

/**
 * Round two hundred and seventy-eight: a review's words as this view shows them: the file's path, the point a rewind goes
 * back to, the source, the excerpt (line by line, its digits hidden in place) and the project with each card or routing
 * number masked, as the Agent's request card names the same file ("•••• 4242"). Ids are shown as they are. Only for what
 * is shown: the review given is never changed, and Open file still opens the file by its real path.
 */
export function reviewShown(review: Review): Review {
  return {
    ...review,
    path: numbersMasked(review.path),
    ...(review.where === undefined ? {} : { where: numbersMasked(review.where) }),
    ...(review.sourceUrl === undefined ? {} : { sourceUrl: numbersMasked(review.sourceUrl) }),
    ...(review.excerpt === undefined ? {} : { excerpt: review.excerpt.split("\n").map(digitsMasked).join("\n") }),
    ...(review.project === undefined ? {} : { project: numbersMasked(review.project) }),
    ...(review.workspace === undefined ? {} : { workspace: numbersMasked(review.workspace) }),
  };
}

const META_STYLE = { margin: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)" };

/**
 * A read-only view of a change the Agent proposed (approve or deny happens in the Agent), or, for a review of kind
 * "rewind", of what a Replay rewind would do to the file as it is now (rewinding happens in the Agent). Applies nothing.
 */
export function ReviewPanel({ review, onOpenFile, onClose, ghost }: {
  review: Review; onOpenFile: () => void; onClose: () => void;
  /** A rewind review only: draw it over the file's code (App.tsx `toggleGhost`, rewindGhost.ts), or take it off again. */
  ghost?: { drawn: boolean; note?: string; onToggle: () => void };
}) {
  const { rows, note: said } = parseUnified(review.diff);
  const all = collapse(rows);
  const { added, removed } = diffStats(all);
  // Round two hundred and seventy-eight: what is shown masks a card or routing number (`rowsShown`, `reviewShown`); the
  // counts are of the change as proposed, and `onOpenFile` opens the review's real path.
  const view = rowsShown(all);
  const note = said === undefined ? undefined : numbersMasked(said);
  const shown = reviewShown(review);
  const rewind = shown.kind === "rewind";
  const label = rewind ? `What a rewind would do to ${shown.path}` : `Proposed change to ${shown.path}`;
  return (
    <section class="review" role="region" aria-label={label} data-mini-region="review" data-mini-region-label={rewind ? "What a rewind would do" : "Proposed change"}>
      <div class="ext" role="status"><Icon name="info" size={14} />
        {rewind ? (
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>What a rewind would do to <b><bdi>{shown.path}</bdi></b> (+{added} −{removed}): back to how it was{shown.where ? <> <bdi>{shown.where}</bdi></> : " then"}. Read-only: rewinding stays in Agent's Replay. Nothing is applied here.</span>
        ) : (
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>Proposed change to <b><bdi>{shown.path}</bdi></b> (+{added} −{removed}). Read-only: approve or deny it in Agent. Nothing is applied here.</span>
        )}
        <Button size="sm" onClick={onOpenFile}>Open file</Button>
        {rewind && ghost && <Button size="sm" pressed={ghost.drawn} onClick={ghost.onToggle}>{ghost.drawn ? "Hide from the code" : "Show over the code"}</Button>}
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
      </div>
      {rewind && ghost?.note && <p class="review-ghost-note muted" role="status">{ghost.note}</p>}
      {(shown.sourceUrl || shown.excerpt || shown.project || shown.workspace) && (
        <dl class="review-meta" style={META_STYLE}>
          {shown.sourceUrl && <><dt>Source</dt><dd><bdi>{shown.sourceUrl}</bdi></dd></>}
          {shown.excerpt && <><dt>Excerpt</dt><dd><blockquote style={{ margin: 0, whiteSpace: "pre-wrap" }}>{shown.excerpt}</blockquote></dd></>}
          {(shown.project || shown.workspace) && <><dt>Project</dt><dd><bdi>{shown.project ?? shown.workspace}</bdi></dd></>}
        </dl>
      )}
      {/* The run and step ids are technical details: they wait behind "More details", open only when nothing else is shown. */}
      <div style={{ margin: "0 var(--sp-1)" }}>
        <Disclosure title="More details" defaultOpen={!shown.sourceUrl && !(shown.project || shown.workspace)}>
          <dl class="review-meta review-ids" style={{ ...META_STYLE, margin: 0 }}>
            <dt>Run</dt><dd><code>{shown.runId}</code></dd>
            {shown.stepId && <><dt>Step</dt><dd><code><bdi>{shown.stepId}</bdi></code></dd></>}
          </dl>
        </Disclosure>
      </div>
      <DiffView rows={view} note={note} label={label} />
    </section>
  );
}
