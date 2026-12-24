// Text that another app sent while the Add box already holds something. What was typed stays as it is until the person says
// what to do with the new text.
import { Button } from "@mini/kit";
import type { ListRead } from "../core/list";
import { ListOffer, useList } from "./ListOffer";

const START = 120;

export function Arrived({ text, today, more, onList, onJoin, onReplace, onLeave }: {
  text: string; today: string; /** The text is several people, and the person wants to look them over. */ onList: (list: ListRead) => void; /** How many more wait behind this one. */ more: number;
  /** Not there while the form is open, which has no box to put it in, or when both do not fit. */
  onJoin?: () => void; onReplace: () => void; onLeave: () => void;
}) {
  const line = text.slice(0, 10 * START).replace(/\s+/g, " "), found = useList(text, today);
  return (
    <section class="pp-arrived" aria-label="New text">
      <p role="status">You have not finished this person, and new text was sent here.{more > 0 && ` ${more} more after it.`}</p>
      <p class="pp-quiet pp-arrived-text"><bdi>{line.length > START ? `${line.slice(0, START - 1).trimEnd()}…` : line}</bdi></p>
      {found && <ListOffer found={found} text={text} today={today} onLook={onList} />}
      <div class="pp-arrived-acts">
        {onJoin && <Button size="sm" onClick={onJoin}>Add it to this person</Button>}
        <Button size="sm" onClick={onReplace}>Start over with it</Button>
        <Button size="sm" kind="ghost" onClick={onLeave}>Leave it out</Button>
      </div>
    </section>
  );
}
