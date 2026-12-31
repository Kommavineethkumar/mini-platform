// The month in numbers: the total, how it compares, what is left of the budget, and a bar for each category that filters the
// list when pressed.
import { LinkButton, listStep, useListMotion, RollingFigures } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { MonthOut } from "./answers";
import { toneOfCategory } from "./categoryLook";
import { monthName } from "./days";
import { shortWords } from "./budgets";
import { moreWords } from "./income";
import { compareWords, limitWords } from "./month";
import { Sum, useChanged } from "./motion";
import { type Desk, minorOf } from "./shared";
import { columnDecimals } from "@mini/sdk/view-money";

/** Bars that show in a narrow window before "All categories" (styles.css hides the rest there), so the entries stay near. */
const NARROW_BARS = 4;
const narrow = (): boolean => typeof matchMedia === "function" && matchMedia("(max-width: 639.98px)").matches;

export function MonthSide({ desk, data, filter, setFilter, children }: { /** What stands under the bars. */ children?: ComponentChildren; desk: Desk; data: MonthOut; filter: string | null; setFilter: (name: string | null) => void }) {
  const { money, today } = desk;
  const [all, setAll] = useState(false);
  const minor = (n: number): number => minorOf(n, money);
  const total = minor(data.total), limit = data.limit === null ? null : minor(data.limit);
  const decimals = columnDecimals(data.byCategory.map((c) => minor(c.total)), money.cash);
  const most = Math.max(1, ...data.byCategory.map((c) => minor(c.total)));
  const words = limit === null ? null : limitWords(total, limit, data.month, today, money.cash, money.say);
  // Only the bars on screen take part: one that styles.css hides stands nowhere. Another month settles whole (motion.tsx), its bars with it.
  const few = !all && data.byCategory.findIndex((c) => c.name === filter) < NARROW_BARS && narrow(), bars = useRef<HTMLUListElement>(null);
  useListMotion(bars, (few ? data.byCategory.slice(0, NARROW_BARS) : data.byCategory).map((c) => c.name), { still: useChanged(data.month) });
  // One stop for Tab: the category the keyboard was on last, else the chosen one, else the first. The arrow keys go from bar to bar.
  const [at, setAt] = useState<string | null>(null);
  const live = data.byCategory.filter((c, i) => c.count > 0 && !(few && i >= NARROW_BARS)).map((c) => c.name), stop = [at, filter].find((n) => n !== null && live.includes(n)) ?? live[0];
  function onKeyDown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(bars.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])].filter((b) => b.getClientRects().length > 0);
    const to = listStep(e.key, rows.indexOf(e.target as HTMLElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  }
  return (
    <section class="side" aria-label={`${monthName(data.month, today)} in numbers`}>
      <p class="total"><b class="num"><Sum key={data.month} money={money} minor={total} /></b> <span class="muted">spent</span></p>
      {data.compared && <p class="side-line muted"><RollingFigures key={data.month} text={compareWords(minor(data.compared.now), minor(data.compared.before), data.month, today, money.say)} /></p>}
      {data.moneyIn && <p class="side-line"><LinkButton size="inline" haspopup="dialog" onClick={() => desk.moneyIn(data.month)}>{moreWords(minor(data.moneyIn.total), minor(data.moneyIn.more), money.say)}</LinkButton></p>}
      {limit !== null && (
        <div class="limit" data-over={total > limit || undefined}>
          <div class="track" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, (total / limit) * 100))}%` }} /></div>
          <p class="side-line"><RollingFigures key={data.month} text={words ?? ""} /></p>
        </div>
      )}
      {data.byCategory.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul ref={bars} role="list" class="bars" aria-label="Categories" onKeyDown={onKeyDown} data-all={all || data.byCategory.findIndex((c) => c.name === filter) >= NARROW_BARS || undefined}>
          {data.byCategory.map((c, i) => {
            const sum = minor(c.total), budget = c.limit === null ? null : { limit: minor(c.limit), carried: minor(c.carried ?? 0), spent: sum, state: c.state ?? "within" };
            return (
              <li key={c.name} data-flip-key={few && i >= NARROW_BARS ? undefined : c.name}>
                <button type="button" class="bar mini-tone" data-tone={toneOfCategory(c.name)} data-over={budget?.state === "over" || (budget && sum > budget.limit + budget.carried) || undefined} tabIndex={c.name === stop ? 0 : -1} onFocus={() => setAt(c.name)} aria-pressed={filter === c.name} disabled={c.count === 0} onClick={() => setFilter(filter === c.name ? null : c.name)}>
                  <span class="bar-name ell">{c.name}</span>
                  <span class="num"><Sum key={`${data.month} ${decimals}`} money={money} minor={sum} decimals={decimals} /></span>
                  <span class="track" aria-hidden="true">{sum > 0 && <span style={{ width: `${(sum / most) * 100}%` }} />}</span>
                  {budget && <span class="bar-limit muted num"><RollingFigures key={data.month} text={shortWords(budget, money.say)} /></span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {data.byCategory.length > NARROW_BARS && <LinkButton class="bars-more" tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer categories" : `All ${data.byCategory.length} categories`}</LinkButton>}
      {children}
    </section>
  );
}
