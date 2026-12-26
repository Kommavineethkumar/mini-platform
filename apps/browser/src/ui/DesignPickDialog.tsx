// Point it out to the Agent (Labs): the dialog where the person writes what should change about each part they picked,
// sees exactly what the Agent will be handed, and sends it as a draft.
import { useSignal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, IconButton, TextArea, useListMotion } from "@mini/kit";
import { DESIGN_LIMITS, designAsk, type DesignPart } from "../core/designPick";
import { designDraft, designPicking, discardDesignDraft, noteDesignPart, pointOutElement, removeDesignPart, sendDesignDraft, startDesignPick, type PointOutcome } from "../designPick";
import { quietToast } from "../live";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";
import { DesignPickSummary } from "./DesignPickSummary";

/** How close to the limit a note gets before its count is shown. */
const COUNT_FROM = DESIGN_LIMITS.note - 200;
const REVIEW_TEXT = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 240, overflow: "auto", margin: "var(--sp-2) 0 0" } as const;

/** What to say after pointing at a part did not add one; nothing for a part that was added or a pick the person cancelled. */
export function tellPointOutcome(outcome: PointOutcome): void {
  if (outcome === "unavailable") mini.ui.toastError("This page can't be pointed at here.");
  else if (outcome === "unreadable") mini.ui.toastError("Mini couldn't read that part of the page.");
  else if (outcome === "full") quietToast(`You can point out up to ${DESIGN_LIMITS.parts} parts at a time.`);
}

