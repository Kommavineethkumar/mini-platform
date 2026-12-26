# A harness for each kind of work

A **harness** is a chosen set of controls, views and working rules for the Mini Agent, suited to one kind of work. Making an app
faster, looking into a question and fixing a bug need different things from the person, and different things on the screen.

On the screen a harness is a **setup** that says how to work. Setups were already there (saved model, effort, mode, limits and apps,
[design](../superpowers/specs/2026-12-23-setups-design.md)); a harness adds one part to them, so there is still one list, one press
and one name. "Harness" stays a word for us: on the screen it already means which assistant runs a chat
([SIMPLE_FIRST](../dev/SIMPLE_FIRST.md#words-to-retire-from-the-screen)).

Code: `apps/agent/src/core/harness/` (what it is, and what holds a run to it), `apps/agent/src/ui/work/` (what the person sees),
`apps/builder/src/core/app/agentSetup.ts` (one that an app made in Builder brings).

## The words

The first eight are the owner's. The rest were added because a harness could not be built without a name for them. The middle column
is what a person reads.

| Idea | On the screen | What it is |
| --- | --- | --- |
| Human time | Your time for questions | How long the person can give this task: none, 2, 5 or 15 minutes, or as long as it takes. A question is paid for from it, and Mini counts. |
| Outcome | What came out | The result, held against the targets and what it had to do, with what it cost in the person's time and in money, what is left, and what others on the work need to know. |
| Indicator | Watch | One of a few fixed values about one thing ("Clear", "Some vague words", "Vague"), always with what it rests on. |
| Requirement | What it must do, How good it must be | What the result has to do, and how well it has to do it (speed, size, looks, access). |
| Determinism | Could come out differently, Keep it the same | What would come out differently if it were done again, and how to pin it down. |
| Custom screen and harness | Setup, its screen | This page. |
| Rewarding | Was this what you needed?, What your answers did | The person's word on the result, which changes how the setup works next time; and Mini telling them what their answers settled. |
| Decision | Choices it made | What was picked, what else there was, what each gives and costs, and a way to pick another. |
| Focus | Where to look | The parts the person cares about. |
| Target | Targets | A number to reach, with where it started and where it is now. |
| Guardrail | What must stay as it is | What a better number may not break. |
| Reminder | Keep in mind | A fact the Agent could not know. |
| Doubt | Where it may be wrong | Where a model tends to make things up in this kind of work. The Agent has to show proof there. |
| Direction | Directions | A word while it runs. It is read at the next step. |
| Stop rule | When to stop | So that "better" has an end. |
| Assumption | Taken as true | What the Agent took as true without asking, and what goes wrong if it is not. |
| Observation | Found | A finding, tied to the step that showed it. |
| Reading | (in Targets) | One measured number, tied to the step whose result holds it. |
| Basis | Measured, Checked by a rule, The Agent's view | What an indicator or a claim rests on. |
| Lesson | Learned | One line the setup carries into the next task, with how often it helped. |
| Change | What changed | One step in how a setup grew: what changed, who did it, why, and Undo. |

## What a harness holds

A harness is data, never code (`WorkSpec`): one sentence on what it is for, words that tell a fitting task, how to work, what to fill in
(each part has one of the roles above, and may have a question to ask when it is empty), indicators, and what the panel shows
first. So it can be read, shared, compared and undone, and one that somebody else made can do nothing but speak.

Three records, kept apart on purpose:

| Record | Who writes it | Holds |
| --- | --- | --- |
| The setup (`ui:setups`) | Only the person | Model, mode, limits, apps, and the harness itself |
| What it learned (`harness-kept:<setup>`) | The Agent and the person | Lessons, suggestions, the list of changes |
| The work of one chat (`harness:<chat>`) | The Agent and the person | What was filled in, time, targets, choices, indicators, outcome |

The Agent has no way to write the first one. That is what keeps a harness that improves itself from giving itself more room: how much a
chat asks, which apps it may change, what it may spend and which model it runs on are not in the record it can reach.

## The person's time

The scarcest thing in a task is the person's attention, so it has a number, and the loop keeps to it, not the model.

* **It is asked for once,** in the panel, and can be changed at any time. Nobody has to: without it the Agent asks as it does today.
* **Each question is weighed before it is shown.** `questionCost` counts the words to read and what an answer takes. A question that
  fits goes out. One that does not is held back, and the Agent goes on with what it said it would do without an answer, and writes
  it down under Taken as true.
* **It may ask for more time, once in a task,** and only by saying what the answer would change. The person can answer just that,
  give five minutes more, or let it decide.
* **A question says what it is for.** Under it stands what the answer changes, and what the Agent does if the person cancels.
* **What is worth most is asked first, together.** An empty part of the setup has a question and a worth from 1 to 3. The Agent is told
  which are still open, best first, and only as many as fit.
* **None means none.** No question comes. A yes that Mini needs before a send, a delete or a payment still comes: that is not a question
  about the work, and no harness can switch it off.
* What was used is an estimate ("About 3 of 5 min used"): Mini cannot see whether somebody thought for a minute or fetched a coffee, so
  one answer counts for at most twice what it was expected to take.

Published work points the same way: weighing what a question is worth against what it costs beats a fixed number of questions or the
model's own confidence ([value of information](https://arxiv.org/html/2601.06407v1)), and a cap of one to three interruptions kept most
of the result for a third to two thirds less attention ([interruption budgets](https://arxiv.org/pdf/2610.24411)). Both were tried with
simulated people, so our numbers (words a minute, seconds an answer) are judgement calls until real use says otherwise.

## Indicators that do not look surer than they are

A press on an indicator says why it has its value and what that rests on:

* **Measured:** worked out from numbers in the result of a step of this run.
* **Checked by a rule:** Mini looked with a fixed rule. It costs nothing and gives the same answer each time. A rule that finds
  nothing says "Nothing found", never "Safe".
* **The Agent's view:** a model said so. That one says "its view" beside its value, so nobody has to press to know.

People take a model's words as surer than they are, and more words make it worse
([study](https://arxiv.org/html/2401.13835v2)); and a model that grades its own work is kind to it
([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps?text=1)). So wherever a rule can say it, a rule says it.

| Built in | Values | Rests on |
| --- | --- | --- |
| Your request | Clear, Some vague words, Vague | A rule. The words are underlined while you type, each with the reason |
| What it knows | Enough, Thin, Very little | A rule: how much of what matters is filled in |
| Targets | Reached, Closer, No change, Worse, Not measured | Readings |
| Steady numbers | Steady, Varies, Too few runs | Readings: three or more, within a tenth of each other |
| Proof | Backed, Partly, Not backed | A rule: how many claims name a step that shows them |
| Security | Nothing found, Have a look, Risky | A rule over what was written: keys and passwords, commands that run what they download, checks switched off, text run as code |
| Guesses | None, A few, Many | A rule: how much was assumed |

A harness can add its own with two to five values, and so can the person or the Agent in one chat ("also tell me how easy it is to
read"). Those are always The Agent's view.

The word check knows English only. For any other language it stays quiet rather than wrong.

## Numbers and proof

For work with targets, "it is faster now" is worth nothing without the number and the step it came from.

* A reading is kept as **measured** only when the number stands in the result of a step that went through in this run. Otherwise it is
  kept as the Agent's word, and says so.
* A better number counts as better only when it is outside the spread of the runs. Before that it reads "No change".
* "Done" for a requirement needs the step that shows it, by the rule goals already have.

## Before the last word

The Agent gives an account (`done` in `work_note`): what came out, each requirement met, partly met or not, what is left, and which
lessons helped. If it stops without one it is asked once. If it still gives none, Mini writes the account from what was recorded and says so.

## How it improves

1. **The person says something.** "Was this what you needed?" Yes, Partly or No, and a line on what to do differently. Their line becomes a
   lesson at once, in their words. Yes counts twice for the lessons that helped, No once against them.
2. **They say nothing.** The Agent may keep a lesson of its own, at most two a task, and only one that names what in this task shows it.
   A lesson that got in the way twice, and more often than it helped, is put away.
3. **Something bigger** (a new thing to fill in, a new indicator, a different way of working) is a suggestion. It waits for a yes.

Lessons are single lines that are added, counted and put away one by one, not a text the model writes anew each time, because rewriting
wears knowledge away ([evolving contexts](https://arxiv.org/html/2510.04618v3)). The same work found that lessons without a reliable sign
of what worked make an agent worse. Hence the proof, the count and the limit of 20.

**What it may never learn by itself:** anything about permission, approvals, sending, spending or safety; an address, a command from a page, a
key; anything from a task that read private things or a page that gave orders. Such a line is refused, whoever's idea it was. In a
task that somebody else's words started (a team task, mail), a lesson is only a suggestion.

Every change is a line under **What changed** with who, why and **Undo**; a suggestion that was taken in can be undone too. **Let it learn small things by itself** can be switched off for a setup; then all of it waits for a yes.

## Choosing one

* **The person** picks it from the Mode menu or ⌘K, as any setup. The four that come with Mini are at the end of that list.
* **For a task from the Board** Mini looks for one that fits: a label with the setup's name is an order; after that the setup's own words in the
  title, labels and notes. It needs a clear winner, or it takes none. It picks only setups the person made or has used, so
  somebody who never chose one never meets one. The panel waits folded with the reason in its line ("Chosen because the title says “slow”"), and one press takes it off. A task handed
  over while another chat is open goes into that chat's box, as before, and leaves its setup alone.
* Only how to work comes along. A setup can also hold a looser mode, another model or more apps, and those are the person's own press: a task that
  somebody else wrote may never bring them (`onlyWork`).
* **For a bot** the same rule runs before each task, in the chat of that task. The bot keeps its own mode, limits and apps.
* This is a rule and not a model's choice, so it is free, gives the same answer each time, and somebody else's text in a task cannot talk it
  into anything. The most a planted word can do is pick another of the person's own setups, which grants nothing.

## Made in Builder

An app made in Builder can bring a setup, and be its screen. `Make one in Builder…` in the Agent's Setups starts one, with words in the box to change. The app's page holds one block:

```html
<script type="application/json" data-mini-setup>
{ "name": "Release check", "about": "…", "fits": ["release"], "method": "…", "fill": [ … ], "indicators": [ … ], "stages": [ … ], "controls": [ … ], "kit": { "v": 1, "id": "…", "name": "…", "colors": { … } } }
</script>
```

A person can describe one on Builder's Start screen, or open **New… › Agent setup** (or **Start from a template › Agent setup**) to pick a preset, configure Canvas stages, live controls, inputs, watch signs, and attach any Canvas board kit (or colour palette) with a live board preview — even without an AI model.

The package then has one more action, `<app id>.agent-setup.v1`, that only gives the block back (including its validated optional `kit`), and the page has `mini.work`:

| In the page | What it does |
| --- | --- |
| `mini.work.start(text, { fill, minutes, controls, stops, canvas })` | From a press: opens the Agent on a new chat with this setup (and on the Canvas side when `canvas` is true or the setup has stages, controls or a kit), the boxes, initial controls and stage stops filled in, and the text as a draft. The person sends it |
| `mini.work.openCanvas()` | From a press: opens the Canvas side of this setup's active Agent chat (or starts one on the Canvas side) |
| `mini.work.openBoard()` | From a press: opens Mini Canvas's live "Agent work" board (`canvas.open` with `layWork: "all"`) |
| `mini.work.watch(fn)` | The work panel and Canvas record (`stages`, `heldAt`, `controls`, `panels`, live `picture` SVG + parts/links, `kit`, targets, signs, choices, guesses, findings, outcome), at once and on each change |
| `mini.work.fill(id, text)`, `.time(minutes)` | Fills in a box, sets the time |
| `mini.work.turn(controlId, value)`, `.stop(stageId, on)` | Turns a Canvas control or sets/clears a stop before a stage |
| `mini.work.choose(id, option)`, `.correct(id, text)` | Turns a choice round (only to a way the Agent named), puts a guess right |

* **The person adds it.** The Agent lists it under Setups with the app's name and what it says. Added, it is a copy of theirs: when the app has
  new words for it, the list offers **Update**, and nothing changes by itself. A setup or board kit with words that hand out trust or give orders
  about safeguards is refused, with the words shown.
* **It reaches one chat,** the last one that works by the setup it brought, never another, and never the words of the conversation
  (`core/harness/app.ts`). The caller's name comes from the host.
* **Nothing from a private task reaches it.** After a run that read something private, or a page that gave orders, the app gets the boxes, stages (without notes), setup controls and
  time, and `hidden: true` in place of everything that was found, chosen, measured, drawn (`picture`, `panels`), added or learned. An app may reach the network.
* What it fills in, turns, picks or corrects is marked with the app's name, and the Agent is told that it is data from an app.
* Builder asks before the app is kept, in words, and the package names the two actions of the Agent it may call and no others.
* The preview shows an interactive example made from the block — including its stages, controls, panels, and real Board Kit SVG picture — where turning controls and toggling stops updates the preview live while starting or opening other apps does nothing.

## What a person who never picks one sees

Nothing new. No tool, no words in the prompt, no control. The four that come with Mini stand in the Setups sheet, which is opened from a menu.

## The Canvas of one task

A chat by a setup has two sides, **Chat** and **Canvas**: the same run, once as a conversation and once as a board with its controls and its live
results. [A canvas for each task](agent-canvas.md) has the design.

## All of them together

Tasks has two looks once a chat works by a setup: `List`, as before, and `By setup` (`ui/work/Together.tsx`). Before that there is no
switch. A card says where on its way the work is, asks its question, and has the first target as one large number; signs that are fine stay off it. `Canvas` on
a card opens that task's canvas. `By setup` shows, in this order:

1. **Needs you**: every task that waits, with its question and its answers on the card. Nobody opens three chats to answer three questions.
2. **A lane for each setup**: its running and recent tasks, with the targets, the signs and what came of each. Then the tasks without one.
3. **The other setups**, folded, each with `New task`.

On a card, `More` has `Tell it something…`, `Pause`, `Stop` and the time you have for its questions.

What is drawn is one plain description, `agent.setups.overview.v1` (`core/harness/overview.ts`, its shape and strict reader in
`sdk/types/agentWork.ts`). Only the person's own window and their own Canvas may ask for it: an agent's run is refused, and so is any other app.
A task that read something private says that it did, and nothing it found, chose or measured, nor its question.

## On a board

`Lay out on a board` puts all of it on one Canvas board, "Agent work": a frame for each setup, its card first, then a live card for each
task. From there it is a board like any other. This is where a person makes a harness of their own shape without writing one:

* **Any part of a task can stand alone.** `Take out a part…` makes a card of its question, targets, what it watches, chose or found, your
  time, what you filled in, or its result. Put the targets of four tasks in a row and you have a wall of targets.
* **An arrow brings something.** From a note to a task, `Send 1 note` tells the task what the note says. From the result of one task to
  another, it is given as material, marked as such. From a note to a setup, `New task` starts with those words. An arrow sends nothing by
  itself: the person presses, and the same words are not offered twice.
* **Answer, tell, pause and stop** are under the card and in its right-click menu. An answer goes to Mini's window, which holds the question
  and checks it, and never to the Agent directly.
* **New work is offered, never put there by itself**: "1 new task by the Agent", `Add` or `Not now`. It goes in a free place of its setup's
  frame. Nothing the person moved is moved again, and the board is made once: the next `Lay out on a board` opens the same one.

It needs Canvas's Labs switch `Cards from your other apps`. With it off, the board says how to turn it on. Only a title and an id are kept on a
board ([canvas-things.md](canvas-things.md)), and on a board other people can open these cards become plain boxes.

## Left out for now

* Sharing a setup with a team. Project playbooks are the shared, versioned way today.
* Checking a request with a model as it is typed. The rule check is free and instant; a model would cost tokens on every pause.
* Saying whether a tool measured the right thing. Mini checks that a number stands in a result, not that the result is about the target.
* Notes from an outside agent (Claude Code, Codex). It is told how to work and what is filled in, but has no way to write in the panel; Mini's own
  rules still look at what it did.
* Drawing an app's own screen inside the chat. Mini has no way yet to draw one app in another, so it opens beside the chat.
