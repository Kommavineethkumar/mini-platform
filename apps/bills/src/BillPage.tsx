// One bill: where it stands, what can be done about it, its facts, the prices it has had and its past payments. Beside the list
// where there is room (App.tsx), else in a sheet over it.
import { AsideTime, Button, EmptyPanel, IconButton, LinkButton, ListRow, Skeleton, useKeepFocus, useListMotion, RollingFigures } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { Amount, sayAmount, useMoney } from "./amounts";
import { dateText, fullDate, spokenDates } from "./days";
import { useChanged } from "./motion";
import { type BillOut, capital, nextText, type PastPayment, paymentsWord, type PriceChange } from "./outlook";
import { NewPrice, type PriceActs, PricePagePart } from "./PricePagePart";
import { bills, explain } from "./useBills";
import { payId } from "./forSchedule";
import { tellWords } from "./tellAhead";
import type { Spending } from "./useSpending";

const SHOWN = 6;
export interface MenuAt { x: number; y: number; bill: BillOut }
export interface PageActs extends PriceActs {
  onPaid: (b: BillOut) => void; onEdit: (b: BillOut) => void; onResume: (b: BillOut) => void; onMenu: (at: MenuAt) => void; onPayment: (b: BillOut, p: PastPayment) => void;
  /** Takes away the page the bill was added from. */ onUnlink: (b: BillOut) => void;
  /** The person pays it, so it waits for Paid from now on. */ onMine: (b: BillOut) => void;
}

const read = (id: string) => bills.call("bills.bill.v1", { id });
const headline = (b: BillOut): string => (b.group === "over" ? capital(b.when) : nextText(b));

