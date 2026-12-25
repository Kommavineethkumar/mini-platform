# Invoices: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Write an invoice in a minute, print it or save it as a PDF, and see who still has to pay. Its id is `dev.mini.invoices`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List invoices](#list-invoices) | Returns invoices, overdue first, then waiting, drafts and paid ones, and what is still to be paid for each currency. | Reads |
| [Read an invoice](#read-an-invoice) | Returns one invoice with its lines, sums and payments, and as plain text for an email. | Reads |
| [See the details for invoices](#see-the-details-for-invoices) | Returns the person's name, address and how to pay them, the next number, the usual tax and currency, and the clients that are kept. | Reads |
| [Read a logo](#read-a-logo) | Returns the picture behind the logo of an invoice, for drawing it. | Reads |
| [Add up a year of invoices](#add-up-a-year-of-invoices) | Returns what was invoiced or paid in a year, before tax, each tax and in all, for each currency by itself. | Reads |
| [Name invoices for a link](#name-invoices-for-a-link) | For links between items of different apps: what the invoices with these keys are called, or which invoices a few words find. | Reads |
| [Make a draft invoice](#make-a-draft-invoice) | Writes a new invoice as a draft, with the next number. | Changes |
| [Change an invoice](#change-an-invoice) | Changes a draft: only what stands in “set”. | Changes |
| [Mark an invoice as sent](#mark-an-invoice-as-sent) | Notes that the person sent an invoice themselves. | Changes |
| [Mark an invoice as paid](#mark-an-invoice-as-paid) | Writes down that a client paid an invoice, all of it or part. | Changes |
| [Remove a payment](#remove-a-payment) | Takes a payment off an invoice again. | Changes |
| [Copy an invoice](#copy-an-invoice) | Makes a new draft from an invoice, with its own number and today's date. | Changes |
| [Cancel an invoice](#cancel-an-invoice) | Calls off an invoice that was sent. | Changes |
| [Delete an invoice](#delete-an-invoice) | Deletes an invoice. | Changes |
| [Take back a change to invoices](#take-back-a-change-to-invoices) | Takes back one of the last changes, by the token its answer gave. | Changes |
| [Note that an invoice left the app](#note-that-an-invoice-left-the-app) | For the app's own window: notes that a draft was printed or copied, so its number is not given again. | Changes |
| [Change the details for invoices](#change-the-details-for-invoices) | Saves the person's own details for new invoices. | Changes |
| [Stop keeping a client](#stop-keeping-a-client) | Takes a client out of the ones that are kept for next time. | Changes |

## List invoices

`invoices.list.v1`

Returns invoices, overdue first, then waiting, drafts and paid ones, and what is still to be paid for each currency. Use this when the person asks who has not paid, what is overdue, or for an invoice's number.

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
| `corrects` | object |  |
| `corrects.id` | string |  |
| `corrects.number` | string |  |
| `text` | string | The whole invoice as plain text, for an email. |

## See the details for invoices

`invoices.setup.v1`

Returns the person's name, address and how to pay them, the next number, the usual tax and currency, and the clients that are kept.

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

Writes a new invoice as a draft, with the next number. Use this when the person wants to bill someone. It sends nothing: they check it, print it or save it as a PDF, and mark it as sent themselves. The totals are worked out here: tell them as they are.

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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
| `invoice.text` | string | The whole invoice as plain text, for an email. |
| `message` | string |  |
| `detail` | string | One more sentence, like what happens to its number. |
| `undo` | object | How to take this change back: Mini offers it on the person's press. |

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
| `invoice.corrects` | object |  |
| `invoice.corrects.id` | string |  |
| `invoice.corrects.number` | string |  |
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

## Take back a change to invoices

`invoices.undo.v1`

Takes back one of the last changes, by the token its answer gave. Refused once the invoice was changed again.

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

For the app's own window: notes that a draft was printed or copied, so its number is not given again. Nothing else changes.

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
