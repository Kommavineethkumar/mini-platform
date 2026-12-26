import { Button, Dialog, Kbd, Sheet, formatShortcut } from "@mini/kit";
import { changeLines, turnChanges } from "../core/app/changes";
import { splitPointed } from "../core/point";
import type { AppDraft } from "../core/types";

// Two overlays of the working screen: the keyboard shortcuts (`?`, or More › Keyboard shortcuts) and what one change did
// (Show changes under a turn).

/** Start's keys, in the words its help lists them with. */
export const START_KEYS: readonly { what: string; keys: string }[] = [
  { what: "Make it", keys: "Enter" },
  { what: "Start a new line", keys: "Shift+Enter" },
  { what: "Search your apps", keys: "/" },
  { what: "Open the first app that matches", keys: "Enter" },
  { what: "Clear the search", keys: "Esc" },
  { what: "Move between your apps", keys: "↑ ↓ ← →" },
  { what: "Show these shortcuts", keys: "?" },
];

/** The working screen's keys, in the words the help lists them with. Shortcuts use the kit's `Mod` notation. */
export const KEYS: readonly { what: string; keys: string }[] = [
  { what: "Send what you typed", keys: "Enter" },
  { what: "Start a new line", keys: "Shift+Enter" },
  { what: "Bring back what you asked before, in an empty box", keys: "↑ ↓" },
  { what: "Stop the change being made", keys: "Esc" },
  { what: "Write a change", keys: "/" },
  { what: "Undo the last change", keys: "Mod+Z" },
  { what: "Redo", keys: "Shift+Mod+Z" },
  { what: "Look at every version", keys: "H" },
  { what: "Keep the draft now", keys: "Mod+S" },
  { what: "Show these shortcuts", keys: "?" },
];

export function KeysDialog({ onClose, keys = KEYS }: { onClose: () => void; keys?: readonly { what: string; keys: string }[] }) {
  return (
    <Dialog title="Keyboard shortcuts" width={420} onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}>
      <dl class="bd-keys">
        {keys.map((k) => (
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
  const asked = splitPointed(turn.ask);
  const lines = changeLines(turnChanges(app, index));
  return (
    <Sheet title="What changed" scrim width={480} onClose={onClose}
      footer={(
        <>
          {onGoTo && <Button onClick={onGoTo}>Go back to this version</Button>}
          {onAnother && <Button onClick={onAnother}>Try another way from here</Button>}
          <Button onClick={onClose}>Close</Button>
        </>
      )}>
      {/* The names of what was pointed at, as in the chat; where it is in the page and its markup are for the model only. */}
      <p class="bd-changes-ask muted small">You asked: {asked.said}{asked.pointed.length > 0 && ` (about ${asked.pointed.join(", ")})`}</p>
      {turn.say && <p class="bd-changes-say">{turn.say}</p>}
      <ul class="bd-changes" aria-label="Changes">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {turn.fixes > 0 && <p class="muted small">Builder fixed {turn.fixes === 1 ? "one problem" : `${turn.fixes} problems`} it found while trying the change out.</p>}
    </Sheet>
  );
}