function PartRow(props: { part: DesignPart; busy: boolean; composing: boolean; dropped: boolean; onNote: (note: string) => void; onRemove: () => void; onComposition: (active: boolean) => void }) {
  const { part } = props;
  const picture = part.picture;
  return (
    <li class="dp-part" data-flip-key={part.id} data-part={part.n} onCompositionStart={() => props.onComposition(true)} onCompositionEnd={() => props.onComposition(false)} style={{ listStyle: "none", display: "grid", gap: "var(--sp-2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <strong style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{part.n}. {part.context.label}</strong>
        <IconButton icon="x" label={`Remove part ${part.n}`} onClick={props.onRemove} disabled={props.busy || props.composing} />
      </div>
      {/* biome-ignore lint/a11y/noRedundantAlt: the row's label names the part; this says the image is the captured picture of it */}
      {picture && <img alt={`Picture of part ${part.n}`} src={`data:${picture.mediaType};base64,${picture.data}`} style={{ maxHeight: 96, maxWidth: "100%", justifySelf: "start", borderRadius: "var(--r-sm)" }} />}
      {props.dropped && <p role="status" style={{ margin: 0 }}>No picture for part {part.n} (too large to send)</p>}
      <TextArea label={`Note for part ${part.n}`} value={part.note} onInput={props.onNote} placeholder="What should change?" rows={2} maxLength={DESIGN_LIMITS.note} disabled={props.busy}
        hint={part.note.length > COUNT_FROM ? `${part.note.length} of ${DESIGN_LIMITS.note}` : undefined} />
    </li>
  );
}

/**
 * The draft's dialog. It steps aside while the person is choosing a part (it would cover the page) and comes back with
 * whatever was there, so a cancelled pick loses nothing.
 */
export function DesignPickDialog() {
  // The draft is dropped when its tab moves on or closes, for as long as the dialog could come back.
  useEffect(() => startDesignPick(), []);
  const draft = designDraft.value;
  if (!draft || designPicking.value) return null;
  return <DraftDialog tabId={draft.tabId} />;
}

function DraftDialog(props: { tabId: string }) {
  useOcclusion(true, "design-pick");
  const draft = designDraft.value;
  const [busy, setBusy] = useState(false);
  const discardReviewed = useSignal<typeof draft>(null);
  const asked = draft !== null && discardReviewed.value === draft;
  const body = useRef<HTMLDivElement>(null);
  const composingPart = useSignal<string | null>(null);
  const parts = draft?.parts ?? [];
  const count = parts.length;
  const written = parts.some((p) => p.note.trim() !== "");
  const composing = parts.some((p) => p.id === composingPart.value);
  const composingNow = () => parts.some((p) => p.id === composingPart.peek());

  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, parts.map((p) => p.id));
  const previousCount = useRef(count);
  // Open on the newest part, but only fall back to it after removal if focus was lost.
  useEffect(() => {
    const removed = count < previousCount.current;
    previousCount.current = count;
    const box = body.current;
    if (!box) return;
    const doc = box.ownerDocument;
    const active = doc.activeElement;
    if (removed && active?.isConnected && active !== doc.body) return;
    const notes = box.querySelectorAll("textarea");
    notes[notes.length - 1]?.focus();
  }, [count]);

  if (!draft) return null;

  // Exactly what would be handed over now: the block as the Agent gets it, and which pictures do not fit and stay behind.
  const ask = designAsk({ url: draft.url, title: draft.title }, parts);
  const first = ask.attachments[0];
  const block = first?.kind === "text" ? first.text : "";

  // Closing can request a review, but only the distinct Discard notes button confirms it.
  const close = () => {
    if (busy || composingNow() || designDraft.peek() !== draft) return;
    if (written) { discardReviewed.value = draft; return; }
    discardDesignDraft();
  };
  const confirming = asked && written;
  const discard = () => {
    if (busy || composingNow() || !confirming || discardReviewed.peek() !== draft || designDraft.peek() !== draft) return;
    discardDesignDraft();
  };
  const send = async () => {
    if (busy || parts.some((p) => p.id === composingPart.peek()) || designDraft.peek() !== draft) return;
    setBusy(true);
    try {
      const outcome = await sendDesignDraft();
      if (outcome === "sent") quietToast("Sent to the Agent as a draft.");
      else if (outcome === "changed") quietToast("The page changed. Point at the part again.");
    } catch {
      // The flow reports its own failures; this is the one it did not foresee. The draft is untouched either way.
      mini.ui.toastError("The Agent did not get this. Your notes are still here.");
    } finally {
      setBusy(false);
    }
  };
  const another = async () => {
    // Starting the picker replaces the note editor until the page choice returns.
    if (busy || designDraft.peek() !== draft || count >= DESIGN_LIMITS.parts ||
        parts.some(p => p.id === composingPart.peek())) return;
    tellPointOutcome(await pointOutElement(props.tabId).catch((): PointOutcome => "unavailable"));
  };
  const onKey = (e: KeyboardEvent) => {
    // An input method still composing owns Enter: it picks a candidate, it never sends.
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || parts.some((p) => p.id === composingPart.peek()) || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    void send();
  };

  return (
    <Dialog title="Tell the Agent about this page" width={520} onClose={close}
      footer={<>
        <Button onClick={confirming ? () => { discardReviewed.value = null; } : close} disabled={busy || (!confirming && composing)}>{confirming ? "Keep editing" : "Cancel"}</Button>
        {confirming && <Button kind="danger" onClick={discard} disabled={busy || composing}>Discard notes</Button>}
        <Button onClick={another} disabled={busy || composing || count >= DESIGN_LIMITS.parts}>Add another part</Button>
        <Button kind="primary" onClick={send} disabled={busy || composing}>{busy ? "Opening draft…" : "Open Agent draft"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: catches ⌘/Ctrl+Enter from the notes inside; the Open Agent draft button does the same */}
      <div ref={body} onKeyDown={onKey} style={{ display: "grid", gap: "var(--sp-3)" }}>
        <DesignPickSummary count={count} noted={parts.filter((p) => p.note.trim() !== "").length} limit={DESIGN_LIMITS.parts} />
        <ul ref={list} style={{ margin: 0, padding: 0, display: "grid", gap: "var(--sp-3)" }}>
          {parts.map((p) => (
            <PartRow key={p.id} part={p} busy={busy} composing={composingPart.value === p.id} dropped={ask.dropped.includes(p.n)}
              onNote={(note) => { discardReviewed.value = null; noteDesignPart(p.id, note); }}
              onRemove={() => { if (composingPart.peek() !== p.id) removeDesignPart(p.id); }}
              onComposition={(active) => { if (active || composingPart.peek() === p.id) composingPart.value = active ? p.id : null; }} />
          ))}
        </ul>
        {confirming && <p role="status" style={{ margin: 0 }}>Your notes will be discarded. Choose Discard notes to close, or keep editing.</p>}
        <details class="dp-more">
          <summary>What the Agent will get</summary>
          <section aria-label="Draft message" style={{ marginTop: "var(--sp-2)" }}>
            <strong>Draft message</strong>
            <pre style={REVIEW_TEXT}>{ask.prompt}</pre>
          </section>
          <section aria-label="Page details" style={{ marginTop: "var(--sp-2)" }}>
            <strong>Page details</strong>
            <pre style={REVIEW_TEXT}>{block}</pre>
          </section>
        </details>
      </div>
    </Dialog>
  );
}
