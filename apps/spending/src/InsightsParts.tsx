// The parts the insights and a category's page are made of: a bar for each month, a small line of bars, and rows for categories, shops and
// single entries. Every one of them is a button that leads to what it was made of.
import { KindTile, LinkButton, ListRow, useRovingGrid } from "@mini/kit";
import { columnDecimals, spokenMoney } from "@mini/sdk/view-money";
import { SHORT_MONTHS } from "@mini/sdk/days";
import { useState } from "preact/hooks";
import { type EntryOut, nameOf } from "./answers";
import { lookOf, toneOfCategory } from "./categoryLook";
import { dayInWords, monthName } from "./days";
import { entriesWord } from "./importPlan";
import { changeWords } from "./insights";
import type { PeriodOut } from "./insightsWorker";
import { roughly } from "./month";
import { type Desk, minorOf } from "./shared";

/** Rows before "Show all". */
const FEW = 6;
const percent = (part: number, most: number): string => `${Math.min(100, Math.max(0, (part / most) * 100)).toFixed(1)}%`;

export function MonthBars({ desk, months, average, tone, onOpen }: { desk: Desk; months: PeriodOut["months"]; average: number | null; tone?: string; onOpen: (month: string) => void }) {
  const { money, today } = desk, minors = months.map((m) => minorOf(m.total, money)), line = average === null ? null : minorOf(average, money), most = Math.max(1, line ?? 0, ...minors);
  // Twelve amounts stand side by side, so large ones are written without decimals. Each bar's name has the exact one.
  const decimals = most >= 100 * 10 ** money.cash.scale ? 0 : columnDecimals(minors, money.cash);
  const grid = useRovingGrid<HTMLUListElement>(months.length);
  return (
    <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul {...grid.props} role="list" class="ins-months mini-tone" data-tone={tone ?? "teal"} aria-label="Months">
        {months.map((m, i) => {
          const minor = minors[i] ?? 0, name = `${monthName(m.month, today)}${m.running ? " so far" : ""}`, words = (sum: string): string => `${name}: ${sum}, ${entriesWord(m.count)}`, short = `${SHORT_MONTHS[Number(m.month.slice(5, 7)) - 1]}${m.month.slice(0, 4) === today.slice(0, 4) ? "" : ` ${m.month.slice(0, 4)}`}`;
          return (
            <li key={m.month} data-grid-cell>
              <button type="button" class="ins-month" data-grid-focus data-running={m.running || undefined} tabIndex={grid.tabIndex(i)} title={words(money.say(minor))} aria-label={words(spokenMoney(money, minor))} onClick={() => onOpen(m.month)}>
                <span class="ins-month-name">{short}{m.running && <span class="muted"> so far</span>}</span>
                <span class="ins-month-sum num">{money.column(minor, decimals)}</span>
                <span class="ins-month-track" aria-hidden="true" style={{ "--part": percent(minor, most), "--line": line === null ? undefined : percent(line, most) }}><span class="ins-month-fill" />{line !== null && line > 0 && <span class="ins-month-line" />}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {line !== null && line > 0 && <p class="ins-note muted">{`The line is the average of the months that are over: ${money.say(line)}.`}</p>}
    </>
  );
}

/** The months of a category, small. The row says the change in words, so it is hidden from a screen reader. */
const Spark = ({ months }: { months: readonly number[] }) => {
  const most = Math.max(1, ...months);
  return <span class="ins-spark" aria-hidden="true">{months.map((n, i) => <span key={i} style={{ "--part": percent(n, most) }} />)}</span>;
};

/** Rows with the first few in sight and one stop for Tab. */
function Rows<T>({ label, items, more = 0, row }: { label: string; items: readonly T[]; /** How many there are beyond `items`. */ more?: number; row: (item: T, tabIndex: 0 | -1) => preact.ComponentChildren }) {
  const [all, setAll] = useState(false), shown = all || items.length <= FEW + 1 ? items : items.slice(0, FEW), grid = useRovingGrid<HTMLUListElement>(shown.length, { columns: 1 });
  return (
    <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul {...grid.props} role="list" class="mini-home-list" aria-label={label}>{shown.map((item, i) => <li key={i} data-grid-cell>{row(item, grid.tabIndex(i))}</li>)}</ul>
      {items.length > FEW + 1 && <LinkButton class="ins-more" tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : more ? `Show the first ${items.length} of ${items.length + more}` : `Show all ${items.length}`}</LinkButton>}
    </>
  );
}

export function CategoryRows({ desk, categories, onOpen }: { desk: Desk; categories: PeriodOut["byCategory"]; onOpen: (name: string) => void }) {
  const { money } = desk, minor = (n: number): number => minorOf(n, money);
  return <Rows label="Categories" items={categories} row={(c, tabIndex) => (
    <ListRow data-grid-focus wrap class="ins-row mini-tone" data-tone={toneOfCategory(c.name)} tabIndex={tabIndex} lead={<KindTile {...lookOf(c.name)} />} onClick={() => onOpen(c.name)} title={c.name}
      sub={[c.total > 0 ? `${c.share < 1 ? "Under 1" : c.share}%` : "", c.compared ? changeWords(minor(c.compared.now), minor(c.compared.before), money.say) : ""].filter(Boolean).join(", ") || entriesWord(c.count)}
      trail={<><Spark months={c.months} /><span class="num row-amount">{money.say(minor(c.total))}</span></>} />
  )} />;
}

export function ShopRows({ desk, shops, more, onOpen }: { desk: Desk; shops: PeriodOut["shops"]; /** How many are not among them. */ more: number; onOpen: (name: string) => void }) {
  const { money } = desk;
  return <Rows label="Shops" items={shops} more={more} row={(s, tabIndex) => (
    <ListRow data-grid-focus wrap class="ins-row" tabIndex={tabIndex} lead={<KindTile {...lookOf(s.category, s.name)} />} onClick={() => onOpen(s.name)} title={s.name}
      sub={s.count === 1 ? "1 entry" : `${entriesWord(s.count)}, about ${money.say(roughly(minorOf(s.average, money), money.cash))} each`} trail={<span class="num row-amount">{money.say(minorOf(s.total, money))}</span>} />
  )} />;
}

/** The largest entries. A press edits one. */
export function EntryRows({ desk, entries }: { desk: Desk; entries: readonly EntryOut[] }) {
  const { money, today } = desk;
  return <Rows label="Largest entries" items={entries} row={(e, tabIndex) => (
    <ListRow data-grid-focus wrap class="ins-row" tabIndex={tabIndex} lead={<KindTile {...lookOf(e.category, e.what)} />} onClick={() => desk.edit(e)} title={nameOf(e)} sub={dayInWords(e.date, today).replace(/^[a-z]/, (l) => l.toUpperCase())}
      trail={<span class="num row-amount">{money.say(minorOf(e.amount, money))}</span>} />
  )} />;
}
