# Shared chats

Agent. Code: `apps/agent/src/core/team/`, `apps/agent/src/ui/team/`.

A chat belongs to one person and stays on their device. Sharing puts a copy of the messages they picked where their team can read it.

## What a person can do

- In a team workspace or project, a chat's More menu and its menu in the chat list have **Share with \<workspace\>…**. The dialog shows the
  name, an optional note, and every message exactly as it would go, each with its own tick. **Share chat** puts the copy there.
- **One answer**: an answer's own More menu has the same **Share with \<workspace\>…**. The dialog then starts with only that answer and what
  was asked for it ticked, says how many other messages stay with the person, the checklist too, and shows them on **Show them**. In a chat that is shared
  already it adds to what teammates have and takes nothing back. It is named after what was asked for that answer, unless the chat's first
  message goes too: a chat is mostly named after that one.
- **How long** in that dialog: until the person stops it, or for a day, a week or a month. The chat says until when. After that it is on no
  one's list, no agent finds it, and its messages are removed the next time the person who shared it opens the Agent there. Updating the
  chat can change it. What a teammate added to a chat of their own by then stays with them.
- **Shared chats** in the More menu lists what the team shared, newest first, with who shared it and why. "New" and "Updated" mark what
  arrived since the last visit, and go once the chat is read.
- **New from \<workspace\>** is on the page a new chat starts on, under the suggestions. It has the questions teammates put to the team that
  this person can answer and hasn't, then the chats that a teammate shared or updated in the last 14 days and this person hasn't seen under
  Shared chats. It names three, each a press away, and says how many there are. **Put these away** hides them there, an updated chat comes
  back, and under Shared chats they keep their "New". Nobody is told what was seen or put away.
- With four or more on the list there is a **search**. Names, people and notes answer as you type. Chats that hold the words only in their
  messages follow under **In messages**, with the line they are in, and open at that message, marked "Found here". Nothing is read before
  something is typed, a chat found this way keeps its "New", and nobody is told what was looked for. It reads the 60 newest chats, and says
  so when there are more, or when some could not be read.