export function BillPage({ bill, today, version, spending, onPaid, onEdit, onResume, onMenu, onPayment, onUnlink, onMine, change, watches, reminding, ...on }: PageActs & { bill: BillOut; /** The morning reminder is on. */ reminding: boolean; /** A new price that waits for an answer. */ change?: PriceChange; watches: boolean; today: string; version: number; spending: Spending }) {
  const m = useMoney();
  const [page, setPage] = useState<Awaited<ReturnType<typeof read>> | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState(""), [tries, setTries] = useState(0);
  const beside = spending.there && spending.ready;
  useEffect(() => {
    let live = true;
    const show = (p: NonNullable<typeof page>) => { if (live) { setPage(p); setError(""); } };
    void (async () => {
      try {
        const p = await read(bill.id);
        show(p);
        if (!beside || !p.payments.some((x) => x.inSpending)) return;
        // Bills remembers what it wrote; what was deleted there since does not count as being there.
        const there = await bills.call("bills.spending.state.v1", { id: bill.id });
        if (there.ready) show({ ...p, payments: p.payments.map(({ inSpending, ...x }) => (inSpending && there.dates.includes(x.date) ? { ...x, inSpending } : x)) });
      } catch (e) { if (live) setError(explain(e)); }
    })();
    return () => { live = false; };
  }, [bill.id, version, beside, tries]);
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);

  const say = (n: number, about?: boolean) => sayAmount(m, n, about);
  // The next payment may have an amount of its own: that is not what it costs every month.
  const price = page?.usual ?? bill.amount;
  const year = page?.thisYear, counted = year && !year.since.endsWith("-01-01") ? `, counted from ${dateText(year.since, year.since)}` : "";
  // Said on the bill itself: a bill typed in one line is one of these, and nothing else here says why it has no Paid.
  const byItself = !bill.payMyself && !bill.cancelled && bill.group !== "over";
  const facts = ([
    ["Counts as paid", byItself && "By itself, on its day."],
    ["Kind", bill.kind],
    ["Paid with", bill.paidWith],
    ["In a year", bill.howOften !== "once" && say(bill.perYear, bill.changesEachTime)],
    ["So far this year", year && bill.howOften !== "once" && (year.count ? `${say(year.amount, year.estimated)} in ${paymentsWord(year.count)}${counted}` : `Nothing yet${counted}`)],
    ["Free trial", bill.freeTrial && `Until ${dateText(bill.next ?? today, today)}`],
    ["Cancel by", bill.cancelBy && `${dateText(bill.cancelBy, today)}${bill.cancelDaysBefore === undefined ? "" : bill.cancelDaysBefore === 0 ? ", the day of a payment" : bill.cancelDaysBefore === 1 ? ", a day before a payment" : `, ${bill.cancelDaysBefore} days before a payment`}`],
    ["Tells you ahead", bill.toldAhead && (reminding || bill.tellAhead !== undefined) && `${tellWords(bill.toldAhead)}${reminding ? "" : ", once the morning reminder is on"}`],
    ["Ends", bill.ends && `${dateText(bill.ends, today)}${bill.paymentsLeft ? `, ${paymentsWord(bill.paymentsLeft)} left` : ""}`],
    ["In Spending", bill.intoSpending && (!spending.there ? "Payments wait: Spending is not here now" : spending.ready ? `Each payment since ${dateText(bill.intoSpending, today)}` : spending.why)],
  ] as const).filter(([, v]) => v);
  const payments = page?.payments ?? [], shown = all ? payments : payments.slice(0, SHOWN);
  // A payment, a price or a fact that a press adds here settles in, and what is under it makes room. The rest of the list, asked for, is simply there.
  useListMotion(box, [...facts.map(([k]) => `fact ${k}`), ...[...(page?.prices ?? [])].reverse().map((p) => `price ${p.from}`), ...shown.map((p) => `paid ${p.date}`)],
    { ready: !!page, still: useChanged(all), layout: [!!bill.was, !!bill.becomes, bill.note, bill.waiting, change?.amount, bill.pricePage?.state, bill.pricePage?.trouble?.why].join(" ") });

  return (
    <div ref={box} class="bi-page">
      <div class="bi-top">
        <p class="bi-price-now"><b class="num"><RollingFigures text={capital(say(price, bill.changesEachTime))} /></b> <span class="muted">{bill.howOften}</span></p>
        <p>{headline(bill)}{bill.waiting > 1 && `, ${say(bill.waitingAmount, bill.estimated)} together`}{price !== bill.amount && bill.waiting < 2 && `, ${say(bill.amount)} this time`}</p>
        {bill.was && <p class="muted">{`It was ${say(bill.was.amount)} until ${bill.was.until}.`}</p>}
        {bill.becomes && <p class="muted">{`It will be ${say(bill.becomes.amount)} from ${bill.becomes.from}.`}</p>}
      </div>
      {change && <NewPrice bill={bill} change={change} yourPrice={say(price)} today={today} onEdit={onEdit} {...on} />}
      <div class="bi-acts">
        {bill.cancelled ? <Button onClick={() => onResume(bill)}>Use it again</Button> : <>
          {bill.payMyself && bill.group !== "over" && <Button haspopup={bill.changesEachTime ? "dialog" : undefined} onClick={() => onPaid(bill)}>{bill.waiting ? "Paid" : "Paid already"}</Button>}
          <Button haspopup="dialog" onClick={() => onEdit(bill)}>Edit</Button>
        </>}
        <IconButton icon="more" label={`More for ${bill.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ x: r.right - 210, y: r.bottom + 4, bill }); }} />
      </div>
      {bill.payMyself && !bill.cancelled && bill.next && <AsideTime host={mini} date={{ id: payId(bill.id, bill.next), title: bill.name, day: bill.next < today ? today : bill.next, open: { view: "main", params: { bill: bill.id } } }} />}
      <dl class="bi-facts">{facts.map(([k, v]) => <div key={k} data-flip-key={`fact ${k}`}><dt>{k}</dt><dd>{k === "In a year" || k === "So far this year" ? <RollingFigures text={String(v)} /> : v}{k === "Counts as paid" && !bill.intoSpending && <> <LinkButton size="inline" onClick={() => onMine(bill)}>I pay it myself</LinkButton></>}</dd></div>)}</dl>
      {bill.note && <section><h3 class="bi-group mini-home-label">Note</h3><p class="bi-note">{bill.note}</p></section>}
      {bill.pricePage && <PricePagePart bill={bill} page={bill.pricePage} watches={watches} today={today} {...on} />}
      {bill.fromPage && bill.fromPage.url !== bill.pricePage?.url && (
        <section aria-labelledby="bi-from-page">
          <h3 id="bi-from-page" class="bi-group mini-home-label">Added from</h3>
          <p class="bi-page-links">
            <LinkButton size="inline" onClick={() => on.onOpenPage(bill.fromPage?.url ?? "")}>{`Open ${bill.fromPage.site}`}</LinkButton>
            <LinkButton size="inline" onClick={() => onUnlink(bill)}>Remove this link</LinkButton>
          </p>
        </section>
      )}
      {error ? <EmptyPanel size="compact" kind="error" title="Prices and past payments could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} /> : !page ? <Skeleton height={34} /> : <>
        {page.prices.length > 0 && (
          <section>
            <h3 class="bi-group mini-home-label">Prices</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="bi-prices" role="list">{[...page.prices].reverse().map((p) => <li key={p.from} data-flip-key={`price ${p.from}`}><span>{`From ${fullDate(p.from)}`}</span><Amount value={p.amount} of={page.prices.map((x) => x.amount)} /></li>)}</ul>
          </section>
        )}
        {payments.length > 0 && (
          <section>
            <h3 class="bi-group mini-home-label">Past payments</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul class="bi-past" role="list">{shown.map((p) => {
              const paid = p.paid === undefined ? "" : !p.paid ? "Not marked as paid" : p.paidOn === p.date || !p.paidOn ? "Paid" : `Paid ${dateText(p.paidOn, today)}`;
              const state = [paid, p.inSpending && "in Spending"].filter(Boolean).join(", ").replace(/^i/, "I");
              return (
                <li key={p.date} data-flip-key={`paid ${p.date}`}><ListRow title={fullDate(p.date)} sub={state || undefined} trail={<Amount value={p.amount} of={payments.map((x) => x.amount)} estimated={p.estimated} />}
                  aria-label={spokenDates(`Change the payment of ${fullDate(p.date)}, ${say(p.amount, p.estimated)}${state ? `, ${state}` : ""}`)} onClick={() => onPayment(bill, p)} /></li>
              );
            })}</ul>
            {payments.length > SHOWN && !all && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{page.more ? `Show the last ${payments.length}` : `Show all ${payments.length}`}</Button>}
          </section>
        )}
      </>}
    </div>
  );
}
