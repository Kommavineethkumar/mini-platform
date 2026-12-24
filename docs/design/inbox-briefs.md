# Conversations as briefs

Labs, off by default, one switch in each app: Board `labsInboxBrief` for its Inbox, and Portal `labsMessagesBrief` for its Messages. Both draw the
shared parts in `ui/briefs` (`@mini/briefs`): what it works out is in `brief.ts` and `aside.ts`, the list's tabs, undo and keys in `useTriage.tsx`,
the conversation in `Briefs.tsx`. Each app keeps its own rows, head, writing box and focus.
It builds on the Inbox described in [messaging-mail-workstream.md](messaging-mail-workstream.md): the same conversations, queue, read marks and composer.

## The idea

An inbox lists messages. A person wants to know three things a list does not say: whose turn is it, what am I being asked, and what
is coming. The reference (three stills of a marketing workspace, 23 December 2026) is not a mail app at all. What is strong in it is a
document with its facts on top, a state on every row, and the talk about a sentence standing beside that sentence. So here a
conversation is read as a brief that its own messages wrote.

## What a person sees

- **Whose turn.** Each row says Your reply, Waiting for Ava, or Settled, in words and an icon. The tabs are those same words with
  counts, and a tab with nothing in it is left out. Channels, direct messages and mail move into one filter menu.
- **The questions first.** With no conversation open, its place shows the questions waiting for the reader, each in the asker's own words.
- **In short.** Above the messages: whose turn, open questions, the next date, what was agreed. Pressing one lists the lines; pressing a
  line goes to it. A fact with nothing behind it is not shown.
- **Letters.** A mail is a sheet at a comfortable width. Mail already read folds to one line, unless it still asks something.
- **Answer one line.** Answer stands after each open question. The answer is written and shown beside that question, or under it in a
  narrow window. The other questions stay open. Reply on any message does the same for the words selected in it.
- **Days along the foot.** Days people wrote on, today, and dates ahead that the messages name, on one line. Pressing one goes there.

- **Done, and later.** Done takes a conversation out of the list. The clock takes it out until a moment: the days the conversation names
  itself come first, each with the line that names it, then this evening, tomorrow and Monday, or when they write back. It returns on top,
  marked Back now. The filter menu lists what is away, and a search always looks through everything.
- **Undo send.** What was sent shows in its place at once and waits five seconds with an Undo that puts the words back in their box.
- **Keys.** J and K move through the list, E is done, L is later, R replies, Z takes back the last thing.

## Rules it keeps

- **It points, it does not claim.** Everything listed is a line from a message, one press from where it stands. No model reads anything.
- **It leaves out what it is not sure of:** "5/3", "last Friday", "if we go with B". Agreed and Settled are read from English words only.
- **An answer is an ordinary message.** It is sent with `replyTo` and starts with the line as a `>` quote, so a Mini without this lab,
  another portal and a bot all read it. A person named in the quoted line is written by name, so quoting never mentions them again.
- **Only the person sends.** Send answer, or Enter in the answer box. A half-written answer stays while the conversation is open.
- **A plain reply settles every question before it,** since nothing says which one it meant; an answer to a line settles that line.

- **A held message is never lost.** It goes at once when another is sent, the conversation is left, the window is hidden or closed, or the lab
  is switched off. One that could not be sent goes back to the writing box it came from.
- **Aside is private and stays on this device,** for this account, organisation and workspace. Nobody is told, and nothing is marked read by
  it. When it cannot be read, or what came since is not all known, the conversation is simply in the list: better seen twice than missed.

## A line kept as a task or an event

**Add to…** beside Reply opens a small form with one line of the message: the words selected, else the line just gone to, else one that names a day
to come, else an open question, else the first. The day and the hour come from the line, and everything can be changed. The form says who will see
it before anything is added.

* **Board** uses Mini's own `create.task` hand-off, so the person's choice of app is asked for the way Mini always asks. The task goes on the board
  of the workspace that is open and holds only the title and the day in the form: not who wrote, not the message, not a link back.
* **Schedule** uses `schedule.event.create.v1`: an Only me event of 30 minutes, nobody invited.

