// Where a group's money went: what was spent in a period, over time, by kind, by person, and what each balance is made of. The worker
// works it out (insights.ts), so the Agent says the same. Each row opens the costs behind it, and a cost opens where it always does.
import { Button, DateField, EmptyPanel, ErrorNote, Icon, IconButton, KindTile, LinkButton, ListRow, pictureOf, Select, Skeleton, useDelayed, useKeepFocus } from "@mini/kit";
import { receiptGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { homeWeek } from "@mini/types/region";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BudgetPart } from "./BudgetPart";
import { addDays, dayName } from "./days";
import { type Period, periodsFor, type Range, rangeFrom, spanOf } from "./insights";
import type { InsightsOut } from "./insightsOut";
import { beforeWords, differenceWords, madeWords, type Money, percentWords, spentWords, usualWords } from "./insightsWords";
import { costs, type Desk, type EntryOut, type GroupFull, messageOf, minorOf } from "./shared";
import { capital, countWord, stateWords } from "./words";

/** What the insights are asked for: a period by its name, or the first and the last day. */
export type Asked = { period: Period } | Range;
type Choice = Period | "days";
const CHOICES: Record<Choice, string> = { all: "All time", "this-month": "This month", "last-month": "Last month", "this-year": "This year", "last-year": "Last year", days: "Choose days" };
/** Rows drawn at first; a button draws the rest. */
const BARS = 12, PEOPLE = 10, COSTS = 12;

/** Read again when the group or the period changes. What was there stays on screen until the new answer is. */
function useInsights(group: GroupFull, asked: Asked | null): { data: InsightsOut | null; error: string } {
  const [data, setData] = useState<InsightsOut | null>(null), [error, setError] = useState(""), key = JSON.stringify(asked);
  useEffect(() => {
    if (!asked) return;
    let on = true;
    costs.call("sharedcosts.insights.v1", { group: group.id, costs: true, weekStart: homeWeek().first, ...asked }).then((d) => { if (on) { setData(d); setError(""); } }, (e) => { if (on) setError(messageOf(e)); });
    return () => { on = false; };
  }, [group, key]);
  return { data, error };
}

export function InsightsPage({ desk, group: g, start, onBack, onEntry, onExplain, onBudget, onCopy, onPrint }: { desk: Desk; group: GroupFull; /** The period it opens with. */ start?: Period; onBack: () => void; onEntry: (e: EntryOut) => void; onExplain: (person: string) => void; /** Left out where it cannot be changed. */ onBudget?: () => void; onCopy: (asked: Asked) => void; onPrint: (o: InsightsOut) => void }) {
  const bills = useMemo(() => g.entries.filter((e) => e.kind === "cost"), [g]), span = useMemo(() => spanOf(bills), [bills]);
  const choices: Choice[] = [...periodsFor(bills, desk.today), ...(span && span.from !== span.to ? ["days" as const] : [])];
  const [picked, setPicked] = useState<Choice>(start ?? "all"), choice = choices.includes(picked) ? picked : "all";
  const [days, setDays] = useState<Range | null>(null), typed = days ?? span ?? { from: desk.today, to: desk.today }, range = rangeFrom(typed.from, typed.to);
  const asked: Asked | null = choice === "days" ? (typeof range === "string" ? null : range) : { period: choice };
  const { data, error } = useInsights(g, bills.length ? asked : null), slow = useDelayed(!data && bills.length > 0);
  // One row at a time shows its costs.
  const [open, setOpen] = useState(""), show = (key: string): void => setOpen((was) => (was === key ? "" : key));
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  useRowStops(box);
  const money: Money = { currency: g.currency, say: desk.say, minor: (n) => minorOf(n, g.currency) }, back = <IconButton icon="left" label={`Back to ${g.name}`} onClick={onBack} />;
  const head = (acts?: ComponentChildren): ComponentChildren => (
    <header class="head">
      {back}
      <div class="head-text"><h1 class="mini-home-figure" tabIndex={-1}>Insights</h1><p class="muted">{g.name}</p></div>
      {acts && <div class="head-acts">{acts}</div>}
    </header>
  );
  if (!bills.length) return <>{head()}<EmptyPanel fill level={2} icon="chart" title="Nothing to look back on yet" body="Once there is a cost, see here where the money went." action={{ label: "Back to the group", onClick: onBack }} /></>;
  return (
    <>
      {head(data && asked && <><Button icon="copy" haspopup="dialog" onClick={() => onCopy(asked)}>Copy summary</Button><IconButton icon="print" label="Print or save as PDF" onClick={() => onPrint(data)} /></>)}
      <div ref={box} class="insights">
        {choices.length > 1 && (
          <div class="ins-when">
            <Select label="Period" value={choice} options={choices.map((c) => ({ value: c, label: CHOICES[c] }))} onChange={(c) => { setPicked(c); setOpen(""); }} />
            {choice === "days" && <><DateField label="From" value={typed.from} onInput={(from) => setDays({ ...typed, from })} /><DateField label="To" value={typed.to} onInput={(to) => setDays({ ...typed, to })} /></>}
          </div>
        )}
        {choice === "days" && !asked && <p class="problem" role="alert">{typed.from > typed.to ? "The first day is after the last one." : "Choose both days."}</p>}
        <ErrorNote error={error} />
        {!data ? slow && !error && <div class="waiting"><Skeleton width="40%" height={32} /><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div> : <Figures desk={desk} group={g} data={data} money={money} open={open} onShow={show} onEntry={onEntry} onExplain={onExplain} onBudget={onBudget} />}
      </div>
    </>
  );
}

