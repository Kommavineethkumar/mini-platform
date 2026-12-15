// What every Bot Studio tab that has a Save shares: what the person has changed and not saved yet (a draft), what
// Save is doing, and what it said. The draft is only what was changed; a tab shows it over the bot as it is now and
// Save reads the bot again before it writes, so a change made elsewhere in the meantime is not written over.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import { saveErrorText } from "./actions";

/**
 * The draft of one tab. `none` is the draft of a person who has changed nothing (the same value every time, so it can
 * be told apart). `waiting` is true while the draft holds changes that were not yet written. After Save the draft is
 * kept, still laid over the bot, until the tab's own copy of the bot has been read again, so the fields never fall
 * back to the old words for a moment; only then is it dropped.
 */
export function useDraft<T>(conv: Conversation, none: T) {
  const [draft, setDraft] = useState<T>(none);
  const [held, setHeld] = useState<{ draft: T; conv: Conversation } | undefined>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!held || held.conv === conv) return;
    if (draft === held.draft) setDraft(none);
    setHeld(undefined);
  }, [conv, held, draft]);

  const change = (next: T | ((was: T) => T)) => { setDraft(next); setError(""); setSaved(false); };
  const discard = () => { setDraft(none); setHeld(undefined); setError(""); setSaved(false); };
  /** Run `write` with the draft; on success the draft is kept until the bot is read again, on failure the error is said. */
  const save = async (write: (draft: T) => Promise<void>, submitted: T = draft) => {
    // A second submit can arrive before the busy state paints.
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await write(submitted);
      if (!alive.current) return;
      setHeld({ draft: submitted, conv });
      setSaved(true);
    } catch (e) {
      if (alive.current) setError(saveErrorText(e, conv.title));
    } finally {
      saving.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return { draft, waiting: draft !== held?.draft, change, discard, save, busy, error, setError, saved, alive };
}

/** Tell the tab strip whether this tab holds unsaved changes (and that it does not once it is gone). */
export function useUnsavedMark(unsaved: boolean, report: (unsaved: boolean) => void) {
  useEffect(() => {
    report(unsaved);
    return () => report(false);
  }, [unsaved]);
}
