// Where a suggested change is written: the new wording, which starts as the words chosen, and a line of why. ⌘↵ (Ctrl+Enter
// elsewhere) sends from either, Escape puts it away.
import { Button, formatShortcut, useFieldId } from "@mini/kit";
import { MAX_SUGGEST } from "./model";
import { noteOn } from "./suggest";
import { CHOOSE_AGAIN, type Compose } from "./useTextComments";

const MAX_WHY = 300;

export function SuggestBox({ compose: { about, wording, draft }, there, busy, blocked, onWording, onWhy, onSend, onCancel }: {
  compose: Compose; /** The words stand in the note as they were chosen. */ there: boolean; busy: boolean; blocked: boolean;
  onWording: (words: string) => void; onWhy: (words: string) => void; onSend: () => void; onCancel: () => void;
}) {
  const id = useFieldId("nc-suggest"), note = noteOn(wording, about.quote), ready = there && !note?.stops && !busy && !blocked;
  const says = there ? note?.words : CHOOSE_AGAIN;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { if (ready && !e.repeat) onSend(); }
    else if (e.key === "Escape") onCancel();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  return (
    <div class="nc-write">
      <label class="nc-label" for={id}>New wording</label>
      <div class="nc-field">
        <textarea id={id} class="inp" rows={3} value={wording} maxLength={MAX_SUGGEST} spellcheck aria-describedby={says ? `${id}-note` : undefined} onInput={(e) => onWording(e.currentTarget.value)} onKeyDown={onKeyDown} />
      </div>
      <p id={`${id}-note`} class="nc-note nc-says" role="status">{says ?? ""}</p>
      <label class="nc-label" for={`${id}-why`}>Why (optional)</label>
      <input id={`${id}-why`} class="inp nc-why" type="text" value={draft.text} maxLength={MAX_WHY} spellcheck onInput={(e) => onWhy(e.currentTarget.value)} onKeyDown={onKeyDown} />
      <div class="nc-acts">
        <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={!ready} title={formatShortcut("Mod+Enter")} onClick={onSend}>{busy ? "Sending…" : "Send suggestion"}</Button>
      </div>
    </div>
  );
}