/** A group in use, with a few costs, and none from long ago: there a budget may help, and it is offered in one quiet line. */
const FEW_COSTS = 3, IN_USE_DAYS = 14;
const mayWant = (g: GroupFull, today: string): boolean => !g.budget && g.costs >= FEW_COSTS && g.entries.some((e) => e.kind === "cost" && e.date >= addDays(today, -IN_USE_DAYS));

function Figures({ desk, group: g, data: o, money, open, onShow, onEntry, onExplain, onBudget }: { desk: Desk; group: GroupFull; data: InsightsOut; money: Money; open: string; onShow: (key: string) => void; onEntry: (e: EntryOut) => void; onExplain: (person: string) => void; onBudget?: () => void }) {
  const say = (n: number): string => desk.say(money.minor(n), g.currency), [allBars, setAllBars] = useState(false), [allPeople, setAllPeople] = useState(false);
  const byId = useMemo(() => new Map(g.entries.map((e) => [e.id, e])), [g]);
  const behind = (key: string, name: string, ids: readonly string[] = [], person?: string) => open === key && <Behind desk={desk} group={g} name={name} person={person} entries={ids.flatMap((id) => byId.get(id) ?? [])} onEntry={onEntry} />;
  const before = beforeWords(o, money);
  const facts = [countWord(o.costs, "cost"), usualWords(o, money), o.myPart === undefined ? "" : `Your share is ${say(o.myPart)}`].filter(Boolean);
  const most = Math.max(...o.over.map((b) => b.total), 0) || 1, bars = allBars ? o.over : o.over.slice(-BARS), hidden = o.over.slice(0, o.over.length - bars.length);
  const people = [...o.people].sort((a, b) => b.paid - a.paid || b.part - a.part), shown = allPeople ? people : people.slice(0, PEOPLE), top = Math.max(...people.flatMap((p) => [p.paid, p.part]), 0) || 1;
  return (
    <>
      <section class="ins-top" aria-label="Spent">
        <p class="ins-label muted">{o.label === "In all" ? "Spent in all" : `Spent, ${o.label}`}</p>
        <p class="ins-total num">{say(o.total)}</p>
        {o.costs > 0 && <p>{facts.join(" · ")}</p>}
        {before && <p class="muted">{before}</p>}
        {onBudget && mayWant(g, desk.today) && <p class="by"><LinkButton haspopup="dialog" onClick={onBudget}>Set a budget</LinkButton></p>}
        <p class="sr-only" role="status">{`${o.label}: ${spentWords(o, money)}`}</p>
      </section>
      {o.budget && <BudgetPart desk={desk} group={g} budget={o.budget} onChange={onBudget} />}
      {!o.costs && <EmptyPanel size="compact" icon="chart" title="No costs in this time" body="Choose another period above." />}
      <div class="ins-cols">
        {o.costs > 0 && (
          <div class="ins-col">
            {o.over.length > 1 && (
              <Part id="ins-over" title={o.by === "month" ? "By month" : o.by === "week" ? "By week" : "By day"}>
                {hidden.length > 0 && <LinkButton onClick={() => setAllBars(true)}>{`Show ${hidden.length} earlier, ${desk.say(hidden.reduce((n, b) => n + money.minor(b.total), 0), g.currency)}`}</LinkButton>}
                <Rows label="Over time">
                  {bars.map((b) => {
                    const key = `over ${b.from}`, name = b.open ? `${b.label}, so far` : b.label;
                    return <li key={key}><Bar name={name} note={b.costs ? countWord(b.costs, "cost") : "No costs"} amount={say(b.total)} part={b.total / most} running={!!b.open} open={open === key} onPress={b.costs ? () => onShow(key) : undefined} />{behind(key, name, b.ids)}</li>;
                  })}
                </Rows>
              </Part>
            )}
            <Part id="ins-kinds" title="By kind" more={o.kinds.some((k) => k.kind === "other") ? "The kind follows from the name of a cost. To choose it yourself, open the cost and look under More details." : undefined}>
              <Rows label="By kind">
                {o.kinds.map((k) => { const key = `kind ${k.kind}`; return <li key={key}><Bar name={k.name} note={`${countWord(k.costs, "cost")}, ${percentWords(k.percent)}`} amount={say(k.total)} part={o.total ? k.total / o.total : 0} open={open === key} onPress={() => onShow(key)} />{behind(key, k.name, k.ids)}</li>; })}
              </Rows>
            </Part>
          </div>
        )}
        <div class="ins-col">
          {o.costs > 0 && (
            <Part id="ins-people" title="Who paid, and whose share" more={o.payments.costs ? `${countWord(o.payments.costs, "payment")} between you, ${say(o.payments.total)} in all, ${o.payments.costs === 1 ? "is" : "are"} not counted here. ${o.payments.costs === 1 ? "It settles" : "They settle"} what was spent already.` : undefined}>
              <Rows label="Who paid, and whose share" widest={Math.max(...people.flatMap((p) => [say(p.paid).length, say(p.part).length]))}>
                {shown.map((p) => {
                  const key = `person ${p.id}`, name = p.me ? "You" : p.name, says = differenceWords(p, money);
                  return (
                    <li key={key}>
                      <button type="button" class="fig" data-col="row" aria-disabled={!p.costs || undefined} aria-expanded={p.costs ? open === key : undefined} aria-label={`${name}: paid ${say(p.paid)}, share ${say(p.part)}. ${says}`} onClick={() => p.costs && onShow(key)}>
                        <span class="fig-name" title={name}>{name}</span>
                        <span class="fig-says muted">{says}</span>
                        {p.costs > 0 && <Pair name="Paid" amount={say(p.paid)} part={p.paid / top} />}
                        {p.costs > 0 && <Pair name="Share" amount={say(p.part)} part={p.part / top} hollow />}
                      </button>
                      {behind(key, name, p.ids, p.name)}
                    </li>
                  );
                })}
              </Rows>
              {shown.length < people.length && <LinkButton onClick={() => setAllPeople(true)}>{`Show ${people.length - shown.length} more`}</LinkButton>}
            </Part>
          )}
          <Part id="ins-made" title="How each balance came about" more="From the first day on, whichever period is chosen above.">
            <Rows label="Balances">
              {o.balances.map((b) => (
                <li key={b.id}>
                  <button type="button" class="fig" data-col="row" aria-haspopup="dialog" title="See every line" onClick={() => onExplain(b.name)}>
                    <span class="fig-name wraps">{`${b.me ? "You" : b.name} ${stateWords(money.minor(b.balance), b.me, g.currency, desk.say)}`}</span><Icon name="right" size={12} />
                    <span class="fig-says muted">{madeWords(b, money)}</span>
                  </button>
                </li>
              ))}
            </Rows>
          </Part>
        </div>
      </div>
    </>
  );
}

