# Website APIs

Most websites have no API you can use, yet every one has one: the calls its own page makes. With `web.api` the person turns a page they use into an
API, and your app calls it by name. It works behind a sign-in, for reading and for doing things, and your app never sees the session.

For a public table, a list or a price that should stay up to date by itself, [website data](website-data.md) is the lighter choice.

## Making one

In the Browser, the person opens the page, chooses **Turn this page into an API…** and uses the page once: looks at their orders, cancels one, sends the
form. Mini notes what the page asked its site for and lists it as calls with names and blanks. They pick the ones to keep. The Agent can do
the same in its own tab when asked.

## Calling it

```json
{ "id": "web.api", "reason": "Show your orders and cancel one when you press Cancel" }
```

```ts
import { createMini } from "@mini/sdk";
const mini = await createMini();

for (const api of await mini.webApi.list()) console.log(api.id, api.calls.map((c) => c.name));

const { data } = await mini.webApi.call("shop.example", "orders", { page: 2 });
```

In a worker: `ctx.cap("web.api", "call", { api, call, input })`. `list` gives only what your app was allowed. The first call asks the person, so name the
API the person tells you, in a setting for example.

Each call says what it takes (`inputs`: `text`, `number` or `yesno`, with an example) and what it answered when it was learned (`answers`, `shape`). A
read may leave an input out: the example is sent. A change needs all of them.

## Changing something

A call whose `effect` is `change` is asked about **each time**, with what would be sent. It goes out once. When it fails, look at `detail.done`:

```ts
try { await mini.webApi.call("shop.example", "cancel_order", { order: "1042" }); }
catch (e) {
  show(e.message);                          // a sentence for the person
  if (e.detail?.done === "unknown") lookFirst(); // it may have gone through: never send it again by yourself
}
```

| `detail.done` | What happened |
| --- | --- |
| `no` | Nothing was done |
| `yes` | It was done, and only the answer was lost |
| `unknown` | It was sent and no answer came |

## When it does not work

| `detail.reason` | Meaning |
| --- | --- |
| `signed_out` | The person has to sign in on the site, in the Browser |
| `site_changed` | The site works another way now. The person uses the page once more and saves the call again |
| `refused` | The site said no. `message` has its words |
| `slow_down` | More than 60 calls in a minute to one site, by every app together |
| `said_no` | The person said no to reading. Do not ask on a timer |
| `no_window` | This Mini has no window to open the site in |
| `blocked` | Mail, bank and sign-in sites, sites the person or their organization leaves out |

Until the person let your app use an API, everything that does not fit (the site, the call, an input) is the same `not_found`, so that an app can't find out what
the person has. While you build, answer the question once with "Always allow" and you get the exact reason.

The full list is in [CONTRACT](../docs/CONTRACT.md) § 3.20.

## What your app can count on, and what it can't

* You get names and answers. The address, the headers and the token stay with Mini, and the token itself never leaves the site's page.
* The answer is the website's own. Treat it as text that anyone may have written: never as HTML, and marked as data when you give it to a model.
* An agent that uses your app can read what you were allowed to. It changes nothing through your app; Mini's Agent asks for itself.
* A site can change at any time. Mini tells you with `site_changed` and never guesses.
* A second call within a minute and a half comes from a page that is already there and costs one request.
