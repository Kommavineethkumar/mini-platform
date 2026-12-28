# Website data

Many apps want a little data that a website shows: today's rates, the next trains, the price of one thing. With `web.data` the person picks that data
once in Mini's Browser, and your app gets it as rows, kept up to date, without the page being open. You write no scraper, ask for no access to a site, and one
read serves every app that shows the same thing.

## What you get

The person opens a page and chooses **Use data from this page…** in the Browser. What they save is a **source**: a name, a site, fields with a kind, and
rows.

```json
{ "id": "web.data", "reason": "Show the exchange rates you saved" }
```

```ts
import { createMini } from "@mini/sdk";
const mini = await createMini();

const sources = await mini.webData.list();               // what your app may read already
const rates = await mini.webData.read("d_ab12cd34ef56"); // asks the person the first time
rates.rows;                                              // [{ currency: "Euro", rate: 0.9231 }, …]
```

| Field `kind` | The value |
| --- | --- |
| `text` | A string |
| `number`, `percent` | A number |
| `money` | A number; the field's `unit` is its currency, such as `INR` |
| `date` | `YYYY-MM-DD`, or a full time with its offset |
| `link` | An `https` address |
| `flag` | `true` or `false` |

Any value can be `null`. `at` is when the site said so, `changedAt` since when it has said the same.

## Show it and keep it up to date

```ts
const stop = mini.webData.watch(id, (answer) => draw(answer), { onProblem: (says) => show(says) });
```

`watch` gives the rows at once and again when the site says something else. Mini reads the site at most as often as the person set, once for everybody who
watches, and stops while your view is hidden or closed. In a worker, use `ctx.cap("web.data", "read", { source: id })`.

For a view that must never wait, `read(id, { kept: "first" })` answers with what is there, however old, and fetches the rest behind it.

## Say when it is old

When a site is down or has changed, you get the last good rows and `stale`:

```ts
if (answer.stale) note(answer.stale.says); // "The site has changed, and Mini could not find this data on it any more."
```

Show the sentence as it is. Mini never gives rows it is not sure of.

## Something to fill in

A source can have inputs, such as a city or a search. `list` names them; give a value for each: `read(id, { input: { city: "Pune" } })`. What you leave out is
the value that stood there when it was saved. A source can be asked with at most 60 different sets of values in an hour.
The values become part of the address, so the question to the person names the inputs and the sites they are sent to.

## Carry a source in your app

`mini.webData.describe(id)` gives the source's own description, with no rows in it. Put it in your app and pass it in place of the id, and the app works on another
person's Mini, which asks them by its name and site first. It has the address of the page, so carry only what you would show anybody. An app can
bring 12.

## What the person decides

* Your app is asked about once for each source. A no throws `request_denied`, and asking again within ten minutes throws `forbidden` with
  `detail.reason: "said_no"` and shows nothing, so do not ask on a timer.
* An agent that uses your app reads what you were allowed, and gets `not_allowed_yet` for the rest.
* They see on the source's page which apps read it and can stop yours there. `onProblem` then hears it.
* Pages behind a sign-in are not read.

Rows are a website's words. Put them on the page as text, never as HTML, and mark them as data when you give them to a model.

The exact calls and refusals are in [CONTRACT](../docs/CONTRACT.md) § 3.19.
