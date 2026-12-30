# Plan first (Builder)

People describe an app in a sentence. The model that writes the app does it in one pass with thinking off, so it
builds only what its prompt spells out, and a short or vague ask gave a thin or wrong app.

## What it does

Before a new app is written, Builder makes one extra model turn. A meta-prompt asks the model to work the person's
sentence out into a full build brief: the use case, the data and its fields, the screen, three to five features with
their edge cases, the rules and formulas, what the app uses from Mini and how it is called, what was swapped because
Mini cannot do it, and how to tell the app is done. The app is then written from the person's words plus that brief.

The meta-prompt carries what Mini gives an html app, the same limits the checks enforce: one offline HTML file,
`localStorage` under `app:` keys (`storage.kv`), `mini.notify(text)` (`notify`), `mini.fetch` for the internet
(`net.fetch`) and `mini.ask` for the person's AI model (`model`), both of which the person is asked to allow
([builder-app-capabilities.md](builder-app-capabilities.md)), what is built into the page, what is not there (accounts,
files, background work, any other way to the internet) and the usual swaps for each.

The person sees "Reading your request and planning the app…" during the turn. The thread keeps their own words as the
ask, never the brief.

## The plan stays with the app

The brief is stored on the first turn of the app (`Turn.plan`), so it is saved with the draft and read back safely
(text only, capped). `storedBrief` reads the plan as it stands at the turn on show: the first brief, then the plan of
each large change made since. Undo and redo move that turn, so the plan moves with them. Every later change is sent
the stored brief under the person's first request, so edits stay true to the plan. A draft with no brief (made before
this, by a small-memory model, or when planning failed) is changed exactly as before.

## Seeing the plan

A turn that has a plan shows one quiet line under it, "See the plan", closed until the person opens it. It lists only
the parts a person can judge, under everyday headings: the app, who it is for, what you can do, what is done a
different way, how to tell it works. The parts written for the builder (data keys, rules, permission names) are not
shown, and key and permission names are taken out of the lines that are (`planForPeople`). It is not an approval
step: the app is made straight away and the next message corrects anything that is off.

## A question first, when the request says too little

Guessing a sensible default is preferred, so most requests are built at once. `core/app/questions.ts` reads how much a
request says (`howMuchItSays`), before any model is asked:

| It says | For example | What happens |
| --- | --- | --- |
| Enough (`clear`): what the app keeps or does, a tool everybody pictures the same way, or it is made from a list | "CRM for a small shop: customers, orders and follow-ups", "a pomodoro timer" | The planner is told it may not ask. The app is built at once. |
| In between (`open`), and every short request in another language | "meal planner for the week" | The planner decides, and asks only when a wrong guess would waste the build. |
| Hardly more than a subject (`thin`) | "inventory", "an app for my shop" | The planner is told to ask, unless the words can only mean one app. |
| Nothing (`bare`) | "Make me an app" | Builder asks what it is for and who will use it by itself, with no model. |

The planner asks with one or two lines in place of a brief, `@@ASK <question> | <answer> | <answer>` (`clarify` on the
request). How to ask (`ASK_FIRST` in `core/app/prompt.ts`) goes with the request, and only when it may ask. Nothing is written then: the turn ends with `questions` on the result and the ask handed back. The chat shows
each question with its answers to tap (`ui/FirstQuestions.tsx`). With one question a tap makes the app; with two, the tap
that answers the last one does. What the person types and sends is the answer to what is still open. The answers go under
their first words (`answerText`, `withAnswer`), with `answered` set. "Choose for me" sends the first words with only what
was tapped, and no question allowed. A question with no answers worth tapping is still asked, and is typed.

A request that carries an answer, or does not set `clarify`, may not be met with a question: the planner is told so, and
a question that comes anyway is not a plan, so the app is written from the request alone. Nothing is ever asked twice, and
a small-memory model is never asked to plan, so it never asks.


## What a change means for people