function Part({ id, title, more, children }: { id: string; title: string; /** What to know about it, under it. */ more?: string; children: ComponentChildren }) {
  return <section class="part" aria-labelledby={id}><div class="part-head"><h2 id={id}>{title}</h2></div>{children}{more && <p class="all muted">{more}</p>}</section>;
}
/** One stop for Tab; the arrow keys go from row to row, and through the costs of the one that is open. */
function Rows({ label, widest, children }: { label: string; /** The longest amount beside the bars, in characters: all bars are as long then, so they can be held against each other. */ widest?: number; children: ComponentChildren }) {
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  return <ul class="figs mini-home-list" role="list" aria-label={label} style={widest ? { "--num": widest } : undefined} onKeyDown={moveRows}>{children}</ul>;
}
function Bar({ name, note, amount, part, running, open, onPress }: { name: string; note: string; amount: string; part: number; /** Its time is not over: drawn striped, and its name says so. */ running?: boolean; open: boolean; /** Left out where there is nothing behind it. */ onPress?: () => void }) {
  return (
    <button type="button" class="fig" data-col="row" aria-disabled={!onPress || undefined} aria-expanded={onPress && open} aria-label={`${name}: ${amount}, ${note}`} onClick={onPress}>
      <span class="fig-name" title={`${name}, ${note}`}>{name} <span class="fig-note muted">{note}</span></span><b class="num">{amount}</b>
      <span class="fig-bar" aria-hidden="true"><span style={{ "--part": part }} data-none={part ? undefined : ""} data-running={running ? "" : undefined} /></span>
    </button>
  );
}
function Pair({ name, amount, part, hollow }: { name: string; amount: string; part: number; hollow?: boolean }) {
  return <span class="fig-pair"><span class="muted">{name}</span><span class="fig-bar"><span style={{ "--part": part }} data-none={part ? undefined : ""} data-hollow={hollow ? "" : undefined} /></span><span class="num">{amount}</span></span>;
}

