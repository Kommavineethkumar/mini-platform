# Bots that come to you

Decided with the owner on 24 December 2026: "Redesign bots experience, it should be more proactive, and more capable", and, on how much a
bot does by itself: "we need to make sure that the bots are as proactive as possible one's enabled."

## What was missing

A bot did the work it was given and told nobody. Its finished report was an unread dot, listed by the words of its schedule's prompt.
It ran at the times someone had set, whether or not anything had happened, and never because something had.

## What it does now

- **Off until Start.** A bot with no `botLooks` does nothing by itself. Only the person's Start writes them: no pack, template, import,
  action or run can. The terms name the apps it reads, its hours, the one model and its price, and whether it also gets things ready.
- **It looks when something changed.** Every 15 minutes inside its hours the apps' own lists are read and compared with the last look, with
  no AI. Nothing changed: it ends there. The first glance of each day goes on anyway, because dates came a day closer.
- **One short question decides.** What changed and what is coming up (at most 24 and 16 lines, keys and passwords taken out) goes to the
  model they agreed to: is it worth a closer look, for this job, given what they said and were already told?
- **One run that only reads.** Read mode, only ten reads in the chosen apps, no hand-off, no helper, no question, at most 10 steps,
  45,000 tokens and a money limit held before it starts. It carries the last words of the chat, not the whole of it. It can bring up to two updates and nothing else. It leaves no turn in the chat.
- **An update is one matter:** what it means for them, why, what is ready, and up to two answers. An answer is sent as the person's own
  message under the bot's ordinary rules, so what must ask still asks. The same matter is not brought again for two weeks.
- **It comes to them** as a small card that opens the bot, once. Outside the hours, while it is quiet or on Do Not Disturb it waits for the first look after.

## A longer job

Asked for something that takes days, a started bot keeps the job with one tool: what will be true at the end, its steps, whose turn each is
(the bot's, the person's, or someone else's), when it has to be finished and when to look again. A look goes on with it when something
changed, when its day came, or when the bot's own step is next (four times a day at most when nothing changed). Looks only read, so a step
that sends, pays or changes something is the person's: the bot gets it ready and brings it. A look can move a job on and never start one: work
begins with the person. They see the steps in its chat, change the plan by saying so, and stop it with one press; stopped, it stays stopped.

## What holds it back

Quality first (the short question, what they said), then their hours, "quiet for now", and an optional number a day, off by default. All of it is
under the one daily limit every background call of Mini shares (`backgroundDailyBudgetUsd`, $0.25). Each call is held against it before
it goes. When there is no room, what was worth a look is kept for the next day. The bot's circuit breaker and work rules hold too.

## Not changed

Sending, paying, deleting and changing anything still go through the bot's mode and Mini's approvals. Calls that come from a bot stay out.
A bot on an outside agent (Claude Code, Codex) cannot look by itself: Mini cannot hold back what it does.

## Parts

`core/bot-looks.ts` (terms, hours, what is read, compare, the question), `core/bot-look-run.ts` (the order, the limit), `core/bot-updates.ts`
(what it brings), `core/bot-jobs.ts` (longer jobs), `botLook` in `worker.ts` (Mini's host or the person asks; nobody else can).
