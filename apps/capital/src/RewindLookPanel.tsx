// Replay's take-back shown in Capital (rewindLook.ts works out what). Read only: it compares the hour or backlog item a
// Replay take-back would change with the records Capital already holds, and shows which fields would go, come back or
// change back. It redraws as the records change. Hide takes it away. Nothing is saved, deleted or restored from here.
import { useMemo } from "preact/hooks";
import type { Row } from "./core";
import { lookState, lookSummary, lookTitle, type RewindLook } from "./rewindLook";

export interface RewindLookProps {
  look: RewindLook;
  /** The hours or the backlog as Capital holds them now; undefined until read. */
  rows: readonly Row[] | undefined;
  /** The workspace Capital is in now. */
  workspace: string | undefined;
  onHide: () => void;
}

const TAG: Record<string, string> = { gone: "Goes", back: "Comes back", changed: "Changes back" };

export function RewindLookPanel({ look, rows, workspace, onHide }: RewindLookProps) {
  const state = useMemo(() => lookState(look, rows, workspace), [look, rows, workspace]);
  return (
    <section class="rewind-look" aria-labelledby="capital-rewind-look-title" data-testid="capital-rewind-look">
      <div class="rewind-look-head">
        <span id="capital-rewind-look-title" class="rewind-look-title">{lookTitle(look)}</span>
        <button type="button" class="rewind-look-hide" onClick={onHide}>Hide</button>
      </div>
      <span class="rewind-look-help" role="status">{lookSummary(look, state)}</span>
      {state.at === "fields" && (
        <dl class="rewind-look-fields" aria-label="The record with the take-back shown on it">
          {state.fields.map((f) => (
            <div key={f.label} class={`rewind-look-field rewind-look-${f.kind}`}>
              <dt class="rewind-look-label">{f.label}</dt>
              <dd class="rewind-look-value">
                {f.kind === "same" && <span class="rewind-look-now">{f.now}</span>}
                {(f.kind === "gone" || f.kind === "changed") && f.now !== undefined && (
                  <span class="rewind-look-old"><span class="sr-only">Now: </span><s class="rewind-look-strike">{f.now}</s></span>
                )}
                {(f.kind === "back" || f.kind === "changed") && (
                  <span class="rewind-look-new"><span class="rewind-look-tag">{TAG[f.kind]}</span><span class="rewind-look-text">{f.after ?? "(empty)"}</span></span>
                )}
                {f.kind === "gone" && <span class="rewind-look-tag">{TAG.gone}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {state.at === "fields" && <span class="rewind-look-help">Only shown. Capital leaves it alone if it changes before then. Taking it back stays in Replay.</span>}
    </section>
  );
}
