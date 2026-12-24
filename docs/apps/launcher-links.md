# A web link in the launcher

Paste a link in the launcher, anywhere in Mini, and choose what to do with the page. The Browser does not have to be open, and it is not opened for you. Nothing starts from the paste: every row waits for Return.

## What you see

| In the field | First rows |
| --- | --- |
| `https://example.com/plans` | Open example.com/plans, then Snooze until tomorrow at 9:00 AM |
| `snooze https://example.com/plans` | Tomorrow, tonight, the weekend, next week, a time of your own |
| `snooze https://example.com/plans friday 9am` | Snooze until Friday at 9:00 AM |

A pasted link shows two rows, never every command. The other times are one key away: Actions (⌘K or Ctrl+K) on either row, or Tab on the snooze row for a day and a time. The notice afterwards has Undo.

A time is read as in "remind me …" (`ui/shell/src/state/quickAdd.ts`). Words that are not one time open the form, and are never guessed at.

## What the Browser does

`browser.page.snooze.v1 {url, until}` adds an ordinary snoozed tab that was never loaded, in the profile new tabs open in, and comes back by the same schedule as any other. A page that waits already takes the new time. `browser.page.snooze.undo.v1` takes it back while it still waits for the time it was given, and only for the person.

## Links that are never kept

A link with a user name, a password, a sign-in or one-time code, or a signed token in it can only be opened. `carriesSignIn` in `sdk/types/pageAddress.ts` decides, for the launcher and again in the Browser's action. Only `http` and `https` links count as web links.

## Adding a choice

`ui/shell/src/frame/palette/linkChoices.ts` makes the rows. A choice is offered only while an app that is here lists its action. A pasted link keeps to two rows: what is new goes in Actions, and behind a word typed before the link.
