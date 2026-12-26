# Bills: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

See which subscriptions and bills come out next, what they cost in a year, and when to cancel before they renew. In a team, also what the team pays for, who looks after it, what to keep and what somebody asks for. Its id is `dev.mini.bills`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [See upcoming payments](#see-upcoming-payments) | Lists the payments of the coming days, one by one, with their total, and what must be cancelled soon to avoid a payment. | Reads |
| [List all bills](#list-all-bills) | Lists every subscription and regular bill with its amount, next date and what it costs in a year, cancelled ones too, and what they cost together. | Reads |
| [See one bill](#see-one-bill) | Returns one bill with its past payments, the prices it has had and what it has cost this year. | Reads |
| [See the next 12 months](#see-the-next-12-months) | Returns this month and the eleven after it, each with its total and its bills. | Reads |
| [See payments between two days](#see-payments-between-two-days) | Lists the payments of all bills between two days, past ones too, with a sum of what is paid, what waits to be paid and what is still coming. | Reads |
| [Name bills for a link](#name-bills-for-a-link) | For links between items of different apps: what the bills with these keys are called, or which bills a few words find: the person's own, and the subscriptions of the team in front. | Reads |
| [Export the bills](#export-the-bills) | Returns every bill as a file: csv for a spreadsheet, which bills.import.v1 reads back exactly, or ics for a calendar, where each bill repeats as it is paid. | Reads |
| [Check a list of bills before importing](#check-a-list-of-bills-before-importing) | Says what importing a CSV file would add, which bills are already here and which rows are left out and why. | Reads |
| [See the last import](#see-the-last-import) | The last file that was imported and can still be taken back, or null. | Reads |
| [See the team's subscriptions](#see-the-teams-subscriptions) | Lists the subscriptions the team in front shares: what each costs and how often, when it renews, whether it is a free trial, whether it is to be kept or cancelled and by which day, who looks after it and whether it needs somebody else for that, how many seats it has and who uses it; and, in “askedFor”, the ones somebody asks the team to pay for. | Reads |
| [Add a bill](#add-a-bill) | Adds a subscription, a regular bill, or one that comes once, which the person has to pay. | Changes |
| [Change a bill](#change-a-bill) | Changes the fields given and leaves the others. | Changes |
| [Mark a bill as paid](#mark-a-bill-as-paid) | Marks a bill the person pays by hand as paid, or writes down what a payment came to for a bill that changes each time. | Changes |
| [Keep a bill](#keep-a-bill) | Notes that the person wants to let the next payment come, so Bills stops saying when to cancel before it. | Changes |
| [Mark a bill as cancelled](#mark-a-bill-as-cancelled) | Marks a bill as cancelled in this app only: it does not contact the company, so the person still has to cancel there. | Changes |
| [Say which price on the page is yours](#say-which-price-on-the-page-is-yours) | Notes which price on a bill's price page is the person's, by its key from “choices”. | Changes |
| [Save a new price](#save-a-new-price) | Saves the new price seen on a bill's price page, from its next payment on. | Changes |
| [Keep the old price](#keep-the-old-price) | Notes that the person goes on paying what they paid, though the bill's price page shows a new price. | Changes |
| [Look at price pages](#look-at-price-pages) | Reads the prices on the pages linked to bills that are due for it, through the Browser, and keeps the Browser's daily watch of each. | Changes |
| [A price page changed](#a-price-page-changed) | For the Browser only: says that a page linked to a bill changed, so its prices are read again. | Changes |
| [Use a cancelled bill again](#use-a-cancelled-bill-again) | Puts a bill that was marked as cancelled back in the list, with its old price and dates. | Changes |
| [Delete a bill](#delete-a-bill) | Deletes a bill with its history, for one that was added by mistake. | Changes |
| [Take back a change to a bill](#take-back-a-change-to-a-bill) | Puts a bill back as it was before one of its last eight changes, newest first, or brings back one that was deleted. | Changes |
| [Change the currency](#change-the-currency) | Changes the currency all amounts are in. | Changes |
| [Put a payment into Spending](#put-a-payment-into-spending) | Writes payments of a bill that are paid into the Spending app, each once, or takes them out again. | Changes |
| [Turn the morning reminder for bills on or off](#turn-the-morning-reminder-for-bills-on-or-off) | Turns Bills' own morning reminder on or off, and sets its time. | Changes |
| [Import a list of bills](#import-a-list-of-bills) | Adds the bills of a CSV file that Bills made, or of any list with a name and an amount, and a day and how often when it has them. | Changes |
| [Take back an import](#take-back-an-import) | Removes the bills one import added. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `create.bill` (Add to Bills).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## See upcoming payments

`bills.upcoming.v1`

Lists the payments of the coming days, one by one, with their total, and what must be cancelled soon to avoid a payment. Payments the person has not marked as paid come first. Use this when they ask what is coming out, what is due or what they must cancel.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.upcoming.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | How many days ahead (30 without it) 1 to 366. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `until` | string |  |
| `summary` | string | Like “₹3,240 still to come in December.”. |
| `currency` | string | ISO 4217 code. |
| `total` | number | Of all payments listed. |
| `estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `payments` | list of objects |  |
| `payments[].id` | string |  |
| `payments[].name` | string |  |
| `payments[].date` | string |  |
| `payments[].when` | string |  |
| `payments[].amount` | number |  |
| `payments[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `payments[].waiting` | boolean | Due, and not marked as paid. |
| `decisions` | list of objects | Payments that can still be avoided, when the last day to cancel is within 14 days. |
| `decisions[].id` | string |  |
| `decisions[].name` | string |  |
| `decisions[].by` | string | The last day to cancel, YYYY-MM-DD. |
| `decisions[].payment` | string | The payment that is avoided, YYYY-MM-DD. |
| `decisions[].amount` | number |  |
| `decisions[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `decisions[].freeTrial` | boolean |  |
| `decisions[].until` | string | Like “by 2 Jan”. |
| `decisions[].why` | string | Like “Next payment 5 Jan, every year”. |
| `count` | integer | How many payments and decisions “text” tells of. |
| `text` | string | The payments, their total and what must be decided soon, as a list to keep in a note. Empty when there is nothing. |

## List all bills

`bills.list.v1`

Lists every subscription and regular bill with its amount, next date and what it costs in a year, cancelled ones too, and what they cost together. Use this when the person asks what they pay for, what it all costs or which bill is the largest.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string |  |
| `today` | string |  |
| `toCome` | object | What is still to be paid this month. |
| `toCome.amount` | number |  |
| `toCome.count` | integer |  |
| `toCome.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `perMonth` | number | On average. |
| `perYear` | number |  |
| `estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `decisions` | list of objects |  |
| `decisions[].id` | string |  |
| `decisions[].name` | string |  |
| `decisions[].by` | string | The last day to cancel, YYYY-MM-DD. |
| `decisions[].payment` | string | The payment that is avoided, YYYY-MM-DD. |
| `decisions[].amount` | number |  |
| `decisions[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `decisions[].freeTrial` | boolean |  |
| `decisions[].until` | string | Like “by 2 Jan”. |
| `decisions[].why` | string | Like “Next payment 5 Jan, every year”. |
| `priceChanges` | list of objects | New prices seen on the bills' own price pages that wait for an answer. They are not in any amount or sum. |
| `priceChanges[].id` | string |  |
| `priceChanges[].name` | string |  |
| `priceChanges[].was` | number |  |
| `priceChanges[].amount` | number |  |
| `priceChanges[].currency` | string | ISO 4217 code of both prices. |
| `priceChanges[].every` | integer | How often it is paid there, which need not be how often the bill is. |
| `priceChanges[].unit` | "day", "week", "month", "year" |  |
| `priceChanges[].yours` | boolean | The old price is what the bill costs, so the new one can be saved as it is. |
| `priceChanges[].aYear` | number | What it makes in a year; below 0 when it is less. |
| `priceChanges[].payment` | string | The next payment, YYYY-MM-DD. |
| `priceChanges[].by` | string | The last day to cancel before it, YYYY-MM-DD. |
| `priceChanges[].why` | string |  |
| `bills` | list of objects |  |
| `bills[].id` | string |  |
| `bills[].name` | string |  |
| `bills[].kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bills[].amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bills[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bills[].group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bills[].when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bills[].every` | integer |  |
| `bills[].unit` | "day", "week", "month", "year" |  |
| `bills[].howOften` | string | Like “every 3 months”. |
| `bills[].next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bills[].waiting` | integer | Payments that wait to be marked as paid. |
| `bills[].waitingAmount` | number | What those come to together. |
| `bills[].payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bills[].changesEachTime` | boolean |  |
| `bills[].lastDayOfMonth` | boolean |  |
| `bills[].freeTrial` | boolean | In a free trial until the next payment. |
| `bills[].paidWith` | string |  |
| `bills[].note` | string |  |
| `bills[].cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bills[].cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bills[].ends` | string | No payments after this day. |
| `bills[].paymentsLeft` | integer | Payments up to the end. |
| `bills[].perYear` | number | What it costs in a year. |
| `bills[].was` | object | The price before this one. |
| `bills[].was.amount` | number |  |
| `bills[].was.until` | string | Like “March”. |
| `bills[].becomes` | object | A price already known for later. |
| `bills[].becomes.amount` | number |  |
| `bills[].becomes.from` | string |  |
| `bills[].cancelled` | boolean | Marked as cancelled in the app. |
| `bills[].cancelledOn` | string |  |
| `bills[].intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bills[].pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bills[].pricePage.url` | string |  |
| `bills[].pricePage.site` | string | Like “music.example”. |
| `bills[].pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bills[].pricePage.mine` | object | The price on the page that is the person's. |
| `bills[].pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bills[].pricePage.choices` | list of objects |  |
| `bills[].pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bills[].pricePage.trouble` | object |  |
| `bills[].fromPage` | object | The web page the bill was added from, to open again. |
| `bills[].fromPage.url` | string |  |
| `bills[].fromPage.site` | string | Like “music.example”. |
| `currency` | object |  |
| `currency.code` | string | ISO 4217 code. |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.keptDecimals` | integer |  |
| `currency.decided` | boolean |  |

## See one bill

`bills.bill.v1`

Returns one bill with its past payments, the prices it has had and what it has cost this year. Use this when the person asks about one bill, like “when did Music go up?”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.bill.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `payments` | list of objects | Newest first. |
| `payments[].date` | string |  |
| `payments[].amount` | number |  |
| `payments[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `payments[].paid` | boolean | Absent when it is paid by itself. |
| `payments[].paidOn` | string |  |
| `payments[].inSpending` | boolean | True when it was written into Spending. |
| `more` | integer | Older payments that are left out. |
| `prices` | list of objects | Oldest first; empty when the price never changed. |
| `prices[].amount` | number |  |
| `prices[].from` | string |  |
| `thisYear` | object |  |
| `thisYear.amount` | number |  |
| `thisYear.count` | integer |  |
| `thisYear.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `thisYear.since` | string | Counted from this day. |

## See the next 12 months

`bills.year.v1`

Returns this month and the eleven after it, each with its total and its bills. Use this to find the expensive months.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.year.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` | string | ISO 4217 code. |
| `months` | list of objects |  |
| `months[].month` | string | Like 2026-12. |
| `months[].amount` | number |  |
| `months[].count` | integer |  |
| `months[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `months[].bills` | list of objects |  |
| `months[].bills[].id` | string |  |
| `months[].bills[].name` | string |  |
| `months[].bills[].amount` | number |  |
| `months[].bills[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `months[].bills[].times` | integer | Payments in the month. |
| `months[].bills[].date` | string | The first of them. |

## See payments between two days

`bills.payments.v1`

Lists the payments of all bills between two days, past ones too, with a sum of what is paid, what waits to be paid and what is still coming. A payment made by hand counts on the day it was paid. Use this when they ask which bills they paid in a month, and with byDueDay when they ask what is due in a month day by day, what each day comes to and what is left to pay. For what is left of the month's money, use spending.overview.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.payments.v1", { from: "…", to: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` (needed) | string | First day, like 2026-12-01. |
| `to` (needed) | string | Last day, included. At most 400 days in all. |
| `byDueDay` | boolean | true puts each payment on the day it is due, as the calendar in Bills does, and adds days, marks, earlier and since. A bill that pays itself then still counts as coming on its own day. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` | string | ISO 4217 code. |
| `today` | string |  |
| `payments` | list of objects |  |
| `payments[].id` | string | The bill's id. |
| `payments[].name` | string |  |
| `payments[].date` | string | The payment's own day. |
| `payments[].day` | string | The day it counts on: the one it was paid on, else its own. With byDueDay always its own. |
| `payments[].amount` | number |  |
| `payments[].estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `payments[].state` | "paid", "waiting", "coming" | waiting: its day has come, and it is not marked as paid. |
| `payments[].payMyself` | boolean | With byDueDay: the person pays it by hand and marks it, with bills.paid.v1. |
| `payments[].paidOn` | string | With byDueDay: the day it was marked as paid. |
| `paid` | number | Sum. |
| `waiting` | number | Sum. |
| `coming` | number | Sum. |
| `days` | list of objects | With byDueDay: the days that have a payment, in order. |
| `days[].day` | string |  |
| `days[].count` | integer | Payments due that day. |
| `days[].amount` | number | What they come to. |
| `days[].left` | number | What of it is not paid yet. |
| `days[].estimated` | boolean | The amount is an estimate, because a bill changes each time. |
| `marks` | list of objects | With byDueDay: days to know about that are no payments. |
| `marks[].day` | string |  |
| `marks[].kind` | "trial-ends", "last-day-to-cancel" |  |
| `marks[].id` | string | The bill's id. |
| `marks[].name` | string |  |
| `marks[].payment` | string | The day of the payment it is about. |
| `earlier` | object | With byDueDay, when today is one of the days: payments from before them that still wait. They are not in the sums. |
| `earlier.count` | integer |  |
| `earlier.amount` | number |  |
| `earlier.estimated` | boolean | The amount is an estimate, because a bill changes each time. |
| `earlier.first` | string | The day of the oldest. |
| `since` | string | With byDueDay: the first day the bills are counted from. Bills knows no payment before it. |

## Name bills for a link

`bills.linked.items.v1`

For links between items of different apps: what the bills with these keys are called, or which bills a few words find: the person's own, and the subscriptions of the team in front. Never an amount. Only Mini's own linking asks this. To find out more, use bills.bill.v1, or bills.team.v1 for the team's.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.linked.items.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `keys` | list of strings | The items to name, by their keys. One that is gone, or that the caller may not see, is left out of the answer. At most 100. |
| `query` | string | In place of keys: words of the item's name. At most 200 characters. |
| `limit` | integer | With query: the most to answer. 8 when left out. 1 to 20. |
| `unattended` | boolean | Filled in by the Agent for a run that nobody is in. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `items[].key` | string |  |
| `items[].title` | string |  |
| `items[].kind` | string |  |
| `items[].detail` | string |  |

## Export the bills

`bills.export.v1`

Returns every bill as a file: csv for a spreadsheet, which bills.import.v1 reads back exactly, or ics for a calendar, where each bill repeats as it is paid. Saves nothing by itself.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `format` | "csv", "ics" | csv without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | A name for the file. |
| `text` | string |  |
| `count` | integer | Bills, or events in the calendar file. |

## Check a list of bills before importing

`bills.import.preview.v1`

Says what importing a CSV file would add, which bills are already here and which rows are left out and why. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `columns` | object | Which column holds what. Left out, it is guessed from the column names. |
| `columns.name` | integer | The column with the name, the first is 0; -1 is none. At least -1. |
| `columns.amount` | integer | The amount. At least -1. |
| `columns.due` | integer | The next payment, as a day or a day of the month. At least -1. |
| `columns.often` | integer | How often it is paid. At least -1. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `adds` | integer |  |
| `message` | string |  |
| `sample` | list of list of stringss | The first of what would be added. |
| `notes` | list of strings | What is already here and what does not come along. |
| `leftOut` | integer |  |
| `leftReasons` | list of strings |  |
| `leftRows` | list of objects |  |
| `leftRows[].line` | integer |  |
| `leftRows[].text` | string |  |
| `leftRows[].reason` | string |  |
| `columns` | list of strings |  |
| `used` | object | The column each was read from, -1 for none. |
| `used.name` | integer |  |
| `used.amount` | integer |  |
| `used.due` | integer |  |
| `used.often` | integer |  |
| `dayFirst` | boolean |  |
| `dayExample` | object | A date that fits both ways, and how it was read. |
| `dayExample.text` | string |  |
| `dayExample.date` | string |  |

## See the last import

`bills.import.last.v1`

The last file that was imported and can still be taken back, or null.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.count` | integer |  |
| `last.at` | integer |  |

## See the team's subscriptions

`bills.team.v1`

Lists the subscriptions the team in front shares: what each costs and how often, when it renews, whether it is a free trial, whether it is to be kept or cancelled and by which day, who looks after it and whether it needs somebody else for that, how many seats it has and who uses it; and, in “askedFor”, the ones somebody asks the team to pay for. Use this when the person asks what the team pays for or is asked for, what renews soon or who uses something. It is read from the copy on this computer, so give the day in “readOn” when it is not today. It changes nothing, and Mini pays and cancels nothing. The person's own bills are in “bills.list.v1”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("bills.team.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | The answer in a sentence or two. |
| `place` | string | The workspace or project that shares them. |
| `readOn` | string | The day the list was last read on this computer, YYYY-MM-DD. |
| `subscriptions` | list of objects |  |
| `subscriptions[].key` | string |  |
| `subscriptions[].name` | string |  |
| `subscriptions[].now` | string | Like “Renews 28 Dec. Keep or cancel it by 26 Dec”. |
| `subscriptions[].cost` | number | Each time it is paid. |
| `subscriptions[].currency` | string | Like EUR. |
| `subscriptions[].howOften` | string | Like “every month”. |
| `subscriptions[].costChanges` | boolean | The cost is an estimate. |
| `subscriptions[].lookedAfterBy` | string | “You” for the person. |
| `subscriptions[].needsSomeoneToLookAfterIt` | boolean | Whoever looks after it can not any more, and the team was asked who does it from now on. |
| `subscriptions[].state` | "running", "to decide", "to cancel", "cancelled" |  |
| `subscriptions[].freeUntil` | string | A free trial: nothing is paid before this day, the one of the first payment, YYYY-MM-DD. |
| `subscriptions[].renewsOn` | string | YYYY-MM-DD. |
| `subscriptions[].cancelBy` | string | The last day to cancel before that renewal, YYYY-MM-DD. |
| `subscriptions[].about` | string |  |
| `subscriptions[].costBefore` | list of objects | What it cost before, the newest first. |
| `subscriptions[].costBefore[].cost` | number |  |
| `subscriptions[].costBefore[].currency` | string |  |
| `subscriptions[].costBefore[].until` | string | The day the price changed, YYYY-MM-DD. |
| `subscriptions[].seats` | integer | How many people it is paid for; the cost is for all of them. |
| `subscriptions[].usedBy` | list of strings |  |
| `subscriptions[].notNeededBy` | list of strings |  |
| `subscriptions[].askedWhoUsesIt` | object | Somebody asked everyone whether they use it, and it is not decided yet. |
| `subscriptions[].askedWhoUsesIt.by` | string |  |
| `subscriptions[].askedWhoUsesIt.on` | string |  |
| `subscriptions[].askedWhoUsesIt.waitsForThePerson` | boolean | The person has not answered yet. |
| `askedFor` | list of objects | What somebody asks the team to pay for; nobody pays for these yet. |
| `askedFor[].key` | string | The entry in the team's list. |
| `askedFor[].name` | string |  |
| `askedFor[].cost` | number | What it would cost each time. |
| `askedFor[].currency` | string |  |
| `askedFor[].howOften` | string |  |
| `askedFor[].askedBy` | string | “You”, or a teammate's name. |
| `askedFor[].askedOn` | string | YYYY-MM-DD. |
| `askedFor[].whatFor` | string |  |
| `askedFor[].wouldUse` | list of strings | Who said they would use it. |
| `askedFor[].notNeededBy` | list of strings | Who said they do not need it. |
| `askedFor[].notNow` | string | Who said not now, when somebody did. |
| `count` | integer | How many there are, also when fewer are given. |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## Add a bill

`bills.add.v1`

Adds a subscription, a regular bill, or one that comes once, which the person has to pay. It pays nothing and signs up for nothing. Use this when they mention something they pay again and again, or have to pay by a day. Ask for the next date when it is not said: without it, the first payment is one time around from today.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.add.v1", { name: "Trip", amount: "…", howOften: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | Like Rent, Electricity or Music. At most 60 characters. |
| `amount` (needed) | string or number | In the app's currency, like 499 or 12.50. For a bill that changes each time: the last one. |
| `howOften` (needed) | string | Like “1 month”, “2 weeks”, “3 months” or “1 year”, or “once” for a bill that does not come again. |
| `next` | string | The day of the next payment, YYYY-MM-DD. |
| `changesEachTime` | boolean | The amount is different each time, like electricity. The last one is used as an estimate. |
| `payMyself` | boolean | True when the person pays it by hand and wants to mark it as paid. Left out, it counts as paid by itself. |
| `freeTrial` | boolean | It is free until the next payment. Bills says in time when to cancel. |
| `kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" | Left out for a new bill, it is chosen from the name. |
| `paidWith` | string | Like “Visa card” or “Bank transfer”. Never a card number. At most 60 characters. |
| `cancelDaysBefore` | integer or null | The last day to cancel, as days before a payment. null takes it away. 0 to 365. |
| `ends` | string or null | The last day it can be paid, YYYY-MM-DD, for something that ends. null takes it away. |
| `lastDayOfMonth` | boolean | With a next day that is the last of a short month: every payment is on the last day of its month. |
| `dayOfMonth` | integer | With a next day that is the last of a short month: the day the other payments are on, like 30 for a bill on the 30th that starts in February. 1 to 31. |
| `note` | string | At most 1000 characters. |
| `intoSpending` | boolean | For a bill that pays itself: write each payment into the Spending app from today on. False turns it off. |
| `pricePage` | string or null | The address of the public page that shows its price, for a bill that comes again with the same amount. Only one the person gave. Bills looks at it and says when the price changes. null takes it away. At most 2000 characters. |
| `fromPage` | string or null | The address of the web page it was added from, such as an order or a plan page, to open it again. Only one the person gave. null takes it away. At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Change a bill

`bills.update.v1`

Changes the fields given and leaves the others. A new amount counts from priceFrom on and the old one stays in the bill's history; with correction the old one is replaced. An empty text takes paidWith or note away.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The bill's id, when you have it from another answer. |
| `name` | string | Like Rent, Electricity or Music. At most 60 characters. |
| `amount` | string or number | In the app's currency, like 499 or 12.50. For a bill that changes each time: the last one. |
| `howOften` | string | Like “1 month”, “2 weeks”, “3 months” or “1 year”, or “once” for a bill that does not come again. |
| `next` | string | The day of the next payment, YYYY-MM-DD. |
| `changesEachTime` | boolean | The amount is different each time, like electricity. The last one is used as an estimate. |
| `payMyself` | boolean | True when the person pays it by hand and wants to mark it as paid. Left out, it counts as paid by itself. |
| `freeTrial` | boolean | It is free until the next payment. Bills says in time when to cancel. |
| `kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" | Left out for a new bill, it is chosen from the name. |
| `paidWith` | string | Like “Visa card” or “Bank transfer”. Never a card number. At most 60 characters. |
| `cancelDaysBefore` | integer or null | The last day to cancel, as days before a payment. null takes it away. 0 to 365. |
| `ends` | string or null | The last day it can be paid, YYYY-MM-DD, for something that ends. null takes it away. |
| `lastDayOfMonth` | boolean | With a next day that is the last of a short month: every payment is on the last day of its month. |
| `note` | string | At most 1000 characters. |
| `priceFrom` | string | The first day of the new amount, YYYY-MM-DD. Left out: from the next payment. |
| `correction` | boolean | The old amount was a mistake, not a price that changed. |
| `intoSpending` | boolean | For a bill that pays itself: write each payment into the Spending app from today on. False turns it off. |
| `pricePage` | string or null | The address of the public page that shows its price, for a bill that comes again with the same amount. Only one the person gave. Bills looks at it and says when the price changes. null takes it away. At most 2000 characters. |
| `fromPage` | string or null | The address of the web page it was added from, such as an order or a plan page, to open it again. Only one the person gave. null takes it away. At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Mark a bill as paid

`bills.paid.v1`

Marks a bill the person pays by hand as paid, or writes down what a payment came to for a bill that changes each time. It pays nothing. Without a date it means every payment that waits, else the next one. Use this when they say they paid it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.paid.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |
| `date` | string | The payment's own day, YYYY-MM-DD. |
| `amount` | string or number | What this payment came to, when it differs. |
| `paid` | boolean | false takes the mark away; it needs the date. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object or null | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `dates` | list of strings | The payments that were marked. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Keep a bill

`bills.keep.v1`

Notes that the person wants to let the next payment come, so Bills stops saying when to cancel before it. It asks again before a later one.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.keep.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Mark a bill as cancelled

`bills.cancel.v1`

Marks a bill as cancelled in this app only: it does not contact the company, so the person still has to cancel there. The bill moves to “Cancelled” with what it saves in a year.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Say which price on the page is yours

`bills.price.choose.v1`

Notes which price on a bill's price page is the person's, by its key from “choices”. Without a key Bills asks again; “none” when none of them is. Use it only with what the person said.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.price.choose.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |
| `key` | string | From “choices” of the bill's price page. |
| `none` | boolean | None of the prices is theirs. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Save a new price

`bills.price.use.v1`

Saves the new price seen on a bill's price page, from its next payment on. Only after the person said that they pay it: the page may show a price that is not theirs.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.price.use.v1", { amount: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |
| `amount` (needed) | number | The new price they agreed to, as “change” gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Keep the old price

`bills.price.stays.v1`

Notes that the person goes on paying what they paid, though the bill's price page shows a new price. Bills tells them when the page changes again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.price.stays.v1", { amount: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |
| `amount` (needed) | number | The new price it is about, as “change” gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Look at price pages

`bills.price.look.v1`

Reads the prices on the pages linked to bills that are due for it, through the Browser, and keeps the Browser's daily watch of each. Mini runs this by itself; it changes no bill.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.price.look.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `there` | boolean | The Browser is here and can watch pages. |
| `looked` | integer | How many pages were read. |

## A price page changed

`bills.price.changed.v1`

For the Browser only: says that a page linked to a bill changed, so its prices are read again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.price.changed.v1", { event: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `event` (needed) | object | The Browser's event. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ours` | boolean | The page is linked to a bill. |

## Use a cancelled bill again

`bills.resume.v1`

Puts a bill that was marked as cancelled back in the list, with its old price and dates.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.resume.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bill` | object |  |
| `bill.id` | string |  |
| `bill.name` | string |  |
| `bill.kind` | "Subscription", "Home", "Insurance", "Phone and internet", "Loan", "Other" |  |
| `bill.amount` | number | Of the next payment, or of the oldest that waits to be marked as paid. |
| `bill.estimated` | boolean | The amount is an estimate, because the bill changes each time. |
| `bill.group` | "to-pay", "soon", "month", "later", "over" | to-pay: waits to be marked as paid; soon: within 7 days; month: later this month; later; over: cancelled or ended. |
| `bill.when` | string | In words, like “in 3 days, 27 Dec” or “was due 20 Dec”. |
| `bill.every` | integer |  |
| `bill.unit` | "day", "week", "month", "year" |  |
| `bill.howOften` | string | Like “every 3 months”. |
| `bill.next` | string | The next payment, or the oldest that waits: YYYY-MM-DD. |
| `bill.waiting` | integer | Payments that wait to be marked as paid. |
| `bill.waitingAmount` | number | What those come to together. |
| `bill.payMyself` | boolean | The person pays it by hand and marks each payment. |
| `bill.changesEachTime` | boolean |  |
| `bill.lastDayOfMonth` | boolean |  |
| `bill.freeTrial` | boolean | In a free trial until the next payment. |
| `bill.paidWith` | string |  |
| `bill.note` | string |  |
| `bill.cancelDaysBefore` | integer | The last day to cancel is this many days before a payment. |
| `bill.cancelBy` | string | The last day to cancel before the next payment that can still be avoided. |
| `bill.ends` | string | No payments after this day. |
| `bill.paymentsLeft` | integer | Payments up to the end. |
| `bill.perYear` | number | What it costs in a year. |
| `bill.was` | object | The price before this one. |
| `bill.was.amount` | number |  |
| `bill.was.until` | string | Like “March”. |
| `bill.becomes` | object | A price already known for later. |
| `bill.becomes.amount` | number |  |
| `bill.becomes.from` | string |  |
| `bill.cancelled` | boolean | Marked as cancelled in the app. |
| `bill.cancelledOn` | string |  |
| `bill.intoSpending` | string | Each payment is written into Spending by itself, since this day. |
| `bill.pricePage` | object | The public page that says what it costs, and what Bills last saw there. It never changes the bill by itself. |
| `bill.pricePage.url` | string |  |
| `bill.pricePage.site` | string | Like “music.example”. |
| `bill.pricePage.state` | "waiting", "choose", "same", "changed", "none" | waiting: not looked at yet; choose: the person has to say which price is theirs; same; changed: a new price waits for an answer; none: no price there is theirs. |
| `bill.pricePage.mine` | object | The price on the page that is the person's. |
| `bill.pricePage.change` | object | A new price on the page. The person's own may differ or change later. |
| `bill.pricePage.choices` | list of objects |  |
| `bill.pricePage.read` | string | Last looked at, YYYY-MM-DD. |
| `bill.pricePage.trouble` | object |  |
| `bill.fromPage` | object | The web page the bill was added from, to open again. |
| `bill.fromPage.url` | string |  |
| `bill.fromPage.site` | string | Like “music.example”. |
| `message` | string | What was done, in a sentence. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |

## Delete a bill

`bills.delete.v1`

Deletes a bill with its history, for one that was added by mistake. For one that was stopped, use bills.cancel.v1, which keeps it. bills.restore.v1 brings it back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |
| `message` | string |  |
| `spending` | string | What became of the entries written into Spending, when there were any. |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back a change to a bill

`bills.restore.v1`

Puts a bill back as it was before one of its last eight changes, newest first, or brings back one that was deleted. It is refused when the bill was changed again since.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The bill's id, when you have it from another answer. |
| `change` | integer | The number of the change, from the answer that made it. |
| `again` | boolean | Make the change again after it was taken back. Only as the undo of that take-back gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |
| `message` | string |  |
| `spending` | string | What became of the entries written into Spending, when the change touched any. |
| `undo` | object | How to take this back: run this action with this input. |

## Change the currency

`bills.currency.set.v1`

Changes the currency all amounts are in. The numbers stay as they are: nothing is converted.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.currency.set.v1", { currency: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` (needed) | string | ISO 4217 code, like INR. At most 3 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input. Null when nothing changed. |
| `currency` | object |  |
| `currency.code` | string | ISO 4217 code. |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.keptDecimals` | integer |  |
| `currency.decided` | boolean |  |

## Put a payment into Spending

`bills.spending.set.v1`

Writes payments of a bill that are paid into the Spending app, each once, or takes them out again. Use this when the person wants a bill they paid counted as spending. An entry they changed there stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.spending.set.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The bill's id, when you have it from another answer. |
| `name` | string | The bill's name, or enough words of it to fit only one. |
| `dates` | list of strings | The days of the payments, YYYY-MM-DD. Left out: the last one that is paid. At most 100. |
| `there` | boolean | False takes them out of Spending. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `dates` | list of strings |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Bills' own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Turn the morning reminder for bills on or off

`bills.reminder.set.v1`

Turns Bills' own morning reminder on or off, and sets its time. It says how many bills are to pay and when a free trial or a last day to cancel is near. Use this when the person asks to be told about their bills each morning. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("bills.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | true turns the reminder on, false turns it off. |
| `time` | string | When it comes, on a 24-hour clock, like 09:00. Leave it out to keep the time as it is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | The time it is set to, like 09:00, also while it is off. |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of Bills' own actions and its input, with what it does. Null when it was so already. |

## Import a list of bills

`bills.import.v1`

Adds the bills of a CSV file that Bills made, or of any list with a name and an amount, and a day and how often when it has them. Bills that are already here with that amount are not added again. Check it first with bills.import.preview.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `columns` | object | Which column holds what. Left out, it is guessed from the column names. |
| `columns.name` | integer | The column with the name, the first is 0; -1 is none. At least -1. |
| `columns.amount` | integer | The amount. At least -1. |
| `columns.due` | integer | The next payment, as a day or a day of the month. At least -1. |
| `columns.often` | integer | How often it is paid. At least -1. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |
| `name` | string | The file's name, to show the person. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Bills's own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back an import

`bills.import.undo.v1`

Removes the bills one import added. Bills the person changed since then stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("bills.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from bills.import.v1 or bills.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `message` | string |  |
