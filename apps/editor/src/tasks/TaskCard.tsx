// The code of a task (Labs, `labsTask`): the card of one place, from its line in the margin or from the chip: which task, which part,
// since when.
import { Button, Popover } from "@mini/kit";
import { whenWords } from "../leftoff/model";
import { openOnBoard } from "./board";
import type { TaskDesk } from "./desk";
import { placeWords, taskOf } from "./model";
import { Dot, standing, useSnap } from "./TaskChip";

/** The popover gives the focus to what carries `autofocus`: the title, so a stray Enter does nothing (as ../changes/ChangesCard.tsx). */
const takesFocus = (el: HTMLElement | null) => el?.setAttribute("autofocus", "");

export function TaskCard({ desk }: { desk: TaskDesk }) {
  const { card, kept } = useSnap(desk);
  if (!card) return null;
  const { task, place, lines } = card, stands = standing(desk, task.id), more = (taskOf(kept, task.id)?.places.length ?? 0) > 1;
  return (
    <Popover x={card.x} y={card.y} up={card.up} width={Math.min(360, window.innerWidth - 16)} label={`From ${task.title}`} role="dialog" modal onClose={desk.closeCard}>
      <div class="tk-card">
        <h2 class="tk-title" tabIndex={-1} ref={takesFocus}><Dot id={task.id} />{task.title}</h2>
        {stands && <p class="tk-sub">{stands}</p>}
        <p class="tk-place">{placeWords(place, lines)}</p>
        <p class="tk-sub">Kept {whenWords(place.at, Date.now())}, on this device</p>
        <div class="tk-acts">
          <Button size="sm" kind="ghost" class="tk-off" onClick={() => desk.takeOff(task.id, [place.id])}>Take this place off</Button>
          {more && <Button size="sm" onClick={() => void desk.next(card)}>Next place</Button>}
          <Button size="sm" onClick={() => { desk.closeCard(); openOnBoard(task.id); }}>Open on Board</Button>
        </div>
      </div>
    </Popover>
  );
}
