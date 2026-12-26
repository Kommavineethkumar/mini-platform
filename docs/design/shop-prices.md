# Prices and stock on shop pages

Mini reads what a thing costs and whether it can be bought from a shop's page, and asks when it is not sure. Three things use it: the price
target and history in the Browser, the page watcher ("Watch this page", [page-watch.md](page-watch.md)), and Bills, which compares the public
price page of a subscription with itself over time.

The code is `apps/browser/src/shop/core/`. It is pure: no DOM, no storage, no network. The same reader serves an open tab and a page
fetched in the background, because all it needs is the page's lines and the data the shop states for search engines.

Mini never buys anything, puts nothing in a cart and presses nothing on the page.

## Using it

```ts
import { readShop } from "…/browser/src/shop/core/read";
import { plansOn } from "…/browser/src/shop/core/plans";

const page = { url, title, lang, lines, data };   // the watcher's `Reading` has url, title, lines and data as they are needed here
const r = readShop(page);
r.price;      // { n: 1299, u: "INR", kind: "now", source: "both", quote } or null
r.why;        // when null: "none" | "several" | "sizes" | "differs" | "currency"
r.choices;    // when null: what it could be, each with the page's own line and a `pick`
r.was; r.member; r.coupon;
r.stock;      // { state: "in" | "low" | "out" | "preorder" | "store" | "ended" | "unknown", left?, quote? }
r.sizes;      // [{ name: "M", n, u, stock, left? }]

plansOn(page); // [{ plan: "Family", amount: 17900, currency: "INR", every: 1, unit: "month", intro?, tax?, each?, guessed? }]
```

Another app asks the Browser: `browser.prices.read.v1` with `{ url }` answers `{ title, prices }`, where `prices` is what `plansOn` says of that
public page. It is read without the person's cookies, once, and nothing is kept. A page that can't be read is the error `unavailable` with a
`detail.reason` from [page-watch.md](page-watch.md), `blocked` among them for a site the organisation does not allow, or one the page
sends on to; `conflict` means that Mini is busy with other pages, so ask again later.

| Input (`ShopPage`) | |
| --- | --- |
| `url` | The address after redirects. Settles whose "$", "Rs" or "kr" it is, and which variant ("?variant=2") is shown |
| `lines` | The words people see, one line for each part of the page |
| `data` | JSON-LD as written, or schema.org objects |
| `lang`, `title`, `heading`, `meta`, `struck`, `sizes` | Optional. Each settles more; an open tab gives all of them (`shopScript`, `shopPage` in `shopScript.ts`), and a page fetched as text most of them (`Reading.shop`, from `watch/core/shopHtml.ts`) |

Everything in it is a stranger's text. Draw names and quotes as text; nothing in them is ever followed.

## Which number is the price

1. **The shop's own data first.** One offer, or several at one price, is the price, when the page does not say otherwise.
2. **Then what the page shows,** in the part that is about the thing: from its name to "Similar products" or the reviews. Every amount
   gets a kind from the words around it (`money.ts`): the price, an old price, from, member, coupon, instalment, first months, per kilo,
   saving, delivery, extra, cart total, used.
3. **Both have to agree.** When the page shows the data's price only as the old one, the page is right. In any other disagreement Mini asks.

`price` is what anybody pays today: never a price that needs a membership, a code or a card. "MRP" and "regular price" are the old price
beside another, and the price when they stand alone. Of two amounts with "35% off" or "you save ₹700" beside them, the arithmetic says which
is the old one, also when it has no sign, as on some Indian shops. For rupees "₹85 L", "₹1.2 Cr", "₹1 crore 20 lakh" and the first half
of "₹5.49 - 8.99 Lakh" are counted in lakhs and crores. "₹85 - 1.2 Cr" is left unread, as the page doesn't say what the 85 counts.

**When it asks.** `price` is null and `why` says it in one word. The person points at theirs once. `pick` remembers that place by its words,
not by its number: `readShop(page, pick)` finds it again after the price changed, and answers null, never another number, when it is gone.

## Whether it can be bought

A false "it is back" costs the most, so the page's words and its data have to agree on whether it can be bought; else the state is
`unknown`, and nobody is told anything. What is said about one size counts for that size only. "Pickup unavailable" or "no cash on delivery"
is not about the thing.

## Waiting for a price

"Watch this page" ([page-watch.md](page-watch.md)) understands a price and stock by itself, with no model: `watch/core/shop.ts` has the words, the
judging and the history.

