// The comments of an item that are not sent yet, above the box they were written in (state/waitingComments.ts). They stand there
// also while the discussion itself cannot be read, so that nobody writes them a second time.
import { Button, Icon } from "@mini/kit";
import { announce } from "../state/announce";
import { draftOf, keepDraft } from "../state/itemThread";
import { dropWaiting, onItsWay, sendAgain, waitingWords, type WaitingComment } from "../state/waitingComments";

/** Back into the box, before what is there already. */
function takeBack(w: WaitingComment): void {
  const d = draftOf(w.ref), picked = [...w.picked, ...d.picked.filter((p) => !w.picked.some((x) => x.address === p.address))];
  const items = [...w.items ?? [], ...(d.items ?? []).filter((i) => !w.items?.some((x) => x.name === i.name))];
  dropWaiting(w.id);
  keepDraft(w.ref, { text: d.text ? `${w.text}\n${d.text}` : w.text, picked, ...(items.length ? { items } : {}) });
  announce("Back in the box. It is not sent.");
}

/** `onEdit`: the box is there and shows its draft anew. Without it nothing can be taken back. */
export function WaitingComments({ list, onEdit }: { list: readonly WaitingComment[]; onEdit?: () => void }) {
  if (!list.length) return null;
  return (
    <ul class="idisc-wait" aria-label="Comments that are not sent">
      {list.map((w) => {
        const start = w.text.trim().replace(/\s+/g, " ").slice(0, 40), going = onItsWay(w) && !w.why;
        return (
          <li key={w.id}>
            <p class="idisc-text">{w.text.trim()}</p>
            <div class="idisc-made" data-refused={w.why ? "" : undefined}><Icon name={w.why ? "warn" : "cloudoff"} size={13} /><span>{waitingWords(w)}</span></div>
            {!going && (onEdit || w.why) && <div class="idisc-send">
              {onEdit && <Button size="sm" label={`Edit: ${start}`} onClick={() => { takeBack(w); onEdit(); }}>Edit</Button>}
              {w.why && <Button size="sm" label={`Try again: ${start}`} onClick={() => sendAgain(w.id)}>Try again</Button>}
            </div>}
          </li>
        );
      })}
    </ul>
  );
}
