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