/** The costs behind a figure, in the look of the group's own list. */
function Behind({ desk, group: g, name, person, entries, onEntry }: { desk: Desk; group: GroupFull; name: string; /** Whose figure it is: each line says what they paid and their share. */ person?: string; entries: EntryOut[]; onEntry: (e: EntryOut) => void }) {
  const [all, setAll] = useState(false), shown = all ? entries : entries.slice(0, COSTS), home = (n: number): string => desk.say(minorOf(n, g.currency), g.currency);
  const theirs = (e: EntryOut): string => {
    const paid = e.paid?.find((p) => p.person === person)?.amount, part = e.shares?.find((s) => s.person === person)?.part;
    return capital([paid ? `paid ${desk.say(minorOf(paid, e.currency), e.currency)}` : "", part ? `share ${home(part)}` : ""].filter(Boolean).join(", "));
  };
  return (
    <div class="behind">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="card-list" role="list" aria-label={`Costs: ${name}`}>
        {shown.map((e) => <li key={e.id} data-entry={e.id}><ListRow wrap data-col="row" aria-haspopup="dialog" onClick={() => onEntry(e)} lead={<KindTile {...pictureOf(e.what, { glyph: receiptGlyph, tone: "amber" })} />} title={e.what} sub={[dayName(e.date, desk.today), person === undefined ? e.about : theirs(e)].filter(Boolean).join(" · ")} trail={<span class="num amount">{home(e.value)}</span>} /></li>)}
      </ul>
      {shown.length < entries.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${entries.length - shown.length} more`}</Button>}
    </div>
  );
}
