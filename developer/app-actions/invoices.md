# Invoices: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Write an invoice in a minute, print it or save it as a PDF, and see who still has to pay. Its id is `dev.mini.invoices`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List invoices](#list-invoices) | Returns invoices, overdue first, then waiting, drafts and paid ones, and what is still to be paid for each currency. | Reads |
| [Read an invoice](#read-an-invoice) | Returns one invoice with its lines, sums and payments, and as plain text for an email. | Reads |
| [List repeating invoices](#list-repeating-invoices) | Returns the invoices that repeat: for whom, how much, how often, the next date, and the invoices each one made. | Reads |
| [List quotes](#list-quotes) | Returns quotes (estimates), the ones waiting for an answer first, soonest to expire on top, and what waits for each currency. | Reads |
| [Read a quote](#read-a-quote) | Returns one quote with its lines, sums, terms and answer, the invoice it became, and all of it as plain text for an email. | Reads |
| [See the details for invoices](#see-the-details-for-invoices) | Returns the person's name, address and how to pay them, the next numbers of invoices and quotes, the usual tax and currency, and the clients that are kept. | Reads |
| [Read a logo](#read-a-logo) | Returns the picture behind the logo of an invoice, for drawing it. | Reads |
| [Add up a year of invoices](#add-up-a-year-of-invoices) | Returns what was invoiced or paid in a year, before tax, each tax and in all, for each currency by itself. | Reads |
| [Name invoices for a link](#name-invoices-for-a-link) | For links between items of different apps: what the invoices with these keys are called, or which invoices a few words find. | Reads |
| [Make a draft invoice](#make-a-draft-invoice) | Writes a new invoice as a draft, with the next number. | Changes |
| [Change an invoice](#change-an-invoice) | Changes a draft: only what stands in “set”. | Changes |
| [Mark an invoice as sent](#mark-an-invoice-as-sent) | Notes that the person sent an invoice themselves. | Changes |
| [Mark an invoice as paid](#mark-an-invoice-as-paid) | Writes down that a client paid an invoice, all of it or part. | Changes |
| [Remove a payment](#remove-a-payment) | Takes a payment off an invoice again. | Changes |
| [Copy an invoice](#copy-an-invoice) | Makes a new draft from an invoice, with its own number and today's date. | Changes |
| [Make or change a repeating invoice](#make-or-change-a-repeating-invoice) | Makes an invoice repeat, or with id changes one for the dates that follow. | Changes |
| [Make the repeating invoices that are due](#make-the-repeating-invoices-that-are-due) | Makes a draft for each date that has come and was not made yet, never one twice. | Changes |
| [Pause, resume, skip or end a repeating invoice](#pause-resume-skip-or-end-a-repeating-invoice) | Pauses a repeating invoice, resumes it from its next date without the ones in between, skips its next date, or ends it. | Changes |
| [Cancel an invoice](#cancel-an-invoice) | Calls off an invoice that was sent. | Changes |
| [Delete an invoice](#delete-an-invoice) | Deletes an invoice. | Changes |
| [Make a draft quote](#make-a-draft-quote) | Writes a new quote (an estimate, an offer) as a draft: a price for work that is not agreed yet, and the day it holds until. | Changes |
| [Change a quote](#change-a-quote) | Changes a quote: only what stands in “set”. | Changes |
| [Mark a quote as sent, accepted or declined](#mark-a-quote-as-sent-accepted-or-declined) | Notes that the person sent a quote, or what the client answered, with the day. | Changes |
| [Make an invoice from a quote](#make-an-invoice-from-a-quote) | Makes a draft invoice with everything on a sent or accepted quote, today's date and the next invoice number, and marks the quote as accepted. | Changes |
| [Copy a quote](#copy-a-quote) | Makes a new draft quote from another, with its own number and today's date. | Changes |
| [Take back a change to invoices or quotes](#take-back-a-change-to-invoices-or-quotes) | Takes back one of the last changes, by the token its answer gave. | Changes |
| [Note that an invoice left the app](#note-that-an-invoice-left-the-app) | For the app's own window: notes that a draft invoice or quote was printed or copied, so its number is not given again. | Changes |
| [Change the details for invoices](#change-the-details-for-invoices) | Saves the person's own details for new invoices. | Changes |
| [Stop keeping a client](#stop-keeping-a-client) | Takes a client out of the ones that are kept for next time. | Changes |
| [Delete a repeating invoice](#delete-a-repeating-invoice) | Deletes a repeating invoice, with its dates and what it says. | Deletes |
| [Delete a quote](#delete-a-quote) | Deletes a quote. | Deletes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Make an invoice).

## List invoices

`invoices.list.v1`

Returns invoices, overdue first, then waiting, drafts and paid ones, and what is still to be paid for each currency. Use this when the person asks who has not paid, what is overdue, or for an invoice's number. Quotes are not in it: use invoices.quote.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words of the client or the number. At most 200 characters. |
| `state` | "open", "overdue", "draft", "paid", "cancelled" | open: waiting to be paid, overdue ones too. |
| `year` | integer | Only invoices dated in this year. |
| `limit` | integer | Most to return (50 without it) 1 to 2000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `waiting` | list of objects | Of all invoices, whatever was asked for. |
| `waiting[].currency` | string |  |
| `waiting[].total` | number |  |
| `waiting[].count` | integer |  |
| `waiting[].overdue` | number | The part of it that is overdue. |
| `waiting[].overdueCount` | integer |  |
| `invoices` | list of objects |  |
| `invoices[].id` | string |  |
| `invoices[].number` | string |  |
| `invoices[].client` | string |  |
| `invoices[].date` | string | YYYY-MM-DD. |
| `invoices[].due` | string | YYYY-MM-DD. |
| `invoices[].currency` | string | ISO 4217 code of every amount beside it. |
| `invoices[].beforeTax` | number |  |
| `invoices[].taxes` | list of objects |  |
| `invoices[].taxes[].name` | string |  |
| `invoices[].taxes[].rate` | number | In percent. |
| `invoices[].taxes[].amount` | number |  |
| `invoices[].total` | number |  |
| `invoices[].paid` | number | Paid so far. |
| `invoices[].left` | number | Still to pay. |
| `invoices[].state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoices[].stands` | string | The state in words, like “Overdue 3 days”. |
| `invoices[].sentOn` | string |  |
| `invoices[].paidOn` | string | The day of the last payment. |
| `invoices[].cancelledOn` | string |  |
| `invoices[].replacedBy` | object |  |
| `invoices[].replacedBy.id` | string |  |
| `invoices[].replacedBy.number` | string |  |
| `count` | integer | How many fit. |
| `more` | integer | How many of those were left out by limit. |

## Read an invoice

`invoices.get.v1`

Returns one invoice with its lines, sums and payments, and as plain text for an email. Use this to answer about one invoice or to write to the client about it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `number` | string |  |
| `client` | string |  |
| `date` | string | YYYY-MM-DD. |
| `due` | string | YYYY-MM-DD. |
| `currency` | string | ISO 4217 code of every amount beside it. |
| `beforeTax` | number |  |
| `taxes` | list of objects |  |
| `taxes[].name` | string |  |
| `taxes[].rate` | number | In percent. |
| `taxes[].amount` | number |  |
| `total` | number |  |
| `paid` | number | Paid so far. |
| `left` | number | Still to pay. |
| `state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `stands` | string | The state in words, like “Overdue 3 days”. |
| `sentOn` | string |  |
| `paidOn` | string | The day of the last payment. |
| `cancelledOn` | string |  |
| `replacedBy` | object |  |
| `replacedBy.id` | string |  |
| `replacedBy.number` | string |  |
| `clientAddress` | string |  |
| `clientTaxNumber` | string |  |
| `lines` | list of objects |  |
| `lines[].what` | string |  |
| `lines[].quantity` | number |  |
| `lines[].price` | number | Of one. |
| `lines[].amount` | number |  |
| `subtotal` | number | The lines together. |
| `discount` | number | What the discount takes off. |
| `discountPercent` | number or null |  |
| `pricesIncludeTax` | boolean |  |
| `note` | string |  |
| `payments` | list of objects |  |
| `payments[].id` | string |  |
| `payments[].date` | string |  |
| `payments[].amount` | number |  |
| `from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `from.title` | string |  |
| `from.name` | string |  |
| `from.address` | string |  |
| `from.taxLabel` | string |  |
| `from.taxNumber` | string |  |
| `from.howToPay` | string |  |
| `from.logo` | string or null |  |
| `repeat` | object | The repeating invoice that made it, and for which date. |
| `repeat.id` | string |  |
| `repeat.on` | string |  |
| `corrects` | object |  |
| `corrects.id` | string |  |
| `corrects.number` | string |  |
| `quote` | object | The quote it was made from. |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `text` | string | The whole invoice as plain text, for an email. |

## List repeating invoices

`invoices.repeat.list.v1`

Returns the invoices that repeat: for whom, how much, how often, the next date, and the invoices each one made. Use this when the person asks what they bill regularly, when the next one comes, or which drafts wait to be checked.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.repeat.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Only this one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `repeats` | list of objects |  |
| `repeats[].id` | string |  |
| `repeats[].client` | string |  |
| `repeats[].state` | "active", "paused", "ended" | paused: makes nothing until it is resumed; ended: no date is left. |
| `repeats[].when` | string | In words, like “Monthly on the 1st”. |
| `repeats[].next` | string or null | The next date, YYYY-MM-DD. null when it has ended. |
| `repeats[].coming` | list of strings | The next few dates. |
| `repeats[].total` | number | What each one comes to. |
| `repeats[].currency` | string | ISO 4217 code of every amount beside it. |
| `repeats[].every` | integer |  |
| `repeats[].unit` | "week", "month", "quarter", "year" |  |
| `repeats[].first` | string | The date the others are counted from. |
| `repeats[].day` | integer | The day of the month its dates fall on. 31 is the last day of each. |
| `repeats[].missed` | integer | Dates that went by and wait for the person to say what to do. 0 when none do. |
| `repeats[].endOn` | string or null |  |
| `repeats[].endAfter` | integer or null |  |
| `repeats[].ends` | string | When it ends in words, or nothing. |
| `repeats[].dueDays` | integer | Days to pay in. |
| `repeats[].period` | "begins", "before" | What {month} and the like are about: the time that begins on the date, or the one before. |
| `repeats[].says` | list of strings | What the lines say on the next invoice. |
| `repeats[].clientAddress` | string |  |
| `repeats[].clientTaxNumber` | string |  |
| `repeats[].lines` | list of objects |  |
| `repeats[].lines[].what` | string |  |
| `repeats[].lines[].quantity` | number |  |
| `repeats[].lines[].price` | number | Of one. |
| `repeats[].lines[].amount` | number |  |
| `repeats[].discount` | number |  |
| `repeats[].discountPercent` | number or null |  |
| `repeats[].taxes` | list of objects |  |
| `repeats[].taxes[].name` | string |  |
| `repeats[].taxes[].rate` | number | In percent. |
| `repeats[].taxes[].amount` | number |  |
| `repeats[].pricesIncludeTax` | boolean |  |
| `repeats[].note` | string |  |
| `repeats[].count` | integer | How many it made. |
| `repeats[].made` | list of objects | The invoices it made that are still here, the newest first. |
| `repeats[].made[].on` | string | Its date. |
| `repeats[].made[].id` | string | Of the invoice. |
| `repeats[].made[].number` | string |  |
| `repeats[].made[].state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" |  |
| `repeats[].made[].total` | number |  |
| `toCheck` | list of objects | Drafts they made that were not sent yet, the oldest first. |
| `toCheck[].id` | string | Of the invoice. |
| `toCheck[].number` | string |  |
| `toCheck[].client` | string |  |
| `toCheck[].date` | string | YYYY-MM-DD. |
| `toCheck[].repeat` | string | The id of the repeating invoice it is from. |
| `unread` | integer | How many could not be read. They are left as they are. |

## List quotes

`invoices.quote.list.v1`

Returns quotes (estimates), the ones waiting for an answer first, soonest to expire on top, and what waits for each currency. Use this when the person asks which quotes are open, accepted or about to expire. Nothing on a quote is owed: for who still has to pay, use invoices.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.quote.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words of the client or the number. At most 200 characters. |
| `state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds. |
| `limit` | integer | Most to return (50 without it) 1 to 2000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `waiting` | list of objects | What waits for an answer, of all quotes. It is not owed. |
| `waiting[].currency` | string |  |
| `waiting[].total` | number |  |
| `waiting[].count` | integer |  |
| `expiringSoon` | integer | How many of those that wait expire within a week. |
| `toInvoice` | integer | How many were accepted and have no invoice yet. |
| `quotes` | list of objects |  |
| `quotes[].id` | string |  |
| `quotes[].number` | string |  |
| `quotes[].client` | string |  |
| `quotes[].date` | string | YYYY-MM-DD. |
| `quotes[].until` | string | YYYY-MM-DD, the last day it holds. |
| `quotes[].currency` | string | ISO 4217 code of every amount beside it. |
| `quotes[].beforeTax` | number |  |
| `quotes[].taxes` | list of objects |  |
| `quotes[].taxes[].name` | string |  |
| `quotes[].taxes[].rate` | number | In percent. |
| `quotes[].taxes[].amount` | number |  |
| `quotes[].total` | number |  |
| `quotes[].state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quotes[].stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quotes[].sentOn` | string |  |
| `quotes[].answeredOn` | string | The day it was accepted or declined. |
| `quotes[].reason` | string | What the client said, as the person noted it. |
| `quotes[].daysLate` | integer | Days after its last one that it was accepted. |
| `quotes[].replacedBy` | object |  |
| `quotes[].replacedBy.id` | string |  |
| `quotes[].replacedBy.number` | string |  |
| `quotes[].invoice` | object | The invoice that was made from it. |
| `quotes[].invoice.id` | string |  |
| `quotes[].invoice.number` | string |  |
| `quotes[].invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `states` | list of objects | How many of those the words find are in each state. |
| `states[].state` | string |  |
| `states[].count` | integer |  |
| `count` | integer | How many fit. |
| `more` | integer | How many of those were left out by limit. |

## Read a quote

`invoices.quote.get.v1`

Returns one quote with its lines, sums, terms and answer, the invoice it became, and all of it as plain text for an email. Use this to answer about one quote or to write to the client about it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.quote.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `number` | string |  |
| `client` | string |  |
| `date` | string | YYYY-MM-DD. |
| `until` | string | YYYY-MM-DD, the last day it holds. |
| `currency` | string | ISO 4217 code of every amount beside it. |
| `beforeTax` | number |  |
| `taxes` | list of objects |  |
| `taxes[].name` | string |  |
| `taxes[].rate` | number | In percent. |
| `taxes[].amount` | number |  |
| `total` | number |  |
| `state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `stands` | string | The state in words, like “Holds until 19 Jan”. |
| `sentOn` | string |  |
| `answeredOn` | string | The day it was accepted or declined. |
| `reason` | string | What the client said, as the person noted it. |
| `daysLate` | integer | Days after its last one that it was accepted. |
| `replacedBy` | object |  |
| `replacedBy.id` | string |  |
| `replacedBy.number` | string |  |
| `invoice` | object | The invoice that was made from it. |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `clientAddress` | string |  |
| `clientTaxNumber` | string |  |
| `lines` | list of objects |  |
| `lines[].what` | string |  |
| `lines[].quantity` | number |  |
| `lines[].price` | number | Of one. |
| `lines[].amount` | number |  |
| `subtotal` | number | The lines together. |
| `discount` | number | What the discount takes off. |
| `discountPercent` | number or null |  |
| `pricesIncludeTax` | boolean |  |
| `note` | string |  |
| `from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `from.title` | string |  |
| `from.name` | string |  |
| `from.address` | string |  |
| `from.taxLabel` | string |  |
| `from.taxNumber` | string |  |
| `from.howToPay` | string |  |
| `from.logo` | string or null |  |
| `corrects` | object |  |
| `corrects.id` | string |  |
| `corrects.number` | string |  |
| `opening` | string | A sentence above the lines. |
| `terms` | string |  |
| `showHowToPay` | boolean | How to pay the person stands on it. |
| `text` | string | The whole quote as plain text, for an email. |

## See the details for invoices

`invoices.setup.v1`

Returns the person's name, address and how to pay them, the next numbers of invoices and quotes, the usual tax and currency, and the clients that are kept.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.setup.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `details` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `details.title` | string |  |
| `details.name` | string |  |
| `details.address` | string |  |
| `details.taxLabel` | string |  |
| `details.taxNumber` | string |  |
| `details.howToPay` | string |  |
| `details.logo` | string or null |  |
| `dueDays` | integer | Days until a new invoice is due. |
| `nextNumber` | string | What the next invoice gets. |
| `currency` | object |  |
| `currency.code` | string |  |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.decimals` | integer |  |
| `currency.decided` | boolean | false: only guessed so far. |
| `taxes` | list of objects | What a new invoice starts with. |
| `taxes[].name` | string |  |
| `taxes[].rate` | number | In percent. |
| `pricesIncludeTax` | boolean |  |
| `clients` | list of objects |  |
| `clients[].id` | string |  |
| `clients[].name` | string |  |
| `clients[].address` | string |  |
| `clients[].taxNumber` | string |  |
| `clients[].currency` | string |  |
| `clients[].taxes` | list of objects |  |
| `clients[].taxes[].name` | string |  |
| `clients[].taxes[].rate` | number | In percent. |
| `clients[].pricesIncludeTax` | boolean |  |
| `invoices` | integer | How many there are. |
| `quotes` | object | Quotes, which have numbers of their own. |
| `quotes.count` | integer | How many there are. |
| `quotes.nextNumber` | string | What the next quote gets. |
| `quotes.holdDays` | integer | Days a new quote holds. |
| `quotes.terms` | string | What a new quote starts with. |
| `quotes.showHowToPay` | boolean |  |

## Read a logo

`invoices.logo.v1`

Returns the picture behind the logo of an invoice, for drawing it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.logo.v1", { logo: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `logo` (needed) | string | The logo in “from” or “details”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `image` | string or null | A data: address. |

## Add up a year of invoices

`invoices.year.v1`

Returns what was invoiced or paid in a year, before tax, each tax and in all, for each currency by itself. Drafts and cancelled invoices do not count. Use this for a tax return, and say which of the two it is: which one applies is the person's to know.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.year.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `year` | integer | Like 2026. This year without it. |
| `by` | "invoiced", "paid" | invoiced: by the invoice's date; paid: by the day of each payment. |
| `file` | boolean | Also return a CSV file with a row for each. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `year` | integer |  |
| `by` | string |  |
| `years` | list of integers | The years that have something. |
| `count` | integer |  |
| `totals` | list of objects |  |
| `totals[].currency` | string |  |
| `totals[].count` | integer |  |
| `totals[].beforeTax` | number |  |
| `totals[].taxes` | list of objects |  |
| `totals[].taxes[].name` | string |  |
| `totals[].taxes[].rate` | number | In percent. |
| `totals[].taxes[].amount` | number |  |
| `totals[].tax` | number |  |
| `totals[].total` | number |  |
| `file` | object |  |
| `file.name` | string |  |
| `file.text` | string |  |

## Name invoices for a link

`invoices.linked.items.v1`

For links between items of different apps: what the invoices with these keys are called, or which invoices a few words find. Never an amount. Only Mini's own linking asks this. To find out more, use invoices.get.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("invoices.linked.items.v1", {});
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

## Make a draft invoice

`invoices.create.v1`

Writes a new invoice as a draft, with the next number. Use this when the person wants to bill someone. For a price the client still has to agree to, use invoices.quote.create.v1. It sends nothing: they check it, print it or save it as a PDF, and mark it as sent themselves. The totals are worked out here: tell them as they are.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.create.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `client` | string | Who it is for. A client from an earlier invoice brings their address, tax number, currency and taxes along. At most 120 characters. |
| `clientAddress` | string | Lines separated by line breaks. At most 1000 characters. |
| `clientTaxNumber` | string | At most 60 characters. |
| `lines` | list of objects | All the lines, in order. They replace the ones that were there. |
| `lines[].what` | string | What it is for. At most 500 characters. |
| `lines[].quantity` | number or string | 1 without it, up to 3 decimals. |
| `lines[].price` | number or string | Of one, 0 or above, in the invoice's currency. |
| `discountPercent` | number or string or null | Off the lines together, in percent. null takes it away. |
| `discountAmount` | number or string or null | Or an amount off. |
| `taxes` | list of objects | None, one or two, each on the total after the discount. Without it, those of the last invoice. Ask the person which apply: never decide it for them. |
| `taxes[].name` | string | As the person calls it, like VAT, CGST or SGST. At most 40 characters. |
| `taxes[].rate` | number or string | In percent. |
| `pricesIncludeTax` | boolean | The prices have the tax in them already. |
| `date` | string | YYYY-MM-DD. Today without it. |
| `due` | string | YYYY-MM-DD. Without it, the person's usual number of days later. |
| `note` | string | At most 1000 characters. |
| `currency` | string | ISO 4217, like EUR. At most 3 characters. |
| `number` | string | Only when the person asks for a certain one. Without it the next number is given. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Change an invoice

`invoices.update.v1`

Changes a draft: only what stands in “set”. One that was sent is refused unless changeSent is true. Ask the person first then, and offer a corrected copy (invoices.copy.v1) instead.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.update.v1", { set: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |
| `set` (needed) | object |  |
| `set.client` | string | Who it is for. A client from an earlier invoice brings their address, tax number, currency and taxes along. At most 120 characters. |
| `set.clientAddress` | string | Lines separated by line breaks. At most 1000 characters. |
| `set.clientTaxNumber` | string | At most 60 characters. |
| `set.lines` | list of objects | All the lines, in order. They replace the ones that were there. |
| `set.lines[].what` | string | What it is for. At most 500 characters. |
| `set.lines[].quantity` | number or string | 1 without it, up to 3 decimals. |
| `set.lines[].price` | number or string | Of one, 0 or above, in the invoice's currency. |
| `set.discountPercent` | number or string or null | Off the lines together, in percent. null takes it away. |
| `set.discountAmount` | number or string or null | Or an amount off. |
| `set.taxes` | list of objects | None, one or two, each on the total after the discount. Without it, those of the last invoice. Ask the person which apply: never decide it for them. |
| `set.taxes[].name` | string | As the person calls it, like VAT, CGST or SGST. At most 40 characters. |
| `set.taxes[].rate` | number or string | In percent. |
| `set.pricesIncludeTax` | boolean | The prices have the tax in them already. |
| `set.date` | string | YYYY-MM-DD. Today without it. |
| `set.due` | string | YYYY-MM-DD. Without it, the person's usual number of days later. |
| `set.note` | string | At most 1000 characters. |
| `set.currency` | string | ISO 4217, like EUR. At most 3 characters. |
| `set.number` | string | Only when the person asks for a certain one. Without it the next number is given. At most 40 characters. |
| `changeSent` | boolean | The person said to change one that was sent. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Mark an invoice as sent

`invoices.sent.v1`

Notes that the person sent an invoice themselves. It sends nothing. With sent false it is a draft again, as long as nothing is paid on it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.sent.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |
| `sent` | boolean | false: it was not sent after all. |
| `date` | string | YYYY-MM-DD. Today without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Mark an invoice as paid

`invoices.paid.v1`

Writes down that a client paid an invoice, all of it or part. It moves no money. Use this when the person says that they were paid.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.paid.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |
| `amount` | number or string | What was paid, when it was not all that is left. |
| `date` | string | YYYY-MM-DD. Today without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Remove a payment

`invoices.payment.remove.v1`

Takes a payment off an invoice again. invoices.get.v1 has the ids of its payments.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.payment.remove.v1", { payment: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |
| `payment` (needed) | string | The payment's id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Copy an invoice

`invoices.copy.v1`

Makes a new draft from an invoice, with its own number and today's date. With corrected true it takes the place of one that was sent: the old one no longer counts once the new one is marked as sent.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.copy.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |
| `corrected` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Make or change a repeating invoice

`invoices.repeat.save.v1`

Makes an invoice repeat, or with id changes one for the dates that follow. Use this for “bill Acorn 500 every month” or, with invoice, “repeat this invoice”. On each date it makes a draft, once Invoices is open; it never sends one. Drafts due by today are made at once. Invoices it made before stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.repeat.save.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The repeating invoice to change, from invoices.repeat.list.v1. Without it a new one is made. |
| `invoice` | string | The id or number of an invoice to take the client, lines, taxes and note from. |
| `every` | integer | Every so many of unit. 1 without it. 1 to 12. |
| `unit` | "week", "month", "quarter", "year" | month without it. |
| `first` | string | YYYY-MM-DD: the first date, or when changing one the next date. The others follow from it: the 31st is the last day in shorter months. Without it today, or one step after the invoice. |
| `lastDay` | boolean | On the last day of every month. The first date has to be one. |
| `endOn` | string or null | YYYY-MM-DD: no dates after this day. null: it never ends. |
| `endAfter` | integer or null | Or after so many invoices. |
| `dueDays` | integer | Days to pay in. The person's usual number without it. 0 to 365. |
| `client` | string | Who it is for. A client from an earlier invoice brings their address, tax number, currency and taxes along. At most 120 characters. |
| `clientAddress` | string | Lines separated by line breaks. At most 1000 characters. |
| `clientTaxNumber` | string | At most 60 characters. |
| `lines` | list of objects | All the lines, in order, for each invoice. They replace the ones that were there. |
| `lines[].what` | string | What it is for. {month}, {year}, {quarter} and {dates} are filled in for each invoice: “Rent for {month} {year}”. At most 500 characters. |
| `lines[].quantity` | number or string | 1 without it, up to 3 decimals. |
| `lines[].price` | number or string | Of one, 0 or above, in the invoice's currency. |
| `discountPercent` | number or string or null | Off the lines together, in percent. null takes it away. |
| `discountAmount` | number or string or null | Or an amount off. |
| `taxes` | list of objects | None, one or two, each on the total after the discount. Without it, those of the last invoice. Ask the person which apply: never decide it for them. |
| `taxes[].name` | string | As the person calls it, like VAT, CGST or SGST. At most 40 characters. |
| `taxes[].rate` | number or string | In percent. |
| `pricesIncludeTax` | boolean | The prices have the tax in them already. |
| `note` | string | At most 1000 characters. |
| `currency` | string | ISO 4217, like EUR. At most 3 characters. |
| `period` | "begins", "before" | What {month} and the like are about: begins is the time that starts on the date, before is the time that ended then, for work done last month. |
| `followMonth` | boolean | With invoice: a month it names, like “December 2026”, moves on with each date. true without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `repeat` | object |  |
| `repeat.id` | string |  |
| `repeat.client` | string |  |
| `repeat.state` | "active", "paused", "ended" | paused: makes nothing until it is resumed; ended: no date is left. |
| `repeat.when` | string | In words, like “Monthly on the 1st”. |
| `repeat.next` | string or null | The next date, YYYY-MM-DD. null when it has ended. |
| `repeat.coming` | list of strings | The next few dates. |
| `repeat.total` | number | What each one comes to. |
| `repeat.currency` | string | ISO 4217 code of every amount beside it. |
| `repeat.every` | integer |  |
| `repeat.unit` | "week", "month", "quarter", "year" |  |
| `repeat.first` | string | The date the others are counted from. |
| `repeat.day` | integer | The day of the month its dates fall on. 31 is the last day of each. |
| `repeat.missed` | integer | Dates that went by and wait for the person to say what to do. 0 when none do. |
| `repeat.endOn` | string or null |  |
| `repeat.endAfter` | integer or null |  |
| `repeat.ends` | string | When it ends in words, or nothing. |
| `repeat.dueDays` | integer | Days to pay in. |
| `repeat.period` | "begins", "before" | What {month} and the like are about: the time that begins on the date, or the one before. |
| `repeat.says` | list of strings | What the lines say on the next invoice. |
| `repeat.clientAddress` | string |  |
| `repeat.clientTaxNumber` | string |  |
| `repeat.lines` | list of objects |  |
| `repeat.lines[].what` | string |  |
| `repeat.lines[].quantity` | number |  |
| `repeat.lines[].price` | number | Of one. |
| `repeat.lines[].amount` | number |  |
| `repeat.discount` | number |  |
| `repeat.discountPercent` | number or null |  |
| `repeat.taxes` | list of objects |  |
| `repeat.taxes[].name` | string |  |
| `repeat.taxes[].rate` | number | In percent. |
| `repeat.taxes[].amount` | number |  |
| `repeat.pricesIncludeTax` | boolean |  |
| `repeat.note` | string |  |
| `repeat.count` | integer | How many it made. |
| `repeat.made` | list of objects | The invoices it made that are still here, the newest first. |
| `repeat.made[].on` | string | Its date. |
| `repeat.made[].id` | string | Of the invoice. |
| `repeat.made[].number` | string |  |
| `repeat.made[].state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" |  |
| `repeat.made[].total` | number |  |
| `made` | list of objects | Drafts that were due and are made now. |
| `made[].id` | string | Of the invoice. |
| `made[].number` | string |  |
| `made[].client` | string |  |
| `made[].date` | string | YYYY-MM-DD. |
| `made[].repeat` | string | The id of the repeating invoice it is from. |
| `message` | string |  |
| `detail` | string |  |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Make the repeating invoices that are due

`invoices.repeat.make.v1`

Makes a draft for each date that has come and was not made yet, never one twice. Use this for “are my monthly invoices ready”, or with next to make the next one early. Where many dates went by it makes none and answers them in ask: ask the person, then give missed. It sends nothing.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.repeat.make.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | From invoices.repeat.list.v1. |
| `client` | string | Or the client's name, when only one repeats for them. At most 120 characters. |
| `next` | boolean | Make its next one now, before its date. Needs id or client. |
| `missed` | "all", "latest", "none" | What to do with many missed dates: make all, only the latest, or none. Needs id or client. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `made` | list of objects |  |
| `made[].id` | string | Of the invoice. |
| `made[].number` | string |  |
| `made[].client` | string |  |
| `made[].date` | string | YYYY-MM-DD. |
| `made[].repeat` | string | The id of the repeating invoice it is from. |
| `ask` | list of objects | Those with many missed dates. Nothing was made for them. |
| `ask[].id` | string | Of the repeating invoice. |
| `ask[].client` | string |  |
| `ask[].count` | integer |  |
| `ask[].from` | string |  |
| `ask[].to` | string |  |
| `message` | string |  |
| `detail` | string |  |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Pause, resume, skip or end a repeating invoice

`invoices.repeat.step.v1`

Pauses a repeating invoice, resumes it from its next date without the ones in between, skips its next date, or ends it. Use this for “stop billing Acorn for now” or “not in August”. Invoices it made stay. To change its lines, amount or dates, use invoices.repeat.save.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.repeat.step.v1", { do: "pause" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | From invoices.repeat.list.v1. |
| `client` | string | Or the client's name, when only one repeats for them. At most 120 characters. |
| `do` (needed) | "pause", "resume", "skip", "end" | resume also brings back one that was ended. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `repeat` | object |  |
| `repeat.id` | string |  |
| `repeat.client` | string |  |
| `repeat.state` | "active", "paused", "ended" | paused: makes nothing until it is resumed; ended: no date is left. |
| `repeat.when` | string | In words, like “Monthly on the 1st”. |
| `repeat.next` | string or null | The next date, YYYY-MM-DD. null when it has ended. |
| `repeat.coming` | list of strings | The next few dates. |
| `repeat.total` | number | What each one comes to. |
| `repeat.currency` | string | ISO 4217 code of every amount beside it. |
| `repeat.every` | integer |  |
| `repeat.unit` | "week", "month", "quarter", "year" |  |
| `repeat.first` | string | The date the others are counted from. |
| `repeat.day` | integer | The day of the month its dates fall on. 31 is the last day of each. |
| `repeat.missed` | integer | Dates that went by and wait for the person to say what to do. 0 when none do. |
| `repeat.endOn` | string or null |  |
| `repeat.endAfter` | integer or null |  |
| `repeat.ends` | string | When it ends in words, or nothing. |
| `repeat.dueDays` | integer | Days to pay in. |
| `repeat.period` | "begins", "before" | What {month} and the like are about: the time that begins on the date, or the one before. |
| `repeat.says` | list of strings | What the lines say on the next invoice. |
| `repeat.clientAddress` | string |  |
| `repeat.clientTaxNumber` | string |  |
| `repeat.lines` | list of objects |  |
| `repeat.lines[].what` | string |  |
| `repeat.lines[].quantity` | number |  |
| `repeat.lines[].price` | number | Of one. |
| `repeat.lines[].amount` | number |  |
| `repeat.discount` | number |  |
| `repeat.discountPercent` | number or null |  |
| `repeat.taxes` | list of objects |  |
| `repeat.taxes[].name` | string |  |
| `repeat.taxes[].rate` | number | In percent. |
| `repeat.taxes[].amount` | number |  |
| `repeat.pricesIncludeTax` | boolean |  |
| `repeat.note` | string |  |
| `repeat.count` | integer | How many it made. |
| `repeat.made` | list of objects | The invoices it made that are still here, the newest first. |
| `repeat.made[].on` | string | Its date. |
| `repeat.made[].id` | string | Of the invoice. |
| `repeat.made[].number` | string |  |
| `repeat.made[].state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" |  |
| `repeat.made[].total` | number |  |
| `made` | list of objects | Drafts that were due and are made now. |
| `made[].id` | string | Of the invoice. |
| `made[].number` | string |  |
| `made[].client` | string |  |
| `made[].date` | string | YYYY-MM-DD. |
| `made[].repeat` | string | The id of the repeating invoice it is from. |
| `message` | string |  |
| `detail` | string |  |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Cancel an invoice

`invoices.cancel.v1`

Calls off an invoice that was sent. It stays in the list with its number and no longer counts. The client is not told.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.repeat` | object | The repeating invoice that made it, and for which date. |
| `invoice.repeat.id` | string |  |
| `invoice.repeat.on` | string |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Delete an invoice

`invoices.delete.v1`

Deletes an invoice. The number of one that was sent, printed or copied is never given again; that of an untouched draft is free. For one that was sent, invoices.cancel.v1 is usually better.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The invoice's id, when you have it from another answer. |
| `number` | string | Its number, like 2026-004, or a client's name that fits only one invoice. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Make a draft quote

`invoices.quote.create.v1`

Writes a new quote (an estimate, an offer) as a draft: a price for work that is not agreed yet, and the day it holds until. Use this when the client still has to say yes. To bill them, use invoices.create.v1. It sends nothing. The totals are worked out here: tell them as they are.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.quote.create.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `client` | string | Who it is for. A client from an earlier invoice or quote brings their address, tax number, currency and taxes along. At most 120 characters. |
| `clientAddress` | string | Lines separated by line breaks. At most 1000 characters. |
| `clientTaxNumber` | string | At most 60 characters. |
| `lines` | list of objects | All the lines, in order. They replace the ones that were there. |
| `lines[].what` | string | What it is for. At most 500 characters. |
| `lines[].quantity` | number or string | 1 without it, up to 3 decimals. |
| `lines[].price` | number or string | Of one, 0 or above, in the quote's currency. |
| `discountPercent` | number or string or null | Off the lines together, in percent. null takes it away. |
| `discountAmount` | number or string or null | Or an amount off. |
| `taxes` | list of objects | None, one or two, each on the total after the discount. Without it, those of the last invoice. Ask the person which apply: never decide it for them. |
| `taxes[].name` | string | As the person calls it, like VAT, CGST or SGST. At most 40 characters. |
| `taxes[].rate` | number or string | In percent. |
| `pricesIncludeTax` | boolean | The prices have the tax in them already. |
| `date` | string | YYYY-MM-DD. Today without it. |
| `until` | string | YYYY-MM-DD, the last day the price holds. Without it, as many days as the last quote, 30 at first. |
| `opening` | string | A sentence above the lines, like “Thank you for asking”. At most 1000 characters. |
| `terms` | string | What the price depends on, like half in advance. Without it, those of the last quote. At most 1000 characters. |
| `showHowToPay` | boolean | Puts how to pay the person on it. Leave it out unless they ask. |
| `note` | string | At most 1000 characters. |
| `currency` | string | ISO 4217, like EUR. At most 3 characters. |
| `number` | string | Only when the person asks for a certain one. Quotes have numbers of their own. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `quote` | object |  |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `quote.client` | string |  |
| `quote.date` | string | YYYY-MM-DD. |
| `quote.until` | string | YYYY-MM-DD, the last day it holds. |
| `quote.currency` | string | ISO 4217 code of every amount beside it. |
| `quote.beforeTax` | number |  |
| `quote.taxes` | list of objects |  |
| `quote.taxes[].name` | string |  |
| `quote.taxes[].rate` | number | In percent. |
| `quote.taxes[].amount` | number |  |
| `quote.total` | number |  |
| `quote.state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quote.stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quote.sentOn` | string |  |
| `quote.answeredOn` | string | The day it was accepted or declined. |
| `quote.reason` | string | What the client said, as the person noted it. |
| `quote.daysLate` | integer | Days after its last one that it was accepted. |
| `quote.replacedBy` | object |  |
| `quote.replacedBy.id` | string |  |
| `quote.replacedBy.number` | string |  |
| `quote.invoice` | object | The invoice that was made from it. |
| `quote.invoice.id` | string |  |
| `quote.invoice.number` | string |  |
| `quote.invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `quote.clientAddress` | string |  |
| `quote.clientTaxNumber` | string |  |
| `quote.lines` | list of objects |  |
| `quote.lines[].what` | string |  |
| `quote.lines[].quantity` | number |  |
| `quote.lines[].price` | number | Of one. |
| `quote.lines[].amount` | number |  |
| `quote.subtotal` | number | The lines together. |
| `quote.discount` | number | What the discount takes off. |
| `quote.discountPercent` | number or null |  |
| `quote.pricesIncludeTax` | boolean |  |
| `quote.note` | string |  |
| `quote.from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `quote.from.title` | string |  |
| `quote.from.name` | string |  |
| `quote.from.address` | string |  |
| `quote.from.taxLabel` | string |  |
| `quote.from.taxNumber` | string |  |
| `quote.from.howToPay` | string |  |
| `quote.from.logo` | string or null |  |
| `quote.corrects` | object |  |
| `quote.corrects.id` | string |  |
| `quote.corrects.number` | string |  |
| `quote.opening` | string | A sentence above the lines. |
| `quote.terms` | string |  |
| `quote.showHowToPay` | boolean | How to pay the person stands on it. |
| `quote.text` | string | The whole quote as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like that it came late. |
| `already` | boolean | It was there, and nothing was added. |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Change a quote

`invoices.quote.update.v1`

Changes a quote: only what stands in “set”. One that was sent is refused unless changeSent is true: ask the person first then, and offer a corrected copy (invoices.quote.copy.v1) instead. To note what the client answered, use invoices.quote.status.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.quote.update.v1", { set: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |
| `set` (needed) | object |  |
| `set.client` | string | Who it is for. A client from an earlier invoice or quote brings their address, tax number, currency and taxes along. At most 120 characters. |
| `set.clientAddress` | string | Lines separated by line breaks. At most 1000 characters. |
| `set.clientTaxNumber` | string | At most 60 characters. |
| `set.lines` | list of objects | All the lines, in order. They replace the ones that were there. |
| `set.lines[].what` | string | What it is for. At most 500 characters. |
| `set.lines[].quantity` | number or string | 1 without it, up to 3 decimals. |
| `set.lines[].price` | number or string | Of one, 0 or above, in the quote's currency. |
| `set.discountPercent` | number or string or null | Off the lines together, in percent. null takes it away. |
| `set.discountAmount` | number or string or null | Or an amount off. |
| `set.taxes` | list of objects | None, one or two, each on the total after the discount. Without it, those of the last invoice. Ask the person which apply: never decide it for them. |
| `set.taxes[].name` | string | As the person calls it, like VAT, CGST or SGST. At most 40 characters. |
| `set.taxes[].rate` | number or string | In percent. |
| `set.pricesIncludeTax` | boolean | The prices have the tax in them already. |
| `set.date` | string | YYYY-MM-DD. Today without it. |
| `set.until` | string | YYYY-MM-DD, the last day the price holds. Without it, as many days as the last quote, 30 at first. |
| `set.opening` | string | A sentence above the lines, like “Thank you for asking”. At most 1000 characters. |
| `set.terms` | string | What the price depends on, like half in advance. Without it, those of the last quote. At most 1000 characters. |
| `set.showHowToPay` | boolean | Puts how to pay the person on it. Leave it out unless they ask. |
| `set.note` | string | At most 1000 characters. |
| `set.currency` | string | ISO 4217, like EUR. At most 3 characters. |
| `set.number` | string | Only when the person asks for a certain one. Quotes have numbers of their own. At most 40 characters. |
| `changeSent` | boolean | true: change it although the client has it. Only when the person said so. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `quote` | object |  |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `quote.client` | string |  |
| `quote.date` | string | YYYY-MM-DD. |
| `quote.until` | string | YYYY-MM-DD, the last day it holds. |
| `quote.currency` | string | ISO 4217 code of every amount beside it. |
| `quote.beforeTax` | number |  |
| `quote.taxes` | list of objects |  |
| `quote.taxes[].name` | string |  |
| `quote.taxes[].rate` | number | In percent. |
| `quote.taxes[].amount` | number |  |
| `quote.total` | number |  |
| `quote.state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quote.stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quote.sentOn` | string |  |
| `quote.answeredOn` | string | The day it was accepted or declined. |
| `quote.reason` | string | What the client said, as the person noted it. |
| `quote.daysLate` | integer | Days after its last one that it was accepted. |
| `quote.replacedBy` | object |  |
| `quote.replacedBy.id` | string |  |
| `quote.replacedBy.number` | string |  |
| `quote.invoice` | object | The invoice that was made from it. |
| `quote.invoice.id` | string |  |
| `quote.invoice.number` | string |  |
| `quote.invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `quote.clientAddress` | string |  |
| `quote.clientTaxNumber` | string |  |
| `quote.lines` | list of objects |  |
| `quote.lines[].what` | string |  |
| `quote.lines[].quantity` | number |  |
| `quote.lines[].price` | number | Of one. |
| `quote.lines[].amount` | number |  |
| `quote.subtotal` | number | The lines together. |
| `quote.discount` | number | What the discount takes off. |
| `quote.discountPercent` | number or null |  |
| `quote.pricesIncludeTax` | boolean |  |
| `quote.note` | string |  |
| `quote.from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `quote.from.title` | string |  |
| `quote.from.name` | string |  |
| `quote.from.address` | string |  |
| `quote.from.taxLabel` | string |  |
| `quote.from.taxNumber` | string |  |
| `quote.from.howToPay` | string |  |
| `quote.from.logo` | string or null |  |
| `quote.corrects` | object |  |
| `quote.corrects.id` | string |  |
| `quote.corrects.number` | string |  |
| `quote.opening` | string | A sentence above the lines. |
| `quote.terms` | string |  |
| `quote.showHowToPay` | boolean | How to pay the person stands on it. |
| `quote.text` | string | The whole quote as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like that it came late. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Mark a quote as sent, accepted or declined

`invoices.quote.status.v1`

Notes that the person sent a quote, or what the client answered, with the day. It sends nothing and tells nobody. A quote may be accepted after its last day: the answer says how late. Use this when the person says that a client said yes or no to a price.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.quote.status.v1", { status: "sent" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |
| `status` (needed) | "sent", "accepted", "declined", "draft" | sent also takes an answer off again; draft: it was not sent after all. |
| `date` | string | YYYY-MM-DD, the day it was sent or answered. Today without it. |
| `reason` | string | What the client said, when accepted or declined. It stays with the person and is not on the paper. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `quote` | object |  |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `quote.client` | string |  |
| `quote.date` | string | YYYY-MM-DD. |
| `quote.until` | string | YYYY-MM-DD, the last day it holds. |
| `quote.currency` | string | ISO 4217 code of every amount beside it. |
| `quote.beforeTax` | number |  |
| `quote.taxes` | list of objects |  |
| `quote.taxes[].name` | string |  |
| `quote.taxes[].rate` | number | In percent. |
| `quote.taxes[].amount` | number |  |
| `quote.total` | number |  |
| `quote.state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quote.stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quote.sentOn` | string |  |
| `quote.answeredOn` | string | The day it was accepted or declined. |
| `quote.reason` | string | What the client said, as the person noted it. |
| `quote.daysLate` | integer | Days after its last one that it was accepted. |
| `quote.replacedBy` | object |  |
| `quote.replacedBy.id` | string |  |
| `quote.replacedBy.number` | string |  |
| `quote.invoice` | object | The invoice that was made from it. |
| `quote.invoice.id` | string |  |
| `quote.invoice.number` | string |  |
| `quote.invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `quote.clientAddress` | string |  |
| `quote.clientTaxNumber` | string |  |
| `quote.lines` | list of objects |  |
| `quote.lines[].what` | string |  |
| `quote.lines[].quantity` | number |  |
| `quote.lines[].price` | number | Of one. |
| `quote.lines[].amount` | number |  |
| `quote.subtotal` | number | The lines together. |
| `quote.discount` | number | What the discount takes off. |
| `quote.discountPercent` | number or null |  |
| `quote.pricesIncludeTax` | boolean |  |
| `quote.note` | string |  |
| `quote.from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `quote.from.title` | string |  |
| `quote.from.name` | string |  |
| `quote.from.address` | string |  |
| `quote.from.taxLabel` | string |  |
| `quote.from.taxNumber` | string |  |
| `quote.from.howToPay` | string |  |
| `quote.from.logo` | string or null |  |
| `quote.corrects` | object |  |
| `quote.corrects.id` | string |  |
| `quote.corrects.number` | string |  |
| `quote.opening` | string | A sentence above the lines. |
| `quote.terms` | string |  |
| `quote.showHowToPay` | boolean | How to pay the person stands on it. |
| `quote.text` | string | The whole quote as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like that it came late. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Make an invoice from a quote

`invoices.quote.invoice.v1`

Makes a draft invoice with everything on a sent or accepted quote, today's date and the next invoice number, and marks the quote as accepted. Only once for each quote: asked again, it answers the invoice that is there. Use this when a client said yes and the person wants to bill them.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.quote.invoice.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `quote` | object |  |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `quote.client` | string |  |
| `quote.date` | string | YYYY-MM-DD. |
| `quote.until` | string | YYYY-MM-DD, the last day it holds. |
| `quote.currency` | string | ISO 4217 code of every amount beside it. |
| `quote.beforeTax` | number |  |
| `quote.taxes` | list of objects |  |
| `quote.taxes[].name` | string |  |
| `quote.taxes[].rate` | number | In percent. |
| `quote.taxes[].amount` | number |  |
| `quote.total` | number |  |
| `quote.state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quote.stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quote.sentOn` | string |  |
| `quote.answeredOn` | string | The day it was accepted or declined. |
| `quote.reason` | string | What the client said, as the person noted it. |
| `quote.daysLate` | integer | Days after its last one that it was accepted. |
| `quote.replacedBy` | object |  |
| `quote.replacedBy.id` | string |  |
| `quote.replacedBy.number` | string |  |
| `quote.invoice` | object | The invoice that was made from it. |
| `quote.invoice.id` | string |  |
| `quote.invoice.number` | string |  |
| `quote.invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `quote.clientAddress` | string |  |
| `quote.clientTaxNumber` | string |  |
| `quote.lines` | list of objects |  |
| `quote.lines[].what` | string |  |
| `quote.lines[].quantity` | number |  |
| `quote.lines[].price` | number | Of one. |
| `quote.lines[].amount` | number |  |
| `quote.subtotal` | number | The lines together. |
| `quote.discount` | number | What the discount takes off. |
| `quote.discountPercent` | number or null |  |
| `quote.pricesIncludeTax` | boolean |  |
| `quote.note` | string |  |
| `quote.from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `quote.from.title` | string |  |
| `quote.from.name` | string |  |
| `quote.from.address` | string |  |
| `quote.from.taxLabel` | string |  |
| `quote.from.taxNumber` | string |  |
| `quote.from.howToPay` | string |  |
| `quote.from.logo` | string or null |  |
| `quote.corrects` | object |  |
| `quote.corrects.id` | string |  |
| `quote.corrects.number` | string |  |
| `quote.opening` | string | A sentence above the lines. |
| `quote.terms` | string |  |
| `quote.showHowToPay` | boolean | How to pay the person stands on it. |
| `quote.text` | string | The whole quote as plain text, for an email. |
| `invoice` | object |  |
| `invoice.id` | string |  |
| `invoice.number` | string |  |
| `invoice.client` | string |  |
| `invoice.date` | string | YYYY-MM-DD. |
| `invoice.due` | string | YYYY-MM-DD. |
| `invoice.currency` | string | ISO 4217 code of every amount beside it. |
| `invoice.beforeTax` | number |  |
| `invoice.taxes` | list of objects |  |
| `invoice.taxes[].name` | string |  |
| `invoice.taxes[].rate` | number | In percent. |
| `invoice.taxes[].amount` | number |  |
| `invoice.total` | number |  |
| `invoice.paid` | number | Paid so far. |
| `invoice.left` | number | Still to pay. |
| `invoice.state` | "draft", "waiting", "partly", "overdue", "paid", "cancelled", "replaced" | waiting: sent and not due yet; partly: part of it is paid; overdue: past its due date; replaced: a corrected one took its place. |
| `invoice.stands` | string | The state in words, like “Overdue 3 days”. |
| `invoice.sentOn` | string |  |
| `invoice.paidOn` | string | The day of the last payment. |
| `invoice.cancelledOn` | string |  |
| `invoice.replacedBy` | object |  |
| `invoice.replacedBy.id` | string |  |
| `invoice.replacedBy.number` | string |  |
| `invoice.clientAddress` | string |  |
| `invoice.clientTaxNumber` | string |  |
| `invoice.lines` | list of objects |  |
| `invoice.lines[].what` | string |  |
| `invoice.lines[].quantity` | number |  |
| `invoice.lines[].price` | number | Of one. |
| `invoice.lines[].amount` | number |  |
| `invoice.subtotal` | number | The lines together. |
| `invoice.discount` | number | What the discount takes off. |
| `invoice.discountPercent` | number or null |  |
| `invoice.pricesIncludeTax` | boolean |  |
| `invoice.note` | string |  |
| `invoice.payments` | list of objects |  |
| `invoice.payments[].id` | string |  |
| `invoice.payments[].date` | string |  |
| `invoice.payments[].amount` | number |  |
| `invoice.from` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `invoice.from.title` | string |  |
| `invoice.from.name` | string |  |
| `invoice.from.address` | string |  |
| `invoice.from.taxLabel` | string |  |
| `invoice.from.taxNumber` | string |  |
| `invoice.from.howToPay` | string |  |
| `invoice.from.logo` | string or null |  |
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.quote` | object | The quote it was made from. |
| `invoice.quote.id` | string |  |
| `invoice.quote.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like that it came late. |
| `already` | boolean | It was there, and nothing was added. |
| `undo` | object or null | How to take this change back: Mini offers it on the person's press. |

## Copy a quote

`invoices.quote.copy.v1`

Makes a new draft quote from another, with its own number and today's date. With corrected true it takes the place of one that was sent: the old one no longer counts once the new one is marked as sent.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.quote.copy.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |
| `corrected` | boolean | true: it corrects one that was sent. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `quote` | object |  |
| `quote.id` | string |  |
| `quote.number` | string |  |
| `quote.client` | string |  |
| `quote.date` | string | YYYY-MM-DD. |
| `quote.until` | string | YYYY-MM-DD, the last day it holds. |
| `quote.currency` | string | ISO 4217 code of every amount beside it. |
| `quote.beforeTax` | number |  |
| `quote.taxes` | list of objects |  |
| `quote.taxes[].name` | string |  |
| `quote.taxes[].rate` | number | In percent. |
| `quote.taxes[].amount` | number |  |
| `quote.total` | number |  |
| `quote.state` | "draft", "sent", "accepted", "declined", "expired", "replaced" | sent: waiting for an answer and still holds; expired: its last day has passed without one; replaced: a corrected one took its place. |
| `quote.stands` | string | The state in words, like “Holds until 19 Jan”. |
| `quote.sentOn` | string |  |
| `quote.answeredOn` | string | The day it was accepted or declined. |
| `quote.reason` | string | What the client said, as the person noted it. |
| `quote.daysLate` | integer | Days after its last one that it was accepted. |
| `quote.replacedBy` | object |  |
| `quote.replacedBy.id` | string |  |
| `quote.replacedBy.number` | string |  |
| `quote.invoice` | object | The invoice that was made from it. |
| `quote.invoice.id` | string |  |
| `quote.invoice.number` | string |  |
| `quote.invoiceDeleted` | string | The number of the invoice that was made from it and deleted since. |
| `quote.clientAddress` | string |  |
| `quote.clientTaxNumber` | string |  |
| `quote.lines` | list of objects |  |
| `quote.lines[].what` | string |  |
| `quote.lines[].quantity` | number |  |
| `quote.lines[].price` | number | Of one. |
| `quote.lines[].amount` | number |  |
| `quote.subtotal` | number | The lines together. |
| `quote.discount` | number | What the discount takes off. |
| `quote.discountPercent` | number or null |  |
| `quote.pricesIncludeTax` | boolean |  |
| `quote.note` | string |  |
| `quote.from` | object | The person's own details. A sent quote keeps the ones that were on it. |
| `quote.from.title` | string |  |
| `quote.from.name` | string |  |
| `quote.from.address` | string |  |
| `quote.from.taxLabel` | string |  |
| `quote.from.taxNumber` | string |  |
| `quote.from.howToPay` | string |  |
| `quote.from.logo` | string or null |  |
| `quote.corrects` | object |  |
| `quote.corrects.id` | string |  |
| `quote.corrects.number` | string |  |
| `quote.opening` | string | A sentence above the lines. |
| `quote.terms` | string |  |
| `quote.showHowToPay` | boolean | How to pay the person stands on it. |
| `quote.text` | string | The whole quote as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like that it came late. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Take back a change to invoices or quotes

`invoices.undo.v1`

Takes back one of the last changes, by the token its answer gave. Works for invoices and quotes. Refused once the invoice or quote was changed again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.undo.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `change` | string | Which change, from its answer. |
| `token` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |

## Note that an invoice left the app

`invoices.handed.v1`

For the app's own window: notes that a draft invoice or quote was printed or copied, so its number is not given again. Nothing else changes.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.handed.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |

## Change the details for invoices

`invoices.setup.save.v1`

Saves the person's own details for new invoices. Only what is given changes. Invoices that were sent keep what was on them.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.setup.save.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | What the paper is called, like Invoice or Tax invoice. At most 60 characters. |
| `name` | string | At most 120 characters. |
| `address` | string | At most 1000 characters. |
| `taxLabel` | string | What the tax number is called, like VAT number or GSTIN. At most 40 characters. |
| `taxNumber` | string | At most 60 characters. |
| `howToPay` | string | At most 1000 characters. |
| `dueDays` | integer | Days until a new invoice is due. 0 to 365. |
| `currency` | string | At most 3 characters. |
| `nextNumber` | string | The app counts on from it: 2026-001, INV-012. At most 40 characters. |
| `logo` | string or null | A PNG or JPEG as a data: address, up to 200 KB. null takes it away. |
| `nextQuoteNumber` | string | What the next quote gets, like Q-0001. Quotes count by themselves. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `setup` | object |  |
| `setup.details` | object | The person's own details. A sent invoice keeps the ones that were on it. |
| `setup.details.title` | string |  |
| `setup.details.name` | string |  |
| `setup.details.address` | string |  |
| `setup.details.taxLabel` | string |  |
| `setup.details.taxNumber` | string |  |
| `setup.details.howToPay` | string |  |
| `setup.details.logo` | string or null |  |
| `setup.dueDays` | integer | Days until a new invoice is due. |
| `setup.nextNumber` | string | What the next invoice gets. |
| `setup.currency` | object |  |
| `setup.currency.code` | string |  |
| `setup.currency.name` | string |  |
| `setup.currency.symbol` | string |  |
| `setup.currency.decimals` | integer |  |
| `setup.currency.decided` | boolean | false: only guessed so far. |
| `setup.taxes` | list of objects | What a new invoice starts with. |
| `setup.taxes[].name` | string |  |
| `setup.taxes[].rate` | number | In percent. |
| `setup.pricesIncludeTax` | boolean |  |
| `setup.clients` | list of objects |  |
| `setup.clients[].id` | string |  |
| `setup.clients[].name` | string |  |
| `setup.clients[].address` | string |  |
| `setup.clients[].taxNumber` | string |  |
| `setup.clients[].currency` | string |  |
| `setup.clients[].taxes` | list of objects |  |
| `setup.clients[].pricesIncludeTax` | boolean |  |
| `setup.invoices` | integer | How many there are. |
| `setup.quotes` | object | Quotes, which have numbers of their own. |
| `setup.quotes.count` | integer | How many there are. |
| `setup.quotes.nextNumber` | string | What the next quote gets. |
| `setup.quotes.holdDays` | integer | Days a new quote holds. |
| `setup.quotes.terms` | string | What a new quote starts with. |
| `setup.quotes.showHowToPay` | boolean |  |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Stop keeping a client

`invoices.client.forget.v1`

Takes a client out of the ones that are kept for next time. Their invoices stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("invoices.client.forget.v1", { client: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `client` (needed) | string | The client's id or name. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Delete a repeating invoice

`invoices.repeat.delete.v1`

Deletes a repeating invoice, with its dates and what it says. The invoices it made stay. To stop it and keep it in the list, use invoices.repeat.step.v1 with do end.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("invoices.repeat.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | From invoices.repeat.list.v1. |
| `client` | string | Or the client's name, when only one repeats for them. At most 120 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `detail` | string |  |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

## Delete a quote

`invoices.quote.delete.v1`

Deletes a quote. An invoice made from it stays. The answer holds a way back. When a client said no, mark it as declined with invoices.quote.status.v1 instead.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("invoices.quote.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The quote's id, when you have it from another answer. |
| `number` | string | Its number, like Q-0004, or a client's name that fits only one quote. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `detail` | string | What becomes of its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |
