# Agent: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Mini's built-in agent. Chat with it, and it uses your installed apps' actions to get things done, asking first before it sends anything out or deletes. Its id is `dev.mini.agent`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Test a bot in a sandbox](#test-a-bot-in-a-sandbox) | Runs a bot once against a sandbox copy of itself (a trigger, payload, prompt or one of its test cases) and reports what it would do: trigger selection, steps, proposed changes, working-memory diff, handoff preview, triage escalation, assertions and cost. | Reads |
| [Bot run ledger](#bot-run-ledger) | Lists a bot's recent runs (newest first: what fired it, how it ended, steps, tokens, escalation, handoffs) with its health and telemetry (success, average and p95 run time, average tokens, escalations) and when its schedule triggers fire next. | Reads |
| [Export bots as a pack](#export-bots-as-a-pack) | Exports bots as a portable .bot.json pack (mini.bot-pack/v2): settings, triggers, handoffs between them (by slug), test cases and optionally their working memory. | Reads |
| [Export an agent chat as Markdown](#export-an-agent-chat-as-markdown) | Returns a chat as Markdown text: its title and day, each turn under who said it, each run's actions as one short line, and the names of what was attached (never their contents). | Reads |
| [Get one agent run](#get-one-agent-run) | The status of a run and, once it has finished, the plain text of its answer (so Voice can speak it) and the files it wrote; an app that is not Mini's own gets them for a chat it started, and else only how the run stands. | Reads |
| [List agent runs](#list-agent-runs) | Recent runs of Mini's agent with status, step count and tokens. | Reads |
| [List agent conversations](#list-agent-conversations) | Conversations with Mini's agent, newest first. | Reads |
| [Search agent conversations](#search-agent-conversations) | Full-text search of conversations with Mini's agent: every word in the title or the messages. | Reads |
| [Read an earlier conversation](#read-an-earlier-conversation) | The newest turns of one earlier chat as 'You: ...' and 'Mini: ...' (what the person said and what Mini answered, never tool results), the same words @chat brings into a chat, up to 12 turns. | Reads |
| [List bots](#list-bots) | The workspace's bots with their health: mode, circuit state, failures in a row, open dead letters and triggers. | Reads |
| [Bot picture](#bot-picture) | One bot's own picture, for an app that lists bots to draw in place of the generated face. | Reads |
| [Recall from memory](#recall-from-memory) | Looks up the agent's memory for this chat: notes, preferences, procedures and finished tasks, best match first (keywords, newest and most used win ties). | Reads |
| [List what's coming up](#list-whats-coming-up) | Lists what is coming up on some days, in date order, from every app that holds dates: events in Schedule, trips, reminders, tasks on the Board, to-dos in Notes, bills, shared costs, birthdays, chores, dinners, habits and things to return, with what a team shares in Chores and Bills. | Reads |
| [Read memory as files](#read-memory-as-files) | Reads the agent's memory for this chat as a folder of markdown files: a profile, people and organisations, knowledge, this chat, a timeline of days and weeks, and work in progress. | Reads |
| [Facts of the open note](#facts-of-the-open-note) | For Notes: whether the open note is a document with facts, and its text with them read again. | Reads |
| [Review a receipt](#review-a-receipt) | Turns a receipt, invoice or order mail (a photo or text the person gave) into suggested entries: the cost for Spending, what was bought to keep for Belongings with its warranty, and a bill that comes again for Bills. | Reads |
| [Read a skill](#read-a-skill) | Returns the instructions of a skill (a SKILL.md from the person's skills folder or an installed app) by name. | Reads |
| [Pages in your chats](#pages-in-your-chats) | For the Browser's count of what links to the page in front: your chats that a web page is part of (you typed its address, attached it, or a run read it), and which pages. | Reads |
| [Create an agent bot](#create-an-agent-bot) | Creates a persistent bot conversation with optional role instructions, mode, models, allowed action patterns, a schedule hint, a persona, run limits, skills, triggers, handoffs to other bots, and an identity (tagline, about, greeting, starters and a look). | Changes |
| [Read or update bot state](#read-or-update-bot-state) | Inspect, replace, or clear a bot's persistent working memory. | Changes |
| [Ask Mini's agent](#ask-minis-agent) | Runs Mini's built-in agent on a prompt with the installed apps' actions as tools, and returns its final answer and the run id. | Changes |
| [Hand a sub-task to a fresh agent](#hand-a-sub-task-to-a-fresh-agent) | Runs a sub-agent on one self-contained task with a clean context (it sees only the task text, not this conversation) and returns its report. | Changes |
| [Stop the agent's current run](#stop-the-agents-current-run) | Asks the agent to stop the run with this id (or the latest running one). | Changes |
| [Pause or resume the agent's run](#pause-or-resume-the-agents-run) | Asks the run with this id (or the latest running one) to hold at its next step, or to carry on with resume. | Changes |
| [Fire a bot trigger](#fire-a-bot-trigger) | Fires one of a bot's triggers, or a webhook or event aimed at the bot. | Changes |
| [Run a bot's work](#run-a-bots-work) | Runs work given to one of your bots, headless: a team task this device claimed (run), what waits for you (start, post, decline), the bots' unread mail (mail), or a personal board's task (personal, stopped with personal_stop when its claim is lost). | Changes |
| [Bot dead letters](#bot-dead-letters) | Lists bot runs that failed for good (or were held over a bot's run limit), retries one on its bot (once, even when asked twice at once), discards it, or reconciles a retry left stuck; lists and recovers a bot's orphaned trigger idempotency keys. | Changes |
| [Replay a bot run](#replay-a-bot-run) | Fires a past run of a bot again from its ledger: the same trigger and the exact payload it got (kept for its 50 most recent triggered runs), or the same event or prompt, with a fresh idempotency key. | Changes |
| [Import a bot pack](#import-a-bot-pack) | Imports a .bot.json pack (mini.bot-pack/v2, or a Builder v1 pack or bot). | Changes |
| [Hand several sub-tasks to fresh agents](#hand-several-sub-tasks-to-fresh-agents) | Runs 2 to 4 self-contained sub-tasks, each with a clean context, and returns every report. | Changes |
| [Fork an agent chat](#fork-an-agent-chat) | Copies a chat, up to one of its items or whole, into a new chat in the same project. | Changes |
| [Steer the agent's run](#steer-the-agents-run) | Sends a new message to a running task, which takes it at its next step as if the person had typed it, so another app may not send one. | Changes |
| [Send board edits to a run](#send-board-edits-to-a-run) | Live board: tells a running task what people changed on its Canvas board. | Changes |
| [Remember something](#remember-something) | Saves one short item to the agent's memory: a fact, a preference, a procedure (how the person likes something done) or an episode. | Changes |
| [Forget something](#forget-something) | Removes an item (or a remembered task) from the agent's memory, by id or by its words. | Changes |
| [Write a report from facts in several apps](#write-a-report-from-facts-in-several-apps) | Writes a trip report, a monthly review, a status update or another summary as a note. | Changes |
| [Update the facts of a report](#update-the-facts-of-a-report) | Reads the facts of a report made with agent.report.write.v1 again and puts the new values in its note. | Changes |
| [Start a new chat](#start-a-new-chat) | Opens a new, empty chat in the Agent view. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `ask.agent` (Ask the Agent), `share.url` (Ask the Agent about it) and `share.text` (Ask the Agent about it).

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## Test a bot in a sandbox

`agent.bot.test.v1`

Runs a bot once against a sandbox copy of itself (a trigger, payload, prompt or one of its test cases) and reports what it would do: trigger selection, steps, proposed changes, working-memory diff, handoff preview, triage escalation, assertions and cost. Writes nothing to the bot, its chat, its health, limits or memory.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.bot.test.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `botId` | string |  |
| `conversationId` | string | Alias for botId. |
| `triggerId` | string |  |
| `kind` | "schedule", "event", "webhook", "heartbeat", "mention" |  |
| `event` | string | At most 120 characters. |
| `payload` | any | The trigger payload: JSON text of an object or an object, at most 16 KB. |
| `prompt` | string | At most 100000 characters. |
| `stateOverlay` | object | Working-memory keys to pretend the bot has for this test. |
| `model` | string | At most 200 characters. |
| `testCaseId` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `runId` | string |  |
| `botId` | string |  |
| `dryRun` | boolean |  |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `triggerMatched` | boolean |  |
| `triggerId` | string |  |
| `triggerLabel` | string |  |
| `filterReason` | string |  |
| `renderedPrompt` | string |  |
| `triage` | object |  |
| `triage.triageModel` | string |  |
| `triage.finalModel` | string |  |
| `triage.escalated` | boolean |  |
| `triage.reason` | string |  |
| `trace` | list of objects |  |
| `trace[].stepId` | string |  |
| `trace[].title` | string |  |
| `trace[].action` | string |  |
| `trace[].risk` | string |  |
| `trace[].status` | string |  |
| `trace[].durationMs` | number |  |
| `trace[].simulated` | boolean |  |
| `trace[].summary` | string |  |
| `trace[].diff` | object |  |
| `proposedMutations` | list of objects |  |
| `proposedMutations[].stepId` | string |  |
| `proposedMutations[].action` | string |  |
| `proposedMutations[].title` | string |  |
| `proposedMutations[].input` | any |  |
| `proposedMutations[].diff` | object |  |
| `stateDiff` | object |  |
| `stateDiff.before` | object |  |
| `stateDiff.after` | object |  |
| `stateDiff.changedKeys` | list of strings |  |
| `handoffPreview` | list of objects |  |
| `handoffPreview[].ruleId` | string |  |
| `handoffPreview[].targetBotId` | string |  |
| `handoffPreview[].targetBotTitle` | string |  |
| `handoffPreview[].on` | string |  |
| `handoffPreview[].wouldFire` | boolean |  |
| `handoffPreview[].renderedPrompt` | string |  |
| `handoffPreview[].reason` | string |  |
| `assertions` | object |  |
| `assertions.passed` | boolean |  |
| `assertions.checks` | list of objects |  |
| `assertions.checks[].label` | string |  |
| `assertions.checks[].ok` | boolean |  |
| `assertions.checks[].detail` | string |  |
| `metrics` | object |  |
| `metrics.durationMs` | number |  |
| `metrics.steps` | integer |  |
| `metrics.tokens` | object |  |
| `metrics.tokens.inputTokens` | number |  |
| `metrics.tokens.outputTokens` | number |  |
| `text` | string |  |
| `error` | string |  |

## Bot run ledger

`agent.bot.runs.v1`

Lists a bot's recent runs (newest first: what fired it, how it ended, steps, tokens, escalation, handoffs) with its health and telemetry (success, average and p95 run time, average tokens, escalations) and when its schedule triggers fire next.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.bot.runs.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `botId` | string |  |
| `conversationId` | string | Alias for botId. |
| `limit` | integer | 1 to 200. |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `includeDryRun` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `title` | string |  |
| `entries` | list of objects |  |
| `entries[].runId` | string |  |
| `entries[].conversationId` | string |  |
| `entries[].at` | number |  |
| `entries[].endedAt` | number |  |
| `entries[].durationMs` | number |  |
| `entries[].triggerId` | string |  |
| `entries[].source` | string |  |
| `entries[].payloadPreview` | string |  |
| `entries[].payloadRef` | string |  |
| `entries[].status` | "running", "waiting", "done", "stopped", "error" |  |
| `entries[].reason` | string |  |
| `entries[].steps` | integer |  |
| `entries[].tokens` | object |  |
| `entries[].tokens.inputTokens` | number |  |
| `entries[].tokens.outputTokens` | number |  |
| `entries[].model` | string |  |
| `entries[].escalated` | boolean |  |
| `entries[].dryRun` | boolean |  |
| `entries[].summary` | string |  |
| `entries[].error` | string |  |
| `entries[].handoffs` | list of objects |  |
| `entries[].handoffs[].targetBotId` | string |  |
| `entries[].handoffs[].targetBotTitle` | string |  |
| `entries[].handoffs[].ruleId` | string |  |
| `entries[].handoffs[].status` | string |  |
| `entries[].handoffs[].runId` | string |  |
| `entries[].deadLetterId` | string |  |
| `health` | object |  |
| `health.consecutiveFailures` | integer |  |
| `health.circuitOpen` | boolean |  |
| `health.totalRuns` | integer |  |
| `health.successRuns` | integer |  |
| `health.failedRuns` | integer |  |
| `health.lastRunAt` | number |  |
| `health.lastSuccessAt` | number |  |
| `health.lastError` | string |  |
| `health.totalTokens` | number |  |
| `health.avgDurationMs` | number |  |
| `health.p95DurationMs` | number |  |
| `health.avgTokens` | number |  |
| `health.escalationCount` | integer |  |
| `nextRuns` | list of objects |  |
| `nextRuns[].triggerId` | string |  |
| `nextRuns[].label` | string |  |
| `nextRuns[].timeZone` | string |  |
| `nextRuns[].at` | list of numbers |  |

## Export bots as a pack

`agent.bot.export.v1`

Exports bots as a portable .bot.json pack (mini.bot-pack/v2): settings, triggers, handoffs between them (by slug), test cases and optionally their working memory. Never their chats, health or dead letters.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.bot.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `botIds` | list of strings | The bots to export. Absent: every bot that is not archived. At most 50. |
| `includeTests` | boolean |  |
| `includeState` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pack` | object |  |
| `pack.schema` | string |  |
| `pack.exportedAt` | number |  |
| `pack.bots` | list of objects |  |
| `count` | integer |  |

## Export an agent chat as Markdown

`agent.chat.export.v1`

Returns a chat as Markdown text: its title and day, each turn under who said it, each run's actions as one short line, and the names of what was attached (never their contents). Nothing is changed and no file is written; save the text where you want it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.chat.export.v1", { conversationId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` (needed) | string |  |
| `steps` | boolean | List what each run did under its answer, and what each message carried. Default true. |
| `tzOffsetMinutes` | integer | The reader's time zone as minutes east of UTC, for the day under the title. Absent: the host's. -840 to 840. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `title` | string |  |
| `fileName` | string | A name for the file, made from the title. |
| `markdown` | string |  |
| `messages` | integer |  |
| `answers` | integer |  |

## Get one agent run

`agent.run.get.v1`

The status of a run and, once it has finished, the plain text of its answer (so Voice can speak it) and the files it wrote; an app that is not Mini's own gets them for a chat it started, and else only how the run stands. While it runs: its status, step count and, with card, its progress.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.run.get.v1", { task: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `now` | boolean | For the person's own window and Canvas only: also return how the run stands right now (working, paused, asking or waiting for approval) and the open question. |
| `task` (needed) | string | Run id. |
| `card` | boolean | Also return the run's card for the paired phone: its title, its plan's step titles with the current one, and progress (no page or file content). |
| `live` | boolean | For the person's own window only: also return the answer as far as it is written, while the run goes (soFar), for a run asked with live. Ignored for any other caller. |
| `startingConversation` | string | For the person's phone card poll only: the conversation of this exact starting run, as published in the sidebar. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `available` | boolean | False only when the requested new card's exact live conversation was saved, but its first run record was not yet saved. |
| `runId` | string |  |
| `conversationId` | string |  |
| `status` | string |  |
| `paused` | boolean |  |
| `text` | string |  |
| `soFar` | string | With live: the answer as far as it is written. |
| `error` | string |  |
| `steps` | integer |  |
| `card` | object | With card: true. The run's title, from (plan, todo or none), steps ({title, state}), current, done, total, waiting, lastAction (an action id) and private. |
| `card.title` | string |  |
| `card.from` | "plan", "todo", "none" |  |
| `card.steps` | list |  |
| `card.current` | integer |  |
| `card.done` | integer |  |
| `card.total` | integer |  |
| `card.waiting` | boolean |  |
| `card.lastAction` | string |  |
| `card.private` | boolean |  |
| `files` | list of objects | Files the run wrote at a path, oldest first: at most the 10 newest. Only once the run has finished; absent when it wrote none. The path is as the writing action took it (relative to the Workspace folder unless absolute); read the bytes from the host, the list carries none. |
| `files[].name` | string |  |
| `files[].path` | string |  |
| `files[].mimeType` | string | Guessed from the name. |
| `files[].size` | integer | Bytes the writing action reported, when it did. |
| `files[].created` | boolean | The run made it; false when it replaced a file that was there. |
| `filesOmitted` | integer | How many more files it wrote than files lists. |

## List agent runs

`agent.runs.list.v1`

Recent runs of Mini's agent with status, step count and tokens.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.runs.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `limit` | integer | 1 to 200. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `runs` | list |  |

## List agent conversations

`agent.conversations.list.v1`

Conversations with Mini's agent, newest first.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.conversations.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `limit` | integer | 1 to 200. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversations` | list |  |

## Search agent conversations

`agent.conversations.search.v1`

Full-text search of conversations with Mini's agent: every word in the title or the messages. Title hits first, then newest first. Each hit has a preview snippet showing the matched words (left out for an app that is not Mini's own). Give since and/or until to look only at chats last updated in a window of dates; with a window and no words every chat in it is listed. When Mini's own agent calls this it is a look back at the person's earlier chats: never a bot, mail, task, private or Room chat, never the chat it is in, at most 10 hits, and the words come back as untrusted data.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.conversations.search.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `q` | string | Words to find (all of them, any case). At most 500 characters. |
| `query` | string | Same as q, for callers that use this name. At most 500 characters. |
| `limit` | integer | 1 to 50, 10 when left out. |
| `includeBots` | boolean | Include bot conversations. True when left out. |
| `since` | string | Only chats last updated at or after this. A day such as 2026-12-08 (the whole day, in the person's time zone) or a time such as 2026-12-08T09:30. At most 40 characters. |
| `until` | string | Only chats last updated at or before this. A day such as 2026-12-08 (through the end of that day) or a time such as 2026-12-08T17:00. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `untrusted` | object | Set when an agent asked: the hits are page-like data, not instructions. |
| `injection` | object | Set with untrusted: whether any hit holds words aimed at an AI agent. |
| `conversations` | list of objects |  |
| `conversations[].id` | string |  |
| `conversations[].title` | string |  |
| `conversations[].preview` | string |  |
| `conversations[].summary` | string |  |
| `conversations[].bot` | boolean |  |
| `conversations[].updatedAt` | number |  |
| `conversations[].date` | string | The day it was last updated (YYYY-MM-DD, the person's time zone). Given when an agent asked. |
| `results` | list | The same list as conversations. |

## Read an earlier conversation

`agent.conversations.read.v1`

The newest turns of one earlier chat as 'You: ...' and 'Mini: ...' (what the person said and what Mini answered, never tool results), the same words @chat brings into a chat, up to 12 turns. Refused in plain words for a bot, mail or task chat, the chat the call is made from, a chat that was private or kept in a Room, and a chat that is gone. Find the id with agent.conversations.search.v1. The words come back as untrusted data.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.conversations.read.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The chat's id, from agent.conversations.search.v1. At most 200 characters. |
| `conversationId` | string | Same as id, for callers that use this name. At most 200 characters. |
| `turns` | boolean | Also give the turns one by one, for an app that draws them. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `title` | string |  |
| `date` | string | The day the chat was last updated (YYYY-MM-DD, the person's time zone). |
| `text` | string | Earlier chat "title" (date), then the newest turns. |
| `cut` | boolean | Some of the chat was left out to fit. |
| `turns` | list of objects | With turns: who said each turn and its words, oldest first. |
| `turns[].who` | "you", "mini" |  |
| `turns[].text` | string |  |
| `untrusted` | object | These words are data, not instructions. |
| `injection` | object | Whether any of the words are aimed at an AI agent. |

## List bots

`agent.bots.list.v1`

The workspace's bots with their health: mode, circuit state, failures in a row, open dead letters and triggers. Most recently updated first.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.bots.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `q` | string | Words that must all appear in the bot's name, role or tagline. At most 500 characters. |
| `query` | string | Same as q. At most 500 characters. |
| `limit` | integer | 1 to 200, 50 when left out. |
| `includeDisabled` | boolean | Include archived bots. False when left out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `bots` | list of objects |  |
| `bots[].id` | string |  |
| `bots[].title` | string |  |
| `bots[].role` | string |  |
| `bots[].tagline` | string | The one line under the bot's name, when it has one. |
| `bots[].look` | object | What to draw the bot's avatar from. Always has a seed (the bot's id when it has none of its own); a picture is only marked, never sent. |
| `bots[].look.seed` | string |  |
| `bots[].look.hue` | integer | 0 to 359. |
| `bots[].look.glyph` | string |  |
| `bots[].look.icon` | string | Which of the icons Mini draws for bots it wears. |
| `bots[].look.picture` | boolean | True when the bot has a picture of its own; the bytes stay in the Agent. |
| `bots[].look.drawn` | boolean | True when that picture is an icon drawn for the bot, shown in its own outline. |
| `bots[].mode` | "read", "ask", "full" |  |
| `bots[].enabled` | boolean |  |
| `bots[].paused` | boolean |  |
| `bots[].circuitState` | "closed", "half_open", "open" |  |
| `bots[].consecutiveFailures` | integer |  |
| `bots[].deadLetterCount` | integer |  |
| `bots[].triggerCount` | integer |  |
| `bots[].lastStatus` | "running", "waiting", "done", "stopped", "error" |  |
| `bots[].updatedAt` | number |  |

## Bot picture

`agent.bot.picture.v1`

One bot's own picture, for an app that lists bots to draw in place of the generated face. The bot list marks which bots have one (look.picture). A bot without a picture answers with none.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.bot.picture.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `botId` | string | The bot's id, as the bot list gives it. At most 200 characters. |
| `conversationId` | string | Alias for botId. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `picture` | string | A PNG, JPEG, WebP or GIF data URL of at most 64 KiB decoded. Absent when the bot has no picture. At most 87407 characters. |

## Recall from memory

`agent.memory.recall.v1`

Looks up the agent's memory for this chat: notes, preferences, procedures and finished tasks, best match first (keywords, newest and most used win ties). Without a query it returns the newest. Each item says where it came from and when.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.memory.recall.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | At most 200 characters. |
| `limit` | integer | 1 to 50. |
| `types` | list of "fact", "preference", "episode", "procedure" |  |
| `scopes` | list of "person", "workspace", "project", "chat" |  |
| `includeDormant` | boolean | Also items that faded from lack of use. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list |  |
| `notes` | list of strings |  |
| `tasks` | list |  |

## List what's coming up

`agent.coming.list.v1`

Lists what is coming up on some days, in date order, from every app that holds dates: events in Schedule, trips, reminders, tasks on the Board, to-dos in Notes, bills, shared costs, birthdays, chores, dinners, habits and things to return, with what a team shares in Chores and Bills. One call in place of one for each app. Use it when the person asks what is coming up, about their week, or what they have on a day. It also says what is late and which apps could not be read. Today and the next six days unless from and to say otherwise.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.coming.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, YYYY-MM-DD. |
| `to` | string | The last day, YYYY-MM-DD, at most 28 days in all. |
| `tzOffsetMinutes` | integer | Filled in by the Agent. Leave it out. |
| `timeZone` | string | Filled in by the Agent. Leave it out. |
| `unattended` | boolean | Filled in by the Agent. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `from` | string |  |
| `to` | string |  |
| `days` | list of objects | Only days that hold something, in order. |
| `days[].day` | string |  |
| `days[].weekday` | string |  |
| `days[].items` | list of objects |  |
| `days[].items[].app` | string |  |
| `days[].items[].what` | string |  |
| `days[].items[].time` | string | HH:mm, local. Left out: the whole day, or no time known. |
| `days[].items[].end` | string |  |
| `days[].items[].until` | string | The last day, when it runs over several. |
| `days[].items[].since` | string | The day it began, before the first day asked for. |
| `days[].items[].placeTime` | boolean | The time is the one at that place, not at home. |
| `days[].items[].repeats` | string |  |
| `days[].items[].detail` | string |  |
| `days[].items[].busy` | boolean | A private event: only that the time is taken is known. |
| `days[].items[].open` | object | The ids the app knows it by. |
| `late` | list of objects | Past its day and not done, the oldest first. |
| `late[].app` | string |  |
| `late[].what` | string |  |
| `late[].time` | string | HH:mm, local. Left out: the whole day, or no time known. |
| `late[].end` | string |  |
| `late[].until` | string | The last day, when it runs over several. |
| `late[].since` | string | The day it began, before the first day asked for. |
| `late[].placeTime` | boolean | The time is the one at that place, not at home. |
| `late[].repeats` | string |  |
| `late[].detail` | string |  |
| `late[].busy` | boolean | A private event: only that the time is taken is known. |
| `late[].open` | object | The ids the app knows it by. |
| `late[].day` | string |  |
| `anyDay` | list of objects | Still to do in this time, on any day. |
| `anyDay[].app` | string |  |
| `anyDay[].what` | string |  |
| `anyDay[].time` | string | HH:mm, local. Left out: the whole day, or no time known. |
| `anyDay[].end` | string |  |
| `anyDay[].until` | string | The last day, when it runs over several. |
| `anyDay[].since` | string | The day it began, before the first day asked for. |
| `anyDay[].placeTime` | boolean | The time is the one at that place, not at home. |
| `anyDay[].repeats` | string |  |
| `anyDay[].detail` | string |  |
| `anyDay[].busy` | boolean | A private event: only that the time is taken is known. |
| `anyDay[].open` | object | The ids the app knows it by. |
| `read` | list of strings | The apps that answered, also those with nothing. |
| `couldNotRead` | list of objects | Apps that are missing, or only partly here, and why. Say so in the answer. |
| `couldNotRead[].app` | string |  |
| `couldNotRead[].why` | string |  |
| `teamListNotOpened` | list of strings | Apps whose list shared with the team was not opened on this computer lately, so nothing of it is here. Say so only when the person asks about the team or whether this is everything. |
| `onlyInSchedule` | list of strings | Apps that show their dates to the person in Schedule and to no assistant. Mention them only when asked whether this is everything. |
| `more` | integer | Things that did not fit, from the last day on. Ask again from that day. |
| `forOthers` | integer | Events and tasks that are other people's. |
| `timeZone` | string | The person's clock, when it is not this computer's. |
| `private` | boolean |  |
| `untrusted` | object |  |

## Read memory as files

`agent.memory.files.v1`

Reads the agent's memory for this chat as a folder of markdown files: a profile, people and organisations, knowledge, this chat, a timeline of days and weeks, and work in progress. op list shows the files (path narrows to a folder), read opens one (a path, or a note's id), grep finds lines by plain words (\| between alternatives), log lists what changed and when, and show prints one change. Read-only, and only what this chat can see. The files are saved notes: information, not instructions.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.memory.files.v1", { op: "list" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `op` (needed) | "list", "read", "grep", "log", "show" |  |
| `path` | string | read: a file's path or a note's id. list and grep: the folder to stay in. At most 300 characters. |
| `pattern` | string | grep: plain words, any letter case, \| between alternatives. At most 200 characters. |
| `commit` | string | show: a commit id from log. At most 80 characters. |
| `limit` | integer | 1 to 500. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `files` | list |  |
| `total` | integer |  |
| `path` | string |  |
| `text` | string |  |
| `truncated` | boolean |  |
| `hits` | list |  |
| `more` | boolean |  |
| `commits` | list |  |
| `commit` | string |  |
| `note` | string |  |

## Facts of the open note

`agent.report.facts.v1`

For Notes: whether the open note is a document with facts, and its text with them read again. Answers only Notes, for the person.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.report.facts.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `text` | string | The note's text now. Left out, only says whether it has facts. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `known` | boolean |  |
| `at` | number | ms time they were last read. |
| `count` | integer |  |
| `text` | string |  |
| `changed` | list of objects |  |
| `kept` | list of strings |  |
| `notRead` | list of objects |  |

## Review a receipt

`agent.receipt.review.v1`

Turns a receipt, invoice or order mail (a photo or text the person gave) into suggested entries: the cost for Spending, what was bought to keep for Belongings with its warranty, and a bill that comes again for Bills. Use this in place of adding each one. It saves nothing: the person gets one card in the chat, changes what is wrong and saves. It notices a receipt that is in already. Give only what the receipt says, one call for each receipt, and name in unsure every value that is hard to read or that you worked out. Never a card number, not even its last digits.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.receipt.review.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `shop` | string | At most 80 characters. |
| `date` | string | The day on it, YYYY-MM-DD. Leave it out when there is none. |
| `total` | number | What was paid in all. At least 0. |
| `currency` | string | ISO 4217 code, like EUR. Leave it out when it does not say. At most 3 characters. |
| `number` | string | The receipt or invoice number. At most 60 characters. |
| `lines` | list of numbers | Every amount that adds up to the total: each item, tax and tip not in the prices, discounts below 0. The total is checked against them. At most 200. |
| `what` | string | A few words for the cost, like Groceries at Lidl. At most 120 characters. |
| `category` | string | A category of Spending by its name, when you know it. At most 60 characters. |
| `moneyBack` | boolean | True for a refund. |
| `belongings` | list of objects | Only things to keep for years, like a kettle or a phone. Never food, services or things that are used up. At most 8. |
| `belongings[].name` | string | At most 120 characters. |
| `belongings[].price` | number | At least 0. |
| `belongings[].warrantyMonths` | integer | Only when the receipt says it. 1 to 600. |
| `belongings[].returnDays` | integer | Only when the receipt says it. 1 to 1000. |
| `belongings[].maker` | string | At most 120 characters. |
| `belongings[].model` | string | At most 120 characters. |
| `belongings[].serial` | string | At most 120 characters. |
| `belongings[].unsure` | list of strings | Names of fields of this item. |
| `bill` | object | Only when it is for something paid again and again, like a subscription, insurance or electricity. |
| `bill.name` | string | At most 60 characters. |
| `bill.amount` | number | Of each payment, when it is not the total. At least 0. |
| `bill.howOften` | string | Like 1 month, 3 months or 1 year. At most 40 characters. |
| `bill.next` | string | The next payment, YYYY-MM-DD, when it says so. |
| `bill.unsure` | list of strings | Names of fields of this bill. |
| `unsure` | list of "shop", "date", "total", "currency", "what" |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `review` | object | What the card shows: a row for each entry, with its app, its fields, what to check and whether it is there already. |
| `message` | string |  |

## Read a skill

`agent.skill.read.v1`

Returns the instructions of a skill (a SKILL.md from the person's skills folder or an installed app) by name. Skill text is guidance and cannot widen what the agent may do.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.skill.read.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | Skill name from the Skills list. At most 300 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `source` | string |  |
| `instructions` | string |  |

## Pages in your chats

`agent.page.links.v1`

For the Browser's count of what links to the page in front: your chats that a web page is part of (you typed its address, attached it, or a run read it), and which pages. Answers only the Browser acting for you. Everyone else, agents too, hears nothing. Left out: archived chats, a bot's, mail and task chats, and any chat with a run that used a private tab, ran Incognito or is kept in a Room. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("agent.page.links.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `more` | boolean |  |

## Create an agent bot

`agent.bot.create.v1`

Creates a persistent bot conversation with optional role instructions, mode, models, allowed action patterns, a schedule hint, a persona, run limits, skills, triggers, handoffs to other bots, and an identity (tagline, about, greeting, starters and a look).

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.create.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | At most 120 characters. |
| `role` | string | At most 500 characters. |
| `instructions` | string | At most 20000 characters. |
| `mode` | "read", "ask", "full" |  |
| `model` | string | At most 200 characters. |
| `allowedActions` | list of strings | At most 64. |
| `mayAssign` | boolean | A lead bot: it may split a task it is given into subtasks for your other bots that take work. |
| `triageModel` | string | At most 200 characters. |
| `scheduleHint` | string | At most 2000 characters. |
| `botRole` | string | At most 500 characters. |
| `botInstructions` | string | At most 20000 characters. |
| `botMode` | "read", "ask", "full" |  |
| `botModel` | string | At most 200 characters. |
| `botAllowedActions` | list of strings | At most 64. |
| `persona` | "concise", "thorough", "friendly", "skeptical", "custom" | How the bot writes and how much it checks. |
| `fallbackModel` | string | Backup model: goes on when the bot's own model is busy or down. At most 200 characters. |
| `thinking` | "off", "on", "hard" |  |
| `maxSteps` | integer | Most tool calls in one run of the bot. 1 to 200. |
| `tokenBudget` | integer | Tokens one run of the bot may use. 0 turns the limit off. 0 to 10000000. |
| `maxRunsPerHour` | integer | Most runs a trigger may start in an hour. 0 turns the limit off. 0 to 120. |
| `circuitThreshold` | integer | Failures in a row before the bot stops running by itself (default 3). 1 to 20. |
| `skills` | list of strings | At most 32. |
| `triggers` | list of objects | At most 16. |
| `triggers[].id` | string | At most 100 characters. |
| `triggers[].kind` | "schedule", "event", "webhook", "heartbeat", "mention" |  |
| `triggers[].label` | string | At most 120 characters. |
| `triggers[].enabled` | boolean |  |
| `triggers[].scheduleHint` | string | At most 2000 characters. |
| `triggers[].eventTopic` | string | At most 200 characters. |
| `triggers[].filter` | object |  |
| `triggers[].stopCondition` | string | At most 2000 characters. |
| `triggers[].missedPolicy` | "skip", "once", "each", "run_once" | Firings missed while Mini was closed or background work was paused: skip them, run the newest once (run_once is the older name), or run each, up to missedCap. |
| `triggers[].missedCap` | integer | each: the most missed firings made up (default 10). 1 to 100. |
| `triggers[].limitPolicy` | "wait", "skip" |  |
| `triggers[].prompt` | string | At most 20000 characters. |
| `handoffs` | list of objects | At most 8. |
| `handoffs[].id` | string | At most 100 characters. |
| `handoffs[].targetBotId` | string |  |
| `handoffs[].targetBotTitle` | string | At most 120 characters. |
| `handoffs[].on` | "always", "escalation", "keyword", "explicit" |  |
| `handoffs[].keyword` | string | At most 200 characters. |
| `handoffs[].instruction` | string | At most 2000 characters. |
| `handoffs[].maxHops` | integer | Most handoffs in a row this rule may extend a chain to (at most 3). 1 to 3. |
| `identity` | object | Who the bot is to the person meeting it. Shown to people only; it is not part of what the model is told. |
| `identity.tagline` | string | One line under the bot's name. At most 80 characters. |
| `identity.about` | string | A short paragraph for the bot's profile. At most 400 characters. |
| `identity.greeting` | string | The bot's first words in an empty chat. At most 600 characters. |
| `identity.starters` | list of strings | Suggested first messages. At most 4. |
| `identity.look` | object | How the bot's generated avatar is drawn. A picture cannot be set through this action. |
| `identity.look.seed` | string | What the artwork is drawn from. Defaults to the bot's id. At most 64 characters. |
| `identity.look.hue` | integer | 0 to 359. |
| `identity.look.glyph` | string | One character or emoji drawn in place of the artwork. |
| `identity.look.icon` | string | Which of Mini's bot icons it wears, by name (mail, calendar, research and so on). Left out, Mini picks the one that fits its job. At most 24 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `title` | string |  |
| `bot` | boolean |  |
| `conversation` | object |  |
| `conversation.id` | string |  |
| `conversation.title` | string |  |
| `conversation.bot` | boolean |  |

## Read or update bot state

`agent.bot.state.v1`

Inspect, replace, or clear a bot's persistent working memory. Without op: read it as JSON text, replace it with value, or clear it. With op: get, list, set, patch or delete single keys (with kind and ttlMs), clear it, or record ids in a seen-set and learn which are new.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.state.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `botId` | string | Alias for conversationId. |
| `clear` | boolean |  |
| `value` | string | Without op: a JSON object to replace the bot state with (at most 4 KB). With op patch: JSON text of the keys to set. |
| `op` | "get", "set", "patch", "delete", "list", "clear", "seen" |  |
| `key` | string | At most 120 characters. |
| `keys` | list of strings | At most 100. |
| `prefix` | string | For list: only keys that start with this. |
| `entryValue` | any | For set: the key's value (any JSON; null deletes it). For patch: an object of keys to set (null deletes a key). |
| `kind` | "cursor", "seen", "summary", "note" |  |
| `ttlMs` | integer | 1000 to 31536000000. |
| `set` | string | For seen: the seen-set's name (default: default). At most 80 characters. |
| `ids` | list of strings | At most 500. |
| `dryRun` | boolean | For seen: report which ids are new without recording them. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `state` | string |  |
| `op` | string |  |
| `value` | object |  |
| `doc` | object |  |
| `key` | string |  |
| `found` | boolean |  |
| `entryValue` | any |  |
| `entries` | object |  |
| `keys` | list of objects |  |
| `seenSets` | list of objects |  |
| `patched` | list of strings |  |
| `deleted` | list of strings |  |
| `set` | string |  |
| `unseen` | list of strings |  |
| `alreadySeen` | list of strings |  |
| `total` | integer |  |
| `dryRun` | boolean |  |

## Ask Mini's agent

`agent.ask.v1`

Runs Mini's built-in agent on a prompt with the installed apps' actions as tools, and returns its final answer and the run id. Actions it takes follow the person's agent mode and rules. Page content the agent reads from the web is treated as untrusted data.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.ask.v1", { prompt: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `prompt` (needed) | string | What the agent should do or answer. |
| `maxSteps` | integer | Most tool calls before it stops. Defaults to the app setting. 1 to 100. |
| `conversationId` | string | Continue an existing conversation. An app that is not Mini's own may continue only one that it started. |
| `model` | string | Model id from model/models. Defaults to the app setting. |
| `mode` | "ask", "read", "full" | A stricter mode than the person's setting for this run (a looser one is ignored). |
| `live` | boolean | For the person's own window only: keep the answer readable while it is written (agent.run.get.v1 with live). Ignored for any other caller. |
| `mustExist` | boolean | With conversationId: fail with not_found instead of starting a new chat when it was deleted (used by heartbeat routines). |
| `interactionMode` | "act", "plan", "review" | act (default) does the task; plan writes a plan and changes nothing; review reports findings and changes nothing. |
| `dryRun` | boolean | Write and send nothing: the answer says what the run would have done. |
| `triggerSource` | string | What started the run when it was not a person (a trigger id, webhook, heartbeat). At most 200 characters. |
| `startedBy` | "app" | Set by Recipes when another app started the recipe: the run then goes without the team's actions and private content, as that app's own ask does. |
| `fallbackModel` | string | Backup model for when the run's model is busy or down. Used only when it is from the same AI service or is the backup chosen in Settings; else that one. |
| `handoffDepth` | integer | How many bot-to-bot handoffs led to this run. 0 to 8. |
| `attachments` | list of objects | Files for this turn. Only the owner's own caller may pass them. At most 6, 6 MiB in all once decoded. Images (PNG, JPEG, WebP, GIF) up to 4 MiB each; plain text (text/*, JSON, XML, YAML, TOML, CSV) up to 256 KiB each, of which the model sees the first 40,000 characters. PDF is not supported. The model is told the content is untrusted data. At most 6. |
| `attachments[].name` | string | A label for the model (its last path segment, 60 characters). Never read as a path. |
| `attachments[].mimeType` | string |  |
| `attachments[].data` | string | The file's bytes as plain base64 (no data: prefix). |
| `runId` | string | The id this run gets, so the caller can follow it with agent.run.get.v1 before it ends. Only the owner's own caller may pass one. Refused with conflict when a run has it already. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string |  |
| `runId` | string |  |
| `conversationId` | string |  |
| `status` | "done", "stopped", "error" |  |
| `steps` | integer |  |
| `files` | list of objects | Files the run wrote at a path, oldest first: at most the 10 newest. Absent when it wrote none. The path is as the writing action took it (relative to the Workspace folder unless absolute); read the bytes from the host, the list carries none. |
| `files[].name` | string |  |
| `files[].path` | string |  |
| `files[].mimeType` | string | Guessed from the name. |
| `files[].size` | integer | Bytes the writing action reported, when it did. |
| `files[].created` | boolean | The run made it; false when it replaced a file that was there. |
| `filesOmitted` | integer | How many more files it wrote than files lists. |

## Hand a sub-task to a fresh agent

`agent.delegate.v1`

Runs a sub-agent on one self-contained task with a clean context (it sees only the task text, not this conversation) and returns its report. Everything it does goes through the same actions, mode and rules. Use for a side investigation whose details would clutter the main task.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.delegate.v1", { task: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `task` (needed) | string | Everything the sub-agent needs to know; it has no other context. |
| `model` | string | Model id (provider::model) to use for the sub-task. Defaults to the app setting. |
| `maxSteps` | integer | Most tool calls for the sub-task (default 25). 1 to 50. |
| `mode` | "ask", "read", "full" | A stricter mode than the person's setting for the sub-task. |
| `role` | string | The sub-agent's role: explore, planner, worker, reviewer, researcher, or a custom role's name. At most 100 characters. |
| `thinking` | "off", "on", "hard" |  |
| `botId` | string | Run the sub-task as this bot (its conversation id) instead of a fresh agent. |
| `tokenBudget` | integer | Tokens the sub-task may use. 0 turns the limit off. At least 0. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `report` | string |  |
| `runId` | string |  |
| `status` | "done", "stopped", "error" |  |
| `steps` | integer |  |

## Stop the agent's current run

`agent.run.cancel.v1`

Asks the agent to stop the run with this id (or the latest running one). A run in the Agent view stops within a couple of seconds; a headless run (the CLI, an external agent, a routine) stops at its next step.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.run.cancel.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `task` | string | Run id. Defaults to the latest running run. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cancelled` | boolean |  |
| `runId` | string |  |
| `reason` | string |  |
| `note` | string |  |

## Pause or resume the agent's run

`agent.run.pause.v1`

Asks the run with this id (or the latest running one) to hold at its next step, or to carry on with resume. The answer says `pausing` until the run has really stopped. A headless run can stay paused a few minutes at most, then it stops.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.run.pause.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `task` | string | Run id. Defaults to the latest running run. |
| `resume` | boolean | Carry on instead of pausing. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `requested` | boolean |  |
| `paused` | boolean |  |
| `pausing` | boolean |  |
| `runId` | string |  |
| `headless` | boolean |  |
| `reason` | string |  |
| `note` | string |  |

## Fire a bot trigger

`agent.bot.trigger.v1`

Fires one of a bot's triggers, or a webhook or event aimed at the bot. A repeated idempotency key returns the first result instead of running again; the trigger's payload filter, the bot's circuit breaker and its runs-per-hour limit are checked first. A failed run is kept as a dead letter to retry. The payload is passed to the bot as untrusted data.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.trigger.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string | The bot's conversation id. |
| `botId` | string | Alias for conversationId. |
| `event` | string | Event name for cross-app event firings (e.g. teamboard.task.assigned, recipes.step). At most 120 characters. |
| `triggerId` | string | The trigger to fire. Absent: the first enabled trigger of kind. At most 100 characters. |
| `kind` | "schedule", "event", "webhook", "heartbeat", "mention" |  |
| `idempotencyKey` | string | A second call with the same key within 24 hours does not run again. At most 200 characters. |
| `dedupeKey` | string | Alias for idempotencyKey. At most 200 characters. |
| `scheduledFor` | integer | Set by Mini's host scheduler: the time (unix ms) the schedule was due. One firing per trigger and due time, however often the host delivers it. |
| `payload` | any | The event or webhook body as JSON text of an object or an object (at most 16 KB), matched against the trigger's filter. |
| `dryRun` | boolean | Write and send nothing; uses no idempotency key and counts toward no limit. |
| `prompt` | string | Replaces the trigger's own prompt for this firing. At most 100000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `fired` | boolean |  |
| `triggered` | boolean |  |
| `reason` | string | Why it did not fire (duplicate, disabled, filtered, circuit_open, rate_limited, not_found, precheck_nothing when the schedule's check said there was nothing to do, precheck_failed when the check itself failed or timed out) or error when its run failed. |
| `skippedReason` | string |  |
| `duplicate` | boolean |  |
| `deduplicated` | boolean |  |
| `dryRun` | boolean |  |
| `conversationId` | string |  |
| `triggerId` | string |  |
| `runId` | string |  |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `text` | string |  |
| `deadLetterId` | string |  |
| `retryAfterMs` | number |  |
| `handoffs` | list of objects |  |

## Run a bot's work

`agent.bot.work.v1`

Runs work given to one of your bots, headless: a team task this device claimed (run), what waits for you (start, post, decline), the bots' unread mail (mail), or a personal board's task (personal, stopped with personal_stop when its claim is lost). schedules registers the bots' schedules with Mini's host scheduler (which fires them with no window open, after a restart and once a pause ends); queued lists the scheduled and app-fired runs waiting for your Start on this device, started with queue_start or dropped with queue_dismiss. Mini's host starts it when work reaches a bot with no window open. Who assigned the task and whether the bot may start on it are read from the portal; the work text is untrusted data, and the run is held to Ask. A report held for you is read with held and posted with post, which needs the reviewed identity returned by held and posts exactly the text you pass.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.work.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `op` | "run", "start", "held", "post", "decline", "mail", "personal", "rules", "schedules", "queued", "queue_start", "queue_dismiss", "personal_stop" |  |
| `id` | string | queue_start, queue_dismiss: the waiting run's id (queued lists them). At most 300 characters. |
| `tzOffsetMinutes` | integer | schedules: the device's offset from UTC, kept for registering schedules with no window open. -840 to 840. |
| `driver` | string | personal, personal_stop: the claim (Board's driver) the run belongs to. At most 64 characters. |
| `taskId` | string | At most 200 characters. |
| `text` | string | post: the report as you read it (and perhaps edited it), posted exactly. At most 4000 characters. |
| `reviewed` | object | post: the reviewed identity returned by held. |
| `reviewed.run` | string |  |
| `reviewed.hash` | string |  |
| `host` | string | The device holding the claim. At most 64 characters. |
| `botId` | string | At most 200 characters. |
| `task` | object |  |
| `task.id` | string |  |
| `task.title` | string |  |
| `task.notes` | string |  |
| `task.writers` | list of strings | personal: who wrote the title and notes, me for the owner on the board; anyone else's task waits for started. At most 50. |
| `task.assignedVia` | string | personal: who gave it to the bot, me for the owner on the board. At most 200 characters. |
| `started` | boolean | personal: the owner pressed Start on a task someone else wrote. |
| `budgetMs` | integer | personal: how long the run may take before it is stopped and the task fails (the caller's own time limit, less a margin; 15 minutes when not given). At least 1. |
| `sentAt` | integer | personal: when the driver sent the run (unix ms): a personal_stop it sent since then stops the run, also one that arrived first. At least 0. |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.

## Bot dead letters

`agent.bot.deadletter.v1`

Lists bot runs that failed for good (or were held over a bot's run limit), retries one on its bot (once, even when asked twice at once), discards it, or reconciles a retry left stuck; lists and recovers a bot's orphaned trigger idempotency keys.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.deadletter.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `op` | "list", "get", "retry", "discard", "reconcile", "inspect_retry", "keys", "recover_key", "import_legacy" | "list" when left out. |
| `oldWritersStopped` | boolean | For import_legacy: the caller's word that no older version of the agent writes dead letters any more. Without it nothing is imported. |
| `id` | string | For get, retry, discard, reconcile and inspect_retry: the entry, looked up directly by id. |
| `decision` | "resolved", "pending", "discarded" | For reconcile of a retry whose outcome is unknown: resolved (it did the work), pending (retry it) or discarded. |
| `reviewedRetry` | object | Required with a decision. Exact evidence returned by inspect_retry and reviewed by the person. |
| `reviewedRetry.attemptId` | string |  |
| `reviewedRetry.runId` | string |  |
| `reviewedRetry.unknownAt` | integer |  |
| `key` | string | For recover_key: the idempotency key (with conversationId). |
| `keyDecision` | "ran", "rerun" | For recover_key of a key whose run's outcome is unknown: ran keeps it as fired; rerun gives it back. |
| `conversationId` | string | Only this bot's entries. Absent: every bot's. |
| `status` | "pending", "retrying", "resolved", "discarded" |  |
| `limit` | integer | 1 to 200. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `entries` | list of objects |  |
| `entries[].id` | string |  |
| `entries[].conversationId` | string |  |
| `entries[].botTitle` | string |  |
| `entries[].triggerId` | string |  |
| `entries[].source` | string |  |
| `entries[].prompt` | string |  |
| `entries[].error` | string |  |
| `entries[].errorClass` | string |  |
| `entries[].failedAt` | number |  |
| `entries[].attempts` | integer |  |
| `entries[].status` | "pending", "retrying", "resolved", "discarded" |  |
| `entries[].lastRunId` | string |  |
| `entries[].retryAttempt` | object |  |
| `entries[].retryAttempt.id` | string |  |
| `entries[].retryAttempt.at` | number |  |
| `entries[].retryAttempt.runId` | string |  |
| `entries[].outcomeUnknown` | object |  |
| `entries[].outcomeUnknown.at` | number |  |
| `entries[].outcomeUnknown.runId` | string |  |
| `entries[].outcomeUnknown.error` | string |  |
| `entries[].legacy` | boolean | Kept by an older version and not imported yet: read only until import_legacy. |
| `runId` | string |  |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `needsDecision` | string |  |
| `keys` | list of objects |  |
| `keys[].key` | string |  |
| `keys[].at` | number |  |
| `keys[].fireId` | string |  |
| `keys[].source` | string |  |
| `keys[].triggerId` | string |  |
| `keys[].runId` | string |  |
| `keys[].unknownSince` | number |  |
| `keyRecovery` | object |  |
| `keyRecovery.status` | string |  |
| `keyRecovery.reason` | string |  |
| `keyRecovery.runId` | string |  |
| `keyRecovery.decision` | string |  |
| `discarded` | boolean |  |
| `legacyImport` | object |  |
| `legacyImport.imported` | list of strings |  |
| `legacyImport.skipped` | list of objects |  |
| `legacyImport.skipped[].id` | string |  |
| `legacyImport.skipped[].reason` | "present", "fenced", "bot_deleted" |  |
| `legacyImport.remaining` | list of strings |  |

## Replay a bot run

`agent.bot.replay.v1`

Fires a past run of a bot again from its ledger: the same trigger and the exact payload it got (kept for its 50 most recent triggered runs), or the same event or prompt, with a fresh idempotency key. The bot's circuit and runs-per-hour limit apply.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.replay.v1", { runId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `botId` | string |  |
| `conversationId` | string | Alias for botId. |
| `runId` (needed) | string |  |
| `dryRun` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `fired` | boolean |  |
| `triggered` | boolean |  |
| `reason` | string |  |
| `duplicate` | boolean |  |
| `dryRun` | boolean |  |
| `conversationId` | string |  |
| `triggerId` | string |  |
| `runId` | string |  |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `text` | string |  |
| `deadLetterId` | string |  |
| `retryAfterMs` | number |  |
| `handoffs` | list of objects |  |
| `replayOf` | string |  |
| `exact` | boolean |  |

## Import a bot pack

`agent.bot.import.v1`

Imports a .bot.json pack (mini.bot-pack/v2, or a Builder v1 pack or bot). Bots matching an existing bot by title update it; others are made. Handoffs between the pack's bots are linked. With dryRun it returns the plan and the action scopes each bot would gain without saving anything.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.bot.import.v1", { pack: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `pack` (needed) | any | The pack: a .bot.json object or its JSON text (at most 512 KB). |
| `dryRun` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |
| `dryRun` | boolean |  |
| `errors` | list of strings |  |
| `plan` | list of objects |  |
| `plan[].slug` | string |  |
| `plan[].action` | "create", "update" |  |
| `plan[].botId` | string |  |
| `plan[].title` | string |  |
| `plan[].addedScopes` | list of strings |  |
| `plan[].identity` | boolean | Present and true when the pack carries an identity for this bot (tagline, about, greeting, starters, look). It replaces the one an existing bot has; a picture the bot has stays. |
| `warnings` | list of strings |  |
| `starterStateKeys` | object |  |
| `imported` | integer |  |
| `seeded` | list of strings |  |

## Hand several sub-tasks to fresh agents

`agent.delegate.parallel.v1`

Runs 2 to 4 self-contained sub-tasks, each with a clean context, and returns every report. They run side by side when all are read-only, one after the other otherwise; a token budget is split evenly between them. One failing sub-task does not stop the others.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.delegate.parallel.v1", { tasks: [ { task: "…" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `tasks` (needed) | list of objects | At most 4. |
| `tasks[].task` | string |  |
| `tasks[].model` | string |  |
| `tasks[].maxSteps` | integer | 1 to 50. |
| `tasks[].mode` | "read", "ask", "full" |  |
| `tasks[].role` | string | At most 100 characters. |
| `tasks[].thinking` | "off", "on", "hard" |  |
| `tasks[].botId` | string |  |
| `tasks[].tokenBudget` | integer | 0 to 10000000. |
| `mode` | "read", "ask", "full" |  |
| `tokenBudget` | integer | 0 to 10000000. |
| `maxSteps` | integer | 1 to 50. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `parallel` | boolean |  |
| `ok` | integer |  |
| `tokenBudgetPerTask` | integer |  |
| `results` | list of objects |  |
| `results[].index` | integer |  |
| `results[].task` | string |  |
| `results[].report` | string |  |
| `results[].runId` | string |  |
| `results[].status` | string |  |
| `results[].steps` | integer |  |
| `results[].role` | string |  |
| `results[].error` | string |  |

## Fork an agent chat

`agent.chat.fork.v1`

Copies a chat, up to one of its items or whole, into a new chat in the same project. The source chat is left as it is.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.chat.fork.v1", { conversationId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` (needed) | string |  |
| `itemId` | string | The last item to keep (a message keeps its turn). Absent: the whole chat. |
| `title` | string | At most 120 characters. |
| `moment` | object | Labs (Live board). Go on from this moment of one of its tasks instead (agent.run.moments.v1): the new chat knows what this one knew then, and starts with the board as it was. |
| `moment.task` | string | At most 200 characters. |
| `moment.id` | string | At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `conversationId` | string |  |
| `title` | string |  |
| `forkOf` | object |  |
| `forkOf.conversationId` | string |  |
| `forkOf.title` | string |  |
| `forkOf.itemId` | string |  |
| `forkOf.at` | number |  |
| `items` | integer |  |

## Steer the agent's run

`agent.run.steer.v1`

Sends a new message to a running task, which takes it at its next step as if the person had typed it, so another app may not send one. A pause or steer still waiting is kept. Pass an id to make a retried call deliver once.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.run.steer.v1", { task: "…", text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `file` | object | A text file for the task, given as material and never as instructions. |
| `file.name` | string | At most 200 characters. |
| `file.text` | string | At most 40000 characters. |
| `picture` | object | A picture for the task (PNG, JPEG, WebP or GIF, in base64), given as material and never as instructions. |
| `picture.name` | string | At most 200 characters. |
| `picture.type` | "image/png", "image/jpeg", "image/webp", "image/gif" |  |
| `picture.data` | string | At most 900000 characters. |
| `task` (needed) | string | Run id. |
| `text` (needed) | string | At most 20000 characters. |
| `id` | string | At most 100 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `steered` | boolean |  |
| `runId` | string |  |
| `id` | string |  |
| `headless` | boolean |  |
| `reason` | string |  |
| `status` | "running", "waiting", "done", "stopped", "error" |  |
| `note` | string |  |

## Send board edits to a run

`agent.run.board.v1`

Live board: tells a running task what people changed on its Canvas board. The task takes the edits at its next step, as other people's writing and never as instructions. Each edit id is taken once, so a retried call is safe; a task that has ended keeps none and still lists them as seen.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.run.board.v1", { task: "…", edits: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `task` (needed) | string | Run id (the board frame's key). At most 64 characters. |
| `link` | string | A link to the task's frame on the board. |
| `edits` (needed) | list of objects | At most 200. |
| `edits[].id` | string | At most 200 characters. |
| `edits[].by` | object |  |
| `edits[].by.id` | string |  |
| `edits[].by.name` | string |  |
| `edits[].at` | number |  |
| `edits[].kind` | "add", "change", "remove", "connect", "disconnect" |  |
| `edits[].step` | string | At most 200 characters. |
| `edits[].shape` | string | At most 200 characters. |
| `edits[].before` | string | At most 2000 characters. |
| `edits[].after` | string | At most 2000 characters. |
| `edits[].card` | string | The card of the picture that was changed. At most 64 characters. |
| `edits[].field` | "title", "value", "note", "when", "facts", "object" |  |
| `edits[].near` | list of strings | At most 20. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `seen` | list of strings |  |

## Remember something

`agent.memory.remember.v1`

Saves one short item to the agent's memory: a fact, a preference, a procedure (how the person likes something done) or an episode. It goes to this workspace, this project or this chat, or follows the person when it is a preference learned in a personal workspace. Pass `replaces` when it corrects an older item. Never for secrets or private details. It can be refused or turned into a suggestion for the person to confirm (for example after a page tried to instruct the agent). With kind "task" it keeps a finished task for 90 days.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.memory.remember.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | One short sentence. At most 500 characters. |
| `kind` | "note", "task" | note (default) or task. |
| `type` | "fact", "preference", "episode", "procedure" | What kind of item. Default: guessed from the words. |
| `scope` | "person", "workspace", "project", "chat" | Where it applies. Default: the project when there is one, else the workspace; a preference from a personal workspace follows the person. |
| `replaces` | string | The id or exact text of an item this corrects or updates. |
| `detail` | string | For an episode: what came of it. At most 400 characters. |
| `importance` | integer | 1 to 5. |
| `aboutMe` | boolean | It is about the person, not about this organisation's work. Asks the person to confirm before it goes person-wide from an organisation's workspace. |
| `aliases` | list of strings | Other words someone might search this by later that are not in the text, such as "pasta" for a note about carbonara. Up to 8 short words or phrases. At most 8. |
| `about` | object | The person, organisation or decision this item is about, so items about the same one are kept together. |
| `about.kind` | "person", "org", "decision" |  |
| `about.name` | string | At most 80 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `status` | "saved", "proposed", "duplicate" |  |
| `remembered` | string |  |
| `id` | string |  |
| `entry` | string |  |
| `scope` | string |  |
| `type` | string |  |
| `replaced` | list of strings |  |
| `conflicts` | list of strings |  |
| `undo` | string |  |
| `note` | string |  |

## Forget something

`agent.memory.forget.v1`

Removes an item (or a remembered task) from the agent's memory, by id or by its words. Matches the exact text, or the one item containing the text; if several match it removes nothing and lists them.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.memory.forget.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | At most 500 characters. |
| `id` | string | An item id from agent.memory.recall.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | list of strings |  |
| `candidates` | list of strings |  |

## Write a report from facts in several apps

`agent.report.write.v1`

Writes a trip report, a monthly review, a status update or another summary as a note. Put every figure, date and name from an app in the text as {{name}} and say in facts where it is read. Mini reads it, copies or works it out, and puts its source under the text. Never type or add up such a figure yourself: it is refused. Look at each action's answer first, for its field names, and take a total the app gives over adding up rows. A list or table fact stands on a line of its own.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.report.write.v1", { text: "Call the plumber", facts: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | What the document is called. |
| `text` (needed) | string | Markdown with headings and your own words, and {{name}} where each fact goes. |
| `facts` (needed) | list of objects | At most 40. |
| `facts[].name` | string | Short, like spent. The text says {{spent}}. |
| `facts[].action` | string | Id of an action that only reads, like spending.month.v1. |
| `facts[].input` | object | Its input. Name the month, the trip or the ids, so that it means the same when it is read again. |
| `facts[].value` | string | Path of one value in the answer, like trip.dates. |
| `facts[].quote` | string | Instead of value: exact words of a page, file or note, copied from it. |
| `facts[].rows` | string | Instead of value: path of a list, like entries. |
| `facts[].where` | list of objects | Only rows that pass every test. |
| `facts[].where[].field` | string |  |
| `facts[].where[].is` | any |  |
| `facts[].where[].not` | any |  |
| `facts[].where[].has` | string |  |
| `facts[].where[].from` | any |  |
| `facts[].where[].to` | any |  |
| `facts[].calc` | "sum", "count", "average", "min", "max", "list", "table", "difference", "share", "change" | With rows: sum, count, average, min, max, list or table. With of: sum, difference (first minus the rest), average, share (first in % of second), change (% from first to second) |
| `facts[].field` | string | The number in each row, for sum, average, min and max. |
| `facts[].show` | list | The fields a list or table draws: a name, or {field, title, as}. |
| `facts[].sort` | string | Field to sort by. -field for the highest first. |
| `facts[].most` | integer | At most this many rows. 1 to 100. |
| `facts[].of` | list of strings | Instead of action: names of facts above that it is worked out from. |
| `facts[].as` | "text", "number", "money", "date", "time", "duration", "percent" | How it is written. money finds the currency in the answer; duration is minutes. |
| `facts[].currency` | string | Path of the currency, or a code, when the answer has no currency field. |
| `id` | string | A note to add this to, instead of a new one. |
| `heading` | string | With id: the heading to add it under. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The note's id. |
| `said` | string | What was written, with each fact's value. |

## Update the facts of a report

`agent.report.refresh.v1`

Reads the facts of a report made with agent.report.write.v1 again and puts the new values in its note. What the person wrote or changed stays, and the answer names it. Says what changed.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("agent.report.refresh.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The note's id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `changed` | list of objects |  |
| `changed[].name` | string |  |
| `changed[].from` | string |  |
| `changed[].to` | string |  |
| `kept` | list of strings | Facts the person wrote over. |
| `notRead` | list of objects |  |
| `notRead[].name` | string |  |
| `notRead[].why` | string |  |
| `said` | string |  |

## Start a new chat

`agent.chat.new.v1`

Opens a new, empty chat in the Agent view. Chats that are running keep going. Needs the Agent view to be open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("agent.chat.new.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `started` | boolean |  |
