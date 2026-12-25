# Shared costs: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Write down who paid what in a group, and see who owes whom with the fewest payments. Keep a group to yourself, or share it with your workspace. Its id is `dev.mini.sharedcosts`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List groups](#list-groups) | The groups that share costs, each with its people, whether anything is left to settle, and the person's own balance. | Reads |
| [See who owes whom](#see-who-owes-whom) | Each person's balance in a group, and the fewest payments that make everyone even. | Reads |
| [See who owes whom in every group](#see-who-owes-whom-in-every-group) | The fewest payments that make everyone even, for every group in use at once. | Reads |
| [See my own part between two days](#see-my-own-part-between-two-days) | What the person themselves paid for all their groups between two days, what their own part of it came to, and what they gave or got to settle up, with a sum for each currency. | Reads |
| [List a group's costs](#list-a-groups-costs) | A group's costs and payments, newest first, with who paid and each person's part, and its balances. | Reads |
| [Explain a balance](#explain-a-balance) | How one person's balance came about: every cost and payment that changed it, oldest first. | Reads |
| [Write a summary to share](#write-a-summary-to-share) | Plain text that says who pays whom, for the person to paste into a chat. | Reads |
| [Export a group](#export-a-group) | A group's costs and payments as the text of a CSV file, with a column for each person. | Reads |
| [See what is coming up](#see-what-is-coming-up) | The costs that come every month and when each comes next, and the day a group agreed to settle up by while somebody still owes something. | Reads |
| [Check a file of shared costs before importing](#check-a-file-of-shared-costs-before-importing) | Says what importing the CSV export of a Splitwise group, or a file Shared costs saved, would add, what is already here and what is left out and why. | Reads |
| [See the last import](#see-the-last-import) | The last file that was imported and can still be taken back, or null. | Reads |
| [Name groups and costs for a link](#name-groups-and-costs-for-a-link) | For links between items of different apps: what the groups and costs with these keys are called, or which ones a few words find. | Reads |
| [Add a cost](#add-a-cost) | Writes down something that was paid for a group. | Changes |
| [Change a cost](#change-a-cost) | Changes the given fields of a cost; the rest stays. | Changes |
| [Add the next of a monthly cost](#add-the-next-of-a-monthly-cost) | For a cost that comes every month: adds the next one, a month later, paid and split like the last. | Changes |
| [Ask about a cost](#ask-about-a-cost) | In a shared group: asks whoever wrote a cost down or paid it to check it, or takes that question back. | Changes |
| [Answer a question about a cost](#answer-a-question-about-a-cost) | In a shared group: the person says that a cost a teammate asked about is right as it is, or opens the question again. | Changes |
| [Record a payment](#record-a-payment) | Writes down that one person gave another money to settle. | Changes |
| [Change a payment](#change-a-payment) | Changes the given fields of a payment that was written down. | Changes |
| [Confirm a payment](#confirm-a-payment) | In a shared group: the person says that a payment to them came, or takes that back. | Changes |
| [Delete a cost or payment](#delete-a-cost-or-payment) | Deletes one cost or payment. | Changes |
| [Bring back a cost or payment](#bring-back-a-cost-or-payment) | Brings back a cost or payment deleted in the last 7 days. | Changes |
| [Make a group](#make-a-group) | Makes a group of people who share costs, like a trip or a flat. | Changes |
| [Change a group](#change-a-group) | Renames a group, archives it or takes it out of the archive, sets the day everyone settles up by or a budget for all costs together, or changes its currency while it has no costs. | Changes |
| [Bring back a group](#bring-back-a-group) | Brings back a group deleted in the last 7 days. | Changes |
| [Add or rename a person](#add-or-rename-a-person) | Adds a person to a group, or renames one when person is given. | Changes |
| [Remove a person](#remove-a-person) | Removes a person who is in no cost or payment of the group. | Changes |
| [Set my name for summaries](#set-my-name-for-summaries) | The name the person goes by in texts they share, in place of “Me”. | Changes |
| [Put my share into Spending](#put-my-share-into-spending) | Writes the person's own share of a cost into the Spending app, once, or takes it out again. | Changes |
| [Import shared costs](#import-shared-costs) | Adds the costs and payments of a Splitwise group's CSV export, or of a file Shared costs saved, to a group or to a new one. | Changes |
| [Take back an import](#take-back-an-import) | Removes the entries one import added, and the group it made. | Changes |
| [Add a cost to a shared group](#add-a-cost-to-a-shared-group) | Writes down something that was paid, in a group that a workspace or project shares. | Sends |
| [Change a cost in a shared group](#change-a-cost-in-a-shared-group) | Changes the given fields of a cost in a group that a workspace or project shares; the rest stays. | Sends |
| [Record a payment in a shared group](#record-a-payment-in-a-shared-group) | Writes down that one person gave another money, in a group that a workspace or project shares. | Sends |
| [Delete a group](#delete-a-group) | Deletes a group with all its costs. | Deletes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Add a shared cost).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## List groups

`sharedcosts.groups.list.v1`

The groups that share costs, each with its people, whether anything is left to settle, and the person's own balance. Use this first when it is not clear which group is meant.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.groups.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `archived` | boolean | Also the archived ones. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `groups` | list of objects |  |
| `groups[].id` | string |  |
| `groups[].name` | string |  |
| `groups[].currency` | string | ISO 4217 code. |
| `groups[].people` | list of strings |  |
| `groups[].archived` | boolean |  |
| `groups[].state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `groups[].payments` | integer | Payments left to settle. |
| `groups[].costs` | integer |  |
| `groups[].total` | number | All costs together. |
| `groups[].myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `groups[].mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `groups[].intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `groups[].trip` | string | The id of the trip in the Trips app that these costs are for. |
| `groups[].settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `groups[].budget` | object | What the group wants to spend in all. Only there when they set one. |
| `groups[].budget.amount` | number |  |
| `groups[].budget.left` | number | Below 0 when they are over it. |
| `groups[].budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `groups[].shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `groups[].shared.with` | string |  |
| `groups[].shared.by` | string |  |
| `groups[].shared.mine` | boolean | The person shared it themselves. |
| `groups[].shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `groups[].toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `groups[].toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `archived` | integer | How many are archived. |
| `currency` | string | What a new group starts with. |
| `myName` | string or null | The name the person goes by in texts for others. |

## See who owes whom

`sharedcosts.balances.v1`

Each person's balance in a group, and the fewest payments that make everyone even. Use this when the person asks who owes whom, or what they owe.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.balances.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |
| `currency` | string |  |
| `archived` | boolean |  |
| `state` | string |  |
| `total` | number | All costs together. |
| `costs` | integer |  |
| `people` | list of objects |  |
| `people[].id` | string |  |
| `people[].name` | string |  |
| `people[].me` | boolean | The person using Mini here. |
| `people[].balance` | number | Above 0 gets money back, below 0 owes. |
| `people[].state` | string | The same in words. |
| `people[].entries` | integer | Costs and payments they are in. |
| `people[].linked` | boolean | In a shared group: a teammate said that this is them. |
| `payments` | list of objects | The fewest payments that make everyone even. |
| `payments[].from` | string |  |
| `payments[].to` | string |  |
| `payments[].amount` | number |  |
| `payments[].text` | string |  |
| `intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `trip` | string | The id of the trip in the Trips app that these costs are for. |
| `settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `budget` | object | What the group wants to spend in all. Only there when they set one. |
| `budget.amount` | number |  |
| `budget.left` | number | Below 0 when they are over it. |
| `budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `shared.with` | string |  |
| `shared.by` | string |  |
| `shared.mine` | boolean | The person shared it themselves. |
| `shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |

## See who owes whom in every group

`sharedcosts.owed.v1`

The fewest payments that make everyone even, for every group in use at once. Groups where everyone is even are left out. Use this when the person asks who owes whom and names no group.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.owed.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `groups` | list of objects |  |
| `groups[].id` | string |  |
| `groups[].name` | string |  |
| `groups[].payments` | list of objects |  |
| `groups[].payments[].from` | string |  |
| `groups[].payments[].to` | string |  |
| `groups[].payments[].amount` | number |  |
| `groups[].payments[].text` | string |  |
| `count` | integer | Payments left to settle, in all groups. |
| `text` | string | The same as a list to keep in a note. Empty when everyone is even. |

## See my own part between two days

`sharedcosts.mine.v1`

What the person themselves paid for all their groups between two days, what their own part of it came to, and what they gave or got to settle up, with a sum for each currency. Nothing is converted. Use this when they ask what shared costs cost them. For what is left of the month's money, use spending.overview.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.mine.v1", { from: "…", to: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` (needed) | string | First day, like 2026-12-01. |
| `to` (needed) | string | Last day, included. At most 400 days in all. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `lines` | list of objects |  |
| `lines[].id` | string |  |
| `lines[].group` | string |  |
| `lines[].currency` | string | ISO 4217 code. |
| `lines[].kind` | string | cost or payment. |
| `lines[].date` | string |  |
| `lines[].what` | string |  |
| `lines[].paid` | number | What the person paid. |
| `lines[].part` | number | Their own part of a cost. For a payment: what they got. |
| `lines[].person` | string | For a payment: the other one. |
| `sums` | list of objects | The costs together. Payments between people only settle them, so they are not in here. |
| `sums[].currency` | string |  |
| `sums[].paid` | number |  |
| `sums[].part` | number |  |
| `leftOut` | list of objects | Groups nothing can be said about. |
| `leftOut[].group` | string |  |
| `leftOut[].why` | string |  |

## List a group's costs

`sharedcosts.costs.list.v1`

A group's costs and payments, newest first, with who paid and each person's part, and its balances. Use this to find an entry before changing it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.costs.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |
| `limit` | integer | Most entries to return (50 without it). 1 to 5000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string |  |
| `currency` | string |  |
| `archived` | boolean |  |
| `state` | string |  |
| `total` | number | All costs together. |
| `costs` | integer |  |
| `people` | list of objects |  |
| `people[].id` | string |  |
| `people[].name` | string |  |
| `people[].me` | boolean | The person using Mini here. |
| `people[].balance` | number | Above 0 gets money back, below 0 owes. |
| `people[].state` | string | The same in words. |
| `people[].entries` | integer | Costs and payments they are in. |
| `people[].linked` | boolean | In a shared group: a teammate said that this is them. |
| `payments` | list of objects | The fewest payments that make everyone even. |
| `payments[].from` | string |  |
| `payments[].to` | string |  |
| `payments[].amount` | number |  |
| `payments[].text` | string |  |
| `entries` | list of objects |  |
| `entries[].id` | string |  |
| `entries[].kind` | string | cost or payment. |
| `entries[].date` | string | The day, like 2026-12-03. |
| `entries[].what` | string |  |
| `entries[].about` | string | Who paid and for whom, in words. |
| `entries[].amount` | number | As it was paid, in the currency beside it. |
| `entries[].currency` | string |  |
| `entries[].value` | number | In the group's currency. |
| `entries[].paid` | list of objects |  |
| `entries[].paid[].person` | string |  |
| `entries[].paid[].amount` | number |  |
| `entries[].split` | string | equally, parts, amounts or percent. |
| `entries[].shares` | list of objects |  |
| `entries[].shares[].person` | string |  |
| `entries[].shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entries[].shares[].part` | number | The person's part in the group's currency. |
| `entries[].items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entries[].items[].what` | string |  |
| `entries[].items[].amount` | number | What it cost, in the cost's currency. |
| `entries[].items[].for` | list of strings | Who had it, by name. |
| `entries[].rate` | string |  |
| `entries[].rateOtherWay` | boolean |  |
| `entries[].from` | string | Who paid, for a payment. |
| `entries[].to` | string | Who got it, for a payment. |
| `entries[].note` | string |  |
| `entries[].inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entries[].addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entries[].confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entries[].question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entries[].question.by` | string | Who asked. |
| `entries[].question.text` | string | What they said, in their own words. |
| `entries[].question.mine` | boolean | The person asked it themselves. |
| `entries[].question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entries[].question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entries[].question.keptByMe` | boolean |  |
| `entries[].monthly` | boolean | The cost comes every month. |
| `entries[].next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `more` | integer | Entries left out by limit. |
| `lastPayer` | string or null |  |
| `intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `trip` | string | The id of the trip in the Trips app that these costs are for. |
| `settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `budget` | object | What the group wants to spend in all. Only there when they set one. |
| `budget.amount` | number |  |
| `budget.left` | number | Below 0 when they are over it. |
| `budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `shared.with` | string |  |
| `shared.by` | string |  |
| `shared.mine` | boolean | The person shared it themselves. |
| `shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |

## Explain a balance

`sharedcosts.explain.v1`

How one person's balance came about: every cost and payment that changed it, oldest first. The changes add up to the balance. Use this when someone doubts a balance.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.explain.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |
| `person` | string | Whose balance, by name. Without it, Me. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | string |  |
| `group` | string |  |
| `currency` | string |  |
| `balance` | number |  |
| `state` | string |  |
| `lines` | list of objects |  |
| `lines[].id` | string |  |
| `lines[].kind` | string |  |
| `lines[].date` | string |  |
| `lines[].what` | string |  |
| `lines[].paid` | number | What they paid. |
| `lines[].part` | number | Their part of it. |
| `lines[].change` | number | paid less part. |

## Write a summary to share

`sharedcosts.summary.v1`

Plain text that says who pays whom, for the person to paste into a chat. Nothing is sent.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.summary.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |
| `costs` | boolean | Also list every cost. |
| `myName` | string | The name the person goes by in the text. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string |  |

## Export a group

`sharedcosts.export.v1`

A group's costs and payments as the text of a CSV file, with a column for each person.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | A file name. |
| `csv` | string |  |
| `rows` | integer |  |

## See what is coming up

`sharedcosts.coming.v1`

The costs that come every month and when each comes next, and the day a group agreed to settle up by while somebody still owes something. In a group shared with a team, only what the person has a part in. A date that is over is one that still waits: the cost was not added yet, or nobody settled up. Use this when the person asks what is coming up or which cost they still have to add. It writes nothing down.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.coming.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `to` | string | The last day, YYYY-MM-DD. 31 days from today when left out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `coming` | list of objects | The earliest first. |
| `coming[].kind` | "monthly", "settle" |  |
| `coming[].id` | string |  |
| `coming[].name` | string | What the cost is for. |
| `coming[].group` | string | The group's id. |
| `coming[].groupName` | string |  |
| `coming[].date` | string | YYYY-MM-DD. |

## Check a file of shared costs before importing

`sharedcosts.import.preview.v1`

Says what importing the CSV export of a Splitwise group, or a file Shared costs saved, would add, what is already here and what is left out and why. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `name` | string | The file's name. A new group is named after it. At most 200 characters. |
| `me` | integer | Which of the people in the file keeps this group, by place: the first is 0. Left out, it is known from the file or from the person's own name. At least 0. |
| `target` | string | The group it goes to, by its id, or “new”. Left out: the group that has everyone in the file, else a new one. At most 80 characters. |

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
| `people` | list of strings | The people in the file. |
| `me` | integer | Which of them is the person, -1 when that is not clear. |
| `targets` | list of objects | The groups it can go to. |
| `targets[].value` | string |  |
| `targets[].label` | string |  |
| `target` | string |  |

## See the last import

`sharedcosts.import.last.v1`

The last file that was imported and can still be taken back, or null.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.group` | string |  |
| `last.count` | integer |  |
| `last.at` | integer |  |

## Name groups and costs for a link

`sharedcosts.linked.items.v1`

For links between items of different apps: what the groups and costs with these keys are called, or which ones a few words find. Never an amount, or who owes what. Only Mini's own linking asks this. To find out more, use sharedcosts.costs.list.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sharedcosts.linked.items.v1", {});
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

## Add a cost

`sharedcosts.cost.add.v1`

Writes down something that was paid for a group. Use this when the person says who paid what. Split equally between everyone unless told otherwise. It moves no money and tells nobody. For a group shared with a workspace use sharedcosts.team.cost.add.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.cost.add.v1", { what: "…", amount: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |
| `what` (needed) | string | What it was for, like dinner. At most 200 characters. |
| `amount` (needed) | string or number | How much, above 0, like 12.5. In the group's currency unless currency says another. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `paidBy` | string | Who paid it all, by name. “Me” is the person using Mini here. Without it, Me. |
| `paid` | list of objects | Instead of paidBy, when several people paid. The amounts add up to the cost. |
| `paid[].person` | string |  |
| `paid[].amount` | string or number | What this person paid. |
| `for` | list of strings | The people it is split between equally, by name. Without it, everyone in the group. |
| `split` | "equally", "parts", "amounts", "percent" | How it is split. equally is the usual one; for the others give shares. |
| `shares` | list of objects | Each person's share, when split is parts, amounts or percent. |
| `shares[].person` | string |  |
| `shares[].value` | string or number | Their number of parts (2 for a couple), exact amount, or percent. |
| `items` | list of objects | A bill by who had what: each item with what it cost and who had it. What amount comes to beyond the items, like tax or a tip, is shared by how much each had. Give it alone, without for, split or shares. |
| `items[].what` | string |  |
| `items[].amount` | string or number |  |
| `items[].for` | list of strings | Who had it, by name. Without it, everyone in the group. |
| `currency` | string | For a cost paid in another currency than the group's: its code, like EUR. Give rate as well; it is never looked up. |
| `rate` | string or number | How much one unit of that currency is in the group's currency, like 90.5. |
| `rateOtherWay` | boolean | True when rate says how much of that currency one unit of the group's currency buys. |
| `note` | string | At most 500 characters. |
| `monthly` | boolean | It comes every month, like rent. Nothing is added by itself: the next one is added from it when the person says so. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Change a cost

`sharedcosts.cost.update.v1`

Changes the given fields of a cost; the rest stays. Who paid is replaced as a whole, and so is whom it was for.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.cost.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The entry's id, from sharedcosts.costs.list.v1. |
| `what` | string | What it was for, like dinner. At most 200 characters. |
| `amount` | string or number | How much, above 0, like 12.5. In the group's currency unless currency says another. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `paidBy` | string | Who paid it all, by name. “Me” is the person using Mini here. Without it, Me. |
| `paid` | list of objects | Instead of paidBy, when several people paid. The amounts add up to the cost. |
| `paid[].person` | string |  |
| `paid[].amount` | string or number | What this person paid. |
| `for` | list of strings | The people it is split between equally, by name. Without it, everyone in the group. |
| `split` | "equally", "parts", "amounts", "percent" | How it is split. equally is the usual one; for the others give shares. |
| `shares` | list of objects | Each person's share, when split is parts, amounts or percent. |
| `shares[].person` | string |  |
| `shares[].value` | string or number | Their number of parts (2 for a couple), exact amount, or percent. |
| `items` | list of objects | A bill by who had what: each item with what it cost and who had it. What amount comes to beyond the items, like tax or a tip, is shared by how much each had. Give it alone, without for, split or shares. |
| `items[].what` | string |  |
| `items[].amount` | string or number |  |
| `items[].for` | list of strings | Who had it, by name. Without it, everyone in the group. |
| `currency` | string | For a cost paid in another currency than the group's: its code, like EUR. Give rate as well; it is never looked up. |
| `rate` | string or number | How much one unit of that currency is in the group's currency, like 90.5. |
| `rateOtherWay` | boolean | True when rate says how much of that currency one unit of the group's currency buys. |
| `note` | string | At most 500 characters. |
| `monthly` | boolean or integer | It comes every month, like rent. Nothing is added by itself: the next one is added from it when the person says so. False says that it no longer does. A number is the day of the month it comes on. 1 to 31. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Add the next of a monthly cost

`sharedcosts.cost.again.v1`

For a cost that comes every month: adds the next one, a month later, paid and split like the last. Use this when the person says that it came again. If the amount is different this time, change the new one with sharedcosts.cost.update.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.cost.again.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id of the last one so far, from sharedcosts.costs.list.v1: the one that has “next”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Ask about a cost

`sharedcosts.cost.question.v1`

In a shared group: asks whoever wrote a cost down or paid it to check it, or takes that question back. Everyone in the group sees it. Only in the open app. It changes no balance.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.cost.question.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The cost's id, from sharedcosts.costs.list.v1. |
| `text` | string | What does not look right, in a few words. Up to 200 characters. It can be left out. |
| `open` | boolean | False takes the person's own question back. Without it, true. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Answer a question about a cost

`sharedcosts.cost.answer.v1`

In a shared group: the person says that a cost a teammate asked about is right as it is, or opens the question again. Only for a cost they wrote down or paid, and only in the open app. A wrong cost is changed with sharedcosts.cost.update.v1, which answers the question too.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.cost.answer.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The cost's id, from sharedcosts.costs.list.v1. |
| `right` | boolean | False opens the question again. Without it, true. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Record a payment

`sharedcosts.payment.add.v1`

Writes down that one person gave another money to settle. Use this when the person says someone paid someone back. It moves no money. For a group shared with a workspace use sharedcosts.team.payment.add.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.payment.add.v1", { to: "…", amount: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The group's name or id. Without it: the only group in use. |
| `from` | string | Who paid, by name. “Me” is the person using Mini here. Without it, Me. |
| `to` (needed) | string | Who got the money, by name. |
| `amount` (needed) | string or number | How much, in the group's currency. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `note` | string | At most 500 characters. |
| `owed` | boolean | True writes it down only when exactly this is owed now, as sharedcosts.balances.v1 gives it. So nothing is written down twice. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Change a payment

`sharedcosts.payment.update.v1`

Changes the given fields of a payment that was written down.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.payment.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The entry's id, from sharedcosts.costs.list.v1. |
| `from` | string | Who paid, by name. “Me” is the person using Mini here. Without it, Me. |
| `to` | string | Who got the money, by name. |
| `amount` | string or number | How much, in the group's currency. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `note` | string | At most 500 characters. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Confirm a payment

`sharedcosts.payment.confirm.v1`

In a shared group: the person says that a payment to them came, or takes that back. Only for payments to them, and only in the open app. It changes no balance.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.payment.confirm.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The payment's id, from sharedcosts.costs.list.v1. |
| `came` | boolean | False takes the confirmation back. Without it, true. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Delete a cost or payment

`sharedcosts.entry.delete.v1`

Deletes one cost or payment. It can be brought back for 7 days.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.entry.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The entry's id, from sharedcosts.costs.list.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Bring back a cost or payment

`sharedcosts.entry.restore.v1`

Brings back a cost or payment deleted in the last 7 days.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.entry.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id it had. |
| `share` | boolean | False when the person's share was not in Spending when it was deleted, so it does not go there now. Undo gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entry` | object |  |
| `entry.id` | string |  |
| `entry.kind` | string | cost or payment. |
| `entry.date` | string | The day, like 2026-12-03. |
| `entry.what` | string |  |
| `entry.about` | string | Who paid and for whom, in words. |
| `entry.amount` | number | As it was paid, in the currency beside it. |
| `entry.currency` | string |  |
| `entry.value` | number | In the group's currency. |
| `entry.paid` | list of objects |  |
| `entry.paid[].person` | string |  |
| `entry.paid[].amount` | number |  |
| `entry.split` | string | equally, parts, amounts or percent. |
| `entry.shares` | list of objects |  |
| `entry.shares[].person` | string |  |
| `entry.shares[].value` | number | What was given: parts, an exact amount or percent. |
| `entry.shares[].part` | number | The person's part in the group's currency. |
| `entry.items` | list of objects | The items of a bill that is split by who had what; split is amounts then. |
| `entry.items[].what` | string |  |
| `entry.items[].amount` | number | What it cost, in the cost's currency. |
| `entry.items[].for` | list of strings | Who had it, by name. |
| `entry.rate` | string |  |
| `entry.rateOtherWay` | boolean |  |
| `entry.from` | string | Who paid, for a payment. |
| `entry.to` | string | Who got it, for a payment. |
| `entry.note` | string |  |
| `entry.inSpending` | boolean | True when the person's share was written into the Spending app. |
| `entry.addedBy` | string | The teammate who wrote it down, when that was not the person. |
| `entry.confirmed` | boolean | Only in a shared group: whether the teammate who got the payment said that it came. The balances count it either way. |
| `entry.question` | object | Only in a shared group, on a cost: a teammate asked to check it. The balances count the cost either way. |
| `entry.question.by` | string | Who asked. |
| `entry.question.text` | string | What they said, in their own words. |
| `entry.question.mine` | boolean | The person asked it themselves. |
| `entry.question.toMe` | boolean | It is open, and the person is the one to answer: they wrote the cost down or paid it. |
| `entry.question.kept` | string | Who said that the cost is right as it is. Without it, the question is open. |
| `entry.question.keptByMe` | boolean |  |
| `entry.monthly` | boolean | The cost comes every month. |
| `entry.next` | string | For the last one so far of a cost that comes every month: the day the next one comes. From that day on sharedcosts.cost.again.v1 adds it. |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Make a group

`sharedcosts.group.add.v1`

Makes a group of people who share costs, like a trip or a flat. The person is always in it as “Me”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.group.add.v1", { name: "Trip", people: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | Like Weekend in Goa. At most 60 characters. |
| `people` (needed) | list of strings | The others, by name. Never the person's own name: they are in it already. |
| `currency` | string | ISO 4217 code, like INR. Without it, the one used last. |
| `trip` | string | The id of a trip in the Trips app, when the group is for its costs. At most 64 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Change a group

`sharedcosts.group.update.v1`

Renames a group, archives it or takes it out of the archive, sets the day everyone settles up by or a budget for all costs together, or changes its currency while it has no costs.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.group.update.v1", { group: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` (needed) | string | The group's name or id. |
| `name` | string | At most 60 characters. |
| `currency` | string |  |
| `archived` | boolean |  |
| `intoSpending` | boolean | True: write the person's own share of each cost into the Spending app, for costs from today on. False stops it. |
| `spendFrom` | string | For an undo, with intoSpending true: the day, YYYY-MM-DD, that it had started on. |
| `trip` | string | The id of the trip in the Trips app that these costs are for. Empty takes the link away. At most 64 characters. |
| `settleBy` | string | A day, YYYY-MM-DD, that everyone settles up by. Whoever still owes then sees it in their Schedule. Empty takes it away. |
| `budget` | string or number | What the group wants to spend in all, in its currency. 0 takes it away. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Bring back a group

`sharedcosts.group.restore.v1`

Brings back a group deleted in the last 7 days.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.group.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id it had. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Add or rename a person

`sharedcosts.person.save.v1`

Adds a person to a group, or renames one when person is given. Someone new joins new costs only.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.person.save.v1", { group: "…", name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` (needed) | string | The group's name or id. |
| `person` | string | Who to rename, by name. Leave it out to add someone. |
| `name` (needed) | string | The name. At most 40 characters. |
| `again` | string | Only from the undo of a removal: who came back. |
| `other` | boolean | True only when the person said that this is someone else who has their own name. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Remove a person

`sharedcosts.person.remove.v1`

Removes a person who is in no cost or payment of the group.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.person.remove.v1", { group: "…", person: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` (needed) | string | The group's name or id. |
| `person` (needed) | string | By name. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |

## Set my name for summaries

`sharedcosts.myname.set.v1`

The name the person goes by in texts they share, in place of “Me”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.myname.set.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |

## Put my share into Spending

`sharedcosts.spending.set.v1`

Writes the person's own share of a cost into the Spending app, once, or takes it out again. Use this when they want their part counted as spending. One they changed there stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.spending.set.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The cost's id, from sharedcosts.costs.list.v1. |
| `there` | boolean | False takes it out of Spending. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |

## Import shared costs

`sharedcosts.import.v1`

Adds the costs and payments of a Splitwise group's CSV export, or of a file Shared costs saved, to a group or to a new one. Entries that are already here are not added again. Check it first with sharedcosts.import.preview.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the CSV file. At most 1000000 characters. |
| `name` | string | The file's name. A new group is named after it. At most 200 characters. |
| `me` | integer | Which of the people in the file keeps this group, by place: the first is 0. Left out, it is known from the file or from the person's own name. At least 0. |
| `target` | string | The group it goes to, by its id, or “new”. Left out: the group that has everyone in the file, else a new one. At most 80 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `alreadyHere` | integer |  |
| `leftOut` | integer |  |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Shared costs's own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back an import

`sharedcosts.import.undo.v1`

Removes the entries one import added, and the group it made. Entries the person changed since then stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sharedcosts.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from sharedcosts.import.v1 or sharedcosts.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `deletedGroup` | string | The id of a group that went away with it. |
| `message` | string |  |

## Add a cost to a shared group

`sharedcosts.team.cost.add.v1`

Writes down something that was paid, in a group that a workspace or project shares. Use this when the person says who paid what and the group has “shared” in sharedcosts.groups.list.v1. Everyone in it sees the cost at once. It moves no money. For the person's own group use sharedcosts.cost.add.v1.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("sharedcosts.team.cost.add.v1", { what: "…", amount: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The shared group's name or id. Without it: the only group in use. |
| `what` (needed) | string | What it was for, like dinner. At most 200 characters. |
| `amount` (needed) | string or number | How much, above 0, like 12.5. In the group's currency unless currency says another. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `paidBy` | string | Who paid it all, by name. “Me” is the person using Mini here. Without it, Me. |
| `paid` | list of objects | Instead of paidBy, when several people paid. The amounts add up to the cost. |
| `paid[].person` | string |  |
| `paid[].amount` | string or number | What this person paid. |
| `for` | list of strings | The people it is split between equally, by name. Without it, everyone in the group. |
| `split` | "equally", "parts", "amounts", "percent" | How it is split. equally is the usual one; for the others give shares. |
| `shares` | list of objects | Each person's share, when split is parts, amounts or percent. |
| `shares[].person` | string |  |
| `shares[].value` | string or number | Their number of parts (2 for a couple), exact amount, or percent. |
| `items` | list of objects | A bill by who had what: each item with what it cost and who had it. What amount comes to beyond the items, like tax or a tip, is shared by how much each had. Give it alone, without for, split or shares. |
| `items[].what` | string |  |
| `items[].amount` | string or number |  |
| `items[].for` | list of strings | Who had it, by name. Without it, everyone in the group. |
| `currency` | string | For a cost paid in another currency than the group's: its code, like EUR. Give rate as well; it is never looked up. |
| `rate` | string or number | How much one unit of that currency is in the group's currency, like 90.5. |
| `rateOtherWay` | boolean | True when rate says how much of that currency one unit of the group's currency buys. |
| `note` | string | At most 500 characters. |
| `monthly` | boolean | It comes every month, like rent. Nothing is added by itself: the next one is added from it when the person says so. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string | What was written down, in a sentence or two. |
| `place` | string | The workspace or project that shares the group. |
| `entry` | object | The cost or payment as sharedcosts.costs.list.v1 gives it. |
| `entry.id` | string |  |
| `entry.what` | string |  |
| `group` | object | The group as sharedcosts.groups.list.v1 gives it. |
| `group.id` | string |  |
| `group.name` | string |  |

## Change a cost in a shared group

`sharedcosts.team.cost.update.v1`

Changes the given fields of a cost in a group that a workspace or project shares; the rest stays. Everyone in it sees the change at once. For the person's own group use sharedcosts.cost.update.v1.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("sharedcosts.team.cost.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The entry's id, from sharedcosts.costs.list.v1. |
| `what` | string | What it was for, like dinner. At most 200 characters. |
| `amount` | string or number | How much, above 0, like 12.5. In the group's currency unless currency says another. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `paidBy` | string | Who paid it all, by name. “Me” is the person using Mini here. Without it, Me. |
| `paid` | list of objects | Instead of paidBy, when several people paid. The amounts add up to the cost. |
| `paid[].person` | string |  |
| `paid[].amount` | string or number | What this person paid. |
| `for` | list of strings | The people it is split between equally, by name. Without it, everyone in the group. |
| `split` | "equally", "parts", "amounts", "percent" | How it is split. equally is the usual one; for the others give shares. |
| `shares` | list of objects | Each person's share, when split is parts, amounts or percent. |
| `shares[].person` | string |  |
| `shares[].value` | string or number | Their number of parts (2 for a couple), exact amount, or percent. |
| `items` | list of objects | A bill by who had what: each item with what it cost and who had it. What amount comes to beyond the items, like tax or a tip, is shared by how much each had. Give it alone, without for, split or shares. |
| `items[].what` | string |  |
| `items[].amount` | string or number |  |
| `items[].for` | list of strings | Who had it, by name. Without it, everyone in the group. |
| `currency` | string | For a cost paid in another currency than the group's: its code, like EUR. Give rate as well; it is never looked up. |
| `rate` | string or number | How much one unit of that currency is in the group's currency, like 90.5. |
| `rateOtherWay` | boolean | True when rate says how much of that currency one unit of the group's currency buys. |
| `note` | string | At most 500 characters. |
| `monthly` | boolean or integer | It comes every month, like rent. Nothing is added by itself: the next one is added from it when the person says so. False says that it no longer does. A number is the day of the month it comes on. 1 to 31. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string | What was written down, in a sentence or two. |
| `place` | string | The workspace or project that shares the group. |
| `entry` | object | The cost or payment as sharedcosts.costs.list.v1 gives it. |
| `entry.id` | string |  |
| `entry.what` | string |  |
| `group` | object | The group as sharedcosts.groups.list.v1 gives it. |
| `group.id` | string |  |
| `group.name` | string |  |

## Record a payment in a shared group

`sharedcosts.team.payment.add.v1`

Writes down that one person gave another money, in a group that a workspace or project shares. Use this when the person says someone paid someone back. Everyone in it sees it at once. It moves no money. For the person's own group use sharedcosts.payment.add.v1.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("sharedcosts.team.payment.add.v1", { to: "…", amount: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | string | The shared group's name or id. Without it: the only group in use. |
| `from` | string | Who paid, by name. “Me” is the person using Mini here. Without it, Me. |
| `to` (needed) | string | Who got the money, by name. |
| `amount` (needed) | string or number | How much, in the group's currency. |
| `date` | string | The day, like 2026-12-03. Without it, today. |
| `note` | string | At most 500 characters. |
| `owed` | boolean | True writes it down only when exactly this is owed now, as sharedcosts.balances.v1 gives it. So nothing is written down twice. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string | What was written down, in a sentence or two. |
| `place` | string | The workspace or project that shares the group. |
| `entry` | object | The cost or payment as sharedcosts.costs.list.v1 gives it. |
| `entry.id` | string |  |
| `entry.what` | string |  |
| `group` | object | The group as sharedcosts.groups.list.v1 gives it. |
| `group.id` | string |  |
| `group.name` | string |  |

## Delete a group

`sharedcosts.group.delete.v1`

Deletes a group with all its costs. It can be brought back for 7 days.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("sharedcosts.group.delete.v1", { group: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `group` (needed) | string | The group's name or id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `group` | object |  |
| `group.id` | string |  |
| `group.name` | string |  |
| `group.currency` | string | ISO 4217 code. |
| `group.people` | list of strings |  |
| `group.archived` | boolean |  |
| `group.state` | string | Like “3 payments to settle” or “Everyone is even”. |
| `group.payments` | integer | Payments left to settle. |
| `group.costs` | integer |  |
| `group.total` | number | All costs together. |
| `group.myBalance` | number | The person's own balance: above 0 they get money back, below 0 they owe. |
| `group.mine` | string | The same in words. In a shared group it can say that the person has not said who they are in it: myBalance is 0 then and means nothing. |
| `group.intoSpending` | string | The person's shares are written into the Spending app, for costs from this day on. |
| `group.trip` | string | The id of the trip in the Trips app that these costs are for. |
| `group.settleBy` | string | The day the group agreed to settle up by, YYYY-MM-DD. Not there once everyone was even. |
| `group.budget` | object | What the group wants to spend in all. Only there when they set one. |
| `group.budget.amount` | number |  |
| `group.budget.left` | number | Below 0 when they are over it. |
| `group.budget.text` | string | Like “₹32,000 of the ₹50,000 budget spent, ₹18,000 left”. |
| `group.shared` | object | Only for a group shared with a workspace or project: with whom and by whom. To change it, use the “team” actions, such as sharedcosts.team.cost.add.v1. |
| `group.shared.with` | string |  |
| `group.shared.by` | string |  |
| `group.shared.mine` | boolean | The person shared it themselves. |
| `group.shared.notRead` | boolean | Its costs are not on this computer yet, so nothing here says who owes what. |
| `group.toConfirm` | integer | Payments to the person that they have not confirmed, in a shared group. |
| `group.toCheck` | integer | Costs the person wrote down or paid that a teammate asks them to check, in a shared group. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
| `spending` | string | What became of the person's share in Spending, when the change touched it. |
