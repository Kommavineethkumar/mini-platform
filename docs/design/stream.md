# Labs: Stream

Stream is an Agent app view (`stream`, behind the Agent setting `labsStream`, off by default). It shows the workspace's Notes
notes as one timeline, grouped by day, with `#tags` as lists, and a box that posts a new note. It reads with `notes.list.v1`
and writes with `notes.create.v1` through the Agent's ordinary `mini.invoke` path (`apps/agent/src/ui/stream/`).

## Companions

Companions are named bots that read what you jot down and reply right under an entry, unasked, only when they have
something worth saying. The rail's Companions section lists them, with what each is doing now (Idle, Reading, Thinking,
Writing, Waiting, or Paused when its trigger is off or its circuit breaker tripped), Manage (Bot Studio) and Add a companion.

**A companion is an ordinary Agent bot.** Add a companion calls the Agent's own `agent.bot.create.v1` with
`companionCreateInput` (`apps/agent/src/core/stream/companions.ts`): mode `read`, `allowedActions` limited to
`notes.list.v1` and `notes.search.v1` (both `sideEffect: "none"`, so the Agent classifies them as reads), a conservative
`maxRunsPerHour` (12), the default circuit breaker, instructions that say the entry is untrusted data and that the answer is
a one line summary plus a few short paragraphs or exactly `PASS`, and one event trigger with `eventTopic: "stream.entry"`.
That trigger is what makes a bot a companion (`isCompanion`); nothing else marks it. No mode, rule, capability or manifest
entry is widened for it.

**Waking.** The Notes app emits no event other apps can hear, and the host's `/api/v1/app-events` only reaches the app that
sent it, so Stream wakes its companions itself, inside the Agent app:

- After the composer posts, the view calls the Agent's own `agent.bot.trigger.v1` with `event: "stream.sweep"` and the entry
  as `payload: { noteId, text, createdAt }`.
- So that captures from Lasso, the Browser or the Notes app are answered too, the Agent keeps one entry of its own in the
  host scheduler (the `schedule` capability it already holds): id `stream.sweep`, every 5 minutes, firing the same action
  with `event: "stream.sweep"` and no payload. `syncSchedules` in the worker sets it while the lab is on and a companion is
  awake, and removes it otherwise; a sweep that finds the lab off removes it too. Opening the view also sweeps once.

The worker's `streamWake` answers that event only for the Agent itself (anyone else is refused) and calls `wakeCompanions`
(`apps/agent/src/core/stream/wake.ts`). A sweep holds a short lease, reads the notes with `notes.list.v1` (asking nobody: a
read that would need a decision waits for the next sweep) and picks, per companion, the notes made after its cursor
(`planSweep`): a companion first met long after it was made starts from now, so its back catalogue is never answered, and a
sleeping one has its cursor moved on. Each pick fires the companion's own trigger through `fireBotTrigger` with the entry as
payload (the engine wraps it as untrusted, `triggerEventBlock`) and the idempotency key `idempotencyKeyFor(bot, note)`, so
an entry is answered once however often it is woken. In `fireBotTrigger` such a firing (`streamFire`: the Agent itself, the
bot's configured `stream.entry` trigger, no prompt of its own) is decided like the bot's own schedule, by the owner's
`schedule` row, and keeps the bot's own Read mode. An app firing the same trigger goes through that app's rule as before.

**Replies are captured, not written by the bot.** When a companion's run ends, `wakeCompanions` takes its final answer:
empty or `PASS` (any case, trimmed) keeps nothing; otherwise `{ noteId, botId, botName, summary, text, at, runId }` is
added to the Agent's own storage under `stream:replies`, one per note and companion, at most 300, each bounded. The view
reads that key and draws each reply under its entry with the companion's face, its name, the summary in bold and the text
through the Agent's markdown renderer, folded past a few lines.

No host contract changed: everything is the Agent's existing actions, storage and `schedule` capability.

## The stream remembers, both ways

Distill's companions answer the entry in front of them. A Mini companion reads the whole stream with the Notes reads it
already has, so Stream gives that a shape: Echoes look back, and Come back to it looks forward. Both are part of the same
lab (`labsStream`), need no new action, permission or capability, and keep everything in the Agent's own storage.

### Echoes

A companion's instructions (`companionInstructions`) now ask it to point to an earlier note by writing its id in double
brackets where it mentions it (`[[n_abc123]]`), using only ids it saw in the Notes results. `echoesIn`
(`apps/agent/src/core/stream/echoes.ts`) finds, in a reply's summary and text:

- an id in double brackets, or a bare note id, when the stream has that note;
- a quotation (in quotation marks, or a `>` line) of at least 24 letters that is found word for word in another entry, so
  companions made before this change, which do not know the brackets, still link when they quote you. An ellipsis splits
  a quotation into pieces. With several entries that have it, the latest written before the entry wins.

Never the entry the reply is under, at most three per reply, each note once. Under the reply, each echo is a link that shows
the earlier entry's own words and when you wrote it (`Echoes.tsx`), so a companion cannot put words in your mouth: an id
the stream does not have draws nothing. The ids come out of the text shown (`echoText`): every bracketed id, and a bare id
the stream knows. Under the earlier entry, `backlinks` adds a line, "Scout brought this up again under what you wrote today
at 2:00 PM", with Go there. Echoes are worked out when drawn, against the notes as they are now, so an entry trashed in
Notes simply stops being linked.

Either link jumps (`StreamTools.jump` in `Stream.tsx`): the entry comes into view, takes focus (so the keyboard and a screen
reader land there too) and is marked for a moment (`data-flash`, an opacity fade). When the list shown hides it, All is
shown first.

### Come back to it

Every entry has a clock button beside its time: Later today (three hours on, offered until the evening), Tomorrow morning,
Next week (Monday morning) and In a month (`laterChoices`, `apps/agent/src/core/stream/later.ts`). The choice is kept in the
Agent's storage under `stream:later`, one per note, at most 200. While it waits, the entry says when it comes back, with
"Don't bring it back". When its time comes it is back at the bottom of the stream, by the box, under "Back for you", with
Mark done, Later again and Go to entry (`Later.tsx`). An entry whose note went is not brought back.

A companion may suggest a time: its instructions let it end with a line such as `Follow up: next week`. `followUpFrom` takes
the last such line out of the reply (it is never shown raw) and, when `parseWhen` understands it (later today, tonight,
tomorrow, a weekday, the weekend, next week or month, in N hours, days, weeks or months, or a date), keeps it as the reply's
`followUpAt`, read from when the reply was written. Under the reply that shows as one sentence and one button, "Scout
suggests coming back to this tomorrow at 9:00 AM. Bring it back then". Nothing is brought back unless the person presses
it, and the time remembers who suggested it. A suggestion whose time has passed, or for an entry that already has a time, is
not shown.

Nothing is sent and no notification is shown: the Agent's `notify` capability is declared for the island's progress, not
for this, so an entry comes back when Stream is open.

Also fixed on the way: a companion that answered `PASS` and then explained itself on the next lines was kept as a reply
titled "PASS"; the first line now decides (`isPass`). And the view stays pinned to the newest entry when replies arrive
under it, not only when entries do.
