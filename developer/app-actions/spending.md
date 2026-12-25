# Spending: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Write down what you spend in a few seconds, and see where the month's money goes. Its id is `dev.mini.spending`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [See a month's spending](#see-a-months-spending) | Returns a month's total, the total of each category, how it compares with the month before, what is left of the limit, and its entries, newest first. | Reads |
| [See what is left, with bills and shared costs](#see-what-is-left-with-bills-and-shared-costs) | Answers money questions that need more than one app: what is left this month or of a budget, whether something still fits in it, what was spent in all, what is still to pay, and who owes what. | Reads |
| [Search spending](#search-spending) | Finds entries in all months by their words, note, category or amount, newest first, with how many there are and what they add up to. | Reads |
| [See categories, limits and currency](#see-categories-limits-and-currency) | Returns the currency, the monthly limits, the categories (hidden ones too) and which months have entries. | Reads |
| [Export spending as CSV](#export-spending-as-csv) | Returns a month, or everything, as the text of a CSV file with date, description, category, amount, currency and note. | Reads |
| [Check a file of payments before importing](#check-a-file-of-payments-before-importing) | Says what importing a file from a bank or another money app would add (CSV, OFX, QFX or QIF), which rows are already here and which are left out and why. | Reads |
| [List kept copies](#list-kept-copies) | Use this when entries or categories are missing after Mini said that some could not be read. | Reads |
| [Get a kept copy as a file](#get-a-kept-copy-as-a-file) | Use this when a kept copy cannot be read and someone wants to save it themselves: a name for the file and the copy as it was kept. | Reads |
| [Name payments for a link](#name-payments-for-a-link) | For links between items of different apps: what the payments with these keys are called, or which payments a few words find. | Reads |
| [Add spending](#add-spending) | Writes down something the person spent. | Changes |
| [Change an entry](#change-an-entry) | Changes the fields given and leaves the others. | Changes |
| [Put entries in other categories](#put-entries-in-other-categories) | Moves several entries at once, each to the category given. | Changes |
| [Delete an entry](#delete-an-entry) | Deletes one entry. | Changes |
| [Bring back a deleted entry](#bring-back-a-deleted-entry) | Brings back an entry deleted in the last 7 days, as it was. | Changes |
| [Set a monthly limit](#set-a-monthly-limit) | Sets how much the person wants to spend in a month at most, for everything or for one category. | Changes |
| [Change the currency](#change-the-currency) | Changes the currency all amounts are in. | Changes |
| [Add or change a category](#add-or-change-a-category) | Without category, adds a new one called name. | Changes |
| [Import payments from a file](#import-payments-from-a-file) | Adds the entries of a file: one that Spending made, a bank's CSV, OFX, QFX or QIF file, or what YNAB, Mint, Monarch, Copilot, Quicken and other money apps export. | Changes |
| [Take back an import](#take-back-an-import) | Removes the entries one import added. | Changes |
| [Bring back a kept copy](#bring-back-a-kept-copy) | Use this when someone wants back what a kept copy holds. | Changes |
| [Delete a kept copy](#delete-a-kept-copy) | Use this only when someone asks to delete a kept copy. | Deletes |

## See a month's spending

`spending.month.v1`

Returns a month's total, the total of each category, how it compares with the month before, what is left of the limit, and its entries, newest first. Use this when the person asks how much they spent. With bills and shared costs counted too, use spending.overview.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.month.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `month` | string | Like 2026-12. Without it, this month. |
| `limit` | integer | Most entries to return (50 without it). 1 to 2500. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `month` | string |  |
| `currency` | object |  |
| `currency.code` | string |  |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.decimals` | integer |  |
| `total` | number |  |
| `count` | integer |  |
| `limit` | number or null |  |
| `comparison` | string or null |  |
| `limitNote` | string or null |  |
| `compared` | object or null | Both months up to the same day, or whole once the month is over. |
| `compared.now` | number |  |
| `compared.before` | number |  |
| `byCategory` | list of objects |  |
| `byCategory[].name` | string |  |
| `byCategory[].total` | number |  |
| `byCategory[].count` | integer |  |
| `byCategory[].limit` | number or null |  |
| `entries` | list of objects |  |
| `entries[].id` | string |  |
| `entries[].date` | string | The day, like 2026-12-03. |
| `entries[].amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entries[].currency` | string | ISO 4217 code. |
| `entries[].what` | string |  |
| `entries[].category` | string |  |
| `entries[].moneyBack` | boolean |  |
| `entries[].note` | string |  |
| `entries[].addedBy` | string | The app that wrote it for the person, like Bills. |
| `more` | integer | Entries left out by limit. |
| `text` | string | The total, how it compares and each category in words, to keep in a note. No single entries. Empty for a month without any. |

## See what is left, with bills and shared costs

`spending.overview.v1`

Answers money questions that need more than one app: what is left this month or of a budget, whether something still fits in it, what was spent in all, what is still to pay, and who owes what. Joins Spending, Bills and Shared costs, counts a payment that stands in two of them once, takes only the person's own part of a shared cost, and keeps each currency apart. The sums are worked out here: give them as they are with their parts from “text”, never add or convert yourself, and say what is in “notIncluded” and “maybeSame”. It only reads. It gives no advice about saving or investing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.overview.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `month` | string | Like 2026-12. Without it, this month. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `month` | string |  |
| `limit` | number or null | The monthly limit set in Spending. |
| `left` | number or null | limit - spent - billsToCome. Null without a limit. |
| `currency` | string | ISO 4217 code of every amount beside it. |
| `inSpending` | number | The month's entries in Spending. |
| `entries` | integer |  |
| `paidBills` | object | Paid, and not in Spending. |
| `paidBills.total` | number |  |
| `paidBills.items` | list of objects | The largest. |
| `paidBills.items[].what` | string |  |
| `paidBills.items[].amount` | number |  |
| `paidBills.items[].estimated` | boolean | An estimate, because the bill changes each time. |
| `paidBills.more` | integer | Left out of items. |
| `sharedParts` | object | The person's own part of shared costs, where it is not in Spending. |
| `sharedParts.total` | number |  |
| `sharedParts.items` | list of objects | The largest. |
| `sharedParts.items[].what` | string |  |
| `sharedParts.items[].amount` | number |  |
| `sharedParts.items[].estimated` | boolean | An estimate, because the bill changes each time. |
| `sharedParts.more` | integer | Left out of items. |
| `countedOnce` | object |  |
| `countedOnce.total` | number | Taken off the sum. |
| `countedOnce.items` | list of objects | What stood in two places. amount was taken off; 0 when it had not been added twice. |
| `countedOnce.items[].text` | string |  |
| `countedOnce.items[].amount` | number |  |
| `countedOnce.more` | integer |  |
| `spent` | number | inSpending + paidBills + sharedParts - countedOnce. |
| `billsToCome` | object |  |
| `billsToCome.total` | number |  |
| `billsToCome.items` | list of objects | The largest. |
| `billsToCome.items[].what` | string |  |
| `billsToCome.items[].amount` | number |  |
| `billsToCome.items[].estimated` | boolean | An estimate, because the bill changes each time. |
| `billsToCome.more` | integer | Left out of items. |
| `maybeSame` | list of objects | Two that may be the same payment. Counted as two: ask the person. |
| `maybeSame[].text` | string |  |
| `maybeSame[].amount` | number |  |
| `otherCurrencies` | list of objects | The same for amounts in other currencies. They are in none of the sums above. |
| `otherCurrencies[].currency` | string | ISO 4217 code of every amount beside it. |
| `otherCurrencies[].inSpending` | number | The month's entries in Spending. |
| `otherCurrencies[].entries` | integer |  |
| `otherCurrencies[].paidBills` | object | Paid, and not in Spending. |
| `otherCurrencies[].paidBills.total` | number |  |
| `otherCurrencies[].paidBills.items` | list of objects | The largest. |
| `otherCurrencies[].paidBills.more` | integer | Left out of items. |
| `otherCurrencies[].sharedParts` | object | The person's own part of shared costs, where it is not in Spending. |
| `otherCurrencies[].sharedParts.total` | number |  |
| `otherCurrencies[].sharedParts.items` | list of objects | The largest. |
| `otherCurrencies[].sharedParts.more` | integer | Left out of items. |
| `otherCurrencies[].countedOnce` | object |  |
| `otherCurrencies[].countedOnce.total` | number | Taken off the sum. |
| `otherCurrencies[].countedOnce.items` | list of objects | What stood in two places. amount was taken off; 0 when it had not been added twice. |
| `otherCurrencies[].countedOnce.more` | integer |  |
| `otherCurrencies[].spent` | number | inSpending + paidBills + sharedParts - countedOnce. |
| `otherCurrencies[].billsToCome` | object |  |
| `otherCurrencies[].billsToCome.total` | number |  |
| `otherCurrencies[].billsToCome.items` | list of objects | The largest. |
| `otherCurrencies[].billsToCome.more` | integer | Left out of items. |
| `otherCurrencies[].maybeSame` | list of objects | Two that may be the same payment. Counted as two: ask the person. |
| `otherCurrencies[].maybeSame[].text` | string |  |
| `otherCurrencies[].maybeSame[].amount` | number |  |
| `owed` | object |  |
| `owed.lines` | list of strings | Who pays whom, as it stands today. |
| `owed.balances` | list of objects |  |
| `owed.balances[].currency` | string |  |
| `owed.balances[].youOwe` | number |  |
| `owed.balances[].owedToYou` | number |  |
| `notIncluded` | list of strings | Apps and groups that could not be read, and why. |
| `text` | string | The whole answer in words: the sum, its parts, what was counted once and who owes what. |

## Search spending

`spending.search.v1`

Finds entries in all months by their words, note, category or amount, newest first, with how many there are and what they add up to. Use this to find an entry's id, or when the person asks what they spent on something.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.search.v1", { query: "invoice" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` (needed) | string | At most 200 characters. |
| `limit` | integer | Most entries to return (50 without it). 1 to 2500. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entries` | list of objects |  |
| `entries[].id` | string |  |
| `entries[].date` | string | The day, like 2026-12-03. |
| `entries[].amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entries[].currency` | string | ISO 4217 code. |
| `entries[].what` | string |  |
| `entries[].category` | string |  |
| `entries[].moneyBack` | boolean |  |
| `entries[].note` | string |  |
| `entries[].addedBy` | string | The app that wrote it for the person, like Bills. |
| `count` | integer |  |
| `total` | number |  |
| `currency` | string |  |
| `more` | integer |  |

## See categories, limits and currency

`spending.setup.v1`

Returns the currency, the monthly limits, the categories (hidden ones too) and which months have entries. Use this before setting a limit or a category.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.setup.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` | object |  |
| `currency.code` | string |  |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.decimals` | integer |  |
| `currency.decided` | boolean | False until a currency was kept. |
| `currency.keptDecimals` | integer |  |
| `limit` | number or null |  |
| `categories` | list of objects |  |
| `categories[].id` | string |  |
| `categories[].name` | string |  |
| `categories[].hidden` | boolean |  |
| `categories[].limit` | number or null |  |
| `months` | list of strings |  |
| `learned` | list of list of stringss | Words of recent entries and the id of the category chosen for them. |
| `lastImport` | object or null |  |
| `lastImport.id` | string |  |
| `lastImport.name` | string |  |
| `lastImport.count` | integer |  |
| `lastImport.at` | number |  |

## Export spending as CSV

`spending.export.v1`

Returns a month, or everything, as the text of a CSV file with date, description, category, amount, currency and note.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `month` | string | Like 2026-12. Without it, everything. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `csv` | string |  |
| `rows` | integer |  |

## Check a file of payments before importing

`spending.import.preview.v1`

Says what importing a file from a bank or another money app would add (CSV, OFX, QFX or QIF), which rows are already here and which are left out and why. Use this when the person has such a file, before spending.import.v1. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.import.preview.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The content of one file, as text: CSV, OFX, QFX or QIF. At most 3000000 characters. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |
| `spentHasMinus` | boolean | For a file with amounts with and without a minus: true when money spent has the minus. Left out, the more common kind is money spent. |
| `name` | string | The file's name, to show the person. At most 200 characters. |
| `theirCategories` | boolean | For a file from another money app: false leaves its categories behind, and entries get one of the person's own. Left out, missing ones are made. |
| `files` | list of objects | Several files at once, in place of text. Files whose days overlap are not added twice. At most 24. |
| `files[].text` | string | The content of one file, as text: CSV, OFX, QFX or QIF. At most 3000000 characters. |
| `files[].dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |
| `files[].spentHasMinus` | boolean | For a file with amounts with and without a minus: true when money spent has the minus. Left out, the more common kind is money spent. |
| `files[].name` | string | The file's name, to show the person. At most 200 characters. |
| `files[].theirCategories` | boolean | For a file from another money app: false leaves its categories behind, and entries get one of the person's own. Left out, missing ones are made. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `adds` | integer |  |
| `message` | string |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `leftReasons` | list of strings |  |
| `leftRows` | list of objects |  |
| `leftRows[].line` | integer |  |
| `leftRows[].reason` | string |  |
| `leftRows[].text` | string |  |
| `leftRows[].file` | string |  |
| `newCategories` | list of strings |  |
| `sample` | list of objects |  |
| `sample[].id` | string |  |
| `sample[].date` | string | The day, like 2026-12-03. |
| `sample[].amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `sample[].currency` | string | ISO 4217 code. |
| `sample[].what` | string |  |
| `sample[].category` | string |  |
| `sample[].moneyBack` | boolean |  |
| `sample[].note` | string |  |
| `sample[].addedBy` | string | The app that wrote it for the person, like Bills. |
| `dayFirst` | boolean |  |
| `dayExample` | object or null |  |
| `dayExample.text` | string |  |
| `dayExample.date` | string |  |
| `spentHasMinus` | boolean |  |
| `signsMixed` | boolean |  |
| `noRoom` | list of strings |  |
| `hasTheirCategories` | boolean |  |
| `files` | list of objects |  |
| `files[].name` | string |  |
| `files[].from` | string | The app it came from, like YNAB, when that is known. |
| `files[].rows` | integer |  |
| `files[].dayFirst` | boolean |  |
| `files[].dayExample` | object or null |  |
| `files[].dayExample.text` | string |  |
| `files[].dayExample.date` | string |  |
| `files[].spentHasMinus` | boolean |  |
| `files[].signsMixed` | boolean |  |

## List kept copies

`spending.copy.list.v1`

Use this when entries or categories are missing after Mini said that some could not be read. The copies Mini kept of them, newest first, with how much in each can come back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.copy.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `copies` | list of objects |  |
| `copies[].id` | string |  |
| `copies[].what` | string | Like: Entries in December 2026. |
| `copies[].at` | integer | When it was kept, in unix milliseconds. |
| `copies[].back` | integer | How many things in it can come back now. |
| `copies[].says` | string | The same in words, with what cannot be read. |

## Get a kept copy as a file

`spending.copy.file.v1`

Use this when a kept copy cannot be read and someone wants to save it themselves: a name for the file and the copy as it was kept.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.copy.file.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From spending.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `text` | string |  |

## Name payments for a link

`spending.linked.items.v1`

For links between items of different apps: what the payments with these keys are called, or which payments a few words find. Never an amount. Only Mini's own linking asks this. To find out more, use spending.search.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("spending.linked.items.v1", {});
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

## Add spending

`spending.add.v1`

Writes down something the person spent. Use this when they say what they paid. Give either text the way they would type it (“12.50 lunch”, “₹120 auto yesterday”), or amount with what, category and date. The answer says how it was understood.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | An amount, what it was for, and perhaps a day at the end: 12.50 lunch yesterday. With the word refund it is money back. At most 400 characters. |
| `amount` | number | How much, above 0, in the app's currency, like 12.5. At least 0. |
| `what` | string | What it was for, like lunch. At most 120 characters. |
| `category` | string | A category by its name, like Food. Without it, one is chosen from the words. |
| `date` | string | The day it was spent, like 2026-12-03. Without it, today. |
| `moneyBack` | boolean | True for money that came back, like a refund: it lowers the total. |
| `note` | string | At most 500 characters. |
| `currency` | string | ISO 4217 code of the amount, when the caller cannot be sure: refused when Spending keeps another currency. At most 3 characters. |
| `key` | string | Only for another app that writes entries by itself: its own name for this entry. The same key from the same app is written once; later calls give back the entry that is there. The category is then a suggestion: one the person chose for the same words comes first. At most 120 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entry.currency` | string | ISO 4217 code. |
| `entry.what` | string |  |
| `entry.category` | string |  |
| `entry.moneyBack` | boolean |  |
| `entry.note` | string |  |
| `entry.addedBy` | string | The app that wrote it for the person, like Bills. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Spending's own actions and its input. Mini's bar offers it on the person's press. |
| `already` | boolean | True when an entry with this key was here, so nothing was added. |

## Change an entry

`spending.update.v1`

Changes the fields given and leaves the others. Use this when the person corrects an amount, a day or a category. Find the id with spending.search.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `amount` | number | How much, above 0, in the app's currency, like 12.5. At least 0. |
| `what` | string | What it was for, like lunch. At most 120 characters. |
| `category` | string | A category by its name, like Food. |
| `date` | string | The day it was spent, like 2026-12-03. |
| `moneyBack` | boolean | True for money that came back, like a refund: it lowers the total. |
| `note` | string | At most 500 characters. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entry.currency` | string | ISO 4217 code. |
| `entry.what` | string |  |
| `entry.category` | string |  |
| `entry.moneyBack` | boolean |  |
| `entry.note` | string |  |
| `entry.addedBy` | string | The app that wrote it for the person, like Bills. |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of Spending's own actions and its input. Null when nothing changed. |

## Put entries in other categories

`spending.categories.set.v1`

Moves several entries at once, each to the category given. Use this when the person wants all entries of a shop in one category, after a bank statement for example. Find the ids with spending.search.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.categories.set.v1", { entries: [ { id: "<its id>", category: "…" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `entries` (needed) | list of objects | At most 500. |
| `entries[].id` | string |  |
| `entries[].category` | string | A category by its name, like Food. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `changed` | integer | How many went to another category. Those there already are not counted. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Spending's own actions and its input. Mini's bar offers it on the person's press. |

## Delete an entry

`spending.delete.v1`

Deletes one entry. spending.restore.v1 brings it back for 7 days. Find the id with spending.search.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entry.currency` | string | ISO 4217 code. |
| `entry.what` | string |  |
| `entry.category` | string |  |
| `entry.moneyBack` | boolean |  |
| `entry.note` | string |  |
| `entry.addedBy` | string | The app that wrote it for the person, like Bills. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Spending's own actions and its input. Mini's bar offers it on the person's press. |

## Bring back a deleted entry

`spending.restore.v1`

Brings back an entry deleted in the last 7 days, as it was.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.amount` | number | Above 0, in the currency beside it. moneyBack says which way it went. |
| `entry.currency` | string | ISO 4217 code. |
| `entry.what` | string |  |
| `entry.category` | string |  |
| `entry.moneyBack` | boolean |  |
| `entry.note` | string |  |
| `entry.addedBy` | string | The app that wrote it for the person, like Bills. |
| `message` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Set a monthly limit

`spending.limit.set.v1`

Sets how much the person wants to spend in a month at most, for everything or for one category. null takes the limit away. A limit only shows what is left; it never stops an entry.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.limit.set.v1", { limit: 1 });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `limit` (needed) | number or null | Above 0, in the app's currency, or null for no limit. |
| `category` | string | A category by its name. Without it, the limit is for everything. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
| `limit` | number or null |  |
| `category` | string |  |
| `message` | string |  |

## Change the currency

`spending.currency.set.v1`

Changes the currency all amounts are in. The numbers stay as they are: nothing is converted.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.currency.set.v1", { currency: "…" });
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
| `currency.code` | string |  |
| `currency.name` | string |  |
| `currency.symbol` | string |  |
| `currency.decimals` | integer |  |

## Add or change a category

`spending.category.save.v1`

Without category, adds a new one called name. With category (its present name), renames it to name, or hides or shows it. Entries keep a hidden category.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.category.save.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `category` | string | The present name of the category to change. |
| `name` | string | The new name. At most 40 characters. |
| `hidden` | boolean | True: not offered for new entries. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input. Null when nothing changed. |
| `category` | object |  |
| `category.id` | string |  |
| `category.name` | string |  |
| `category.hidden` | boolean |  |
| `category.limit` | number or null |  |

## Import payments from a file

`spending.import.v1`

Adds the entries of a file: one that Spending made, a bank's CSV, OFX, QFX or QIF file, or what YNAB, Mint, Monarch, Copilot, Quicken and other money apps export. Rows that are already here are not added again. Use this when the person wants to bring such a file in, after spending.import.preview.v1. For one payment, use spending.add.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.import.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The content of one file, as text: CSV, OFX, QFX or QIF. At most 3000000 characters. |
| `dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |
| `spentHasMinus` | boolean | For a file with amounts with and without a minus: true when money spent has the minus. Left out, the more common kind is money spent. |
| `name` | string | The file's name, to show the person. At most 200 characters. |
| `theirCategories` | boolean | For a file from another money app: false leaves its categories behind, and entries get one of the person's own. Left out, missing ones are made. |
| `files` | list of objects | Several files at once, in place of text. Files whose days overlap are not added twice. At most 24. |
| `files[].text` | string | The content of one file, as text: CSV, OFX, QFX or QIF. At most 3000000 characters. |
| `files[].dayFirst` | boolean | For dates like 03/12/2026 that fit both ways: true reads the day first. Left out, the file or the currency decides. |
| `files[].spentHasMinus` | boolean | For a file with amounts with and without a minus: true when money spent has the minus. Left out, the more common kind is money spent. |
| `files[].name` | string | The file's name, to show the person. At most 200 characters. |
| `files[].theirCategories` | boolean | For a file from another money app: false leaves its categories behind, and entries get one of the person's own. Left out, missing ones are made. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `months` | list of strings |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Spending's own actions and its input. Mini's bar offers it on the person's press. |

## Take back an import

`spending.import.undo.v1`

Removes the entries one import added. Entries the person changed since then stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from spending.import.v1 or spending.setup.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `message` | string |  |

## Bring back a kept copy

`spending.copy.restore.v1`

Use this when someone wants back what a kept copy holds. It adds what is not there yet and changes nothing else, and the copy stays. For something the person deleted, use spending.restore.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("spending.copy.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From spending.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | integer |  |
| `message` | string |  |

## Delete a kept copy

`spending.copy.delete.v1`

Use this only when someone asks to delete a kept copy. What Mini could not read in it is then gone for good; entries or categories in the app stay.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("spending.copy.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From spending.copy.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
