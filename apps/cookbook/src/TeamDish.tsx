// One of the dishes the team keeps together: read, cooked from, planned for the shared week and, on a press, kept among one's own.
import { Button, EmptyPanel, Skeleton, Waiting } from "@mini/kit";
import { useState } from "preact/hooks";
import type { DishOut } from "./answers";
import type { Desk } from "./api";
import { type TeamActs, teamMenu, Wished, WishButton } from "./DishesTab";
import { About, copying, textOfDish } from "./DishPage";
import { measuresItem, useMeasures } from "./MeasuresLine";
import { inMeasures } from "./measures";
import { More, Top, useEscape } from "./parts";
import { DishBody, NotFor, servingsAsked } from "./SharedDish";
import type { TeamRow } from "./teamDishes";
import { useOnShow } from "./told";
import { useCook } from "./unfinished";
import type { NotEaten } from "./useNotEaten";
import type { TeamDishes } from "./useTeamDishes";

export function TeamDishPage({ id, servings, shared, eaters, row, acts, desk, onCook, onBack }: {
  id: string; servings?: number; shared?: TeamDishes; eaters?: NotEaten; row?: TeamRow; acts: TeamActs; desk: Desk; onCook: (dish: DishOut) => void; onBack: () => void;
}) {
  /** For how many the person asked, or null for as many as the dish is saved for. */
  const [asked, setAsked] = useState<number | null>(servings ?? null);
  const there = shared?.dish(id) ?? null, name = there?.name;
  const cook = useCook(`team dish ${id}`, desk.today), [measures, setMeasures] = useMeasures();
  useEscape(onBack);
  useOnShow(`dish:${id}`, name);

  const back = { label: "The shared dishes", go: onBack };
  if (!there || !row || !shared) {
    return shared && !shared.dishes && !shared.unreachable ? <><Top title="Dish" back={back} /><Waiting class="waiting" aria-busy="true"><Skeleton width="50%" height={16} /><Skeleton height={120} radius={8} /></Waiting></> : (
      <>
        <Top title="Dish" back={back} />
        {shared?.dishes ? <EmptyPanel size="compact" icon="users" announce title="This is not among the shared dishes any more" body="Someone took it off." action={{ label: "Go to the shared dishes", onClick: onBack }} />
          : <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The dish shows here once it can." />}
      </>
    );
  }
  const dish = shared.dish(id, servingsAsked(asked)) ?? there, { mayWrite } = shared, plan = mayWrite ? acts.plan : undefined;
  return (
    <>
      <Top title={dish.name} back={back}>
        {(dish.steps.length > 0 || dish.ingredients.length > 0) && <Button kind="primary" onClick={() => onCook(dish)}>{cook}</Button>}
        {plan && <Button onClick={() => plan({ ...row, serves: dish.servings })}>Plan</Button>}
        <More label="More" items={[...teamMenu(row, acts, mayWrite), measuresItem(measures, setMeasures), { label: "Copy as text", icon: "copy", onSelect: () => void copying(desk)(textOfDish(inMeasures(dish, measures)), `Copied ${dish.name}.`) }]} />
      </Top>
      <About dish={dish} first={`${row.mine ? "You shared it" : `Shared by ${row.from}`}${row.lately && `. ${row.lately}`}`} copy={copying(desk)} />
      <div class="hint">
        <Wished row={row} />
        {mayWrite && <WishButton row={row} acts={acts} />}
      </div>
      <NotFor lines={eaters?.dish(shared.value(id)) ?? []} />
      <DishBody dish={dish} saved={there.serves} asked={asked} onAsked={setAsked} short={!shared.value(id)?.short ? "" : row.mine ? "They are too long to share. Your own dish has them." : `They are too long to share. Ask ${row.from}.`} />
    </>
  );
}
