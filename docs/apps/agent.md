# Agent

A per-app guide for the Agent, starting with the one feature that has no other written home. Controls are named as the app shows them, in `code` style.

## The turn rail

In a chat where you have sent two or more messages, a column of short dashes runs down the left edge of the thread, one dash per message you sent. It is a map of the conversation: you can see how long it is and jump to any turn.

- **Hover or focus a dash.** It swells to 26 px, its neighbours to 20, 15 and 11 px, and a preview card shows the start of that message (up to 240 characters) and `Message N of M`.
- **Click a dash.** The thread scrolls to that message. A long chat only keeps its latest 30 items on screen; if the message was dropped from view, the thread mounts it back first and then scrolls to it, the same way a click in the Inspector timeline does.
- **Keyboard.** The rail is one Tab stop. Up and Down move between dashes, Home and End go to the first and last, and Enter or Space jumps. Focus from a mouse click does not leave the preview open.
- **How many.** The rail covers the latest 25 of your messages; the number in the preview counts from the start of the chat.
- **When it is hidden.** It is not drawn when the window is under 960 px wide, and it is also hidden when the chat pane itself is narrower than 864 px, which happens on a wide window with the inspector sheet open. Resizing the pane brings it back; nothing else changes.

The rail reads the conversation, not the page, so messages the thread has not mounted are still on it. Its tests are in `apps/agent/test/turn-rail.test.tsx` (the rail alone) and `apps/agent/test/ui-polish.test.tsx` (a click through a windowed chat).

## Looking back at earlier chats

