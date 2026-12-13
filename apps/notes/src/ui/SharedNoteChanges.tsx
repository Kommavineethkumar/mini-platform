// A view-only comparison of the two received texts in this note visit, never stored as history.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";

type NoteReadingVersion = { seq: number; text: string };
export type NoteReadingPair = { before: NoteReadingVersion; after: NoteReadingVersion };

export function SharedNoteChanges({ pair, readPair }: { pair: NoteReadingPair; readPair: () => NoteReadingPair | undefined }) {
  const [review, paintReview] = useState<NoteReadingPair>();
  const active = useRef<NoteReadingPair>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current = undefined; };
  }, []);
  const shown = review?.before === pair.before ? review : undefined;
  const inspect = (previous?: NoteReadingPair) => {
    if (!mounted.current || active.current !== previous) return;
    const current = readPair();
    if (!current || current.before !== pair.before || current.after.seq !== pair.after.seq || current.after.text !== pair.after.text) return;
    active.current = current;
    paintReview(current);
  };
  const close = () => {
    if (active.current !== shown) return;
    active.current = undefined;
    paintReview(undefined);
  };
  if (!shown && pair.before.text === pair.after.text) return null;

  const newer = shown && pair.after.seq > shown.after.seq && pair.after.text !== shown.after.text;
  return <section class="collaboration" aria-label="Shared note changes">
    {!shown ? <Button size="sm" haspopup="dialog" onClick={() => inspect()}>View changes since opening</Button> :
      <Dialog title="Changes since opening" sub="This compares only the text you opened with text received later." onClose={close} width={560}
        footer={<><Button onClick={close}>Close comparison</Button>{newer && <Button onClick={() => inspect(shown)}>Compare latest received text</Button>}</>}>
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
