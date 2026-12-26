// What is on the stove, above the lists: going to look at the shopping list or another dish is no reason to lose one's place.
import { Button, IconButton, KindTile } from "@mini/kit";
import { clockText, inOrder, isUp, leftOf } from "./cookTimer";
import { dishPicture } from "./dishPicture";
import { Words } from "./parts";
import { useSeconds } from "./TimerBar";
import { begun, setPlaceOf, usePlaces } from "./unfinished";

/** `isMine`: a dish of theirs that is still there. */
export function CookingLine({ today, isMine, onCook }: { today: string; isMine: (id: string) => boolean; onCook: (id: string) => void }) {
  const on = usePlaces(today).filter((p) => p.name && begun(p) && isMine(p.id)), now = useSeconds(on.some((p) => p.timers.length > 0));
  if (!on.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="cooking-now" aria-label="Cooking now">
      {on.map((p) => {
        const [timer] = inOrder(p.timers.map((t) => ({ timer: t })), now), steps = p.steps ?? 0;
        const time = !timer ? "" : isUp(timer.timer, now) ? "Time is up" : timer.timer.left !== undefined ? "Timer paused" : `${clockText(leftOf(timer.timer, now))} left`;
        return (
          <li key={p.id} data-up={time === "Time is up" || undefined}>
            <KindTile {...dishPicture(p.name ?? "")} />
            <span class="cooking-text"><strong><Words>{p.name ?? ""}</Words></strong><span class="muted num">{[steps > 1 ? `Step ${Math.min(p.step + 1, steps)} of ${steps}` : "Cooking now", time].filter(Boolean).join(", ")}</span></span>
            <Button label={`Carry on cooking ${p.name}`} onClick={() => onCook(p.id)}>Carry on</Button>
            <IconButton icon="x" label={`Stop keeping your place in ${p.name}`} title="Not cooking it any more" onClick={() => setPlaceOf(p.id, null, today)} />
          </li>
        );
      })}
    </ul>
  );
}