For an app that other people use, the plan of a large change also says what it means for them and for what they put in (`PEOPLE_TEXT` in
`core/app/plan.ts`). Those lines are taken off the plan and shown before the change is made: `builder-says-first.md`.

## Checking the app against the plan

Every plan ends with DONE WHEN: one worked example with exact values, one failure or undo, and one reopen check. When
the example takes a few clicks the plan adds TRY lines (press, fill, expect), which the smoke run plays on the first
launch of a new app. Once the app passes the checks and the smoke run, one review turn (`review` on the request) gives
the model those statements, the plan's RULES and the file, tells it to trace the example through the handler, save,
reload and render, and to fix the first step that fails; it answers with `@@OK` or with edit blocks. A polish turn
for measured layout warnings runs only on an app with no errors, and its result is kept only when a retest is no
worse. The edits are kept only when they apply cleanly and the result still passes the checks and the smoke run;
anything else leaves the app as it was. A large change is checked against its own change plan. The review is skipped
with no plan, for a small-memory model, when the app already has problems, and when the file is too large for the
prompt to hold the budget. The person sees "Checking the app against the plan…" (the "Try it out" step).

## Looking at the design

After that check, a new app gets one **design review**. The smoke run has measured what its first screen shows, at desktop width and
at 390 px, and the model reads that outline, the file and the brief's LOOK line against a short list of questions: is the first thing
the largest, is the picture of its data there, is it calm, does the narrow window start with content. It answers with
`@@OK` or with edit blocks for the few things that would help most. How it is held to looks only is in
[the app kit](builder-app-kit.md#the-design-review). It costs one model call on a new app and none on a change.

## Planning a large change

A change that reads like a new feature (`isLargeChange`: it says to build something and names a thing an app has,
such as a view, a chart or a filter, or it is long; renames, colours, sizes, wording and fixes are small) gets a
short planning turn when the app has a stored brief. The planner is given that brief and returns a change plan
(CHANGE / DATA / DOES / DONE WHEN, under 150 words), which is sent under the change and kept on the turn, so it is
part of the stored brief from then on. Small changes, and apps with no stored brief, skip it.

A short change is planned too when it reaches records already saved: it changes several at once ("tick several and change
them"), or it renames or takes out something the app keeps, which the app's own tables, fields and choice words say
("rename phones to mobile"). The same words about a button, a heading or a colour stay small. To rename a word of a choice
field, the planner and the editor are told to keep the old word last in its list and rewrite the saved records once.

## Examples by use case

The build request carries one worked page structure for the brief's STYLE layout (`look.ts` `frameFor`) and the kit's
helpers. The per-use-case logic sketches that used to follow the brief (`patterns.ts`) are gone.

## Thinking

The host takes `thinking: "off" | "on" | "hard"` (CONTRACT § 3). Planning turns (the brief and a change plan) send
`"on"`; writing, repairing and reviewing stay `"off"`. The host sends reasoning as its own chunks, which the engine
does not read; reasoning that a model writes into its text between think tags is stripped (`stripThinking`).

## Budget

The whole first build prompt (system prompt, request, brief, page structure) stays inside `BUILD_PROMPT_TOKEN_BUDGET`,
24,000 tokens. Every model that takes a turn is told the number. The planning reply is capped at `BRIEF_MAX_TOKENS`
(8,000; when thinking leaves the reply empty, the brief is asked for once more with thinking off), and `fitBrief` cuts a brief at a line end when the prompt would go over.

The same budget holds for what the plan adds elsewhere. On a change, the change plan is fitted first and the stored
brief takes what room is left after the file; a file that fills the budget gets neither (the edit request itself is
what it always was). The change-planning prompt trims the brief it is given, and the review is skipped when the file
would not fit.

Every extra turn is bounded (one each, with its own reply cap) and can fail safely: the build goes on with what it
had. A Stop or a refusal from the host ends the turn as on any request.

## Using the app before it is handed over

A smoke run says that an app starts. It does not say that a person can use it, so the same run also uses it (`flows.ts`), in
frames of its own: add one record under a made-up name, open the app again and see that it was kept, change it, search for it,
remove it, take that back. It works by what a person sees (buttons, fields, dialogs, menus) and by what the app saved. Each step
ends in "works", "broken", "none" (the app has no such thing) or "unclear"; only "broken" and errors on the way are faults
(`everyday.*`), told as warnings, so an app that starts can always be kept.

Only what a person would call wrong counts. What is added to an example is never saved, so another way to add is tried; a button that says
with `data-mini-needs` that it adds is one, whatever its words are; of two Change buttons the one closest to the name is the item's; a search
is judged by the name of a record, and by one of the list that the box is for; and where Mini asks what goes with a record, a person answers.

A fault gets a repair turn, at most two (`MAX_EVERYDAY_REPAIRS`), and each reply is checked and used again. One is kept only when
fewer faults are left and nothing else broke. On a change to an app, the version before is used too, and a fault it already had is
not this change's to mend. What is left is saved with the turn (`Turn.left`, `leftover.ts`), shown in the chat with `Fix it`, and
told to the model on the next change. A small-memory model gets no repair turn; its faults are only told.

The records' own parts are supplied so that few faults arise: `editor` (the dialog with Save, Cancel and Remove with Undo) and
`finder` (search, filters, sorting) in `everyday.ts`, called by the made app like the other blocks. The planner writes `KEEPS`,
what the app remembers in the person's words, which is shown with the plan.

`node tools/builder-eval/use.mjs file.html` uses any made app the same way from the command line; `--ready` does it for every
ready-made app.

## How large an app may be, and a reply that is cut off

The planner and the builder are both told that the file stays well under 90 KB (`FILE_LIMIT_KB`): about what a reply of
28,000 tokens holds, and under what the checks refuse (96 KB, or 160 KB with a
roomy model, so that an app has room to grow by later changes). A model that is not told learns it only from the cut.

A writing reply that stops before its end is gone on with (`goOn` in `engine.ts`), at most twice: the model gets what it
wrote and is asked for the exact next character, and `joinReply` (`format.ts`) puts the parts together, taking lines said
again once and a complete file that starts over as the reply. A reply counts as cut off by its own text, or when the host
says the model ran out of room. It is not tried for a small-memory model, or when the prompt's budget, the model's window or
what the file may still hold leaves no room. Only then is a new app asked for once more, whole and shorter, as before.

## When it is skipped

- A small change to an app that exists: the current file and the stored brief are the context.
- A small-memory model (context window under 16,384 tokens): one request is all it can hold.
- The plan fails or says nothing useful: the app is written from the request alone. A Stop or a refusal from the host
  ends the turn as on any request.

## Code

- `apps/builder/src/core/app/prompt.ts`: `briefSystemPrompt`, `briefMessages`, `cleanBrief`, `stripThinking`,
  `fitBrief`, the `brief` argument of `createMessages`, the `plan` argument of `editMessages`.
- `apps/builder/src/core/app/plan.ts`: `storedBrief`, `isLargeChange`, `changePlanMessages`, `reviewMessages`,
  `planQuestion`. `planread.ts`: `planForPeople`, `doneWhen`, `withAnswer` (no imports, so the chat can load it alone).
- `apps/builder/src/core/app/engine.ts`: `plan`, `clarify`, `answered`, `review` and `onPlan` on
  `TurnRequest`; `question` on `TurnResult`; `planBrief`, `planChange`, `reviewAgainstPlan`.
- `apps/builder/src/core/app/history.ts`: `plan` on a turn, capped when stored and when revived.
- `apps/builder/src/ui/App.tsx` turns them on; `ui/Thread.tsx` shows "See the plan" and the question.
- `apps/builder/test/app-brief.test.ts`, `test/app-plan.test.ts`, `test/plan-thread.test.tsx`.
