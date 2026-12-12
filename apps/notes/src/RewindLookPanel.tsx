// Replay's take-back drawn over the open note (rewindLook.ts works out what). Read only: it reads the note's kept
// versions once, draws over the text on screen which lines would go (struck) and which would come back, and redraws as
// the note changes. Hide takes it away. Nothing is saved, restored or sent from here.
import { Button } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { lookState, lookSummary, lookTitle, type RewindLook } from "./rewindLook";

export interface RewindLookProps {
  look: RewindLook;
  /** The open note when it is the one asked about: the text on screen, its saved edit time, and whether all of it is saved. */
  note: { text: string; updatedAt: number; saved: boolean } | undefined;
  /** Notes' own list of the note's kept versions (`notes.revisions.list.v1`). Only read. */
  loadVersions: (noteId: string) => Promise<readonly { id: string; text: string }[]>;
  onHide: () => void;
}

type Version = { at: "loading" } | { at: "read"; text: string | undefined } | { at: "failed"; reason: string };

export function RewindLookPanel({ look, note, loadVersions, onHide }: RewindLookProps) {
  const [version, setVersion] = useState<Version>(look.kind === "text" ? { at: "loading" } : { at: "read", text: undefined });
  useEffect(() => {
    if (look.kind !== "text") { setVersion({ at: "read", text: undefined }); return; }
    let live = true;
    setVersion({ at: "loading" });
    loadVersions(look.noteId)
      .then((list) => { if (live) setVersion({ at: "read", text: list.find((v) => v.id === look.revisionId)?.text }); })
      .catch((e: unknown) => { if (live) setVersion({ at: "failed", reason: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [look.noteId, look.kind, look.revisionId]);

  const state = useMemo(() => {
    if (version.at !== "read") return undefined;
    return lookState(look, note, version.text);
  }, [look, note?.text, note?.updatedAt, note?.saved, version]);

  return (
    <section class="rewind-look" aria-labelledby="rewind-look-title" data-testid="rewind-look">
      <div class="rewind-look-head">
        <span id="rewind-look-title" class="rewind-look-title">{lookTitle(look)}</span>
        <Button size="sm" kind="ghost" onClick={onHide}>Hide</Button>
      </div>
      {version.at === "loading" && <span class="rewind-look-help" role="status">Reading the version it would put back…</span>}
      {version.at === "failed" && <span class="rewind-look-help" role="status">Notes could not read its earlier versions, so nothing is drawn: {version.reason}</span>}
      {state && <span class="rewind-look-help" role="status">{lookSummary(state)}</span>}
      {state?.at === "rows" && (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the drawing scrolls, so keyboard users need to be able to reach it
        <div class="rewind-look-rows" role="document" aria-label="The note with the take-back drawn over it" tabIndex={0}>
          {state.rows.map((r, i) =>
            r.kind === "fold"
              ? <span key={i} class="rewind-look-fold">{r.count} unchanged {r.count === 1 ? "line" : "lines"}</span>
              : <span key={i} class={`rewind-look-row rewind-look-${r.kind}`} title={r.kind === "gone" ? "Taking the step back removes this line" : r.kind === "back" ? "Comes back if the step is taken back" : undefined}>
                  {r.kind === "back" && <span class="rewind-look-tag">Comes back</span>}
                  {r.kind === "gone" && <span class="sr-only">Would go: </span>}
                  <span class="rewind-look-text">{r.text || "\u00a0"}</span>
                </span>)}
        </div>
      )}
      {state?.at === "trash" && <span class="rewind-look-help">Notes leaves it alone if it changes before then. Taking it back stays in Replay.</span>}
    </section>
  );
}