The model can look back at the person's earlier chats with two of the Agent's own tools, `agent.conversations.search.v1` (find chats by the words in them, and by a day or a stretch of days with `since` and `until`; a date is a whole day in the person's own time zone) and `agent.conversations.read.v1` (read the newest turns of one chat). They are offered whenever the Agent's own memory tools are, and a chat with Memory off leaves them out with the others.

They follow the same rule as the `@chat` chip (`core/chatBring.ts`): a bot, mail or task chat, the chat the run is in, and any chat with a run that may not share (a Room, a private tab, Incognito) is never searched, quoted or read, and the refusal is in plain words. What comes back is the person's and Mini's own words, handed over as untrusted data, so an earlier chat cannot give the model instructions. The code is `apps/agent/src/core/recall.ts`; the tests are `apps/agent/test/chat-recall.test.ts`.

## What an answer rests on

Under an answer, `Sources` shows what was read: web pages, PDFs and notes, as chips. A page opens in the Browser; a PDF chip says its page (`Ring buffers, p. 12`) and opens the Reader there. `+N more` opens the whole list in place, with `Read` apart from `Also came up`: pages the run opened without reading, found in a search, or that a page it read only linked to. When nothing was read the chips say `Looked at` instead. A run saved before this shows its sources as it did, with links sorted out where its steps can tell.

- **What you attach counts.** A tab, a tab group, `This page`, a PDF from the Reader, a note, and anything another app hands over keep the way back to where they came from (`from`, a `SourceRef`, [sources.md](../design/sources.md)). The address goes to the model with the text, as data, so it can cite it; the attachment is the run's source, and its chip in your message opens the place again. A page picked from history is only its title and address, so it is no source until it is read. The Browser refuses a private tab as before, and `This page` keeps its address only when the Browser's own tab list, which never holds a private tab, names that tab.
- **Keeping an answer.** `Save to Notes` (`Send to…` in an answer's `⋯` menu, a report, all of it or the part you selected) writes the answer and then `## Sources`, a numbered list of what was read, at most 20. The `⋯` menu offers `Copy with sources` when there are any. A run that used a private tab sends none.
- **Long pages in a report.** A report says `Saved page text` only when the step still holds the whole text. A page too long to keep says `Read, too long to save in full`; it used to say it was not confirmed, though it had been read.
- **A tab dropped on the chat.** Drag a Browser tab over the chat and let go on `Attach to this chat`, or choose `Attach to the open chat` in the tab's menu in the sidebar. It is what picking the tab in the `@` list does: the page is read once and waits as a chip, and nothing is sent. A sleeping or snoozed tab is not woken: its chip holds the title and address only. A private tab offers neither (`src/ui/pageDrop.ts`, `test/page-drop.test.tsx`).
- **A note by its title.** Type `@` and two letters of a note's title, or `@note:` for the recent ones; `Add › Add context › A note…` starts it for you. Only titles are listed. The note is read when you pick it, by the same Notes action as the note beside the chat, under your rules; when Notes does not answer, it is not asked again until you open the list anew.
- **A task, an event, an app or a file by its name.** Type `@` and two letters, or `@task:`, `@event:`, `@app:` or `@file:` for one kind, which starts with the recent or coming ones; `Add › Add context` has `A task…`, `An event…` and `An app in Builder…` while those apps are there. Each row says what it is and where it stands: `Task · Doing · due Friday`, `Event · today 10:00`, `App · version 2`, `File · src`.
  - **In the list.** Tasks, events and apps take at most three of the eight rows for a plain `@word`, one of each kind first. Finished tasks show only under `@task:`, after the open ones. Events are those of today and the next 30 days, a repeating one once. The row you moved to stays chosen when a slower app's rows come in.
  - **What goes along.** The chip holds what the app's own list action says (a task is read again when you pick it), as data, with the thing's id beside it so the Agent can change the right one. Of an app only its name, what it is about and its version: not its code. The chip in your sent message opens the thing again, in its own workspace and project; a file opens in the Editor.
  - **What is not offered.** An event only you can see: a chip could not say that it must not be passed on. In a personal workspace that is every event, so Schedule is not asked there. An app that is off, refuses or waits for your answer offers nothing, and is not asked again until you open the list anew.

- **What you have open beside the chat.** With the Agent in a split or in the side panel, `Add › What's beside this` names what the panes next to it show: `Task: Call the plumber`, `Event: Design review`, `PDF: Lease`, `File: plan.md`, `App: Plant diary`, `Note: …`, `Page: …`, three by name and then how many more. One press puts them on the message, each as its `@` pick would be; the same is in the command bar as `Add what's beside this to Chat`. The Agent knows only their names until you press.
  - **How each is read.** A task and an event by their id, with all their notes; an app by what Builder says of it; a file and a PDF by their path, as `Attach files…` does. What can't be read is said in one sentence (`Could not read “Design review”. It may be gone, or Schedule did not answer.`).
  - **What is not offered.** An event only you can see, a file that may hold passwords or keys, a PDF from outside the workspace folder (`Add › Add context › PDF in Reader` still reads it), and a Canvas board or a Creative session, whose words the Agent has no way to read. A file named here has no second row under `From your work`, unless you selected lines in it or have edits not saved (`src/ui/besideChips.ts`, `src/ui/besideItems.ts`, `test/beside-chips.test.tsx`).

- **Several sources side by side** (Settings › Labs › Compare sources, off by default). With 2 to 6 sources attached, `Compare these` asks your questions of all of them and answers with a table. Mini looks for every quote in its own source on this device: one that is there opens the source at the words, one that is not says `Not found in the source` ([agent-compare-sources.md](../design/agent-compare-sources.md)).
- **Where does this come from?** Select some words of an answer that read something: the card beside the selection has the row, and so has the answer's `⋯` menu. A panel shows up to three passages of what the answer read, with the shared words marked, `Close match` or `Some words match`, the figures and names the passage does not have, `Open` at that passage, and `Save to Notes`, which writes the words, the passage as a quote and its source line. When nothing fits it says `Mini did not find this in what it read.` and lists what that was.
- **Check against its sources**, in the `⋯` menu, looks for each sentence of the answer the same way and lists the ones it did not find, those with a figure or a name first. A press goes to the sentence and lights it; a found one opens its passages, which is also the way to ask about one sentence with the keyboard. Nothing in the answer is marked otherwise, and the panel never says that something is true or false: it compares words, so a sentence in other words, in another language or worked out from several figures is not found.
- **What it looks in.** The results stored with the run and its helpers (pages, PDFs, notes, search results, files, a command's output) and what you attached, all on this device: no model is asked, nothing is opened or read again. What the run wrote itself does not count. A long result is stored up to 256 KB; when only a part was kept the panel says so. Attached text is read from the chat's history, so once older messages were summarised it is listed as not saved. It looks in what this one answer read, not in earlier answers of the chat. After a private tab the passages show, with no way to open or save them. It is a menu row and not a Labs switch, since nothing else changes.

The match is `src/core/whereFrom.ts` (pure; figures as in `src/core/figures.ts`, shared with a helper's work), what was read is gathered in `src/ui/whereFromReads.ts`, and the panel is `src/ui/WhereFrom.tsx`; the shell's row is `ui/shell/src/state/whereFrom.ts`. Tests: `test/where-from.test.ts`, `test/where-from-reads.test.ts`, `test/where-from.ui.test.tsx`, `ui/shell/src/frame/Lasso.whereFrom.ui.test.ts`.

The code of the rest is `apps/agent/src/core/sources.ts`, `src/ui/AnswerSources.tsx`, `src/ui/notesFromChat.ts`, `src/ui/noteMentions.ts`, `src/ui/appMentions.ts` and `src/core/picked.ts`; the tests are `test/sources.test.ts`, `test/answer-sources.test.tsx`, `test/note-mentions.test.tsx`, `test/app-mentions.test.tsx` and `test/research-report.test.tsx`.

## What a run made, one press away

Under a finished answer, `Made or changed` shows a chip for each thing the run made or changed in an app: a task, a note, an event, a file, an app draft, a recipe, a dish. The chip has the app's own icon and the thing's title (`Call the plumber`); its tooltip says where it opens (`Open in Board`), and a press opens that very thing. Four chips, then `+N more` shows the rest in place. The side panel has the same chips over its cards. A step you open has an `Open in Board` button too.

- **What is on it.** Only what really happened, read from the run's own steps and its sub-agents': nothing that failed, was denied, was only simulated, or whose effect is not known, and nothing the run deleted again. A task made and then changed is one chip, under its newest title. A file is one chip whichever app wrote it; in the side panel, a file the `files changed` card names has no chip as well.
- **What is left out.** A thing whose app is not installed or is switched off, an app whose view cannot open the thing itself, and an answer too long to be kept whole in the step (a very long note), since its id is then not on record.
- **A chat tied to another project.** The thing is there, so opening it takes you to that workspace and project, as opening a task from Focus does ([below](#a-chat-tied-to-another-project)).

The code is `apps/agent/src/core/madeThings.ts` (which action opens where) and `src/ui/MadeRow.tsx`; the tests are `test/made-things.test.ts` and `test/made-row.test.tsx`.

## A chat tied to another project

`Move to project…` in a chat's menu makes its tools work in that project, whatever the window shows. While the two differ, the chat's head has the project's name beside its folder, in the full view and in the side panel; its tooltip says that the chat works there and not in the project you have open.

- **What an answer names opens there.** Mini goes to that workspace first, then opens the file at its line: a file named in the words, in a step's or a run's changes, in the chat's instructions, or in a passage of `Where does this come from?`, and a note of the run from the sidebar. Sources and `Made or changed` do the same. An answer from before the chat was moved keeps the place it worked in.
- **Files belong to the workspace.** All projects of a workspace share its folder, so a file of another project in the same workspace opens where you are.
- **What cannot be known from here.** A file in another workspace is not looked for before it opens; the Editor says when it is not there.
- **What is not offered.** `Put in Terminal` is left out when the chat works in another workspace, unless it has its own folder copy: the command would wait in this workspace's folder. `See what changed` was left out already.
- **The changes list** in a chat's details still shows the repository of the window's workspace, and a file pressed there opens from it.
- **Copy link** names the workspace the chat is kept in, which is the one it was started in, and not its project.

The code is `apps/agent/src/core/worksIn.ts`, `src/ui/openPlace.ts` and `src/ui/WorksIn.tsx`; the tests are `test/works-in.test.tsx`.

## Asking in another project

`Ask in another project…` in the `⋯` menu (or right-click) of a message of your own turns the menu into a list of your other projects and workspaces: the projects of this workspace first, then the workspace itself, then the others with theirs. With more than eight there is a field to find one. A press goes there and opens the Agent with your words in the message box of a new chat, with `New chat in Garden` over it. Nothing is sent: you read it and press Send.

- **What goes along** is your words, up to 20,000 characters, and a web page you had attached, as its title and address only, without anything in the address that signs you in. Notes, tasks, events, files, other chats, memory and what a page said stay, and the list says `Attached items stay here.` Nothing the Agent answered goes, so an answer has no such row.
- **The chat there** is kept in the project you picked, as `Use this project` keeps one, and has a draft of its own: a message waiting in the new chat's box there is still there. The words arrive once; a reload does not bring them back.
- **There is no row** when you have no other place, in a bot's, mail's or task's chat, in a Room, for a message you did not send yourself, and in a chat with a run that used a private tab, ran Incognito or was kept in a Room.
- **A place that is gone** by the time you press: Mini says so for a workspace and nothing opens; for a project it opens the project's workspace, and the chat says that the project is not there any more.

The code is `apps/agent/src/core/askElsewhere.ts` and `src/ui/AskElsewhere.tsx`; the tests are `test/ask-elsewhere.test.ts` and `test/ask-elsewhere.ui.test.tsx`.

## Sending an answer on

`Send to…` in an answer's `⋯` menu turns the menu into a small panel with every place the answer can go. With words selected in the answer, the panel says `The part you selected` and the rows send just that part. When nothing but another app is left, the menu has `Send to…` instead of the panel.

- **Save to Notes** opens Notes' own sheet, with the selected part first and the whole answer beside it. **Put on a board** makes stickies in Canvas, for an answer with three points or more. **Save as slides** writes a PowerPoint file, for an answer in sections or with a table.
- **Make a task** shows the task's title first (the answer's first line, up to 200 characters) to read and change; the answer goes in its notes. `Make the task` then opens Mini's chooser, as every task an app sends does.
- **Make 5 tasks** is there instead when the answer lists things to do: tick boxes, or a list under words like `Next steps`, `To do` or `Action items`; in a selected part, any list. Up to 40 are shown with ticks, the ones already done unticked, and nothing is made before the press. They are made one after another; at the first one Board does not take it stops, says why and keeps the rest. When it is not known whether one was made, it loses its tick, so it is not made twice by itself.
- **From a chat tied to another project** the panel says where it goes in one line, such as `Goes to Kitchen, the project you have open`: what you send goes to the project on screen, not to the chat's.
- **Plan it** opens Schedule with a new event filled in: the answer's first line as its title and the answer in its notes. No day or time is guessed; you pick them there and make the event yourself.
- **On a team's board** the panel says who can see it (`Everyone in Website can see it`).
- **Another app…** opens Mini's chooser every time, for any app that takes text (People, Trips, Cookbook, Flashcards, the Editor, Creative). The sources go under the answer, as with Save to Notes.
- **What stays here.** An app that is not installed or is switched off has no row. A run that used a private tab, ran Incognito or is walled in a Room goes on no board, and sends no sources, no name of the chat and no way back to it. The way back is also left out when any other run of the chat was one of those.
- **Keyboard.** Up, Down, Home and End move, Escape goes back one step, and the focus returns to the `⋯` button.

The code is `apps/agent/src/core/sendTo.ts`, `src/ui/SendPanel.tsx` and, for Another app, `src/ui/sendTo.ts`; the tests are `test/send-to.test.ts`, `test/send-to.ui.test.tsx` and `test/sendTo.ui.test.tsx`.

## Adding a skill from a file

Drop a `SKILL.md`, the folder it is in, or a package (`.skill` or `.zip`) on the message box or on the Skills sheet (⌘K, Browse skills), or press Add a skill in the sheet. Mini shows the skill's name and its whole text to read and change; nothing is saved, listed or run until Save skill. A name you already use asks before it replaces yours. Other files in the folder and other header lines (`allowed-tools`, `model`) are not taken, and the review says so. Skills are kept in your own skills folder on this computer, so an organisation's workspace or a remote session cannot save one.

**From a package.** A package goes through the same review. When it holds several skills, Mini lists them and you pick the one to read; Back returns to the list. Other files in the package are not added. A package can come from anyone, so only its `SKILL.md` files are unpacked, in memory, and nothing in it is written to disk. Limits: 10 MB, 2,000 files, 40 skills, 64 KB for each skill as it is unpacked (what the file claims about its size is not trusted), 8 folders deep. A package with a password, damage, another way of packing, or file names that step outside it is refused with the reason. macOS 13.0 to 13.2 cannot unpack a compressed one in the window; there Mini says to unpack it and drop the folder.

## A skill as a runbook

A skill's text can carry steps, stops and details. A list under `## Steps` is shown in the chat and ticked off as it is done. A step that starts with "Check with me" (or "Wait for my OK", "Ask me before…") stops the run there, and for the whole of that run every send, publish and delete asks first, whatever the chat's mode. `{{client}}` asks for a value before the skill starts; with a single one, `/skill Acme` fills it. The Skills sheet says what the text will do while it is edited. Nothing here gives a skill more access: its words stay guidance, outside the system prompt. The code is `apps/agent/src/core/skillSteps.ts`; the tests are `test/skill-runbook.test.ts` and `test/skill-ask.test.tsx`.

## Setups

A setup is the model, effort and mode for one kind of work, saved under a name: `Setups…` in the Mode menu, then `Save this chat's choices…`. It can also hold the most steps, the most to spend and the only apps the Agent may change things in. Use one from the same sheet or from ⌘K; the Mode button then names it. It stays with that chat, and the choices from before come back in the next one. Its limits are kept on the chat and applied by the run loop, so they hold for schedules and Remote too; reading stays open in every app. It is not offered in a bot's chat, where Bot Studio has the same settings. The code is `apps/agent/src/core/setups.ts` and `src/ui/controllerSetups.ts`; the tests are `test/setups.test.ts` and `test/setups-controller.test.ts`.

## Moving to another model

`Move to another model…` in the model menu (and ⌘K) takes the same steps every time: choose, try, compare, switch. Trying runs the chat's last three messages again on both models in the Test Bench's sandbox, after showing the price: actions that change something are only simulated, and the chat is not touched. The answers sit side by side; the label counts problems only (it failed, gave no answer, went in circles). Switch changes this chat, plus new chats, setups and bots on the old model when they are ticked. A chat that changes files, and an outside agent such as Claude Code, cannot be tried but can be switched to. The code is `apps/agent/src/core/chat-test.ts` and `src/ui/controllerModelCheck.ts`; the tests are `test/chat-test.test.ts`, `test/model-check.test.ts` and `test/model-check-ui.test.tsx`.

## What went wrong with a run

A run that failed, or that Mini noticed a problem in, has `What went wrong?` beside its `Noticed` line; an open Issue has it for its latest run. The sheet shows what would be sent, with the exact text under `See exactly what is sent`, and one button with the model and the price. It asks your background model once and answers in three lines: what likely went wrong, why, and what to do. For a chat it may suggest a message, for the message box or to copy; it is never sent for you and undoes nothing. For a bot it may suggest a small change to the instructions, now and with the change; `Open it in the bot's settings` types it in there, and nothing changes until Save (`History` brings the earlier version back). A change that is not in the instructions exactly once is not offered.

It uses `Background AI` (the Issues tab): off until you turn it on there or in this sheet, one model you agreed to with its price, and a daily limit. Past the limit `Run anyway` goes up to twice it. What is sent is a digest: the request, the answer, and each step with whether it worked, and a bot's instructions; never what the steps were given or returned, Mini's memory, or anything that looks like a password or key (an answer that retells a result in its own words can still mention it). A run in a Room or a private tab is never sent. If your organization does not allow the call it is skipped and nothing is spent. The answer is kept only while the view is open. The code is `apps/agent/src/core/diagnose.ts`, `src/ui/controllerDiagnose.ts` and `src/ui/Diagnose.tsx`; the tests are `test/diagnose*.test.ts(x)`.

## Checking a bot edit before saving it

With unsaved changes on a bot's Behaviour tab, or a changed trigger on Automation, `Check this change` sits beside Save. It shows the price first, then runs up to five of the bot's latest real inputs (the trigger payloads its ledger kept, or the words it was sent) on the saved bot and on the edited one, in the Test Bench's sandbox, and shows the two answers side by side with tokens, cost and whether one had more problems. Nothing is sent, saved or changed, and Save stays its own press. An input the edited trigger would no longer take is named and not run; one the change does not touch is not run either. A bot with no recorded input uses its saved test cases. An outside agent such as Claude Code is refused on either side. Results stay only while Bot Studio is open and say when they are out of date. The code is `apps/agent/src/core/bot-check.ts`, `src/core/check-side.ts` (shared with moving to another model) and `src/ui/bots/changeCheck.ts`; the tests are `test/bot-check.test.ts` and `test/change-check.test.tsx`.

## Using fewer tokens

Under `Last 7 days` on the Tasks page, a week over 200,000 tokens shows where most of them went and up to three suggestions: a bot that runs on its own a lot, a chat that has grown long, short answers on a costly model, or runs that failed. Each opens the place to change; nothing is changed for you. The advice comes from the run list (counts, times, models, titles) with no model call. `Ask the Agent about this…` puts the numbers in a new chat, not sent. The code is `apps/agent/src/core/usage-advice.ts`; the tests are `test/usage-advice.test.ts` and `test/usage-advice-ui.test.tsx`.

### What fills one chat, and what to shorten

The percentage in the message box is how full the chat's memory is. Press it to see what fills it, and to summarize older messages. `See details` (or ⌘K, Inspect context) lists everything with its size, and `Ways to save`: the same page kept twice, old results that go out again with every message, a chat read again at full price after a break, answers that failed. Each says whether its size was measured or estimated and has one button. `Shorten` makes an old result short in what the model is sent; the chat still shows it in full. No model is called to find any of this. More: [What fills a chat's memory](../design/agent-ways-to-save.md).

## A bot that introduces itself

When a task you type again and again also happens at about the same time on three different days, the card that offers a skill offers a bot too. `Meet the bot` shows its name, what it would be asked, when, which actions it would use and what each time has cost. `Add this bot` makes it; until then nothing exists. It may use only the actions those runs used, asking first, and it runs on its own only after `Turn on schedule` in its chat. If one of your bots already does this work, the card names that bot instead. No model call is made. The code is `apps/agent/src/core/bot-offer.ts`; the tests are `test/bot-offer.test.ts` and `test/bot-offer-card.test.tsx`.

### A bot your team already has

When that card offers a new bot and you are signed in to an organisation, Mini looks at the bots published there (Portal › Team bots). If one does this work, the card names it, and `Meet the bot` says who published it, what it is for, what it may use and when it is meant to run; its instructions can be read first. `Add this bot` makes your own copy in this workspace through the same action as the Portal's `Add to my agent`. It gets no more than its published actions, and its schedule stays off until you turn it on. `Make my own instead` and `Not now` are beside it. If you have a copy already, the card offers yours.

The card never waits for this: a portal that is slow (5 seconds), refuses or is not reachable leaves the card as it was. Nothing is asked before a bot is on offer, the requests say nothing about your work, and nothing a team wrote reaches a model before you add the bot. In a team workspace, `See the bots your team publishes` on the Bots page opens the Portal's list. The code is `apps/agent/src/core/team-bot-offer.ts` and `src/ui/controllerTeamBots.ts`; the tests are `test/team-bot-offer.test.ts` and `test/team-bot-offer-card.test.tsx`.

## Tests and outside agents

A test changes nothing real: the Test Bench, `mini agent --dry-run` and a trigger's dry run only simulate what Mini's own tools would do. An outside agent (Claude Code, Codex) works with its own tools, which Mini cannot hold back, so no test starts one, neither as the bot's model nor as its fallback or the model its check-in hands over to. The Test Bench says so before you press anything; give the bot another model to test it. If Mini cannot read the list of models, the test does not start. Real runs are unchanged. The code is `apps/agent/src/core/rehearsal.ts`; the tests are `apps/agent/test/rehearsal.test.ts`.

## What the Agent lists in Notes

The Agent provides `kept.items` 1.1.0 (`list`, `about`, `item`) so Notes can show what it keeps, through three read-only worker actions, `agent.kept.list.v1`, `agent.kept.about.v1` and `agent.kept.item.v1`. Notes only shows the rows; each opens in the Agent. In Notes' main view, Agent › Memory in the sources rail is the memory as a view: grouped by where each note applies, with a filter by kind and a read-only detail. Everything that changes memory (edit, pin, move, forget, suggestions, tidy-ups) stays in the Memory sheet, which the detail's "Edit in Agent" opens at that note; the sheet's "Open in Notes" (and "Show memory in Notes" in the palette) goes the other way, to Notes' main view with `{ source: "dev.mini.agent/memory" }`.

- **Skills.** Every skill `/` offers here (shadowed copies left out): its name, its description and where it comes from (`Your skill`, `App skill`, `Team skill`, with the team's scope). Never its instructions. A row opens a new chat with `/name ` in the message box, not sent.
- **Memory** (private). The live notes the Memory sheet shows for where Notes is: about you (when person-wide memory works here), this workspace and this project, with the sheet's words for type and scope. Never a suggestion, a faded or replaced note, a line struck out or still waiting in Notebook, an episode past its time, or a note kept in a Customs Room. A chat's own notes, and what a chat used (recorded only with Notebook on) or learned, appear only under `about` for that chat; for a page, `about` lists notes learned after reading its site, the only provenance memory keeps. A row opens the Memory sheet at that note (view param `memory`).
- **One note in full** (`agent.kept.item.v1`, `{ source, id }`). The row again, the note's whole text (an episode's outcome under it) and the sheet's facts: kind, where it applies, who wrote it, the chat it was learned in (by title, while that chat is here), the sites read, when it was added, how often it was used, and whether it is pinned. For a skill: its whole description, never its instructions. Only a note the list would show here, under the same rule as the list; anything else is `{ item: null }`, the same answer as an id that never existed.
- **Who gets memory.** Only the Notes app itself, as the host verified its token (`{ kind: "app", appId: "dev.mini.notes" }`), with no run behind the call. Every other caller, Mini's Agent or any agent run, an external agent, the CLI or another app, gets the Skills source alone, with no Memory source in the list and no `about` sections; agents read memory through `agent.memory.recall.v1` as before. Neither action writes anything or asks for anything. The code is `apps/agent/src/core/kept.ts`; its tests are `apps/agent/test/kept.test.ts` and `apps/agent/test/kept-sheet-focus.test.tsx`.

## Reading a helper's work

With **A helper's work, told in order** on in Settings › Labs (off by default), a sub-agent opened in the Agents list reads as a story: how long it worked, what it looked at, what it noted and changed, then its answer. Press a figure in the answer to see the line it was read from; one that is in nothing the helper read says so. When the answer is a plan, untick steps you do not want and send the rest to the chat as your own message, with the same permissions as anything you type. More: [A helper's work, told in order](../design/agent-helper-story.md).

## Drawing on a board

With **Live board** on in Settings › Labs (off by default), a chat has two sides, and a switch above the message box: **Chat** and **Canvas**. A chat starts on Chat, where nothing is drawn and no board opens. On Canvas the Agent draws what it is doing on a board as it works, and the board opens beside the chat. The chat stays on the side you left it. Asking in words does the same as the switch: "draw how an index works" or "show me this on the canvas" in a chat on Chat moves it to Canvas, and the Agent draws there. It does not do that on its own idea. A task on Chat that has three or more steps gets one line that says Canvas can show them. The setting **Live board** can also start a board for tasks with several steps (Automatic) or for every task (Always). While a board is drawn, the strip says which board, why it was started and where it stands, and holds **Open board** and, after the task, **Continue from this board**. On Canvas, the strip also offers the board to use: this chat's own, which only you see, or a workspace's or project's shared board. What is on the board and how to change it: [Session boards](canvas.md#session-boards). It works the same when Claude Code, Codex or another agent that Mini starts does the work: it draws with a block in its reply, which the chat does not show.

The board also explains the work while it goes on, as a film to watch or an article to read, and has a box to ask or steer from: [It explains itself](canvas.md#it-explains-itself).

What you change on the board reaches the Agent as a suggestion about the work, never as an order. It answers every change, and it does not take a step that cannot be undone while one is unanswered.
