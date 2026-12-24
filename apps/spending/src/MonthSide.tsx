// The month in numbers: the total, how it compares, what is left of the limit, and a bar for each category that filters the
// list when pressed.
import { LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import type { MonthOut } from "./answers";
import { monthName } from "./days";
import { compareWords, limitShort, limitWords } from "./month";
import { type Desk, minorOf } from "./shared";

/** Bars that show in a narrow window before "All categories" (styles.css hides the rest there), so the entries stay near. */
const NARROW_BARS = 4;

export function MonthSide({ desk, data, filter, setFilter }: { desk: Desk; data: MonthOut; filter: string | null; setFilter: (name: string | null) => void }) {
  const { money, today } = desk;
  const [all, setAll] = useState(false);
  const minor = (n: number): number => minorOf(n, money);
  const total = minor(data.total), limit = data.limit === null ? null : minor(data.limit);
  const most = Math.max(1, ...data.byCategory.map((c) => minor(c.total)));
  const words = limit === null ? null : limitWords(total, limit, data.month, today, money.cash, money.say);
  return (
    <section class="side" aria-label={`${monthName(data.month, today)} in numbers`}>
      <p class="total"><b class="num">{money.say(total)}</b> <span class="muted">spent</span></p>
      {data.compared && <p class="side-line muted">{compareWords(minor(data.compared.now), minor(data.compared.before), data.month, today, money.say)}</p>}
      {limit !== null && (
        <div class="limit" data-over={total > limit || undefined}>
          <div class="track" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, (total / limit) * 100))}%` }} /></div>
          <p class="side-line">{words}</p>
        </div>
      )}
      {data.byCategory.length > 0 && (
        <ul class="bars" aria-label="Categories" data-all={all || data.byCategory.findIndex((c) => c.name === filter) >= NARROW_BARS || undefined}>
          {data.byCategory.map((c) => {
            const sum = minor(c.total), cap = c.limit === null ? null : minor(c.limit);
            return (
              <li key={c.name}>
                <button type="button" class="bar" aria-pressed={filter === c.name} disabled={c.count === 0} onClick={() => setFilter(filter === c.name ? null : c.name)}>
                  <span class="bar-name ell">{c.name}</span>
                  <span class="num">{money.say(sum)}</span>
                  <span class="track" aria-hidden="true"><span style={{ width: `${Math.max(0, (sum / most) * 100)}%` }} /></span>
                  {cap !== null && <span class="bar-limit muted num">{limitShort(sum, cap, money.say)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {data.byCategory.length > NARROW_BARS && <LinkButton class="bars-more" tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer categories" : `All ${data.byCategory.length} categories`}</LinkButton>}
    </section>
  );
}
