# Data other apps can read (`shared.data`)

An app can offer sets of its data, and other apps can show them live: Bills offers the bills to come, and Spending shows them beside the
month. **Offering shares nothing.** The person says yes once for each app and set, and can stop it at any time under "Shared between
apps". To *change* something in another app, use its [actions](actions-and-agents.md).

## Offer a set

Name the set and its fields in the manifest. The person reads the title, the description and the names of the fields.

```json
"sharedData": [
  {
    "id": "upcoming",
    "title": "Bills to come",
    "description": "The payments that wait and those of the next 30 days: name, day and amount.",
    "fields": [
      { "id": "name", "name": "Name", "kind": "text" },
      { "id": "date", "name": "Day", "kind": "date" },
      { "id": "amount", "name": "Amount", "kind": "number" }
    ]
  }
]
```

Give the rows in the worker:

```ts
import { offerData, type OffersData } from "@mini/sdk/offerData";

export default defineWorker<Actions & OffersData>({
  ...actions,
  ...offerData({
    upcoming: async (ctx) => (await readAll(ctx)).map((b) => ({ name: b.name, date: b.next, amount: b.amount })),
  }),
});
```

There is nothing to do when the data changes. Mini sees that your app wrote to its storage, asks for the rows again while somebody watches
them, and tells the readers if they are different. It also asks once a minute, for rows that depend on the day.

| Rule | |
| --- | --- |
| Kinds | `text`, `number`, `flag`, `date` (`YYYY-MM-DD`), `time` (milliseconds) |
| Limits | 12 sets, 24 fields each whose names together are at most 300 characters (the person reads them all when asked), 500 rows, 2,000 characters in a text, 512 KB together, 10 seconds |
| Wrong or missing values | The reader gets `null`. A field that is not in the manifest never leaves |
| A new field | The person is asked again, because the first yes was not about it |

Offer little. Leave out notes, addresses and anything the person would not expect another app to show.

## Read one

Declare the capability and say why. Then name the set with the fields you use, and its rows have types.

```json
{ "id": "shared.data", "reason": "Show the bills to come beside the month" }
```

```ts
import { mini, sharedSet } from "@mini/sdk";

const BILLS = sharedSet({ app: "dev.mini.bills", set: "upcoming", fields: { name: "text", date: "date", amount: "number" } });

const stop = mini.sharedData.watch(BILLS, (d) => show(d.rows), {        // d.rows[0].amount: number | null
  onProblem: (says, why) => { if (why !== "failed") clear(); tell(says); },
});
```

| Call | What it does |
| --- | --- |
| `watch(set, onRows, { onProblem })` | The rows now and each time they change, while the view is on screen. Answers the function that ends it |
| `read(set)` | The rows once |
| `list()` | The sets this app may read |

**Ask from a press.** The first `read` or `watch` shows the person a card, so call it when they choose to see the data, and not when your
app opens. Later, `list()` says whether you may read it without asking.

**Handle a no.** `why` is `said_no`, `stopped` (they took it back: take the rows off the screen), `not_offered` (the app is not here) or
`failed` (keep what you show and say so). After a no or a stop, Mini does not ask again for ten minutes.

A worker reads with `ctx.cap("shared.data", "read", { app, set })`. An agent that works through your app gets what the person allowed your
app, and can never raise the question.
