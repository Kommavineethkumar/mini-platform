# My tasks everywhere

Labs, off by default: Board's setting `labsEverywhere`. My tasks answers "what do I have to do" for one organisation. A person
has several workspaces, personal ones on this device and organisations on one or more accounts. With the lab on, the same panel
answers for all of them, in one list.

## What the person sees

* **Here | Everywhere** in the panel's head, only when there is more than one place to look. The choice is remembered on this device
  for each workspace: a personal workspace starts with Everywhere, an organisation's with Here. **Here** is My tasks as it is without
  the lab (`MyTasks.tsx`, `PersonalTasks.tsx`), so finishing a task in place and handing work over are there.
* **By day first**: Overdue, Today, Upcoming, No date, as in My tasks. A group folds after eight rows. The arrow keys, Home and End go from task to task. Each row has a coloured dot and
  the name of its workspace (and project). The organisation's name is added only where two places share a name.
* **A chip for each place**, with a count, once three or more places have tasks. Pressing one shows only that place; again shows all.
* **A press opens the task on its own board.** The shell's `openView` with a `context` moves the window to that workspace, for a
  personal workspace as for an organisation's; it cannot yet open a pane beside for an app. The list says so in one line, and
  each such row in its tooltip.
* **Quick add** still adds to the board in front, and says which that is.
* While Mini is **locked or presenting**, only the workspace in front shows, so another organisation's titles never appear.

## Where the data comes from

| Place | Read from | Kept |
| --- | --- | --- |
| Which workspaces there are | `storage.person` op `contexts` | no |
| An organisation, once for each account | `GET /orgs/{org}/tasks?assignee=me` as that account | in the view's memory only |
| The personal board in front | the list My tasks reads itself | as always |
| Another personal board | its digest in `storage.person` | on this device |

Each place is asked by itself, with 20 seconds to answer. One that fails says so by name with Try again; the others show
meanwhile. What was read before stays, unless the portal says it is not the person's to see.

## The digest

`storage.kv` belongs to one workspace, so no other workspace can read a personal board. Board therefore keeps
`open-tasks/v1/<workspace id>` in `storage.person`:

```ts
{ v: 1, at, total, tasks: [{ id, title, column, due, updatedAt }] } // at most 200, dated tasks first
```

* It holds the tasks "My open tasks" counts: not done, not a bot's, not an untouched starter card. No notes, no comments.
* Every save of a personal board goes through its store's `set` or `compareExchange`. `followSaves` (`apps/teamboard/src/digest.ts`)
  watches those two, for the view and the worker alike. The view waits 400 ms and reads the board again before it writes; the worker writes before its
  action answers. Neither can fail or change the save.
* Never written from an organisation's workspace. The host refuses that too, and Board does not pass `aboutMe`.
* With the lab off nothing is written, and the worker does not touch the store. A personal board that opens with it off, and any Board
  view that sees it turned off, takes every digest away. The digest of a deleted
  workspace goes the next time the list is read.
* A board joins once it was opened (or changed) with the lab on. Until then the list names it and says how.

`storage.person` is not granted automatically. Without it, My tasks works as before and says in one line why no other place shows.

## Files

`everywhere.ts` (pure: places, digests, merging, names), `digest.ts` (keeping digests), `viewDigest.ts` and `boardStore` in
`worker.ts` (the two sides), `useEverywhere.ts` (reading), `EverywhereList.tsx` (the list), `walkRows.ts` (its arrow
keys, shared with My tasks). The day groups are `dueGroups.ts`, one for every list of My tasks.