A line that was added says so, on this device. One that waits for an approval does not say so. 

## A line given to a bot

**Give to a bot** stands beside an open question, and on any other message among its actions; **Add to…** has it too. It writes a task on the open
workspace's board with the bot as its assignee, which is all it takes: the bot's owner's device picks it up, as with any task a person gives a bot on
Board (`docs/design/company-and-federation.md` § 2). No run is started from here, and no rule of the bot is changed.

* **One press**, once a bot was chosen. The line waits five seconds with an Undo, then the task is made. The first time, and from Add to…, a form asks
  which bot, what it should do (draft my reply, take care of it, find out more) and what else it should know.
* **What the bot gets** is written out in the form, word for word: the ask, what the person added, and the line as a quote marked as someone else's
  words. The rest of the message goes only when asked for. The task and the report can be read by everyone on that board, and the form says so.
* **Whose work it is.** The task is the person's own: they read the line and pressed. So their bot starts by itself under its rule for its owner's
  tasks, held to Ask like every run from a task, and the task's text reaches it as data. Someone else's bot waits for its owner as before.
* **Following it.** The note beside the line, the chip in the list and "With your bots" on the first screen all read the task on Board
  (`GET /tasks/{id}`), on its events and every 15 seconds while it is unfinished. A step that needs a yes opens the Agent, where it is given.
* **The report** is the bot's own newest comment on the task. **Use as my answer** puts the part after "Reply:" into the answer box; sending it is the
  person's. **Ask again** adds words to the task and queues the same bot (`done` or `failed` back to `queued`).

### Which lines are put forward

Some lines say what a bot could do with them: **Let Scout look it up**, or **Let Scout put it together**. `suggest.ts` picks them by their words, on
this device, from the messages already loaded. No model reads anything, no bot sees anything, and the press is the same one as above.

* **What counts.** A fact to find ("What time do the doors close?") or something to write or collect ("Please send me a list of what is left"). It has
  to be asked of the reader by a person on their own portal, in the last two weeks, with nothing written by the reader since.
* **What never counts.** What is the reader's to decide or to do in person, and any line about money, signing in, signing or private matters. A bot or
  another portal cannot have its words put forward. English only. It would rather miss one than offer a wrong one.
* **Where.** At the end of the question's own row on the first screen, and beside the line in its message. An offer no question above shows has a short
  list of its own, three at most. A question a bot already has shows where the bot stands in the same place, so no line is listed twice.
* **Turning it down.** The cross hides that line for good, with an Undo and "stop suggesting" beside it. The filter menu has "Suggest work for bots" to
  switch them back on. Both are kept on this device, for that inbox (`inbox-bot-no:`). Without a bot of the person's own that takes work, nothing is put forward.

### The same in both inboxes

Board's Inbox and Portal's Messages keep nothing in common on the device, so they meet on the board. The task's notes hold one line of ids, "From
message <conversation>/<message>:<place>", which the form shows with the rest. Each inbox lists the newest tasks of the person's own bots
(`GET /orgs/{o}/tasks?assignee=mybots`) when it opens and when Board says a task changed, and reads that line back. So work given in one shows in the
other, and on the person's other devices, and its line is not offered again.

* **Only the person's own.** A task someone else made for their bot, or an app or agent made (`via`), is not taken for work they gave. The ids open
  nothing for a reader of the board who is not in the conversation, and the quoted message cannot pass for that line.
* **Two weeks.** Older work, and work given before this, shows only where it was given. Closing a note counts for that inbox alone.
* **A draft is no news once the person has written there** after it came, from either inbox. Its mark stays beside the line and opens it again.
* **On a personal board** there is only Board's Inbox, so nothing is listed.

The parts: `bots.ts` (words and reading), `useBots.ts` (following),
`BotLine.tsx` (drawing), and each app's way to the board in `inboxBots.ts` (Board) and `messageBots.ts` (Portal).

## Not yet

What is put aside is kept by each app, so Board's Inbox and Portal's Messages do not know of each other's. Sharing it, and other devices, needs a
place on the server. Mini has no outside mail (Gmail, Outlook, IMAP).
