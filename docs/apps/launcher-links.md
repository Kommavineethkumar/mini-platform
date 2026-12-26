# A web link in the command bar

Paste a link in the command bar, anywhere in Mini, and choose what to do with the page. The Browser does not have to be open, and it is not opened for you. Nothing starts from the paste: every row waits for Return.

## What you see

| In the field | First rows |
| --- | --- |
| `https://example.com/plans` | Open example.com/plans, then Watch this page for changes |
| `Hi Sam, see https://example.com/plans. Thanks!` | The same two, under "Link in this text" and with the address |
| `snooze https://example.com/plans` | Tomorrow, tonight, the weekend, next week, a time of your own |
| `snooze https://example.com/plans friday 9am` | Snooze until Friday at 9:00 AM |
| `snooze https://example.com/plans every monday 9am` | Bring it back every Monday at 9:00 AM |
| `watch https://example.com/plans` | Watch this page for changes, every hour |
| `watch https://example.com/plans when it says "Book now" every day` | Watch this page for those words, every day |
| `get https://example.com/plans price of a day pass` | Get from this page: price of a day pass |

A pasted link shows two rows, never every command. The second is what this person does most with a link: watching it, snoozing it until tomorrow, or getting one thing from it. The rest is one key away: Actions (⌘K or Ctrl+K) on either row, or Tab for a day, a time and whether it repeats, for what to look for and how often, or for what is wanted from the page. The notice afterwards has Undo.

A link is also found in a message that was pasted, when it is the only one there. Words that ask to make something, such as "remind me to read …", keep their place before it.

A time is read as in "remind me …" (`ui/shell/src/state/quickAdd.ts`). Every day, days of the week and a day of the month can repeat. What a snooze cannot keep, such as every hour, and words that are not a time open the form, and are never guessed at.

## What the Browser does

`browser.page.snooze.v1 {url, until, repeat?}` adds an ordinary snoozed tab that was never loaded, in the profile new tabs open in, and comes back by the same schedule as any other. A page that waits already takes the new time. `repeat` is the rule of any repeating snooze (`sdk/types/snoozeRepeat.ts`), `until` its first time; without it, a page that has a rule keeps it. `browser.page.snooze.undo.v1` takes it back, an earlier time and rule included, while it still waits for the time it was given, and only for the person.

Watching is the Browser's page watcher ([page-watch.md](../design/page-watch.md)): `browser.watch.create.v1`. The command bar asks once before it starts, and says what Mini will do. Words of the person's own go to `browser.watch.plan.v1` first, which sets nothing up; when they need the AI service, the question says that the page's text goes there.

Getting one thing from a page is the Browser's too ([page-answers.md](../design/page-answers.md)): `browser.page.answer.v1`. The page is read once, out of sight and signed in nowhere, after one question or the form's own press. The answer is a notice with the page's own words in quotes and a way to open the page; it stays for a minute and is kept nowhere. When Mini cannot find it by itself, the notice offers the AI service, and only that press sends the page's text there.

## Links that are never kept

A link with a user name, a password, a sign-in or one-time code, or a signed token in it can only be opened: it is not snoozed, watched or read. `carriesSignIn` in `sdk/types/pageAddress.ts` decides, for the launcher and again in the Browser's action. Only `http` and `https` links count as web links.

## Adding a choice

`ui/shell/src/frame/palette/linkChoices.ts` makes the rows. A choice is offered only while an app that is here lists its action. A pasted link keeps to two rows: what is new goes in Actions, and behind a word typed before the link.
