# A page a team watches together

Status: designed and written 2026-12-24. It needs the page watcher ([page-watch.md](page-watch.md)) for the look itself.

Several people often wait for the same page: a results page, a price, a visa slot, a status page. One watch serves them all. The page is
asked for once, whoever asked to be told is told, and, if somebody wants that, a change becomes one task on the Board.

## What a person sees

- **"Watch with the team…"** in the Browser's More menu, beside "Add to team reading list…". The dialog has the name, the address as the
  team gets it, what anyone sees on the page now, "Only for these words (optional)", how often, and "Add a task to the Board when it
  changes". One press adds it.
- **"Watched pages"** on the Team side of Read later: what changed last, whose computer looked and when, and who is told. A row has
  one button, "Tell me too", until the person is told. Check now, Edit, Stop telling me and Remove for everyone are behind its More.
- **A notice** when a page changed, on the Mini of each person who asked to be told. Several at once are one notice.

## Whose computer looks

There is no server that looks. The computers of the people who are told do it, one at a time:

1. Every five minutes each of those computers reads the room (a worker's schedule, so also with the Browser closed).
2. When a page is due, one computer takes it for three minutes. The write is bound to what was read (`ifSeq`), so of two that begin at
   once the Portal refuses the second, and the site is asked once.
3. The computer that looked last goes on looking, because it compares like with like. Another takes over when it is late by a quarter of
   the pace (15 minutes at the least, an hour at the most): Mini was closed, or the computer sleeps.

When all of them are off nobody looks, and the row says so: "Last checked 5 h ago. It is checked while Mini is open on the computer of
someone who is told". The first one to come back looks at once. A watch that nobody is told of is not looked at.

## Cases

| Case | What happens |
|---|---|
| Two people edit one watch | The second save is refused by the Portal and the dialog says what the other one saved. Save again to use one's own. Nothing is merged behind anybody's back. |
| The address or the words are changed | What was seen before no longer counts (`aimOf`), and the next look starts afresh. A new name or pace keeps it. |
| Somebody removes it while a page is loading | The late answer is refused and nothing comes back. |
| Somebody leaves the team | Their Mini gets "not found" from the Portal at its next round and takes its schedule away. Their computer no longer looks, so another one takes over, also of a watch they set up. Their name stays among those who are told until the watch is removed. |
| A viewer or guest | Sees the list and what changed. The Portal lets them write nothing, so they are not told and their computer does not look. |
| The page asks for a sign-in | It is said in the dialog and can't be added. When it begins to later, the row says "The page asks for a sign-in, so it can't be checked for the team", and that is never a change. |
| The page shows each person something different | It is always looked at signed in nowhere, so nobody's own version is shared. A page can still differ by place or language. When another computer took over and a watch for any change differs, it says "May have changed", keeps the new version to compare with, and makes no task. A watch for words is sure on any computer. |
| A page keeps failing | It is tried again at its pace, then less and less often, down to once a day. |

## One change, one task

Only a person turns this on, by the tick in the dialog, and everyone sees that it is on. A change remembers whether it was on when it was
found, so ticking it later makes no task of an old one.

1. Any computer of someone who is told may make it. It first reads the Board: where there is none, somebody else's does it.
2. It takes the change (`k:<watch>`, bound with `ifSeq`), makes the task, and writes down which one it is.
3. Mini closed in between, or the answer was lost: five minutes later another computer looks for the task on the Board by the line that
   says when the change was seen. It is made only when it is not there. When the Board can't say, nobody tries again, and the row says to look.
4. While the task of an earlier change is open there is no second one, so a page that changes every hour does not fill the Board.

A change that could not become a task within a day stays a change.

## The room

`team-watches`, app `dev.mini.browser`, in the workspace or project. A room of its own: how a watch stands is written with every look.

| Entry | Written by | Holds |
|---|---|---|
| `w:<id>` | whoever saved it last | address, name, words, pace, task or not |
| `c:<id>` | the computer that looked | when, when next, what was there, up to five changes, what is wrong |
| `f:<person>` | that person | the watches they are told of |
| `k:<id>` | the computer that made it | the task of the latest change |

An entry counts only when the Portal says that the person named in it wrote it, and every field is checked on the way in
(`core/teamWatches.ts`). At most 50 watches in a place. A worker can't open a room through the SDK, so the round uses the Portal's own route for
this room through `portal.api`, which the Browser has already (`teamWatchRun.ts`).

What a teammate with a changed Mini could do is write a change that was not there. It is then told to the others as any words of a
teammate are, in that teammate's name on the row.

No agent can add, change or run a team's watch: the two actions answer only the Browser itself.

## Not done

- Telling people without Mini open. Nothing runs outside their computers.
- Watching a page behind a sign-in for a team.
- Finding out by itself that somebody left, to take their name off the row.
