import { Button, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";

const NOTE_LIMIT = 400;

/** A local composition. Recipes never opens a Board view or sends a comment. */
export function BoardUpdateDraft({ text, current }: { text: string; current: () => boolean }) {
  const showing = useRef(false);
  const [open, setOpen] = useState(false);
  const entered = useRef("");
  const [note, setNote] = useState("");
  const writing = useRef(false);
  const [composing, setComposing] = useState(false);
  const copying = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const setDraft = (value: string) => {
    entered.current = value;
    setNote(value);
    setNotice("");
  };
  const begin = () => {
    if (!current() || showing.current) return;
    showing.current = true;
    setOpen(true);
  };
  const cancel = () => {
    if (!showing.current || copying.current) return;
    showing.current = false;
    writing.current = false;
    setComposing(false);
    setDraft("");
    setOpen(false);
  };

  // Team Board's single-line comment input removes line breaks on paste. Preview the exact text that survives it.
  const commentNote = note.split(/[\r\n\u2028\u2029]+/).map(line => line.trim()).filter(Boolean).join(" ");
  const report = `${text}${commentNote ? ` · Note: ${commentNote}` : ""}`;
  const copy = async () => {
    if (!showing.current || !current() || copying.current || writing.current || entered.current !== note || note.length > NOTE_LIMIT) return;
    copying.current = true;
    setPending(true);
    setNotice("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(report);
      if (current()) setNotice("Update copied. Nothing has been posted.");
    } catch {
      if (current()) setNotice("Could not copy the update. You can select and copy the preview yourself.");
    } finally {
      copying.current = false;
      if (current()) setPending(false);
    }
  };

  if (!open) return <Button icon="kanban" kind="ghost" onClick={begin}>Prepare Board update</Button>;
  return <fieldset class="rc-ask" aria-label="Board update preview">
    <legend class="lbl">Review Board update</legend>
    <p class="rc-sub">Paste this into the intended Team Board task in this project. Nothing is posted here.</p>
    <div onCompositionStart={() => { writing.current = true; setComposing(true); }}
      onCompositionEnd={event => {
        writing.current = false;
        setComposing(false);
        if (event.target instanceof HTMLTextAreaElement) setDraft(event.target.value);
      }}>
      <TextArea ariaLabel="Board update note" value={note} onInput={setDraft} maxLength={NOTE_LIMIT} rows={2}
        disabled={pending} placeholder="Add a short note for your teammate (optional)"
        hint="Line breaks become spaces in the Board update." />
    </div>
    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{report}</pre>
    <div style={{ display: "flex", gap: "var(--sp-2)" }}>
      <Button icon="copy" onClick={() => void copy()} disabled={pending || composing || note.length > NOTE_LIMIT}>Copy update</Button>
      <Button kind="ghost" onClick={cancel} disabled={pending}>Cancel update</Button>
    </div>
    {notice && <p role="status">{notice}</p>}
  </fieldset>;
}
