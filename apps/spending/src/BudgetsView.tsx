// The budgets of a month: how the whole month stands, then each category with a budget (what is left, whether it will last, what moved
// in from the month before), and quietly under them the categories without one. A press on a budget shows its entries.
import { Button, EmptyPanel, Icon, KindTile, LinkButton, listStep, Skeleton, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Asked, BudgetDialog, FillDialog } from "./BudgetDialogs";
import { basisWords, leftOf, leftWords, paceWords, spentWords, type Standing } from "./budgets";
import type { BudgetOut, BudgetsOut, StandingOut } from "./budgetsOut";
import { lookOf } from "./categoryLook";
import { dayNumber, daysInMonth, monthName } from "./days";
import { entriesWord } from "./importPlan";
import { roughly } from "./month";
import { Sum, useChanged } from "./motion";
import { type Desk, messageOf, minorOf, spending } from "./shared";

/** Categories without a budget that show before "All". */
const WITHOUT = 5;

/** The bar, with a mark for today: spending past the mark goes faster than the month. */
function Bar({ s, today, days }: { s: Standing; today: number | null; days: number }) {
  const all = s.limit + s.carried, part = s.spent <= 0 ? 0 : all <= 0 ? 1 : Math.min(1, s.spent / all);
  return (
    <span class="budget-bar" aria-hidden="true">
      <span class="track">{part > 0 && <span style={{ width: `${part * 100}%` }} />}</span>
      {today !== null && <span class="budget-today" style={{ insetInlineStart: `${(today / days) * 100}%` }} />}
    </span>
  );
}