| Words | Tells when |
| --- | --- |
| "it costs ₹1,000 or less", "the price is under $50" | It costs that or less. Exactly that counts |
| "the price drops", "it drops by 10%" | It is lower than when the watch began, by 1% or by what was said. Then the price that was told is the one to beat |
| "the price changes" | It is another price, up or down |
| "it’s back in stock", "size M is back in stock" | It can be bought, in that size |

What it never does:

* **Tell of a price nobody can pay.** Sold out at the price asked for is no news; it is when it can be bought again.
* **Take a raised price for a sale.** ₹1,000, then ₹1,500, then ₹1,200 is no drop.
* **Believe a halved price at once.** It counts when a second look 15 minutes later agrees.
* **Compare two kinds of money**, or a price per month with a price. That is `other_money` or `no_price`, told after three checks like any trouble.
* **Guess which price.** With several, the watch needs `shop: {size}` or `{pick}` from the reader's `choices`. Without it, `no_price`.

A page with only a few words is most often one that its script has yet to fill, and is opened to find out. A shop's page that shows its price is
taken as it is (`showsPrice` in `watch/core/health.ts`): a name, a price and a button can be all of it.

The watch keeps `shop`: the size or number picked, `from` (what a drop is counted from), `seen` (the last price) and `stock`. The match event,
the check and `lastMatch` carry `price: {n, u, per?, was?}`, so a sink needs no page text to say what happened.

**History.** `browser.watch.results.v1` answers `prices`: a point `{at, n, u, per?, out?}` for each moment the price or whether it can be bought
changed, the last 365, kept on this device and gone with the watch or when it gets another address. `spanOf` gives the lowest, the highest and the first.

**In the form** ("Watch this page", `ui/WatchDialog.tsx`). The words are `watch/core/ask.ts` and `watch/core/priceChoice.ts`, the parts `ui/WatchPrice.tsx`, the chart's numbers
`watch/core/priceChart.ts`.

* A shop's page suggests "When the price drops" and an amount about a tenth lower, selected so that typing replaces it. Sold out, it suggests
  "When it’s back in stock" first.
* While the person writes, the form says what the thing costs and whether it can be bought now, or that it is so already.
* With several prices it lists them with the page's own words beside each, and waits for a choice before it can be saved.
* A watch that has been checked shows its price, the lowest since when, and a small line: steps, because a price holds until the next one;
  broken where it was sold out; the target dashed. The same stands there in words for a screen reader. Until the price moves there is no line.
* A price that was chosen can be chosen again with "Choose another price". `browser.watch.try.v1` gives an agent or an app the same `choices`, and
  takes the one meant as `shop`.

**From start to finish.** `tools/e2e/watch-price.e2e.mjs` walks it in Mini's own shell on the real host, with a small shop of its own: a target, a
sold-out bargain that is told to nobody, one notice at the target, the history, and a choice between two prices.

## Plans

`plansOn` lists every price with a period, in the page's order, with the nearest name above it. Left out on purpose: prices without a
period, instalments, old prices, and a price "per month, billed yearly", which nobody pays each month. `intro` is a price for the first
months or for new customers. `tax` is there when the page says it. `guessed` marks a bare "$" that nothing on the page names.

A page that shows "$1.65 per month" and bills "$19.80 annually" gives the yearly price alone, also when the page says it once for all its
plans ("based on an annual subscription"). Twelve months are a year. "Prices in US dollars" on the page settles whose "$" it is.

## How often it is right

| Pages | Price right | Asked instead | Wrong price |
| --- | --- | --- | --- |
| 63 sample pages (`test-support/shopPages.ts`), in Chromium 157 | 63 | as the sample says | 0 |
| 14 real product pages of 13 shops, the first look | 10 | 4 | 0 |
| 11 more, 9 of them from new shops, the first look | 8 | 2 | 1 |
| All 25, after what they taught | 25 | 0 | 0 |

"Right" includes asking where a person would have to be asked (several sellers, no price shown). The real pages were read on 24 December 2026 as
text, shortened by hand to the part about the thing and without their schema.org data. They are shops in India, Europe, Australia and the United States. The one wrong price
was "₹46975% Off", ₹469 and 75% with nothing between them; such an amount is now taken apart by the old price beside it, or not read at all.
The last row says that nothing got lost, not how the next shop will do: on the first look about one page in four needed a question it could have done without.

When a page is read wrong, add it to `shopPages.ts` first, with invented names.

## Not done, and known

- A page that draws its price later, or only for a chosen size, says nothing until then: `none` or `sizes`.
- A table of plans with their names in the first row gives prices without names.
- "$24" and a small "99" are joined; other ways to break up a number are not.
- Whether a price holds tax is only told for plans.
