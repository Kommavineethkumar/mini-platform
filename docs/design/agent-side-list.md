# The Agent's side list

The column beside a chat in the Agent (`apps/agent/src/ui/ChatList.tsx`, `chatList.css`): how to start or find a chat, the
places beside the chats, and the chats. Redesigned Dec 26, 2026.

## What was wrong

* Five rows of controls stood before the first chat: four icons without words, a search, a project picker and two rows of
  filters. The filters said the same as the headings right under them ("Needs you", "Bots").
* Every chat had the same orange mark, so the mark said nothing, and the colour of what matters was everywhere.
* A row said its state twice (a dot and a word) and its date on top, which cut most names after a word or two.
* A project's chats could end up under "Older", however recently they were used.

## How it is now

| Part | What it holds |
| --- | --- |
| Start | **New chat**, the one raised button. The arrow beside it has the other ways: a chat with its own branch and folder, and Import chats. |
| Places | **Tasks** (with how many run), **Bots** (with + for a new one) and, in a team, **Shared chats**. They are rows of the header's More menu only while the list is closed. |
| Find | The search, with **Filter** inside its end. It opens the filters and the project picker; while one of them narrows the list they stay open, and the button clears them. |
| Chats | Needs you, Pinned, Bots, then the days. A project stands after the day of its newest chat. Every group but Needs you folds, and stays as it was left. |

**A folded group keeps in sight** the open chat, a new one and one at work (`inSight`). Folding puts away what is at rest, so
nothing is missed by it.

**A bot has two lines:** its face, which shows its state, its name with the time, and what it is on, or else the last thing it
wrote (`botSaid` in its row of the chat index, `core/bot-said.ts`), or what it is for until it has written something. Its trouble
is on its face and in that line, not a third time at the end. What it wrote is for this list only: `agent.conversations.list.v1`
leaves it out.

**A chat is one line,** and a read one is quieter than a new or open one. It adds only what is true now:

* **A line under the name** while there is something to follow: the step the chat is on, what it needs, or a bot's own trouble
  (`followLine`, in the words of `core/bot-standing-words.ts`).
* **Its one dot stands in the margin** left of the name, so the dots make a line of their own and cut no name: blue for something
  new, as in Mini's own sidebar, red for a failed chat (with its word at the end). A spinner for work is at the end.
* **When it was last used,** for today's chats only. Older ones have a day over them, and the row's menu says the exact time.
  It is said as short as it can be ("20m", "2h"); a screen reader hears it whole, on every row.
* **What there is no room for** is on a card beside the row (`RowCard`, the kit's `HoverCard` with `beside`), when the pointer rests
  there or the keyboard stays: the whole name, what is going on, the project, branch or chat it came from, a bot's job, the exact
  time. A row whose words all fit, with nothing behind them, opens none.

Colour is for what is going on. Orange is work and what waits on the person, blue is new; only a chat that waits has a coloured ground. What
is open is filled as in every Mini list, everything else is flat. Bots keep their faces, because a bot is somebody.

**One edge for words.** New chat, the places, the search and the bots' names start at one line (`--ag-lead`, as wide as a face, is
the column of what stands before them); headings and chats start at the other. The arrow to the other ways to start is inside New
chat, behind a hairline.

## Where the ideas came from

Looked at on vibrant.design, for ideas only: the work there belongs to its makers, and nothing was copied.

* "Hearth Life OS Dashboard" (Rah Man Designer): places as rows with words above the chats, and few lines.
* "Animated Sidebar Menu" (Pranav Patel): what belongs to a thing hangs on a line under it, coloured at the open one.
* "Sidebar Hover Tooltip Refinement" (all~white): faces that carry their state, with the detail on a line of its own.
* "Pill Toolbar UI Components" (Noman): raised light surfaces on a soft ground, with one round spot of colour.

Second round, the same day, after looking at how other places for chats and agents do it:

* Slack: a new conversation is bold and the rest quieter; sections fold and stay folded; what starts a message is at the top.
* Claude and Codex: a chat is one plain line, with Archive under the pointer; pinned, projects, then recent.
* Grok Bot: a roster of faces, where the face carries the state and the row the latest news, with no second set of badges.
* OpenBot: a bot's name with the time, over a line of what it last said.

## Keep

* Every control that moved keeps its name, and the keyboard: Down from the search goes to the first chat and Up comes back past its heading (Enter there folds the group), one Tab
  stop for all rows, F2 renames, Delete asks.
* `list-head`, `conv-open`, `row` and `data-flip-key` are what the tests and the list's motion hold on to.
