# Watched pages

A person says in plain words what they want to hear about on a page. Mini looks at the page on a schedule, also with no Browser view
open, and tells them when it happens, with the page's own words.

This page is the contract. The code is `apps/browser/src/watch/`; the types are `core/types.ts` there. The setup screens, picking one
part of a page, reading prices and stock, the daily summary and what is said about a page that cannot be checked are built on top of
it ([where each goes](#where-the-rest-goes)).

## What Safari does, and what we do about it

Safari's Notify Me (macOS 27, iOS 27): the page menu has Notify Me, you describe what to look for, it checks hourly, daily, weekly or
monthly, and notifies on a match ([Apple's guide](https://support.apple.com/guide/safari/get-notified-when-a-website-changes-ak35p2kk9h5r/mac),
[a hands-on review](https://pagecrawl.io/blog/how-to-set-up-notify-me-safari)).

| Safari | Mini |
| --- | --- |
| Every sentence goes to Apple Intelligence: some languages, some regions, daily limits | "When it says “Sold out”" and "when anything changes" are checked on the computer, with no model, in any language. Only words that need a reader go to one, the person's own, and only after a yes |
| The alert says that an update was found | The alert quotes the line that made it true and opens the page at it |
| No history of what changed | A timeline of up to 100 versions, any two compared ([watch-history.md](watch-history.md)), and the last 40 checks |
| Apple's guide does not say what happens when a page needs a sign-in or stops answering | Every failure has a reason in plain words and one thing to do; one notice, however many pages it hit; and every watch says when its page was last really read |
| No published end for a forgotten watch | Every watch has a last day (90 days unless chosen), and says when it ends |
| Once an hour at most | Every 15 minutes at most |
| "It is on sale" is reported although it was so when you asked | The first look is at once: "This is so already" is said there and then |
| One wrong page load can look like news | An error page, a robot check or half a page is never a change; words that disappear count on a second look |

What no checker can do: see something that came and went between two checks. `lastAt` and `nextAt` are always there to show.

## What a person can ask for

`core/rule.ts` turns the sentence into a rule. `browser.watch.plan.v1` answers it before anything is set up, with a sentence that says
what Mini will do (`means`).

| Rule | From | Checked by |
| --- | --- | --- |
| `change` | nothing, "when this page changes", "any updates" | Comparing the page's lines with the check before. Dates, times, counters and a paragraph that moved do not count (the filter of [Look again](../../apps/browser/src/core/lookAgain.ts)) |
| `details` | "when a time, gate or status changes", "when the opening hours change" | Comparing each line that holds a time, or says where or how things stand (`core/pageDetails.ts`), with the same line before: with the same words around the value, or under the same label. It finds what `change` leaves out: "Departure 10:15" to "11:05", "Gate" with "B12" under it. A clock, a countdown and "updated 3 minutes ago" do not count. Times are found in any language, the words for a gate or a status in English |
| `says` | `when it says "Sold out"`, `"Sold out" is gone`, "when it mentions Priya Nair" | Looking for the words as whole words, whatever the case, accents, quotes or line breaks. Menus and the foot of the page are searched too |
| `posts` | "when there are new posts", "new jobs", "a new episode" | The site's own feed, or the list of headlines on the page, against the posts that are known ([new-posts.md](new-posts.md)) |
| `price` | "when it costs ₹1,000 or less", "when the price drops", "when it drops by 10%", "when the price changes" | The shop reader, with no model ([shop-prices.md](shop-prices.md)) |
| `stock` | "when it’s back in stock", "when size M is back in stock" | The same |
| `meaning` | everything else: "when tickets go on sale", and what the words of 16 more languages do not cover ([watch-languages.md](watch-languages.md)) | The person's model, only when the page is different from the last time it was asked |

A watch tells when a rule **becomes** true. After a match it is done, unless `once` is false (the default for `change`, `details` and `posts`): then it goes on,
and tells again when it was false in between, or when a new line makes it true again.

When the person hears of a match is decided apart from the watch, in [page-updates.md](page-updates.md): in one summary a day, or right
away for the watches they marked. Every event is kept either way.

## One part of a page

`part` on `create` makes a watch follow only the part of the page a person pointed at: a price, a status line, one row of a table, a list.
The rest of the page is as if it were not there. It is not a change, it is not searched for words, and it does not go to a model.
[page-parts.md](page-parts.md) says how a part is described, found again and picked; `core/part.ts` is the watcher's side.

* **What counts as a change is different.** On a whole page dates, counters and single words are noise. In a part they are what the person
  pointed at: 84.91 that becomes 85.02, "Packed" that becomes "Sent". Only the page's own clock ("Updated 3 minutes ago") and a line that
  moved do not count. With one line before and after, the notice gives both.
* **A part that can't be found is `part_gone`**, a problem and never a change. `trouble` is told after two checks. What happened meanwhile
  is told when the part is back.
* **Where it is read.** The part of the plain request is taken when it says, at the first look, what the person saw. Otherwise its script
  fills it in, so the page is opened. A part that is still not there is looked for down the page, a screen at a time, up to twelve.
  A page out of sight is told that it was scrolled. What a page adds only once it is drawn on a screen (an `IntersectionObserver`) does
  not come there, and the person is told at the first look that Mini can't watch that part.
* **`edit`** with another `part`, or `null` for the whole page, starts from a first look. Another `url` drops the part. In Watched pages, a row whose part is
  gone has **Watch the whole page** in its menu, with Undo.
* A stored part that can't be read back drops the watch. It never turns into a watch on the whole page.

The person starts it with **Watch a part of this page…** in the Browser's More menu (under More for this page), or **Watch this part of the page…** in a page's
right-click menu (`src/watchPart.ts`, `ui/WatchPartBar.tsx`). Other screens can call `startWatchPart(tabId)`. With words to wait for it tells right
away; any change waits for the daily summary, where the watch goes by the name of its part.

## Reading the page

`load.ts`. Nobody's Browser view is used, and none has to be open: the host's scheduler calls the Browser's worker.

1. **A plain request** through `net.fetch`: public addresses only, no cookies, up to 20 seconds. Enough for most pages.
2. **A page opened out of sight**, when the first brought an empty shell that its script would fill, or the site lets only a browser in.
   The worker opens it with `host.webview` in a view instance of its own (`mini-page-watch`): hidden, muted, downloads held, in the
   private store, so it is signed in nowhere and keeps nothing. It is read once its text holds still, and always closed. What worked
   is remembered (`via`). The plain request still goes first: only it says that a page is gone.
   A page that asks to prove you are human is not opened this way: Mini leaves it to the person.

Under `mini serve`, which has no window, step 2 is not there and such a page is `empty` or `refused`.

What a check may cost is [`core/backgroundLimits.ts`](../../apps/browser/src/core/backgroundLimits.ts): one page at a time, 30 seconds
and 10 MB each, 500 MB a day, 15 minutes between checks. (A look for new posts may ask for up to three pages behind the first, within the same
data: [new-posts.md](new-posts.md#more-than-one-page).) The watcher asks `admit` before each and keeps the ledger. Before each
check it asks the host how the computer is doing (`host.webview/conditions`): it waits while memory is short, the processor is busy, the computer has no way out to any site, the
battery is being saved or background work is paused, and on the battery no page is looked at more than once an hour. Between two opened
pages it rests 15 seconds, unless the person asked for the check. The numbers, measured: [Pages loaded in the
background](../performance/background-pages.md).

The checks of all watches are one entry of the host's scheduler (`watch.tick`), every 15 minutes, or every 5 when something is
checked more than once an hour or the last go did not get to everything, and there only while something is watched. "Pause background work" holds it as it does every routine.

**When a watch is due** (`core/cadence.ts`). The next check stands on a shared mark, and the host's rounds fall between the marks, so a round
takes what would be due before the next one (`isDue`): "every hour" is an hour, not 75 minutes. Two looks are 13 minutes apart at least. A
time of day the person named, and a wait a site asked for, are never cut short. A daily check comes the next time the clock says so,
however late the last one was.

**A clock that was wrong** (`mended`, `mendTimes`). When the last check is ahead of the clock, the clock was put back since. The times of
that stretch become now, in the watches, their events and what the person looked at, and every watch is looked at at once. A check at a
time of day follows the clock where the person is.

## The page is a stranger's text

* **It never steers anything.** Rules without a model compare text. For `meaning`, the model gets no tools and no memory; the page goes in
  as a JSON list of numbered lines that it is told is data; all it can answer is yes, no or unsure and the number of a line. A yes
  counts only with a line it was sent. What a person sees is that line, in quotes, never a sentence the model wrote. So the worst a
  page can do is to be reported when it should not have been.
* **Private tabs are never watched.** `private: true` or a `tabId` the worker cannot see is refused.
* **Sites whose pages Mini never keeps** (mail, sign-in, bank, health, and the person's own "Never keep this site") are refused.
* **Addresses on the person's own network** are refused, by the watcher and again by the host.
  A page's own script cannot lead there either, nor to a site the organisation blocks: the engine does not ask for the address. A redirect to
  either is not followed. A page that ends up at a site Mini never keeps gives nothing of itself either (`never_kept`).
* **Links that may let somebody in** (a one-time part, a token in the query) are refused: a check would use them up.
* The page's text stays on the device. It goes to a model only for a `meaning` watch with `allowModel`, at most 24 times a day, at most
  12,000 characters.
* `title`, `quote`, `added` and `gone` are the page's own words wherever they appear. Draw them as text, and in a prompt quote them as data.

## Actions

All `handler: "worker"`. The person and the Browser see every watch; an agent does too, after the person's yes (`reads: "sealed"`);
another app sees and changes **only the watches it made**. The owner is the host's word for the caller.

| Action | Input | Answer |
| --- | --- | --- |
| `browser.watch.plan.v1` | `{ask, part?}` | `{rule, means, needsModel, modelReady, quietUntil}`. Sets nothing up. `quietUntil`: when the person's quiet hours end, or null outside them |
| `browser.watch.try.v1` | `{url, ask?, allowModel?, tabId?, private?}` | `{means, title, met, quote?, problem?}`: what a check would find now. Sets nothing up and keeps nothing. The person's own form also gets `page`, the page's lines |
| `browser.watch.create.v1` | `{url, part?, ask?, title?, every?, at?, once?, days?, tell?, allowModel?, ref?, call?, tabId?, private?, check?}` | `{watch, created, check?, alreadyTrue}`. Looks once right away (`check: false` leaves that to the schedule). The same page and words from the same maker are one watch (`created: false`) |
| `browser.watch.edit.v1` | `{id, …the same}` | `{watch}`. Other words or another page start from a first look; one that was done goes on |
| `browser.watch.pause.v1` | `{id, paused?}` | `{watch}`. `paused: false` goes on |
| `browser.watch.remove.v1` | `{id}` | `{removed}`. What was kept of the page goes too, its history included |
| `browser.watch.restore.v1` | `{watch, checks?}` | `{restored}`. Undo of a removal. The person's alone |
| `browser.watch.list.v1` | `{id?, url?, ref?}` | `{watches}`, those with a problem first |
| `browser.watch.state.v1` | `{ref?}` | `{watches}`: id, ref, status, every, lastAt, lastOkAt, matchedAt and the problem's code, with nothing of the page. For an app that follows its own watches in the background: `list`, `results` and `events` hold the person's private content, so Mini asks them each time another app calls one (`reads: "sealed"`). What changed comes with `call` |
| `browser.watch.choices.v1` | `{words?}` | `{watches}`: id, title, url, setBy, looksFor, once and changedAt of those that are on or paused, to choose one in Recipes. With `words` also `last`, what each said when it last had news. Only for the person and Recipes' own screen |
| `browser.watch.check.v1` | `{id}` | `{watch, check}`. Looks now; a match is told as usual |
| `browser.watch.results.v1` | `{id, limit?}` | `{watch, checks, prices?}`, checks newest first; `prices` is how a watched price has moved, oldest first |
| `browser.watch.events.v1` | `{after?, limit?, kind?}` | `{events, next, more}`, oldest first |
| `browser.watch.updates.v1` | `{}` | `{updates}`: watched pages with news the person has not looked at, one row a page |
| `browser.watch.seen.v1` | `{ids?, seen?, upTo?}` | `{changed}`. The person looked, at these or at all, up to a time; `seen: false` puts it back |
| `browser.watch.updates.tell.v1` | `{}` | Sends what is due. The scheduler's own |
| `browser.prices.read.v1` | `{url}` | `{title, prices}`: every price on the page that is paid again and again ([shop-prices.md](shop-prices.md)). Looks once, within the same limits, and keeps nothing |
| `browser.watch.tick.v1` | `{}` | The scheduler's own. Refused for agents and other apps |

* `every`: `hour` (default), `day`, `week`, `month`, `30m`, `6h`, `2d` or minutes; 15 minutes to 31 days. `at: "08:00"` with a day or more.
* `days`: how long it lasts, 1 to 366, 90 unless given.
* `tell`: `summary` (default) waits for the daily summary; `notice` tells right away, also as a system notification when no Mini window is
  in front; `quiet` keeps only the event.
* `shop`: for a price or stock, `{size}` or `{pick}` when the page has several ([shop-prices.md](shop-prices.md)); `null` takes it back.
* `ref`: the maker's own name for what the watch is about, given back with each event.
* `added` and `gone` of a `details` match stand beside each other: the first of one is what became of the first of the other, and an empty
  text is one that was not there.
* `call`: for an app, one of **its own** actions; the Browser runs it with `{event}` on a match.

A **watch** is `Watch` in `core/types.ts`, plus `means`, `when` ("every day at 08:00"), `checkedSays`, `note`, `problemSays` and `trouble`. `status` is `on`, `paused`, `done`
(matched, and was to tell once) or `ended` (its last day passed). `met` is whether it held at the last good check.

A **check** has a `result`: `match`, `true` (it holds, as before), `no`, `unsure` (the model could not say), `first`, `again` (a second look
decides) or `failed` with a `problem`.

An **event** is `match`, `trouble`, `recovered` or `ended`, with a `seq` that only rises. Keep the `next` of the last answer and ask with it
as `after`: nothing is missed or handled twice. The newest 300 are kept, fewer when they hold very much text.

Errors: `invalid_input` with `detail.reason` `needs_model` (with `means`; ask the person, then call again with `allowModel: true`) or
`not_public`; `forbidden` with `private` or `never_kept`; `conflict` with `too_many` (100 watches), `held` (`retryAt`) or `changed`; `not_found`.

## The agent

"Let me know when tickets open" works in a chat with Mini's Agent. It uses the actions above, and `agents.ts` answers whenever an agent
calls: the person, the Browser and other apps get the watcher's own answers, an agent gets the rules below.

| Rule | How |
| --- | --- |
| Every change asks, each time | `create`, `edit`, `pause`, `remove` and `check` are `external` or `destructive`, so Full asks too. Their card is of kind `other`, which offers Allow once and Don't allow and nothing that lasts |
| The card says what will happen | The host shows a call's `note`, which a model writes. It has to be the sentence `browser.watch.plan.v1` gives for the same words, to the letter, or nothing is changed. It says what is looked for, whether the person's AI service reads the page, how often, for how long, and whether they hear of it right away or in the daily summary; `allowModel` follows from it |
| The card names the right watch | A change gives the `id` and the `name` from the list, and the two have to belong together. No two watches have the same name: the site, then the words, then a number tell twins apart. So "stop that watch" with two that fit cannot stop the wrong one |
| Only when the person asked | `unattended` has to be `false`, which the Agent fills in and a model cannot. A run nobody is in, a helper, a bot, an outside agent and an app with an agent behind it can read watches and change none |
| Nothing hidden in it | `call`, `ref`, `check`, `shop`, `part` and `tell: "quiet"` are refused, and so are changes of page or title. Mini also shows a notice for each change |
| A page never writes the question | An `ask` or `title` with words aimed at an AI is refused: a model reads the `ask` at every check. Search results and addresses with a code in them are refused too |
| What a page said is data | `list`, `check`, `results`, `events` and `updates` answer with the `untrusted` envelope and the injection check's verdict. Words aimed at an AI are replaced by "(left out: words aimed at an AI)", in a page's title too, and the verdict makes the run ask before every later change |
| Nothing from a private tab | The Agent sends its own tab along, so a page it opened in an Incognito tab is refused like one of the person's |
| It says what it cannot do | A page that turns out to need a sign-in, or is not there, leaves no watch behind; the answer has the reason in a sentence |

For an agent, `list` also has the last three things each watch found, on the person's clock, and takes `query` and `days`. One that cannot be checked
now has the reason (`problem`), `since` and what the person can do about it (`fix`), in the same words as the list. A watch for one moment
(tickets, a price, stock) tells right away unless the person says otherwise; one for any change waits for the summary.

What is left to the model: to ask which page when several fit, what would count when the words could mean two things, and which watch
when several fit. The descriptions of the actions say so; only a real model shows how well it is kept to.

**A lasting "allow" rule the person writes by hand in Settings** for these actions, or for everything the Browser does, is still theirs
to make: then a change goes through unasked, unless the run has met words aimed at an AI. The card never offers such a rule.

A chat, as the scripted tasks in `apps/agent/test/harness-eval/tasks` play it:

> **Person:** Let me know when tickets open for hall.example/spring-concert
>
> *The agent opens the page, reads "Tickets are not on sale yet", and asks `plan` for the sentence.*
>
> **Card:** Watch a page "Concert tickets" · Browser · hall.example
> Reads the page for “when tickets are on sale”, with your AI service. Looks every hour for 90 days, and stops when it has told you. You hear of it right away.
> **Don't allow** · **Allow once**
>
> **Agent:** They are not on sale yet. I'll tell you when they are.
>
> **Person:** Stop that ticket watch.
>
> **Agent:** Which one: Concert tickets, or Train tickets?
>
> **Person:** The train one.
>
> **Card:** Stop watching a page "Train tickets" · **Don't allow** · **Allow once**
>
> **Agent:** Train tickets is stopped. Concert tickets still runs.

## When a page cannot be read

A watch never goes quiet without saying so. `core/health.ts` decides what is wrong, `core/trouble.ts` has the words and says when they
are worth a notice. Every watch an action answers has `checkedSays` ("Checked 5 min ago", "Last checked yesterday"), a `note` when checks
were missed, and `trouble` (`title`, `says`, `todo` and the one `fix` to offer) while its page cannot be read. Draw those; they need no
other words beside them.

| Code | Told by | Stays until the person acts |
| --- | --- | --- |
| `sign_in` | 401, a redirect to a sign-in address, a short page with a password box | yes |
| `human_check` | The marks of the usual "prove you are human" pages, or a page that says so. Mini never answers one, and does not open the page out of sight to get past it | yes |
| `gone` | 404, 410, a short page whose title says so, a page sent on to the site's front page | yes |
| `moved` | A redirect to another address with less than half of the page as it was. The same page at a new address is no trouble, and an address that always led on ("latest post") cannot move | yes |
| `part_gone` | For watches of one part of a page: the rest is there, the part is not | yes |
| `table_gone` | For watches of a table: the page is there, the table is not, or two fit equally well | yes |
| `refused` | 403, 451 and the other 4xx | yes |
| `unsafe` | The host could not trust the site's certificate | yes |
| `too_large`, `not_a_page`, `not_public` | The host's limit, the content type, the address | yes |
| `never_kept` | The list of sites whose pages Mini never keeps, asked of the watch's own address before anything is loaded, and of the address the page ends up at. A sign-in address there is `sign_in` | yes |
| `blocked` | The organisation's policy (`core/orgRules.ts`), asked before the page is, and again before each address a redirect leads to | yes |
| `not_allowed`, `no_model` | The person or a rule took a permission away; no model is set up | yes |
| `no_posts` | For watches of new posts: no feed and no list of posts on the page | no |
| `offline`, `no_site`, `slow`, `site_error`, `slow_down` | No answer, no such name, no answer in time, 5xx or a page "down for maintenance", 429 | no |
| `empty`, `looks_wrong`, `mini_error`, `model_failed` | Nothing on the page, a check that broke in Mini or at the model | no |
| `no_connection` | A check pressed while the computer has no way out (by themselves checks then wait); or two or more sites were asked in one go and not one answered. It counts against none of the pages; after three such sites the rest are not asked | no |

**A failure is never a change.** A failed check remembers nothing of what came, so the page is still compared with the last time it was
really read, and what happened meanwhile is found at the next good check.

**The next try.** What may pass comes again after 20 minutes, then 40, then further apart the longer the page is down: a sixth of that time, never
closer than the watch's own pace or an hour, whichever is less, and never further apart than three hours. So news is late by a sixth of the
time a site was down, three hours at most, and a site that stays down is asked eight times a day. A watch that looks once a day or less is
tried like this through the first day and then once a day. A site that gives no
answer at all is first asked at the watch's own pace for a day (every hour, for a slower watch), since that may be the connection. On the
battery the tries are an hour apart at least. A site that says it is asked too often is left alone for longer each time, up to a day. What will not pass is
looked at once more (after 20 minutes, a check for people after an hour), and from then on once a day. `blocked` asks the policy once an hour
and never the site. Without a connection it is every 15 minutes, and after
a day every hour: two dead sites and nothing else to ask look the same. `Retry-After` is kept to.

**The notice.** At the second look for what will not pass; for the rest after four checks' time, at least 3 hours and at most a day. One
notice names every page that is due one, and there is at most one an hour over all watches. The same trouble is said once more after a week
and then only in the list; a page that comes and goes is said once a day at most; a lost connection never is. `tell: "quiet"` gets no notice.
The `trouble` and `recovered` events are for features: `trouble` is kept once, after three failures, or two for what will not pass.

**Missed checks.** Mini closed, background work paused, the computer asleep, or Mini locked (what is kept of a watch cannot be read then, so nothing is checked): `note` says so while a check is overdue, and for a day
afterwards it says between which times nothing was checked (`gap`).

To see each one: `apps/browser/test-pages/watch`, a shop page that breaks in every way.

What cannot be told: a site that answers "200, all well" at the same address with a long page of its own about an error, or that shows a
visitor half an article. Those are compared like any page.

## One check, step by step

`core/step.ts` decides and is pure; `worker.ts` does the rest.

1. `loadPage` reads the page. `look` says whether it is the page at all, what is different and, without a model, the verdict.
2. Far less text than last time, or words that disappeared, is `again`: a second look 15 minutes later decides.
3. `settle` makes the new state, the check and the events. They are saved in **one** write, only if the watch is as it was when the check
   began. A watch the person paused, changed or removed meanwhile keeps their word, and two checks at once are told of once.
4. Every sink in `tell.ts`, then, once for all that matched in the same go, what the person is told (`updates.ts`).

The host takes at most a megabyte for one value, and 300 events in Tamil or Japanese can be more. `core/eventRoom.ts` keeps them within
600,000 bytes and 300 events: the oldest give up all but one line first, and only then go. The newest event of each watch stays with all its
words, so a page that changes at every look never pushes out what another one said before the summary has told of it.

Stored in `storage.kv`: `browser.watch.list`, `.events`, `.ledger`, `.seen`, `.trouble` (the last notice about pages that cannot be read), `.page.<id>` (the lines of the last good check, 120,000 characters) and
`.checks.<id>`.

## Where the rest goes

| Part | Where |
| --- | --- |
| Setup and managing screens | [The screens](#the-screens) |
| Watching one part of a page | Done: [One part of a page](#one-part-of-a-page) |
| Prices and stock | Done: `core/shop.ts`. With one part of a page watched, the reader gets that part's lines alone |
| New posts of a site | Done: `posts/`, [new-posts.md](new-posts.md) |
| Dates | A kind in `Rule`, a pattern in `core/rule.ts` and a case in `judge` |
| What is said about failures | `trouble`, `checkedSays` and `note` on every watch; the `trouble` and `recovered` events; `core/trouble.ts` for the words. A feature that finds a new way to fail adds a code there and in `core/types.ts` |
| A daily summary | Built: [page-updates.md](page-updates.md) |
| A log in Tables or Notes | [A log](#a-log): `log/`, and `<WatchLog watch={watch} />` (`ui/WatchLog.tsx`) as a row of a screen that shows one watch |
| A table kept up to date in Tables | `table/`, [page-tables.md](page-tables.md). `table` on a watch says which table; only `browser.table.keep.v1` from the Browser's own window makes one. Its pace can be changed with `edit`, its page and words cannot |
| A recipe | Done: `startRecipes` in `recipes.ts` ([recipes-page-change.md](recipes-page-change.md)). A watch's own screen can open Recipes with the page chosen |
| A snoozed tab that comes back when its page changes | [snooze-until-change.md](snooze-until-change.md): a watch with `tell: "off"`, which only the Browser itself can make. It tells nobody, keeps no events and is in no list unless it is asked for by `id` or `ref` |
| Trips | `apps/trips/src/browserWatch.ts`: a quiet `details` watch for the page of a booking, closer together as its day comes near |
| Bills and other apps | `create` with `ref` and `call`, and `state` for how it stands |
| The agent | [The agent](#the-agent): the same actions under stricter rules, in `agents.ts` |

## The screens

**One name.** What a person does is **Watch this page**, and what they have is **Watched pages**. The menus, the form, the list, the
command bar and the notices use these words and no others. "Tell me when" is not a name a person sees: it can't be a list, and it does
not survive a translation as a label.

| Screen | Where | Code |
| --- | --- | --- |
| Watch this page, and Edit watch | The page's menu, the command bar, the list's "Watch a page" and Edit | `ui/WatchDialog.tsx`, opened with `askWatch` in `watchPages.ts` |
| Watched pages, `mini://watched` | The menu, once a page is watched or while changes since the last visit are shown; the command bar always | `ui/WatchedPages.tsx` |

**The form answers while the person types.** It has the page read once, the way a check would (`try`), and then goes by the watcher's own
rules on those lines (`core/ask.ts` `hintFor`), so a sentence never looks fine in the form and fails in a check. It says whether the words
are on the page now, with the page's line; that it is so already, with the opposite question one press away; that the page needs a sign-in
or is gone, before anything is set up. Nothing has to be typed or chosen: pressing Watch page tells of anything new, every hour, for three
months.

| The sentence | What the form does |
| --- | --- |
| Asks for an act ("buy it when…") | Says that Mini only looks and tells, and offers what is left of the sentence |
| Needs a reader, and no AI service is set up | Offers sentences that need none, first from words on the page now ("When “Sold out” is gone") |
| Needs a reader, and there is one | A box to tick, that the AI service may read this page. Nothing is sent before. Ticked, the answer for this moment comes at once |
| Has empty quotes | Waits for the words |

**The list** has four groups, and a heading only when there is more than one: Can't be checked, Watching, Paused, Finished. A row says what
is waited for and how often, and how it goes; the page's own words stand in quotes. Each row has one button, for the one thing to do
about it: Changes over time once something changed, Resume, Keep watching (in its last week), Watch again, or the way out of a trouble (Open page, Change address, Watch the new page). The rest is in the row's menu. Removing can be undone.
A check never moves a row. A search comes with more than eight.

**Changes over time**, on the row once something changed and in its menu before that, is how that page has changed: a timeline in words, any two versions compared, and what is kept
of it ([watch-history.md](watch-history.md), `ui/WatchHistory.tsx`).

**Pages you visit.** The last part of the page is one switch, **Show what changed since your last visit** (`ui/VisitedChanges.tsx`, the
setting `labsLookAgain`; before that it was What changed on a page in Labs). A watched page is one Mini checks by itself; this is for
the pages a person opens themselves: when they come back, the address bar says what is new, and the changes open under it, with
**Watch this page…** to have Mini do the looking from then on. It keeps the text of visited pages, so it is off until somebody turns it on,
and the row says what is kept, for how long, and that turning it off deletes it. The rules of what is never kept are in
`core/lookAgain.ts`; History has what is kept, to forget it all or one page. The menu shows Watched pages while this is on too.

**Notifications.** They are off on a new Mini. The first time a watch is started, and in the list while something is watched, Mini says
that it can tell the person only inside its own window, with the way to turn them on (`notify/dnd` `outside`).

**Where neighbouring parts go**

| Part | Place |
| --- | --- |
| One part of a page | In the form under the words, beside the ways to start. The list names it in `wants` (`core/list.ts`) |
| Prices and stock | A way to start in `starters` and a hint in `hintFor` (`core/ask.ts`) |
| What is said about a page that can't be checked | `trouble` from `core/trouble.ts`: its words in the row (`lineOf`), its one `fix` on the row's button (`fixOf` in `ui/WatchedPages.tsx`) |
| One summary a day, or at once | "When Mini tells you" in More options, in the line under that heading before it is opened, and "Tell me right away" in the row's menu. Certain words, a price or stock are one moment the person waits for, so the form starts with right away; "anything new" starts with the summary |
| A log in Tables or Notes | The row's own menu, after Edit: Keep a log, which opens `ui/WatchLog.tsx` in a dialog. Undo of a removal brings the log back too |
| Something else done by itself | The row's own menu: When it changes, do…, where Recipes is installed ([recipes-page-change.md](recipes-page-change.md#ready-made-ones)) |
| A table kept up to date | Its row opens `ui/WatchTable.tsx` where another opens the form |
| A page behind a sign-in | "Use my sign-in…", where the form says that the page needs one, and in More options for a page in a tab. It opens a form of its own, and its rows stand last in the list, under "With your sign-in" ([watch-signed-in.md](watch-signed-in.md)) |
| Offers to watch, on or off | The menu for all pages, beside "Watch a page": Offer to watch pages ([watch-offers.md](watch-offers.md)) |
| Another way into the form | `askWatch({url, title, tabId, ask})`, filled in as far as is known. Nothing is watched until the person presses the button |

## A log

"Keep a log" on a watch builds up the page's own history, as dated rows in a CSV table or dated lines in a note. `log/core.ts` decides
what is worth a row and how it reads; `log/log.ts` keeps the rows and sends them.

* **Setting it up** is one choice: a new table, a new note, or one the person has. The new ones carry the page's name. What the page says
  now is the first row. Only the person starts, moves or stops a log; no action does it, so no agent and no other app can.
  A table needs the workspace's folder: where there is none the row offers "Set up a folder", and the log starts by itself once it is there.
* **What a row says.** Three lines or fewer are a value of their own (a rate, a place in a ranking), also a bare figure that is no "change"
  for the watch. Of a longer page it is what is new on it, or gone; with a question, the words that made it true.
* **When.** "Only when it changes" (the default), or "At every check", which also writes "No change" and "Not yet". A check that could not
  read the page writes nothing.
* **Times** are those of the time zone the log began in, as `2026-12-24 16:58`, so the rows stay in order on a journey. Once the person is
  somewhere else, the screen says whose times they are.
* **A row is never lost or doubled.** It is kept in one write before it is sent, and leaves only when Tables or Notes said that it has it.
  It is sent again with `once`, and what is there already is left out. At most 500 wait; after that the newest are left out and counted.
* **When it cannot be written** the line on the watch says why. What passes by itself (the file has changes in Tables that are not saved,
  Excel or LibreOffice has it open) is tried again at the next check. What does not (the file was moved, renamed or deleted, the note is
  in Trash or full) is told once, all such logs in one notice (`tellLogs`), and the rows go to the place the person chooses then. In quiet
  hours and Do Not Disturb the notice waits for their end ([page-updates.md](page-updates.md)), and one that went right meanwhile sends
  none. A file is never made again by itself.
* **What the person wrote stays.** Tables appends to the file ([`apps/tables/README.md`](../../apps/tables/README.md)), Notes adds under
  the last line, or under a heading of the log's own in a note that was there before. In a table, columns go by their names: the person
  may move, rename or add some.
* **The page's words are data.** In a table a cell that a spreadsheet would run begins with an apostrophe; in a note they make no link to
  another note, no tag and no code.
* A watch that was to tell once goes on when a log is started. When the watch is removed, the log ends and what was written stays.

Not to .xlsx: a worker cannot open a zip. Stored in `storage.kv`: `browser.watch.log.<id>` (the person's choice, written by the screen
alone) and `browser.watch.logged.<id>` (the rows that wait and how many were written, changed by compare-and-swap).

## Permissions

The Browser asks for two new ones in 1.49.0: `net.fetch` (`publicOnly`) and `model`. A Mini that already has the Browser asks the person
once before it takes this version.

## Not done, and known

* A page behind a sign-in cannot be watched this way: it is read as a visitor sees it. Reading it in the person's own open tab, after a yes
  for the site, is a feature apart from this one: [watch-signed-in.md](watch-signed-in.md). Nothing in this file applies to it.
* Sentences are read in English and in the languages of [watch-languages.md](watch-languages.md), whose words no native speaker has checked yet.
* The built-in engine on macOS and Windows does not hold downloads, so a page that starts one by itself while it is opened out of sight
  would put a file in Downloads.

From a review of every way Mini opens or passes on a page by itself:

* **What keeps the hidden page from a blocked site and the person's own network** is the engine: `host.webview create {stayOut}` (CONTRACT
  § 3.1), which only this page asks for. The address is refused before it is asked for, in the page and in a frame of it, and `list` says why
  (`stayedOut`). It was tried on Linux in the built-in engine and in the Chromium pack; macOS and Windows share that code and were not tried. CEF never opens this
  page, which is private, and refuses a `create` with `stayOut`. A page of a watch
  that an agent set up is also held to the sites where the organisation lets an agent act, frames in it included. Every reader of that
  list (the host, the Browser, the watcher and the Portal) reads an entry the same way, `sdk/types/agentSites.ts`; one that is not
  understood allows nothing, and the Portal, the Browser's card and `GET /api/v1/policy` (`unread`) name it.
* **Connections of the hidden page** go through a way out of its own that lives as long as the page (`engines/guarded_way.rs`): it looks the
  name up, leaves out private addresses and connects to the address it looked at. So a public name that leads to the person's own network
  reaches nothing, and pictures, scripts and requests of the page are held to it too, and to the sites the organisation blocks. An agent's list
  of sites and `https` only are asked of pages and frames, not of what they are made of: a shop's pictures come from elsewhere.

  | Where | Addresses of pages and frames | Every connection |
  | --- | --- | --- |
  | Built-in engine, Linux | yes, tried | yes, tried |
  | Built-in engine, macOS | yes, not tried | no: WKWebView takes a way out only from macOS 14, never tried here |
  | Built-in engine, Windows | yes, not tried | no: WebView2 takes one for all pages together |
  | Chromium pack, Linux | yes, tried | yes, tried |
  | Chromium pack, macOS | yes, not tried | yes, not tried; not when the system names a proxy |
  | Chromium pack, Windows | yes, not tried | no: whether the network has a proxy cannot be told |

  Behind a proxy (the environment's, or the desktop's own settings) the page keeps the engine's own way out, on every system: the proxy looks
  names up, so there the check is left to it. Peer-to-peer connections of a page (WebRTC) do not go this way.
* The same review found nothing to change in these: a recipe that a page started may not put the page's words into a command, and a Bot gets
  them marked as somebody else's; a notice's words are kept nowhere; `web.pdf` asks the organisation's rules again at each redirect; saving
  a page's files and page checks ask them of every address they open.
