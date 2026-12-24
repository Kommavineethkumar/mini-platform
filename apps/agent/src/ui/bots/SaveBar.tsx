// The bar under every Bot Studio tab that has a Save: whether something is waiting, Save and Discard, what was said
// about the last save, and why Save is not available while the bot is working. Inside a form, Save submits it.
import { Button } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";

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
  // Discard goes and Save turns off once nothing waits: the keyboard goes back to the box that was being changed. After a save
  // that failed it is back on Save.
  const bar = useRef<HTMLDivElement>(null);
  const was = useRef<{ field?: HTMLElement; inBar: boolean }>({ inBar: false });
  useEffect(() => {
    const host = bar.current?.parentElement;
    if (!host) return;
    const into = (e: FocusEvent) => {
      const to = e.target as HTMLElement;
      was.current.inBar = !!bar.current?.contains(to);
      if (!was.current.inBar && to.matches("input, select, textarea, [contenteditable]")) was.current.field = to;
    };
    const press = (e: Event) => { if (!bar.current?.contains(e.target as Node)) was.current.inBar = false; };
    host.addEventListener("focusin", into);
    document.addEventListener("pointerdown", press, true);
    return () => { host.removeEventListener("focusin", into); document.removeEventListener("pointerdown", press, true); };
  }, []);
  useEffect(() => {
    const at = document.activeElement;
    if (busy || !was.current.inBar || !document.hasFocus() || (at && at !== document.body && (waiting || !bar.current?.contains(at)))) return;
    if (waiting) { bar.current?.querySelector<HTMLElement>("button.primary")?.focus({ preventScroll: true }); return; }
    was.current.inBar = false;
    const { field } = was.current;
    (field?.isConnected ? field : bar.current?.parentElement?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled)"))?.focus({ preventScroll: true });
  }, [waiting, busy]);
  return (
    <>
      {running && <div class="muted bs-note" role="status">{title} is working. Save when the run is done.</div>}
      {error && <div role="alert" class="bs-error">{error}</div>}
      {saved && !waiting && <div role="status" class="bs-ok">{saved}</div>}
      <div ref={bar} class="bs-savebar">
        {waiting && <span class="muted bs-unsaved" role="status">Unsaved changes</span>}
        {waiting && <Button onClick={onDiscard} disabled={busy}>Discard changes</Button>}
        {waiting && onCheck && <Button onClick={onCheck} disabled={busy}>Check this change</Button>}
        <Button kind="primary" type={onSave ? "button" : "submit"} onClick={onSave} disabled={busy || saveBlocked || running || !waiting} title={running ? "Wait for the current run to finish" : undefined}>{busy ? "Saving…" : label}</Button>
      </div>
    </>
  );
}