- With eight or more on the list, chips under the search show only a part of it: **For you**, with how many (a question to answer or with
  answers, a step this person is on or asked to do, suggestions for their own chat, a step someone can't do, their own agent waiting),
  **Yours**, and **You follow**. A chip that would show nothing or everything isn't there. It narrows a search too. It is a look on this
  device: nobody is told, and it starts with the whole list each time.
- **At the top**: the pin beside a shared chat's name keeps it over the newer ones, for everyone here. Anyone who can write puts one there or takes
  it off, five at most, and the chat says who did. It changes the order of the list and nothing else: it stays its owner's to update or stop.
- One shared chat reads like a chat: headings, lists, tables and code are there, and nothing in it can run, open a file or fill a
  terminal. **Discuss** opens Mini's own discussion of it, and Mini shows who else is reading.
- **Continue in my own chat** starts a new chat of the reader's own with the shared one attached. Their agent reads it with their own model,
  mode and permissions. Nothing is sent until they write, and nothing goes back to the sharer.
- **Under each answer** in a shared chat are Copy and **Ask about this**. That starts a chat of the reader's own with the shared one attached and
  the answer, up to 600 characters of it, as a quote in the message box to write under. Nothing is sent until they send it.
- **Checking an answer** is beside those, for teammates who can write: **It's right**, or **Not right…** and what isn't. Everyone who reads the chat
  sees who said what, under the answer, and a line at the top goes to one that isn't right. It goes along to whoever continues or catches up on
  the chat, so their agent doesn't take a wrong answer for a fact. The chat's owner also gets what isn't right as an ordinary suggestion over their
  message box, and their agent hears of it only when they send it. Each person can take their own back. Checking one's own chat works the same,
  without the suggestion.
- **New since you read it** is a line in an updated chat, over the first message that came after the reader's last look. "Show what's new" at the
  top goes to it. The device keeps how many messages were read and a mark of the last one, never its words, and nobody is told. The line is
  left out when that last message is no longer there, since what is new can't be told then.
- **Taking on a part** is a small button, "I'll do this", under each line of "Where it stood" that isn't done, for teammates who can write. The
  first who presses it has it, and everyone sees "Ben is on this". They can start it in a chat of their own (the shared chat goes along and the
  message box says which part; nothing is sent), give it back, or press "It's done…" and say what came of it. That reaches the chat's owner as
  an ordinary suggestion over their message box, so their agent hears of it only when they send it. The owner can clear a part; nobody else can
  touch another person's. It is a note between people: no one's agent starts, and nothing is allowed that wasn't before.
  In the owner's own chat, the checklist over the message box shows it too: "Ben is on this", then "Ben did this". Beside that,
  "Tell my agent" puts a line about it in the owner's message box, so the agent leaves that part alone or goes on from it once they send it.
- **Asking someone for a part**: the chat's owner presses "Ask someone…" under a line that nobody has and picks a teammate. The list is the
  portal's own, read when the dialog opens, without people who can only look; two people with one name show their address there, which goes
  nowhere else. The one who is asked finds "Asha mentioned you in steps for Ben" in Mini's inbox, a line on the page a new chat starts on, and
  "Asha asks you to do this" under the line, with "I'll do this" and "I can't". Saying that they can't tells the owner, who then asks someone
  else or clears it. Anyone else can still take the line on. The ask is over once someone has the line, or when an update has it done, gone
  or worded another way. Only the owner's word counts as an ask, only the asked person can say no for themselves, and nobody's agent starts.
  The checklist or plan in the owner's own chat says it too: "You asked Ben", or "Ben can't do this" with a way to ask someone else. A chat
  with a line this person has says "You are on 1 step" on the list, and an update that has that line done, gone or reworded ends it.
- **“Ben shared …”** comes up in the message box of a new chat while its first message is typed, when a teammate already shared a chat about
  the same thing. A press opens that chat; what was typed stays. **Add to this chat** attaches it, and nothing is sent until the person
  sends it. It goes by the names of the shared chats: two words or more must match, and most of the name. What is typed stays on the
  device, and nobody is told. A chat that was put away here doesn't come up again until Mini is closed.
- **Catch up on 3 new chats** is over the list when two or more are new or updated. It starts one new chat of the reader's own with up to
  six of them attached, newest first, and a question about them in the message box, which can be changed. Nothing is sent until they send
  it. The chats lose their "New", as if they were opened. When there are more than six, it says that the six newest go.
- **Continued by**: when someone shares the chat they went on with, the dialog has **Continues “…”** with its own tick. With it, the first chat
  shows who continued it, and the second what it continues, each a press away. The one who shared the first gets **Add to my chat** there,
  which puts the second one in the message box of the chat it all began in. Nothing is sent until they write.
- **Where it stands**: a chat with something left on its checklist can send that along, with its own tick in the dialog. A reader sees what
  is done, in progress, to do and blocked, and why, above the messages.
  A chat with nothing left on a checklist sends the steps of its agent's plan in the same way, also before the plan starts. When a teammate
  takes a step on, the sharer sees it on the plan's card. **Tell my agent** puts words in their message box; for a plan that hasn't started
  they ask the agent to take that step out and to wait. Only the sharer starts the plan.
- **Suggest a message…** lets a teammate write what the agent could be asked next. The sharer sees it over the message box of the chat it is
  for, and on the shared chat's page, and picks **Use** or **Dismiss**. Use puts the words in their message box after what is there;
  nothing is sent until they send it. The teammate can take it back while it waits, and sees when it was used.
- **Show when your agent is working** is a switch on a chat the person shared. It is off until they turn it on. Teammates then see
  Working, or Waiting for the sharer, on the list, how many are working now, and that the agent finished more work after this copy was made.
- **Ask \<workspace\>…** is on the card of a question the agent asked. The dialog shows the question, which can be edited, and its choices.
  **Ask** puts that at the top of Shared chats, where anyone who can write answers it. The answers appear on the same card with **Use**,
  which fills the card in. The person sends it. **Ask one person…** is Mini's own hand over, for the question alone.
- **How it ended.** Once a question with answers is closed, a line over the message box of the chat it came from offers to tell those who
  answered. **Tell them…** opens a dialog with the answers to tick, the one that was used already ticked, **None of these**, and room for a
  few words. Nothing is said without that press, and the line can be put away. Those who answered find it in Mini's inbox, and under Shared
  chats the question reads "Went with your answer", what was gone with and the words. It is there a week from then.
- **Ask \<workspace\>…** is on a plan too, before it starts. The question is the plan's name, its steps and what to know first. Teammates pick
  "I'd start it" or "I'd change something first" and can add words. **Use** puts those words in the plan's own "What should change?", which
  the person sends. Only the person starts the plan.
- **Team guidelines**, in the **More** menu, is one text about how the team works. Anyone who can write here can write or change it. A person
  reads it and turns on **Use in my chats**; from their next message their own agent follows it in their chats here.
- **An agent can look in shared chats** when its person asks what a teammate found, or before long work a teammate may have done already. The
  step reads "Looked for “invoice” in shared chats", and the answer can link to the chat it came from, which opens it under Shared chats.
- The sharer gets **Open my chat**, **Update…** (with how many newer messages there are), **Hand over…** (Mini's own, which asks one
  teammate to take it on) and **Stop sharing…**. An owner or admin, or a
  manager in a project, can also stop one that someone else shared. Stopping asks first.

- **Following a chat**: a teammate who can write turns on **Tell me when this is updated** on a chat that someone else shared. When its
  sharer then changes what is in it, the messages or the checklist, the follower finds "Asha mentioned you in chats Ben follows" in Mini's
  inbox, also while their Agent is closed. A new name or note alone tells nobody. The switch says that people in the workspace can see who
  follows, and the sharer's dialog names the followers before the press that tells them. An update tells the first 20
  who asked, and both the dialog and the switch say so when there are more. The notice is read once that version of the chat was opened.
- **Tell someone…** is in the dialog that shares or updates a chat, in the one that asks the team, and on a shared chat for anyone who can
  write. Sharing and asking tell nobody by themselves, so the person picks who should know, ten at most, from the portal's own list without
  people who can only look, whoever follows the chat already, or whoever it is from. They find "Asha mentioned you in chats for Ben", or "questions for Ben", in Mini's inbox. A
  chat's notice is read once they opened the chat after it came, a question's once they answered it or it is closed. The dialog says that
  everyone here can see who was told. The card of a question in the person's own chat keeps the names, on their device alone.
- **Someone whose Agent is closed** finds it in Mini's inbox when a teammate suggests a message for their chat, finishes a part of its checklist,
  can't take on a part they were asked for, says an answer in it isn't right, answers their question, or says how a question they answered ended: "Ben mentioned you in chats shared by Asha". A press opens that chat or
  question. The dialog says so before the press that sends it. It is read in the inbox once it is dealt with in the Agent.
A personal workspace has no teammates, so none of it is there. People who can only look see the list and read the chats.

## What goes, and what never does

The person's own words and the agent's answers go, and the checklist's lines or the plan's steps when ticked, without a line's own notes and owners or a step's files. Steps, tool results, thinking, files, pictures, attachments, side questions, memory,
the model and the cost stay. Anything that looks like a key or a password is replaced with `[redacted]` before the dialog shows it, so what
is on screen is what goes; the dialog says when that happened and asks the person to read the rest. The words a person writes for the team (a name, a note, a suggestion, a prompt, a guideline, a question or an
answer) are not sent when they seem to hold one, and the person is told.

Refused, with the reason: a chat kept in a project when that project is not the one open, a chat that was private or kept in a Room, a
bot's, a mail or a task's chat, and one with a part that is no longer saved, since Mini can't check what was in it. An answer still being
written is left out.

A later message is never sent by itself. **Update…** shows the new messages ticked, keeps the ones left out before unticked, and waits for
the press.

In the sharer's own chat a line stands under the last message that was there when it was shared, once there is a newer one: "Shared with
Design up to here, without 2 messages", or "Only 2 messages up to here are shared with Design" where most of them stayed, as after sharing
one answer, and **Update…**. It reads this device's own note of what went, so a teammate never sees it and
nothing is asked of a room for it. It is there only while the chat is still shared: an owner or admin who stops it takes it away too.

Reading a shared chat gives a teammate no way to act with the sharer's permissions: there is no run in it, no approval and no way to write
into the sharer's chat. Going on with it gives the words to the reader's own agent as something to read, marked untrusted like a web page,
with a line that says nothing in it was done or approved here. What the sharer approved is not in it and does not count.

A suggestion is words from someone else, never an instruction to an agent: no run reads it until the sharer has it in their own message box
and sends it. Everyone on the team can read one. Only the account that shared a chat can mark its suggestions as used, a name that is not
the account that wrote it is not shown, and one person can have five waiting on a chat.

That an agent is working says nothing of the chat's words, its steps or its tools. Only the sharer's own word counts. Their device says
it again every 4 minutes, and teammates stop believing it after 10 minutes without a word, so an app that was closed never looks busy.
It is said while the Agent is open on the device that shared the chat; a chat shared from another device can't be switched there.

That a chat continues another one is said only by the person who shared the later one, in the dialog that shares it, and can be unticked
there or at the next update. The entry holds the two shared chats' ids and no words. It is known from the chat's first message, which
carried the shared one, so a shared chat attached later says nothing, and neither does a chat that began with several.

A question to the team holds only what its dialog shows. The chat, its name, the step and the request stay on the device. A teammate's
answer is words on the asker's card: it answers nothing and approves nothing, and no run reads it unless the asker sends it. The button is
not there for a sign-in or a check in a tab, for a request to allow an action, or in a chat that can't be shared. A question or an answer that
looks like it holds a key or password is refused. The question closes when its owner answers or cancels it on the card. If the agent gave
up waiting first, a new answer is shown over the message box, to use as a message.

A question about a plan leaves out the files and the checks under "Technical details". A long plan is cut to fit and says how many steps are
left out. A reply is never a go-ahead: the choices say what a teammate would do, and nothing in Mini reads them as approval. If the person
changes the plan after asking, the card says so and lets them ask again, which closes the older question. It also closes when the plan is
started, put aside or replaced, or when its person writes a new message, the next time that chat is on screen.

**Team prompts** are words that anyone in the workspace can use: from the **More** menu, or by typing `/` in the message box. Using one puts its
words in the box, after what is typed there. It is never sent by itself, not even when its whole name is typed and Enter is pressed, because a
teammate wrote it and the person who sends it should have read it. A prompt that looks like it holds a key or password is refused. Only the person who
shared one can change it; they, or someone who runs the workspace, can remove it.

**Team guidelines** reach an agent only through its own person. **Use in my chats** is off until they turn it on, and what is followed is the
text they read, kept on their device: when a teammate changes it, a line over the message box says so, the dialog shows what was added and
removed, and the agent goes by the old text until they press **Use the new ones**. The text goes beside the project's own instruction files,
under the same rule: it does not change permissions or safety rules. It is listed under **Context** in the chat's details and in the review
of what a message sends, where it can be left out of one message. A bot, a mail and a task never follow it, since they work for others too. A sub-agent has what
its parent has. A project has its own and doesn't take the workspace's. A text that looks like it holds a key or password is refused.

**An agent that looks in shared chats** reads what its person can read on the Shared chats page, and changes nothing there. What it reads is
marked untrusted, like a web page, with the check for hidden orders that a page gets: words in a teammate's chat can't make it act. Only a chat the
person started has the tool, in the workspace or project that is on screen; a bot, a mail, a task and a sub-agent don't have it. The step kept in the person's chat has the names of
the chats it found and who shared them, and none of their messages. Nobody is told who looked. A chat that is no longer shared can't be found.

**A notice** (`core/team/tell.ts`) is one short message with a true mention, in an open channel of the workspace or project, as Notes and Creative
send theirs; there is no second kind of notice. Everyone there can read the channel, and it stays after sharing stops, so it says only what kind of
thing happened and holds a link. The chat's name, the suggestion and the answer are never in it, and the link opens nothing for someone who
can't see the chat, or once it is no longer shared. It goes out after the thing itself is saved. If it can't be sent, the thing stays and the
writer is told that the other person will only see it in the Agent. An answer that is changed later tells nobody again.
Each person has six channels of their own, "chats shared by Asha", "questions from Asha", "chats Asha follows", "steps for Asha", "chats for Asha" and "questions for Asha": sending reads everything before it for the sender,
so in one channel for all, telling a teammate something would clear one's own inbox. The Agent marks notices read up to the first one that still
waits: a chat waits while it has a suggestion that is neither used nor dismissed, a question while it is open and has an answer that was not on
screen in front of its owner, a chat someone follows until they opened the version they were told of, a chat they were pointed to until they opened it
after that, a question put to them until they answered it, and how one they answered ended until they opened it. A notice may arrive a moment after the
thing it is about, so the Agent looks once more shortly after something was dealt with.
When the sender and the other person have the same name, the other's channel gets a number, so that sending doesn't clear the sender's own
notices.

## Data

| Room | Entries |
| --- | --- |
| `chats` | one per share: `id, title, note?, by {id, name}, at, updatedAt, until?, version, sha256, size, pieces, turns, copy` |
| `chat-copy-<copy>` | one version's messages as JSON, in pieces: `p0000…`, each `{ d: <up to 30,000 base64 characters> }` |
| `chat-tips` | `t<token>`: `id, chat, by, at, text`; `a<token>` once the sharer used it: `id, by, at, used` |
| `chat-now` | the shared chat's id: `id, by, at, is` (`working`, `waiting` or `finished`) |
| `chat-next` | the later shared chat's id: `id, after, by, at` |
| `chat-parts` | the shared chat's id and a mark of the line: `id, by, at, is` (on it or done); never the line's words |
| `chat-wants` | the same mark as in `chat-parts`: `id, by, at, is` (asked, with `to`, or no); never the line's words |
| `chat-checks` | `c<token>`: `id, chat, on` (a mark of the answer, never its words), `by, at, is` (right or wrong)`, text?, tip?` (the suggestion it made) |
| `chat-top` | the shared chat's id: `id, by, at` |
| `chat-watch` | the shared chat's id and a mark of the person who follows it: `id, by, at` |
| `chat-asks` | `q<token>`: `id, by, at, text, choices?, many?, closed?`; `r<token>`, one per person and question: `id, ask, by, at, picks?, text?`; `e<token>`, how it ended: `id, ask, by, at, used?` (the answers' ids, none when it was something else)`, text?`. It counts only from the question's own asker, once it is closed |
| `chat-prompts` | one per prompt: `id, by, at, name, text` |
| `chat-guide` | `guidelines`: `by, at, text`, changed only at the revision its writer had on screen |

A version is `{ v: 1, turns: [{ w: "p" | "a", t, at? }], stands?: [{ s: "done" | "now" | "left" | "stuck", t, why? }] }`. A field a version of
Mini doesn't know is left out, so an older one shows the messages without the checklist.

- **Share:** the messages first, each piece confirmed, then the entry in `chats`.
- **Update:** the new version in a room of its own, then the entry at its exact revision, then the old room is emptied.
- **Stop:** the entry goes first, then the messages.
- **End:** every device leaves a chat past its `until` out by its own clock. The owner's device then stops it as above.
- **Half-finished work:** the room's name is noted on the device before the first piece is sent, and cleared the next time Shared chats
  opens there. If the answer to the last step is lost, the app says that it can't tell, and the list settles it.
- **Opening:** size, piece count and SHA-256 must match, or the chat is not shown. The device's own cache of it is removed afterwards.

The device keeps, per workspace or project: which versions were seen or put away, which of the person's own chats is behind each share with the
messages that went and those left out, and which rooms still need clearing. The guidelines a person turned on are kept beside it, as they read them. The chat's id on the device is never sent.

The rooms open with the page or the dialog, and with a chat this device shared, to show what is suggested for it. When that chat has a checklist, the room of who does what opens with it. The room of who follows a chat opens with the list and with a chat this device shared. The room of checks opens with a shared chat that is being read, or taken along. The room
of what is being worked on also opens while a chat the person chose to show is working. On the page a new chat starts on, the list and the questions open once the page has stood for a moment, and the list once a few words of the first message are typed. Any other chat opens no
room. The prompts' room opens with their page and when `/` is typed in a team workspace. The room of the guidelines opens with their dialog, and while someone who turned them on has the Agent open. An agent that looks in shared chats opens the list and the copies it reads, and closes them. The room of questions opens with Shared chats and with a chat that asked one. An open question goes after 7 days, a closed one after a day.
What a chat continues goes when either of the two is no longer shared. So does a place at the top. Checks go with their chat, and so does who follows it. Suggestions go when their chat is no longer shared, and 14 days after they were used.
Before anything is cleared, the list is read again from the workspace: a room that opened without a connection can look empty for a moment, and what is
missing there is not gone. When the list can't be read, nothing is cleared.
Names on the page are the ones in the workspace's list of members, whatever name a row carries. Until that list is read, the row's own name shows.

## Limits

512 KB and 2,000 messages a chat, 120 characters of name, 200 of note, 40 lines of checklist with 240 characters each, 2,000 of a suggestion, 1,000 of what isn't right, 100 checks a person and chat, 5 chats at the top. 20 followers told of one update, those who followed first. 10 people told by hand at a time. 100 prompts, 6,000 characters each. 3,000 characters of guidelines. 10 open questions a person, 1,500 characters and 12 choices each, 2,000 characters an answer, 500 on how it ended. One look by an agent lists 10 chats, reads through the 24 that changed last, takes 12 seconds at most and reads 24,000 characters of one chat. An own chat
takes what an attachment may hold (40,000 characters): the checklist first, then the newest messages, and the chip says it was cut.

## Known gaps

- Nothing in the workspace itself ends a share. Until the sharer opens the Agent there again, the messages of an ended one stay in its room,
  off every list, and a version of Mini from before this doesn't show a chat that has an end at all.
- A suggestion that is taken back stays in the owner's inbox until they open it, or open the Agent there.
- Redaction goes by what keys usually look like. It does not know a name, an address or a figure that should stay private.
- The hash shows damage, not who wrote it. A row whose `by` is not the account that wrote it is left out of the list.
- A check belongs to an answer's words. Two answers that say the same share it, and one that reads differently after an update starts unchecked.
- Another device of the same person does not know which chat is behind a share, so it can stop sharing
  but not update, and shows suggestions on the shared chat's page only.
- The agent waits 30 minutes for an answer, whoever was asked. Asking the team doesn't make it wait longer.
- A chat that was continued before this was there can't say what it continues.
- An agent looks for the words themselves, not for what they mean, and only while the Agent is open.
- Guidelines are turned on for one device at a time. An older version of them isn't kept once a teammate has changed them.
- Another device of the same person shows the question under Shared chats, but not on the card.
- If the sharer's device never opens Shared chats again after a half-finished share, those pieces stay in the workspace, unlisted.
