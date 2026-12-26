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
| Chats | Needs you, Pinned, Bots, then the days. A project stands after the day of its newest chat, and folds. |

A row is a name. It adds only what is true now:

* **A line under the name** while there is something to follow: the step the chat is on, what it needs, or a bot's own trouble
  (`followLine`, in the words of `core/bot-standing-words.ts`).
* **One mark at its end:** a spinner for work, a dot for something new, a dot and a word for a failed or interrupted chat.
* **When it was last used,** for today's chats only. Older ones have a day over them, and the row's menu says the exact time.
  A screen reader hears it on every row.

Colour is for what is going on. Orange is work and what waits on the person; only a chat that waits has a coloured ground. What
is open is filled as in every Mini list, everything else is flat. Bots keep their faces, because a bot is somebody.

## Where the ideas came from

Looked at on vibrant.design, for ideas only: the work there belongs to its makers, and nothing was copied.

* "Hearth Life OS Dashboard" (Rah Man Designer): places as rows with words above the chats, and few lines.
* "Animated Sidebar Menu" (Pranav Patel): what belongs to a thing hangs on a line under it, coloured at the open one.
* "Sidebar Hover Tooltip Refinement" (all~white): faces that carry their state, with the detail on a line of its own.
* "Pill Toolbar UI Components" (Noman): raised light surfaces on a soft ground, with one round spot of colour.

## Keep

* Every control that moved keeps its name, and the keyboard: Down from the search goes into the list and Up comes back, one Tab
  stop for all rows, F2 renames, Delete asks.
* `list-head`, `conv-open`, `row` and `data-flip-key` are what the tests and the list's motion hold on to.
