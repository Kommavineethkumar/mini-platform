// What a bill's page says about its price page: a new price that waits for an answer, on top, and below the facts which price is
// followed there. The words of a page are only ever shown as text.
import { Button, LinkButton, ListRow } from "@mini/kit";
import { useMoney } from "./amounts";
import { currencyOf } from "@mini/types/currencies";
import { dateText, rhythmText } from "./days";
import type { BillOut, PriceChange } from "./outlook";
import { moneyOf } from "./Price";
import type { PageOut, PriceOut } from "./pricePage";

export interface PriceActs {
  onUse: (c: PriceChange) => void; onStays: (c: PriceChange) => void; onCancel: (id: string) => void;
  /** Without a key: ask again. Null: none of them. */
  onChoose: (b: BillOut, key?: string | null) => void;
  onOpenPage: (url: string) => void;
}

/** A price of a page in its own currency, which need not be the one of the bills. */
export function sayThere(amount: number, currency: string): string { const m = moneyOf(currency); return m.say(Math.round(amount * 10 ** m.cash.scale)); }
/** "€11.99 instead of €9.99" */
const insteadOf = (c: Pick<PriceChange, "amount" | "was" | "currency">): string => `${sayThere(c.amount, c.currency)} instead of ${sayThere(c.was, c.currency)}`;
/** "€24 more a year" */
const aYear = (c: PriceChange): string => `${sayThere(Math.abs(c.aYear), c.currency)} ${c.aYear > 0 ? "more" : "less"} a year`;
const TAX = { with: "tax included", without: "tax comes on top" } as const;
/** `code`: the currency of the bills. Several currencies write "$", so another one is named, and a guess is called one. */
const priceSub = (p: PriceOut, code: string): string =>
  [rhythmText(p.every, p.unit), p.each && "for each person", p.guessed ? `taken as ${currencyOf(p.currency).name}` : p.currency !== code && `in ${currencyOf(p.currency).name}`, p.tax && TAX[p.tax]].filter(Boolean).join(", ");
/** What stands in the list for a new price. One that is not the bill's own is said of the page only. */
export const newPriceText = (c: PriceChange): string => (c.yours ? `${c.name} may cost ${insteadOf(c)}` : `The page of ${c.name} now says ${insteadOf(c)} ${rhythmText(c.every, c.unit)}`);

export function NewPrice({ bill, change, yourPrice, today, onUse, onStays, onCancel, onEdit }: Pick<PriceActs, "onUse" | "onStays" | "onCancel"> & { bill: BillOut; change: PriceChange; yourPrice: string; today: string; onEdit: (b: BillOut) => void }) {
  const since = bill.pricePage?.change?.since, guessed = bill.pricePage?.mine?.guessed;
  return (
    <section class="bi-new-price" aria-labelledby="bi-new-price">
      <h3 id="bi-new-price">{change.yours ? `New price: ${insteadOf(change)}` : `The page now says ${insteadOf(change)} ${rhythmText(change.every, change.unit)}`}</h3>
      <p class="muted">{`${change.yours ? `That is ${aYear(change)}.` : `You pay ${yourPrice} ${bill.howOften}, so check what it becomes for you.`} Seen on ${bill.pricePage?.site}${since ? ` ${dateText(since, today)}` : ""}. Your own price may change later, or not at all.${guessed ? ` The page does not say which dollars it means; they are taken as ${currencyOf(change.currency).name}.` : ""}`}</p>
      <div class="bi-acts">
        {change.yours ? <Button size="sm" kind="primary" onClick={() => onUse(change)}>Use new price</Button> : <Button size="sm" kind="primary" haspopup="dialog" onClick={() => onEdit(bill)}>Change my price</Button>}
        <Button size="sm" onClick={() => onStays(change)}>My price stays</Button>
        <Button size="sm" onClick={() => onCancel(bill.id)}>I cancelled it</Button>
      </div>
    </section>
  );
}

const ago = (page: PageOut, today: string): string => (page.trouble ? "" : page.read ? (page.read === today ? "Looked at today." : `Looked at ${dateText(page.read, today)}.`) : "");
function trouble(page: PageOut, bill: BillOut, today: string): string {
  if (!page.trouble) return "";
  const since = page.trouble.since === today ? "today" : `since ${dateText(page.trouble.since, today)}`;
  if (page.trouble.why === "unread") return `The page could not be read ${since}. Open it to check the price yourself.`;
  if (page.trouble.why === "currency") return `The page shows prices in another currency ${since}, so yours cannot be compared.`;
  // Many pages show a yearly plan as so much a month, which nobody pays.
  if (!page.mine && bill.unit === "year") return `No yearly price was found on the page ${since}. A price per month that is billed yearly cannot be followed.`;
  return page.mine ? `Your price was not found on the page ${since}. Choose it again, or open the page.` : `No price was found on the page ${since}. Try the page that lists the plans.`;
}

export function PricePagePart({ bill, page, watches, today, onChoose, onOpenPage }: Pick<PriceActs, "onChoose" | "onOpenPage"> & { bill: BillOut; page: PageOut; watches: boolean; today: string }) {
  const { mine, choices } = page, code = useMoney().cash.code, stuck = !watches ? "Nothing looks at it now: Browser is turned off or needs an update." : trouble(page, bill, today);
  return (
    <section aria-labelledby="bi-price-page">
      <h3 id="bi-price-page" class="bi-group mini-home-label">Price page</h3>
      {page.state === "waiting" && !stuck && <p>Bills looks at it soon, and tells you when the price changes.</p>}
      {mine && <p>{`${mine.plan ? `${mine.plan}, ` : ""}${page.change ? "now " : ""}${sayThere(page.change?.amount ?? mine.amount, mine.currency)} ${priceSub(mine, code)}. ${ago(page, today)}`.trim()}</p>}
      {page.state === "none" && <p>None of its prices is yours, so no price is followed.</p>}
      {stuck && <p class="bi-stuck">{stuck}</p>}
      {choices && <>
        <p>Which price is yours?</p>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="bi-past" role="list">{choices.map((c) => <li key={c.key}><ListRow title={c.plan || page.site} sub={priceSub(c, code)} trail={<span class="bi-amount num">{sayThere(c.amount, c.currency)}</span>}
          aria-label={`${c.plan || page.site}, ${sayThere(c.amount, c.currency)} ${priceSub(c, code)}`} onClick={() => onChoose(bill, c.key)} /></li>)}</ul>
        <Button size="sm" kind="ghost" onClick={() => onChoose(bill, null)}>None of these</Button>
      </>}
      <p class="bi-page-links">
        <LinkButton size="inline" onClick={() => onOpenPage(page.url)}>{`Open ${page.site}`}</LinkButton>
        {(mine || page.state === "none") && <LinkButton size="inline" onClick={() => onChoose(bill)}>Choose another price</LinkButton>}
      </p>
    </section>
  );
}
