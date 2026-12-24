// The dish of a dinner on the team's week: read, cooked from and, on a press, kept among one's own. It is as it was when it was
// planned; whoever planned it still has their own, with their notes.
import { mini } from "@mini/sdk";
import { Button, EmptyPanel, LinkButton, NumberField, Skeleton, Waiting } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import type { Desk } from "./api";
import { dayInWords } from "./days";
import { About, copying, Ingredients, Steps, textOfDish } from "./DishPage";
import { LIMITS } from "./dish";
import { More, Top, useEscape } from "./parts";
import type { SharedDinners } from "./useDinners";

export function SharedDish({ id, servings, shared, desk, onCook, onBack }: { id: string; servings?: number; shared?: SharedDinners; desk: Desk; onCook: (dish: DishOut) => void; onBack: () => void }) {
  /** For how many the person asked, or null for as many as are planned. */
  const [asked, setAsked] = useState<number | null>(servings ?? null);
  const valid = asked !== null && Number.isInteger(asked) && asked >= 1 && asked <= LIMITS.serves ? asked : undefined;
  const there = shared?.plan ? shared.dish(id) : null, name = there?.dish.name;
  useEscape(onBack);
  useEffect(() => { mini.shared?.show(name ? { key: `dinner:${id}`, title: name } : null); return () => mini.shared?.show(null); }, [id, name]);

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
        {(dish.steps.length > 0 || dish.ingredients.length > 0) && <Button kind="primary" onClick={() => onCook(dish)}>Cook</Button>}
        <Button onClick={() => void keep()}>Save to your dishes</Button>
        <More label="More" items={[{ label: "Copy as text", icon: "copy", onSelect: () => void copy(textOfDish(dish), `Copied ${dish.name}.`) }]} />
      </Top>
      <p class="muted">{`Planned for ${dayInWords(there.date, desk.today)}`}</p>
      <About dish={dish} copy={copy} />
      <div class="dish">
        <section class="dish-needs" aria-labelledby="needs">
          <h2 id="needs">Ingredients</h2>
          <div class="serves">
            <NumberField label="Serves" value={asked ?? planned} min={1} max={LIMITS.serves} steppers onInput={setAsked} />
            {dish.servings !== planned && <LinkButton onClick={() => setAsked(null)}>{`Back to ${planned}`}</LinkButton>}
          </div>
          {dish.ingredients.length > 0 ? <Ingredients dish={dish} /> : <p class="muted">None written down.</p>}
          {dish.unscaled && <p class="muted small">Lines with a number that could not be read stay as they were written.</p>}
        </section>
        <section class="dish-steps" aria-labelledby="steps">
          <h2 id="steps">Steps</h2>
          {dish.steps.length > 0 ? <Steps steps={dish.steps} /> : <p class="muted">{there.short ? "They are too long to share. Ask whoever planned it." : "None written down."}</p>}
        </section>
      </div>
    </>
  );
}
