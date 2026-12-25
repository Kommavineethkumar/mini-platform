# Page answers: "Get one thing from a page"

A person names a page and the one thing they want from it, now or on a schedule. Mini reads the page out of sight and shows only that,
in the page's own words, with the line it stands on and a way to open the page there.

The code is `apps/browser/src/pageAnswer/`, the form `ui/PageAnswerDialog.tsx`. It has no loader, schedule, list or card of its own:

| Part | Whose |
| --- | --- |
| Loading a page out of sight, its limits, which pages are never read, the schedule | The page watcher ([page-watch.md](page-watch.md)). A repeated answer is a watch with the rule `answer` |
| The card under the page and the Answers page | Jobs from the address field (`core/jobs.ts`, `ui/Jobs.tsx`). A row with `on` is an answer from one page; it has no run of the Agent |
| Finding the answer in the text, telling two answers apart, when to speak | Here |

"Hand a job to Mini" from the address field is for something to find out, wherever it is. This is for a page the person already knows.

## What the person sees

* **More, then "Get one thing from this page…"**, in the Browser's menu and the top bar's; on the Answers page, "Get one thing from a page" for any address. Not on private tabs, not on an agent's.
* The form: what they want, from which page, and when (now, or now and then every hour, day or week). Only for one that comes again:
  the time, and whether to tell them **only when it is different** (the default) or **every time**.
* The form closes and the card says "Reading the page…", then the answer. Under it "The page says" with the line, what it said before when it is
  another answer, and the page to press, which opens at the line.
* A repeated answer comes as a notice, `price of a day pass: “£9.00” (Baths)`, that opens the page at the line, and as a row on top of Answers. The form asks for it to be told right away
  (`tell: "notice"`), within the times of [page-updates.md](page-updates.md): it waits for the end of quiet hours, and the fourth in a day waits for
  the summary. With **every time**, the same answer is news again. Opening it or putting the card away marks it as looked at; one that
  was asked for again on the card sends no notice.
* **Copy** takes the answer, the page's name and address, and when the page said so (`readAt`): a look that failed later does not move that time.

## Finding the answer

1. **Read off the page, with no model** (`core/find.ts`). For an ask with a shape (a price, a phone number, an email address, a date, a time or
   opening hours, a per cent, a count) or with the name of a label ("cord length"): a value of that shape on a line, or under a short line, that has
   every word asked for and little else. It answers only when the whole page has **one** such value. Two different ones, a line that says much more, or an ask to
   weigh things ("cheapest", "latest", "is it", "why") go on to step 2. A shop's own data for search engines may decide which of several sums is the price,
   and only when that sum is also on the page. Words in quotes are looked for as they stand; when they are not there, the page does not say.
2. **Asked of the person's model** (`core/ask.ts`), only after they said yes once ("Use my AI service"). The page goes in as numbered lines in JSON, marked as data. No
   tools, no memory. It may answer only with words **copied from a line it was sent**, and the number of that line. Mini looks the words up on the line: words that are
   not there are replaced by the whole line, a number cut in two does not count, and a piece without a line is dropped.

So what is shown as the answer is always on the page. The worst a page can do is to have another of its own lines shown, and the line is there to see.

A page's answer is `found`, `none` ("The page doesn’t seem to say.") or `unsure` ("Mini can’t tell which part of the page answers this."). None of them is a guess.

| Page | What happens |
| --- | --- |
| Long | All of it is searched in step 1. The model gets up to three rounds of 12,000 characters, the likeliest lines first; a `none` after that says that not all of a very long page was read |
| Slow, or filled in late | A page whose text says "Loading…" gets the rest of its time (3 seconds after it loaded, 30 in all). If it still says so, the answer is `unsure`, never `none` |
| Behind a sign-in | Out of sight the page is read as a visitor sees it, so it says that it needs a sign-in. Asked once about the page in front, Mini reads the person's own tab instead. A repeated answer cannot do that |
| Private tab, never-kept site (mail, bank, health), own network | Refused, as for watches |

## On a schedule

`core/step.ts` decides, pure. The first answer is on the card and is no news. Then:

* **different**: told when the answer says something else. `$129` and `$129.00` are the same, and so is a list in another order.
* **every time**: told at each look.
* An answer that went away is told after a second look 15 minutes later: it is also what half a page looks like. `unsure` is told only with "every time".
* A page that is exactly as it was says what it said: no model is asked. At most 24 asks a day for each watch.
* A first answer that comes late, because the page could not be read at first, is told.
* It goes on for a year, then says that it ended.

## Actions

* `browser.page.answer.v1` `{url, ask, allowModel?, page?}` → `{answer, page, visitor}`, or `{needs: "model"}`. The person's own press in the Browser only: agents and other apps are
  refused. `page` is what the open tab shows. Errors: those of a watch for a page Mini never reads, and `upstream_error` with the sentence to show.
* `browser.watch.create.v1` and `browser.watch.edit.v1` take `answer: "each" | "different"`: then `ask` names what is wanted instead of what to wait for. The watch has the
  last `answer`; a `match` event has `answer` and, when it changed, `was`. Another app may use it for pages of its own.

Kept, on this device: the answer and its lines on the row; for a repeated one, what every watch keeps. `browser.pageAnswer.model` is the yes.

## How often it is right

`core/samples.test.ts` runs 208 questions on 20 invented pages (`samples/`): shops, a surgery, train fares, a menu, a league table, 160 KB of council minutes, two in
other languages, two with orders to an AI written on them. They were written without sight of this code.

* Without a model: 6 answered, all right. The questions are mostly ones a reader has to weigh; the rest were passed on, none answered wrong.
* With a model: 101 of the others were tried. 100 right (20 of them "the page does not say"), 1 "can’t tell", none wrong or invented.

The model's answers were made once by a Claude model that was given exactly what Mini sends, outside Mini, and are replayed (`samples/reader.json`). Smaller models have not been tried,
and will be right less often; the check on the words holds for any.

## Not done, and known

* Text a style sheet hides is still read when a plain request was enough to get the page (page-watch.md, "Reading the page"). A stale hidden price can be a second value, which sends the ask to the model.
* Asks are taken apart in English, with a few words of German, French, Spanish and Italian. In other languages most asks go to the model.
* Several answers from one page are several asks.
