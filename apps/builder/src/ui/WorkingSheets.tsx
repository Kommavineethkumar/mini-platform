import { Button, Dialog, Kbd, Sheet, formatShortcut } from "@mini/kit";
import { changeLines, turnChanges } from "../core/app/changes";
import type { AppDraft } from "../core/types";

// Two overlays of the working screen: the keyboard shortcuts (`?`, or More › Keyboard shortcuts) and what one change did
// (Show changes under a turn).

/** The working screen's keys, in the words the help lists them with. Shortcuts use the kit's `Mod` notation. */
export const KEYS: readonly { what: string; keys: string }[] = [
  { what: "Send what you typed", keys: "Enter" },
  { what: "Start a new line", keys: "Shift+Enter" },
  { what: "Write a change", keys: "/" },
  { what: "Undo the last change", keys: "Mod+Z" },
  { what: "Redo", keys: "Shift+Mod+Z" },
  { what: "Keep the draft now", keys: "Mod+S" },
  { what: "Show these shortcuts", keys: "?" },
];

export function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" width={420} onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}>
      <dl class="bd-keys">
        {KEYS.map((k) => (
          <div key={k.what} class="bd-keys-row">
            <dt>{k.what}</dt>
            <dd class="bd-keys-key"><Kbd>{k.keys.length === 1 ? k.keys : formatShortcut(k.keys)}</Kbd></dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/**
 * What turn `index` of `app` changed: the ask, the reply, and the headings, buttons and fields it added or removed. "Go back to
 * this version" is offered when the history can truly go back to it (`onGoTo` is given only then).
 */
export function ChangesSheet({ app, index, onClose, onGoTo, onAnother }: { app: AppDraft; index: number; onClose: () => void; onGoTo?: () => void;
  /** Try another way (Labs): copy the app from this turn's version into a new project. */
  onAnother?: () => void }) {
  const turn = app.turns[index];
  if (!turn) return null;
  const lines = changeLines(turnChanges(app, index));
  return (
    <Sheet title="What changed" scrim width={420} onClose={onClose}
      footer={(
        <>
          {onGoTo && <Button onClick={onGoTo}>Go back to this version</Button>}
          {onAnother && <Button onClick={onAnother}>Try another way from here</Button>}
          <Button onClick={onClose}>Close</Button>
        </>
      )}>
      <p class="bd-changes-ask muted small">You asked: {turn.ask}</p>
      {turn.say && <p class="bd-changes-say">{turn.say}</p>}
      <ul class="bd-changes" aria-label="Changes">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {turn.fixes > 0 && <p class="muted small">Builder fixed {turn.fixes === 1 ? "one problem" : `${turn.fixes} problems`} it found while trying the change out.</p>}
    </Sheet>
  );
}
