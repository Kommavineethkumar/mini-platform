// Several rows of the inbox at once: the tick on a row, and the bar that says what can be done to all that are ticked
// (state/inboxSeveral.ts does it). The bar is there only while something is ticked.
import { useEffect, useRef } from "preact/hooks";
import { Button, Checkbox, IconButton } from "@mini/kit";
import type { InboxView } from "../state/inboxLogic";
import { thingOf, type Mute } from "../state/inboxMuteLogic";
import { isMuted } from "../state/inboxMutes";
import { muteSeveral, readSeveral, severalUndo, snoozeSeveral, undoSeveral } from "../state/inboxSeveral";
import { untilChoices } from "../state/inboxSnoozeLogic";
import { noteWords } from "../state/itemDiscussions";

/** In the place of the picture while the pointer or the keyboard is on the row, and on every row once one is ticked. */
export function RowTick({ v, on, onTick }: { v: InboxView; on: boolean; onTick: (range: boolean) => void }) {
  // The box inside is the control; Shift is only on the press.
  return (
    <span class="inbox-tick" onClickCapture={(e) => { if (!e.shiftKey) return; e.preventDefault(); e.stopPropagation(); onTick(true); }}>
      <Checkbox checked={on} onChange={() => onTick(false)} label={<span class="sr-only">{`Select ${v.title}`}</span>} />
    </span>
  );
}

const mutable = (rows: readonly InboxView[]): Mute[] => rows.flatMap((v) => { const m = thingOf(v.item, noteWords, Date.now()); return m && !isMuted(m) ? [m] : []; });

export function SeveralBar({ rows, choosing, onChoosing, done, clear }: { rows: readonly InboxView[]; choosing: boolean; onChoosing: (on: boolean) => void; /** Asked before something is done; what it returns moves the keyboard on. */ done: () => () => void; clear: () => void }) {
  const el = useRef<HTMLDivElement>(null), n = rows.length, unread = rows.some((v) => v.unread), mutes = mutable(rows);
  useEffect(() => { if (choosing) el.current?.querySelector<HTMLElement>(".inbox-more button")?.focus({ preventScroll: true }); }, [choosing]);
  const act = (run: () => void) => { const then = done(); run(); then(); };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div ref={el} class="inbox-several" role="group" aria-label={`${n} selected`}>
      {choosing && (
        <fieldset class="inbox-more" aria-label="Snooze what is selected">
          <div class="inbox-more-set">{untilChoices(Date.now()).map((u) => <Button key={u.id} size="sm" label={`Snooze: ${u.words}${u.at ? `, ${u.at}` : ""}`} {...(u.at ? { title: u.at } : {})} onClick={() => act(() => { void snoozeSeveral(rows, u.until); })}>{u.words}</Button>)}</div>
        </fieldset>
      )}
      <div class="inbox-several-line">
        <IconButton icon="x" size={15} label="Clear the selection" onClick={clear} />
        <span class="inbox-several-n num" role="status">{n} selected</span>
        {unread && <Button size="sm" shortcut="M" onClick={() => act(() => readSeveral(rows))}>Mark read</Button>}
        <Button size="sm" shortcut="S" expanded={choosing} onClick={() => onChoosing(!choosing)}>Snooze</Button>
        {mutes.length > 0 && <Button size="sm" onClick={() => act(() => { void muteSeveral(mutes); })}>Mute</Button>}
      </div>
    </div>
  );
}

/** Undo in the panel itself, on a window so small that the panel lies over the notice. A screen reader heard it from the notice. */
export function SeveralUndo() {
  const at = severalUndo.value;
  return at && <div class="inbox-several inbox-several-line inbox-undo"><span class="inbox-several-n">{at.text}</span><Button size="sm" shortcut="U" onClick={undoSeveral}>Undo</Button></div>;
}
