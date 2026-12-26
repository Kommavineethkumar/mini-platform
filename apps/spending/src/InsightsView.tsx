// What many months say together: how the period compares, its months, its categories, what stands out, where most went, and a year day by
// day. A press on a figure opens what it was made of over this page; going back returns to the same place, with the keyboard on the same figure.
import { EmptyPanel, IconButton, KindTile, LinkButton, RollingFigures, Segmented, Skeleton } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { lookOf, toneOfCategory } from "./categoryLook";
import { CompareMonths } from "./CompareMonths";
import { monthName } from "./days";
import { EntriesPanel } from "./EntriesPanel";
import { entriesWord } from "./importPlan";
import { fairWords, type PeriodId, periodWords } from "./insights";
import { entriesOf, type Look, monthRange, type Open, useAnswer } from "./insightsAsk";
import { CategoryRows, EntryRows, MonthBars, ShopRows } from "./InsightsParts";
import type { PeriodOut } from "./insightsWorker";
import { Sum } from "./motion";
import { type Desk, minorOf, spending } from "./shared";
import { WorthALook } from "./WorthALook";
import { YearDays } from "./YearDays";

/** The period stays chosen while the app is open, also when a month was looked at in between. */
let kept: PeriodId | undefined;

const spanOf = (p: PeriodOut, today: string): string => { const [a, z] = [p.months[0]?.month ?? "", p.months[p.months.length - 1]?.month ?? ""]; return a === z ? monthName(a, today) : `${monthName(a, today)} to ${monthName(z, today)}`; };

/** The total, how it compares and what it is made of. */
function Lead({ desk, period, open, find }: { desk: Desk; period: PeriodOut; open: Open; find: { category?: string } }) {
  const { money, today } = desk, minor = (n: number): number => minorOf(n, money), c = period.compared, note = c ? fairWords(period.id, today) : "";
  return (
    <div class="ins-top">
      <p class="total"><b class="num"><Sum key={period.id} money={money} minor={minor(period.total)} /></b> <span class="muted">{`spent, ${spanOf(period, today)}`}</span></p>
      {c ? <p class="ins-lead"><RollingFigures key={period.id} text={periodWords(period.id, minor(c.now), minor(c.before), money.say)} /></p> : <p class="ins-note muted">There is not enough from before to compare with.</p>}
      {note && <p class="ins-note muted">{note}</p>}
      {period.count > 0 && <LinkButton class="ins-more" tone="muted" onClick={() => open(entriesOf(`${find.category ? `${find.category}, ` : ""}${spanOf(period, today)}`, { ...find, from: period.from, to: period.to }))}>{`See ${period.count === 1 ? "the entry" : `all ${entriesWord(period.count)}`}`}</LinkButton>}
    </div>
  );
}

/** One category over the period. */
function CategoryPage({ desk, version, name, period, open }: { desk: Desk; version: number; name: string; period: PeriodId; open: Open }) {
  const { data, error, again } = useAnswer(() => spending.call("spending.insights.v1", { period, category: name }), [version, period, name]), p = data?.period;
  if (error) return <EmptyPanel size="compact" kind="error" title="This could not be read" body={error} action={{ label: "Try again", onClick: again }} />;
  if (!p) return <Skeleton height={120} radius={8} />;
  const { from, to } = p;
  return (
    <div class="ins">
      <Lead desk={desk} period={p} open={open} find={{ category: name }} />
      <section class="ins-part" aria-label="Months"><MonthBars desk={desk} months={p.months} average={p.average} tone={toneOfCategory(name)} opens="See the entries of" onOpen={(m) => open(entriesOf(`${name} in ${monthName(m, desk.today)}`, { ...monthRange(m), category: name }))} /></section>
      {p.shops.length > 0 && <section class="ins-part" aria-labelledby="ins-c-shops"><h3 id="ins-c-shops" class="mini-home-label">Where most went</h3><ShopRows desk={desk} shops={p.shops} onOpen={(shop) => open(entriesOf(`${shop} in ${name}`, { from, to, category: name, shop }))} /></section>}
      {p.biggest.length > 0 && <section class="ins-part" aria-labelledby="ins-c-big"><h3 id="ins-c-big" class="mini-home-label">Largest entries</h3><EntryRows desk={desk} entries={p.biggest} /></section>}
    </div>
  );
}

