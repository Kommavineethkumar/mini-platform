// Replay's take-back drawn over the open note (rewindLook.ts works out what). Read only: it reads the note's kept
// versions once, draws over the text on screen which lines would go (struck) and which would come back, and redraws as
// the note changes. Hide takes it away. Nothing is saved, restored or sent from here.
import { Button, frameHidden } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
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

const loading: Version = { at: "loading" };
const noVersion: Version = { at: "read", text: undefined };

export function RewindLookPanel({ look, note, loadVersions, onHide }: RewindLookProps) {
  const { kind, noteId, revisionId } = look;
  // A new preview must never draw or report an error from the preceding read, even before effects run.
  const request = useMemo(() => ({ kind, noteId, revisionId }), [kind, noteId, revisionId]);
  const [result, setResult] = useState<{ request: typeof request; version: Version }>();
  const version = kind === "trash" ? noVersion : result?.request === request ? result.version : loading;
  useEffect(() => {
    if (request.kind !== "text") return;
    let live = true;
    const finish = (version: Version) => { if (live) setResult({ request, version }); };
    loadVersions(request.noteId)
      .then((list) => finish({ at: "read", text: list.find((v) => v.id === request.revisionId)?.text }))
      .catch((e: unknown) => finish({ at: "failed", reason: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, [request]);

  const state = useMemo(() => {
    if (version.at !== "read") return undefined;
    return lookState(look, note, version.text);
  }, [look, note?.text, note?.updatedAt, note?.saved, version]);

  const rows = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const previousRows = rows.current;
  const retiring = state?.at !== "rows" && previousRows?.ownerDocument.activeElement === previousRows ? previousRows : null;
  useLayoutEffect(() => {
    const hide = head.current?.querySelector<HTMLButtonElement>("button");
    if (!retiring || retiring.isConnected || !hide?.isConnected) return;
    const doc = hide.ownerDocument, active = doc.activeElement;
    if (doc !== retiring.ownerDocument || doc.hidden || !doc.hasFocus() || frameHidden(doc) || hide.closest("[inert], [hidden]")) return;
    // The drawing went away, not the comparison. Keep the keyboard in it only if nothing more recent took focus.
    if (!active || active === doc.body || active === retiring) hide.focus({ preventScroll: true });
  }, [retiring]);

  return (
    <section class="rewind-look" aria-labelledby="rewind-look-title" data-testid="rewind-look">
      <div ref={head} class="rewind-look-head">
        <span id="rewind-look-title" class="rewind-look-title">{lookTitle(look)}</span>
        <Button size="sm" kind="ghost" onClick={onHide}>Hide</Button>
      </div>
      {version.at === "loading" && <span class="rewind-look-help" role="status">Reading the version it would put back…</span>}
      {version.at === "failed" && <span class="rewind-look-help" role="status">Notes could not read its earlier versions, so nothing is drawn: {version.reason}</span>}
      {state && <span class="rewind-look-help" role="status">{lookSummary(state)}</span>}
      {state?.at === "rows" && (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the drawing scrolls, so keyboard users need to be able to reach it
        <div ref={rows} class="rewind-look-rows" role="document" aria-label="The note with the take-back drawn over it" tabIndex={0}>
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
