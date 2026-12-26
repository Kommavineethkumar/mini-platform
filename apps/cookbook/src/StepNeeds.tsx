// "For this step": what the step in front names, with how much of it, so that nobody scrolls back to the list with wet hands.
import type { DishOut } from "./answers";
import { Words } from "./parts";
import { type Need, needText } from "./stepAmounts";

/** `line`: small, under a step in the list of all steps. */
export function StepNeeds({ needs, dish, ticked, line }: { needs: readonly Need[]; dish: DishOut; ticked: ReadonlySet<number>; line?: boolean }) {
  if (!needs.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class={line ? "needs-line" : "needs"} aria-label="For this step">
      {needs.map((need) => {
        const { amount, item, note } = needText(need, dish.ingredients[need.n]?.text ?? "");
        return <li key={need.n} data-ticked={ticked.has(need.n) || undefined}>{amount && <><strong class="num">{amount}</strong> </>}<Words class="need-item">{item}</Words>{note && <> <span class="need-note">{note}</span></>}</li>;
      })}
    </ul>
  );
}