export function InsightsView({ desk, version, showMonth }: { desk: Desk; /** Changes when the entries did. */ version: number; showMonth: (month: string) => void }) {
  const [asked, setAsked] = useState(kept), [settledToo, setSettledToo] = useState(false), [stack, setStack] = useState<Look[]>([]);
  const { data, error, again } = useAnswer(() => spending.call("spending.insights.v1", { ...(asked ? { period: asked } : {}), settled: settledToo }), [version, asked, settledToo, desk.today]);
  const box = useRef<HTMLDivElement>(null), from = useRef<{ el: HTMLElement | null; top: number }[]>([]), pressed = useRef<HTMLElement | null>(null), depth = useRef(0);
  const page = (): Element | null | undefined => box.current?.closest(".page");
  const open: Open = (look) => { from.current[stack.length] = { el: pressed.current, top: page()?.scrollTop ?? 0 }; setStack([...stack, look]); };
  const back = (): void => setStack(stack.slice(0, -1));
  // Opened: the keyboard goes to Back, at the top. Back: to the figure it came from, where the page was.
  useLayoutEffect(() => {
    const was = depth.current;
    depth.current = stack.length;
    if (stack.length > was) { page()?.scrollTo?.({ top: 0 }); box.current?.querySelector<HTMLElement>(":scope > .ins-over:not([hidden]) > .ins-back button")?.focus(); }
    else if (stack.length < was) { const to = from.current[stack.length]; page()?.scrollTo?.({ top: to?.top ?? 0 }); if (to?.el?.isConnected) to.el.focus({ preventScroll: true }); }
  }, [stack.length]);

  const { today, setup } = desk, p = data?.period ?? null, choose = (id: PeriodId): void => { kept = id; setAsked(id); };
  if (setup.months.length < 2) {
    const [only] = setup.months;
    return <EmptyPanel level={2} icon="chart" title="Insights begin with a second month" body="There is one month so far. When another has entries, this shows how they compare and where your money goes over time." action={only ? { label: `Show ${monthName(only, today)}`, onClick: () => showMonth(only) } : undefined} />;
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back from what a figure opened, and what was pressed is remembered: WebKit does not focus a button it clicks
    <div ref={box} onClickCapture={(e) => { pressed.current = (e.target as HTMLElement).closest("button"); }} onKeyDown={(e) => { if (e.key === "Escape" && stack.length && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); back(); } }}>
      <div class="ins" hidden={stack.length > 0} aria-busy={!data && !error}>
        {data && data.periods.length > 1 && <Segmented kind="choice" label="How far back" value={data.periods.find((x) => x.id === asked)?.id ?? p?.id ?? "6-months"} onChange={choose} items={data.periods.map((x) => ({ value: x.id, label: x.title }))} />}
        {error && !data ? <EmptyPanel kind="error" title="Your months could not be read" body={error} action={{ label: "Try again", onClick: again }} /> : !data ? <div class="waiting"><Skeleton width="40%" height={24} /><Skeleton height={160} radius={8} /><Skeleton width="68%" /></div> : <>
          {error && <p class="ins-note" role="alert">{error} <LinkButton size="inline" onClick={again}>Try again</LinkButton></p>}
          {p ? <>
            <Lead desk={desk} period={p} open={open} find={{}} />
            <section class="ins-part" aria-label="Months"><MonthBars desk={desk} months={p.months} average={p.average} opens="Go to" onOpen={showMonth} /></section>
            {p.byCategory.length > 0 && <section class="ins-part" aria-labelledby="ins-cats"><h2 id="ins-cats" class="mini-home-label">Categories</h2><CategoryRows key={p.id} desk={desk} categories={p.byCategory} onOpen={(name) => open({ kind: "category", name })} /></section>}
            <WorthALook desk={desk} found={p.unusual} settled={p.settled} showSettled={settledToo} setShowSettled={setSettledToo} open={open} />
            {p.shops.length > 0 && <section class="ins-part" aria-labelledby="ins-shops"><h2 id="ins-shops" class="mini-home-label">Where most went</h2><ShopRows key={p.id} desk={desk} shops={p.shops} onOpen={(shop) => open(entriesOf(shop, { from: p.from, to: p.to, shop }))} /></section>}
          </> : <EmptyPanel size="compact" icon="chart" title="Nothing written down in the last two years" />}
          <YearDays desk={desk} version={version} open={open} />
          <CompareMonths desk={desk} version={version} open={open} />
        </>}
      </div>
      {stack.map((look, i) => (
        <div key={i} class="ins-over" hidden={i < stack.length - 1}>
          <div class="ins-back"><IconButton icon="left" label="Back" onClick={back} />{look.kind === "category" && <KindTile {...lookOf(look.name)} />}<h2>{look.kind === "category" ? look.name : look.title}</h2></div>
          {look.kind === "category" ? p && <CategoryPage desk={desk} version={version} name={look.name} period={p.id} open={open} /> : <EntriesPanel desk={desk} version={version} look={look} />}
        </div>
      ))}
    </div>
  );
}
