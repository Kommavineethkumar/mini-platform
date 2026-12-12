// "What it can touch", round sixty-one: the note above an installed app's map while its newest update is recent (trialTouch.ts).
// Words only: what the update asked for, what the app holds of it (marked Added on the tiles), and, while Mini is trying the
// version out, what it keeps and when it goes back. Roll back stays where it was (the Library's probation note).
import { textPx } from "@mini/kit";
import type { UpdateNote } from "./trialTouch";

export function UpdateTrialNote({ note }: { note: UpdateNote }) {
  return (
    <div role="note" data-testid="touch-update-note" style={{ display: "grid", gap: "var(--sp-05)", marginBottom: "var(--sp-25)", fontSize: textPx(12.5) }}>
      <p style={{ margin: 0 }}>{note.lead}</p>
      {note.trial && <p class="muted" data-testid="touch-update-trial" style={{ margin: 0 }}>{note.trial}</p>}
    </div>
  );
}