export function BudgetsView({ desk, month, version, askWhole, onAsked, showEntries }: {
  desk: Desk; month: string;
  /** Changes when something was written, so the budgets are read again. */
  version: number;
  /** The menu asked for the whole month's budget. */
  askWhole: boolean; onAsked: () => void;
  /** Shows the entries of a category in this month. */
  showEntries: (category: string) => void;
}) {
  const { money, today, setup } = desk;
  const [data, setData] = useState<BudgetsOut | null>(null), [error, setError] = useState<string | null>(null), [again, setAgain] = useState(0);
  const [asked, setAsked] = useState<Asked | null>(null), [filling, setFilling] = useState(false), [all, setAll] = useState(false), [at, setAt] = useState<string | null>(null);
  const rows = useRef<HTMLUListElement>(null);
  useEffect(() => {
    let on = true;
    spending.call("spending.budgets.v1", { month }).then((r) => { if (on) { setData(r); setError(null); } }, (e) => { if (on) setError(messageOf(e)); });
    return () => { on = false; };
  }, [month, version, again]);
  useEffect(() => { if (askWhole && data) { setAsked({ whole: true }); onAsked(); } }, [askWhole, data]);
  useListMotion(rows, data?.budgets.map((b) => b.category) ?? [], { still: useChanged(data?.month) });

  if (error && !data) return <EmptyPanel size="compact" kind="error" title="Your budgets could not be read" body={error} action={{ label: "Try again", onClick: () => { setError(null); setAgain((n) => n + 1); } }} />;
  if (!data) return <div class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton width="82%" /><Skeleton width="68%" /></div>;

  const minor = (n: number): number => minorOf(n, money), name = monthName(data.month, today), days = daysInMonth(data.month), now = data.when === "now", past = data.when === "past", day = now ? dayNumber(today) : null;
  const read = (s: StandingOut): Standing => ({ limit: minor(s.limit), carried: minor(s.carried), spent: minor(s.spent), state: s.state, projected: s.projected === null ? null : minor(s.projected) });
  const pace = (s: Standing): string => paceWords(s, data.month, money.cash, money.say);
  const { budgets, without } = data, some = budgets.length > 0 || data.whole !== null;
  const hidden = new Set(setup.categories.filter((c) => c.hidden).map((c) => c.name)), usual = without.filter((c) => c.usual !== null && !hidden.has(c.category));
  // Every other category a budget can be made for.
  const free = setup.categories.filter((c) => !c.hidden && c.limit === null).map((c) => c.name);
  const fill = () => setFilling(true), fillButton = !past && usual.length > 1 && <Button haspopup="dialog" onClick={fill}>Set budgets from what I spend</Button>;

  /** The whole month's budget, or all the categories' together. */
  const total = (of: "limit" | "carried" | "spent"): number => budgets.reduce((n, b) => n + minor(b[of]), 0);
  const whole = data.whole && read(data.whole), sum: Standing = whole ?? { limit: total("limit"), carried: total("carried"), spent: total("spent"), state: "within", projected: null };
  const left = leftOf(sum), each = total("limit"), daysLeft = days - (day ?? days) + 1;
  const aDay = whole && now && left >= daysLeft && daysLeft > 1 ? `, about ${money.say(roughly(Math.floor(left / daysLeft), money.cash))} a day` : "";
  const count = (state: string, words: string): string => { const n = budgets.filter((b) => b.state === state).length; return n ? `${n} ${words}` : ""; };
  const look = [count("over", past ? "went over" : "over"), count("used", "used up"), count("nearly", "nearly used"), count("ahead", "ahead of pace")].filter(Boolean).join(", ");

  // One stop for Tab, as in the month's bars: the arrow keys go from budget to budget, and Tab goes on to its Change button.
  const stop = budgets.find((b) => b.category === at)?.category ?? budgets[0]?.category;
  function onKeyDown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const from = e.target as HTMLElement, mains = [...(rows.current?.querySelectorAll<HTMLElement>(".budget-main") ?? [])];
    const to = listStep(e.key, mains.findIndex((m) => m.parentElement?.contains(from)), mains.length);
    if (to === null) return;
    e.preventDefault();
    mains[to]?.focus();
  }
  const row = (b: BudgetOut) => {
    const s = read(b), over = leftOf(s) < 0, tabIndex = b.category === stop ? 0 : -1;
    return (
      <li key={b.category} data-flip-key={b.category} class="budget" data-over={over || undefined} onFocusIn={() => setAt(b.category)}>
        <button type="button" tabIndex={tabIndex} class="budget-main mini-tone" data-tone={lookOf(b.category).tone} title={`${b.category}: see ${b.count ? entriesWord(b.count) : "its entries"}`} onClick={() => showEntries(b.category)}>
          <KindTile {...lookOf(b.category)} />
          <span class="budget-words">
            <span class="budget-top"><span class="budget-name">{b.category}</span><span class="budget-left num">{leftWords(s, money.say)}</span></span>
            <Bar s={s} today={day} days={days} />
            <span class="budget-line muted"><span class="num">{spentWords(s, money.say)}</span>{" · "}<span class="budget-pace">{pace(s)}</span></span>
            {b.carryOver && <span class="budget-line muted num">{basisWords(s.limit, s.carried, true, data.month, today, money.say)}</span>}
          </span>
        </button>
        {!past && <button type="button" class="ib mini-ib" aria-label={`Change the budget for ${b.category}`} title="Change this budget" aria-haspopup="dialog" tabIndex={tabIndex} onClick={() => setAsked({ category: b.category })}><Icon name="edit" size={16} /></button>}
      </li>
    );
  };
  const shown = all ? without : without.slice(0, WITHOUT);
  /** Under the budgets, in the same column. */
  const unplanned = (without.length > 0 || (!past && some && free.length > 0)) && (
      <section class="unplanned">
        {without.length > 0 && <h3 class="mini-home-label">No budget</h3>}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {without.length > 0 && <ul role="list">
          {shown.map((c) => (
            <li key={c.category}>
              <span class="budget-name">{c.category}</span>
              <span class="muted num">{c.count ? `${money.say(minor(c.spent))} spent` : `about ${money.say(minor(c.usual ?? 0))} in a usual month`}</span>
              {!past && !hidden.has(c.category) && <Button size="sm" kind="ghost" label={`Add a budget for ${c.category}`} haspopup="dialog" onClick={() => setAsked({ category: c.category })}>Add a budget</Button>}
            </li>
          ))}
        </ul>}
        <p class="unplanned-more">
          {without.length > WITHOUT && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer categories" : `All ${without.length} categories`}</LinkButton>}
          {!past && some && free.some((n) => !without.some((c) => c.category === n)) && <LinkButton tone="muted" haspopup="dialog" onClick={() => setAsked({ names: free })}>Budget for another category</LinkButton>}
        </p>
      </section>
    );
  return (
    <>
      {!some ? (past
        ? <EmptyPanel size="compact" icon="chart" title={`There were no budgets in ${name}`} body="A budget counts from the month it is set." />
        : <EmptyPanel level={3} icon="chart" title="Decide what a month may cost" body="Give a category a budget to see what is left of it, and whether it will last the month."
            actions={<>{fillButton || <Button haspopup="dialog" onClick={() => setAsked({ names: free })}>Add a budget</Button>}<Button kind="ghost" haspopup="dialog" onClick={() => setAsked({ whole: true })}>Set one for the whole month</Button></>} />
      ) : (
        <div class="month">
          <section class="side" aria-label={`${name}, all together`} data-over={left < 0 || undefined}>
            <p class="total"><b class="num"><Sum key={data.month} money={money} minor={Math.abs(left)} /></b> <span class="muted">{left < 0 ? "over" : "left"}</span></p>
            <p class="side-line muted">{whole ? `of ${money.say(sum.limit)} for everything${aDay}` : `${sum.limit + sum.carried > 0 ? `of ${money.say(sum.limit + sum.carried)} ` : ""}in ${budgets.length === 1 ? "1 budget" : `${budgets.length} budgets`}`}</p>
            <Bar s={sum} today={day} days={days} />
            {whole && <p class="side-line budget-pace">{pace(whole)}</p>}
            {look && <p class="side-line">{look}</p>}
            {day !== null && <p class="side-line muted budget-key"><span class="budget-today" aria-hidden="true" />{`Today, day ${day} of ${days}`}</p>}
            {whole && !past && each > whole.limit && <p class="side-line muted">{`The categories add up to ${money.say(each)}, more than the whole month.`}</p>}
            {past ? <p class="side-line muted">Earlier months keep the budgets they had.</p>
              : <p class="side-line"><LinkButton haspopup="dialog" onClick={() => setAsked({ whole: true })}>{whole ? "Change the month's budget" : "Set a budget for the whole month"}</LinkButton></p>}
          </section>
          <div class="list">
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            {budgets.length > 0 ? <ul ref={rows} role="list" class="budgets mini-home-list" aria-label="Budgets" onKeyDown={onKeyDown}>{budgets.map(row)}</ul>
              : <EmptyPanel size="compact" icon="chart" title="No category has a budget" body={past ? undefined : "Give one to what you want to keep an eye on."} />}
            {fillButton && <p class="budget-more">{fillButton}</p>}
            {unplanned}
          </div>
        </div>
      )}
      {!some && unplanned}
      {asked && <BudgetDialog desk={desk} data={data} asked={asked} onClose={() => setAsked(null)} />}
      {filling && <FillDialog desk={desk} data={data} onClose={() => setFilling(false)} />}
    </>
  );
}
