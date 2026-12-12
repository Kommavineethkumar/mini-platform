import type { Choice } from "./conflict";

export interface ConflictView { id: string; sentence: string; theirs: string; deleted: boolean }

const PREVIEW = 240;

/** Shown above the editor while two versions of the open note disagree. Nothing is saved until a button is pressed. */
export function ConflictBanner({ conflict, onChoose, error, readOnly }: { conflict: ConflictView; onChoose: (c: Choice) => void; error?: string | null; readOnly?: boolean }) {
  const preview = conflict.theirs.length > PREVIEW ? `${conflict.theirs.slice(0, PREVIEW)}…` : conflict.theirs;
  return (
    <section class="conflict" aria-labelledby="conflict-title" data-testid="conflict-banner">
      <p id="conflict-title" class="conflict-title">{conflict.sentence}</p>
      <p class="conflict-help">
        {conflict.deleted ? "Your text is still here and is not saved. Keep it to bring the note back, or accept the deletion." : "Your text is still in the editor and is not saved yet. Choose what the note should say."}
      </p>
      {!conflict.deleted && preview && <blockquote class="conflict-theirs" aria-label="Their version"><span class="sr-only">Their version: </span>{preview}</blockquote>}
      {readOnly && <p class="conflict-help">You can copy your unsaved text, but you need edit access to keep it in the shared note.</p>}
      {error && <p class="conflict-error" role="status">{error}</p>}
      <div class="conflict-actions">
        <button type="button" class="btn sm" disabled={readOnly} onClick={() => onChoose("mine")}>Keep mine</button>
        <button type="button" class="btn sm" onClick={() => onChoose("theirs")}>{conflict.deleted ? "Accept deletion" : "Keep theirs"}</button>
        {!conflict.deleted && <button type="button" class="btn sm" disabled={readOnly} onClick={() => onChoose("both")}>Keep both</button>}
      </div>
    </section>
  );
}
