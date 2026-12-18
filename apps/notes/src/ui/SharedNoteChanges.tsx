// A view-only comparison of the two received texts in this note visit, never stored as history.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, frameHidden } from "@mini/kit";

type NoteReadingVersion = { seq: number; text: string };
export type NoteReadingPair = { before: NoteReadingVersion; after: NoteReadingVersion };

export function SharedNoteChanges({ pair, readPair }: { pair: NoteReadingPair; readPair: () => NoteReadingPair | undefined }) {
  const [review, paintReview] = useState<NoteReadingPair>();
  const active = useRef<NoteReadingPair>();
  const mounted = useRef(false);
  const closeLabel = useRef<HTMLSpanElement>(null);
  const openLabel = useRef<HTMLSpanElement>(null);
  const focusOpen = useRef<{ before: NoteReadingVersion; from: Element }>();
  const focusClose = useRef<{ pair: NoteReadingPair; from: EventTarget }>();
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current = undefined; };
  }, []);
  const shown = review?.before === pair.before ? review : undefined;
  useLayoutEffect(() => {
    const request = focusClose.current;
    focusClose.current = undefined;
    if (!request || shown !== request.pair || active.current !== shown ||
        pair.after.seq !== shown.after.seq || pair.after.text !== shown.after.text) return;
    const target = closeLabel.current?.closest("button");
    const doc = target?.ownerDocument;
    if (doc && (doc.activeElement === request.from || doc.activeElement === doc.body)) target.focus();
  });
  useLayoutEffect(() => {
    const request = focusOpen.current;
    focusOpen.current = undefined;
    if (!request || shown || request.before !== pair.before || request.from.isConnected) return;
    const target = openLabel.current?.closest("button");
    const doc = target?.ownerDocument;
    if (doc && doc === request.from.ownerDocument && doc.activeElement === doc.body && doc.hasFocus() &&
        !frameHidden(doc) && readPair()?.before === request.before) {
      target.focus({ preventScroll: true });
    }
  });
  const inspect = (previous?: NoteReadingPair, from?: EventTarget | null) => {
    if (!mounted.current || active.current !== previous) return;
    const current = readPair();
    if (!current || current.before !== pair.before || current.after.seq !== pair.after.seq || current.after.text !== pair.after.text) return;
    if (previous && from && closeLabel.current?.ownerDocument.activeElement === from) {
      focusClose.current = { pair: current, from };
    }
    active.current = current;
    paintReview(current);
  };
  const close = () => {
    if (!shown || active.current !== shown) return;
    const panel = closeLabel.current?.closest('[role="dialog"]');
    const doc = panel?.ownerDocument, from = doc?.activeElement;
    // Only a deliberate close owned by this visible comparison can return to its recreated opener.
    if (doc && from && panel?.contains(from) && doc.hasFocus() && !frameHidden(doc)) {
      focusOpen.current = { before: shown.before, from };
    }
    active.current = undefined;
    paintReview(undefined);
  };
  if (!shown && pair.before.text === pair.after.text) return null;

  const newer = shown && pair.after.seq > shown.after.seq && pair.after.text !== shown.after.text;
  return <section class="collaboration" aria-label="Shared note changes">
    {!shown ? <Button size="sm" haspopup="dialog" onClick={() => inspect()}><span ref={openLabel}>View changes since opening</span></Button> :
      <Dialog title="Changes since opening" sub="This compares only the text you opened with text received later." onClose={close} width={560}
        footer={<><Button onClick={close}><span ref={closeLabel}>Close comparison</span></Button>{newer && <Button onClick={event => inspect(shown, event.currentTarget)}>Compare latest received text</Button>}</>}>
        <div class="shared-note-changes">
          {newer && <p role="status">A newer change arrived.</p>}
          {shown.before.text === shown.after.text && <p>The received text matches what you opened.</p>}
          <h3>When you opened it</h3>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shown.before.text}</pre>
          <h3>Text received later</h3>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shown.after.text}</pre>
        </div>
      </Dialog>}
  </section>;
}
