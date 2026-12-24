# Conversations as briefs

Labs, off by default: Board `labsInboxBrief`, for the Inbox view of Board (`apps/teamboard/src/InboxBrief.tsx`, with what it works out in `brief.ts`).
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

## Rules it keeps

- **It points, it does not claim.** Everything listed is a line from a message, one press from where it stands. No model reads anything.
- **It leaves out what it is not sure of:** "5/3", "last Friday", "if we go with B". Agreed and Settled are read from English words only.
- **An answer is an ordinary message.** It is sent with `replyTo` and starts with the line as a `>` quote, so a Mini without this lab,
  another portal and a bot all read it. A person named in the quoted line is written by name, so quoting never mentions them again.
- **Only the person sends.** Send answer, or Enter in the answer box. A half-written answer stays while the conversation is open.
- **A plain reply settles every question before it,** since nothing says which one it meant; an answer to a line settles that line.

## Not yet

The Portal's Messages screen is a second copy of the Inbox and does not have this. Mini has no outside mail (Gmail, Outlook, IMAP).
