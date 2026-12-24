// The bar under every Bot Studio tab that has a Save: whether something is waiting, Save and Discard, what was said
// about the last save, and why Save is not available while the bot is working. Inside a form, Save submits it.
import { Button } from "@mini/kit";

export function SaveBar({ title, label, waiting, busy, saveBlocked, running, saved, error, onSave, onDiscard, onCheck }: {
  /** The bot's name, for the note that it is working. */
  title: string;
  /** Save's own name for this tab, such as "Save profile". */
  label: string;
  waiting: boolean;
  busy: boolean;
  /** Local preparation still in progress; Discard remains available. */
  saveBlocked?: boolean;
  running: boolean;
  /** What to say after a save, or nothing. */
  saved?: string;
  error?: string;
  /** Without it, Save is the submit button of the form around the bar. */
  onSave?: () => void;
  onDiscard: () => void;
  /** Try the change on what the bot was given before; offered while something waits to be saved. */
  onCheck?: () => void;
}) {
  return (
    <>
      {running && <div class="muted bs-note" role="status">{title} is working. Save when the run is done.</div>}
      {error && <div role="alert" class="bs-error">{error}</div>}
      {saved && !waiting && <div role="status" class="bs-ok">{saved}</div>}
      <div class="bs-savebar">
        {waiting && <span class="muted bs-unsaved" role="status">Unsaved changes</span>}
        {waiting && <Button onClick={onDiscard} disabled={busy}>Discard changes</Button>}
        {waiting && onCheck && <Button onClick={onCheck} disabled={busy}>Check this change</Button>}
        <Button kind="primary" type={onSave ? "button" : "submit"} onClick={onSave} disabled={busy || saveBlocked || running || !waiting} title={running ? "Wait for the current run to finish" : undefined}>{busy ? "Saving…" : label}</Button>
      </div>
    </>
  );
}
