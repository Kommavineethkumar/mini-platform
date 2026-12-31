// The budget among the insights: what is spent and left, a bar with a mark for today, what that is a day and where it is going. All of it
// is said in words; the bar only repeats them.
import { LinkButton } from "@mini/kit";
import { type BudgetFull, budgetSpent, dayWords, myPartWords, paceWords } from "./budgetWords";
import { stillIn } from "./group";
import { type Desk, type GroupFull, minorOf } from "./shared";

/** How far along a bar: between nothing and all of it. */
const part = (n: number, of: number): number => Math.min(1, Math.max(0, of ? n / of : 0));

/** `mark`: how much of the days is over with today, from 0 to 1. */
export function BudgetBar({ spent, amount, over, mark }: { spent: number; amount: number; over: boolean; mark?: number }) {
  return (
    <span class="budget-line">
      <span class="budget" aria-hidden="true"><span style={{ "--part": part(spent, amount) }} data-over={over ? "" : undefined} data-none={spent > 0 ? undefined : ""} /></span>
      {mark !== undefined && <span class="budget-today" aria-hidden="true" style={{ "--at": mark }} />}
    </span>
  );
}

export function BudgetPart({ desk, group: g, budget: b, onChange }: { desk: Desk; group: GroupFull; budget: BudgetFull; /** Left out where it cannot be changed. */ onChange?: () => void }) {
  const code = g.currency, running = !!b.day && b.pace !== "over", days = dayWords(b, code, desk.say), more = paceWords(b, code, desk.say);
  return (
    <section class="part budget-part" aria-labelledby="ins-budget">
      <div class="part-head"><h2 id="ins-budget">Budget</h2></div>
      <p class="budget-says num">{budgetSpent(b, code, desk.say, desk.today)}.</p>
      <BudgetBar spent={b.spent} amount={b.amount} over={b.left < 0} mark={running && b.days ? part(b.day ?? 0, b.days) : undefined} />
      {days.length > 0 && <p class="muted">{days.map((d, i) => `${d}${running && !i ? ", the mark on the bar" : ""}.`).join(" ")}</p>}
      {more.length > 0 && <p>{`${more[0]}.`}{more[1] && <span class="muted">{` ${more[1]}.`}</span>}</p>}
      {b.each !== undefined && <p>{b.myPart !== undefined && `${myPartWords(b.myPart, b.each, code, desk.say)}. `}<span class="muted">{`${desk.say(minorOf(b.each, code), code)} for each of ${stillIn(g.people).length} people.`}</span></p>}
      {onChange && <p class="by"><LinkButton haspopup="dialog" onClick={onChange}>Change the budget</LinkButton></p>}
    </section>
  );
}
