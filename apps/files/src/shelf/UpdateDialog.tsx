// Before a shared copy changes: what is different, one line about it, and who will see it. Nothing goes out before the button. It
// is the same for the person's own file and for bringing back the version before.
import { Banner, Button, Dialog, Field, Icon, Spinner } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { changesOf, type Side } from "./changes";
import { ChangesView } from "./ChangesView";
import type { Bytes } from "./jobs";
import { plural } from "./shelf";
import { cleanNote, NOTE_MAX } from "./versions";

export type NewVersion = Pick<Bytes, "path" | "mtime"> & Side;
/** `now` is left out when the copy that is shared can't be opened. */
export interface Review { now?: Side; next: NewVersion }

export function UpdateDialog({ title, file, team, action, says, note: start, draft, online, load, words, onSend, onClose }: {
  title: string; /** Its name. */ file: string; team: string; action: string;
  /** What becomes of the version before. */
  says: string;
  note: string; draft: boolean; online: boolean;
  load: (signal: AbortSignal) => Promise<Review>;
  words: (e: unknown) => string;
  /** What was on screen is what goes. */
  onSend: (next: NewVersion, note: string) => void;
  onClose: (note: string) => void;
}) {
  const [note, setNote] = useState(start);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    setError("");
    load(stop.signal).then((found) => { if (!stop.signal.aborted) setReview(found); }, (e) => { if (!stop.signal.aborted) setError(words(e)); });
    return () => stop.abort();
  }, [turn]);
  const changes = useMemo(() => review?.now && changesOf(file, review.now, review.next), [review]);
  const none = changes !== undefined && "equal" in changes, ready = !!review && !none && online, left = NOTE_MAX - note.length;
  const send = () => { if (ready) onSend(review.next, cleanNote(note)); };
  return <Dialog title={title} sub={file} tells="shelf-says" width={760} first=".shelf-note-field input" onClose={() => onClose(note)}
    footer={<><Button onClick={() => onClose(note)}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={send}>{action}</Button></>}>
    <div class="shelf-share">
      <div class="shelf-note-field"><Field label="What changed (optional)" value={note} placeholder="New dates on page 2" onInput={(text) => setNote(text.slice(0, NOTE_MAX))} onEnter={send} hint={left <= 20 ? `${plural(left, "character")} left` : undefined} /></div>
      <p id="shelf-says" class="shelf-says">Everyone who can open {team} will see the new version and what you write here. {says}</p>
      {error ? <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setTurn((n) => n + 1)}>Try again</Button>}>{error}</Banner>
        : !review ? <div class="shelf-wait" role="status"><Spinner /><p>Comparing…</p></div>
          : review.now && changes ? <ChangesView file={file} before={review.now} after={review.next} changes={changes} />
            : <p class="shelf-note"><Icon name="info" size={13} /><span>The copy that is shared now can't be opened, so there is nothing to compare with. A new version replaces it.</span></p>}
      {draft && <p class="shelf-note"><Icon name="info" size={13} /><span>Your unsaved edits are not included. Save the file first to include them.</span></p>}
      {!online && <p class="shelf-note" role="status"><Icon name="cloudoff" size={13} /><span>You are offline. You can do this when you are back online.</span></p>}
    </div>
  </Dialog>;
}
