// The dish of a dinner on the team's week: read, cooked from and, on a press, kept among one's own. It is as it was when it was
// planned; whoever planned it still has their own, with their notes.
import { Button, EmptyPanel, Icon, LinkButton, NumberField, Skeleton, Waiting } from "@mini/kit";
import { useState } from "preact/hooks";
import type { DishOut } from "./answers";
import type { Desk } from "./api";
import { dayInWords } from "./days";
import { About, copying, Ingredients, NewAmounts, Steps, textOfDish } from "./DishPage";
import { LIMITS } from "./dish";
import { MeasuresLine, measuresItem, useMeasures } from "./MeasuresLine";
import { inMeasures } from "./measures";
import { More, Top, useEscape, Words } from "./parts";
import { useOnShow } from "./told";
import { useCook } from "./unfinished";
import type { SharedDinners } from "./useDinners";
import type { NotEaten } from "./useNotEaten";

export const servingsAsked = (n: number | null): number | undefined => (n !== null && Number.isInteger(n) && n >= 1 && n <= LIMITS.serves ? n : undefined);

/** What a shared dish needs and how it is made. `short`: said in place of steps that did not go along. */
export function DishBody({ dish, saved, asked, onAsked, short }: { dish: DishOut; saved: number; asked: number | null; onAsked: (n: number | null) => void; short: string }) {
  const [measures, setMeasures] = useMeasures(), shown = inMeasures(dish, measures);
  return (
    <div class="dish">
      <section class="dish-needs" aria-labelledby="needs">
        <h2 id="needs">Ingredients</h2>
        <div class="serves">
          <NumberField label="Serves" value={asked ?? saved} min={1} max={LIMITS.serves} steppers onInput={onAsked} />
          {dish.servings !== saved && <LinkButton onClick={() => onAsked(null)}>{`Back to ${saved}`}</LinkButton>}
        </div>
        <NewAmounts servings={dish.servings} />
        {dish.ingredients.length > 0 ? <Ingredients dish={shown} /> : <p class="muted">None written down.</p>}
        {dish.unscaled && <p class="muted small">Lines with a number that could not be read stay as they were written.</p>}
        <MeasuresLine was={dish} now={shown} to={measures} onBack={() => setMeasures(null)} />
      </section>
      <section class="dish-steps" aria-labelledby="steps">
        <h2 id="steps">Steps</h2>
        {dish.steps.length > 0 ? <Steps steps={shown.steps} /> : <p class="muted">{short || "None written down."}</p>}
      </section>
    </div>
  );
}

/** Who does not eat something in it, a line each. */
export const NotFor = ({ lines }: { lines: readonly string[] }) => (lines.length ? <ul class="not-for">{lines.map((l) => <li key={l}><Icon name="info" size={14} /><Words>{l}</Words></li>)}</ul> : null);

export function SharedDish({ id, servings, shared, eaters, desk, onCook, onBack }: { id: string; servings?: number; shared?: SharedDinners; eaters?: NotEaten; desk: Desk; onCook: (dish: DishOut) => void; onBack: () => void }) {
  /** For how many the person asked, or null for as many as are planned. */
  const [asked, setAsked] = useState<number | null>(servings ?? null);
  const valid = servingsAsked(asked);
  const there = shared?.plan ? shared.dish(id) : null, name = there?.dish.name;
  const cook = useCook(`dinner ${id}`, desk.today), [measures, setMeasures] = useMeasures();
  useEscape(onBack);
  useOnShow(`dinner:${id}`, name);

  const back = { label: "The shared week", go: onBack };
  if (!there) {
    return shared && !shared.plan && !shared.unreachable ? <><Top title="Dinner" back={back} /><Waiting class="waiting" aria-busy="true"><Skeleton width="50%" height={16} /><Skeleton height={120} radius={8} /></Waiting></> : (
      <>
        <Top title="Dinner" back={back} />
        {shared?.plan ? <EmptyPanel size="compact" icon="users" announce title="This is not on the shared week any more" body="Someone took it off, or it was planned without a dish." action={{ label: "Go to the shared week", onClick: onBack }} />
          : <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The dish shows here once it can." />}
      </>
    );
  }
  const planned = there.dish.servings, { dish } = (valid ? shared?.dish(id, valid) : null) ?? there, copy = copying(desk);
  const keep = async (): Promise<void> => { try { const r = await shared?.keep(id); await desk.refresh(); if (r) desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); } };
  return (
    <>
      <Top title={dish.name} back={back}>
        {(dish.steps.length > 0 || dish.ingredients.length > 0) && <Button kind="primary" onClick={() => onCook(dish)}>{cook}</Button>}
        <Button onClick={() => void keep()}>Save to your dishes</Button>
        <More label="More" items={[measuresItem(measures, setMeasures), { label: "Copy as text", icon: "copy", onSelect: () => void copy(textOfDish(inMeasures(dish, measures)), `Copied ${dish.name}.`) }]} />
      </Top>
      <About dish={dish} first={`Planned for ${dayInWords(there.date, desk.today)}`} copy={copy} />
      <NotFor lines={eaters?.dinner(shared?.all.find((d) => d.id === id)) ?? []} />
      <DishBody dish={dish} saved={planned} asked={asked} onAsked={setAsked} short={there.short ? "They are too long to share. Ask whoever planned it." : ""} />
    </>
  );
}
