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

It is set like a page. After three rounds of small fixes, three different looks were drawn with the same chats (bots as faces on
top, a page of plain type, groups as cards), and the page was picked.

| Part | What it holds |
| --- | --- |
| Name | **Chats**, the one large word, and **New** beside it in ink. The arrow in the same button makes the rarer things: a bot, a chat with its own branch and folder, and Import chats. |
| Places | **Tasks** (with how many run), **Bots** and, in a team, **Shared chats**, as words on one line. They are rows of the header's More menu only while the list is closed. |
| Find | The search, a line to write on, with **Filter** at its end. It opens the filters and the project picker; while one of them narrows the list they stay open, and the button clears them. |
| Chats | What needs you; the pinned ones; the bots; then Today, Yesterday, Last 7 days and Earlier. Only what needs you and the days have headings: a pin and a face say themselves what they are. |

**Type tells things apart, not boxes.** The list's name is large, a day is strong ink with room over it, a name is plain, what is
under a name is small and quiet. The open chat is the one filled thing (`--ink-fill`), so where you are is seen at once. It does not
take a look's row fill (`--c-row-sel-c`), because its words are in `--on-ink`.

**A name takes two lines** before it is cut, so most are read whole. (No `text-wrap: pretty` there: with a clamp WebKit lays out
the lines it then hides, and a cut name loses its "…".)

**A project is a word of the row,** in front of what the chat is on, and its chats stand among the others by day. The project picker
under Filter shows one project alone.

**A day folds, and stays as it was left.** It keeps in sight the open chat, a new one and one at work (`inSight`): folding puts away
what is at rest, so nothing is missed by it. Of more than five bots the rest wait behind "3 more bots", by the same rule.

**A bot has two lines:** its face, which shows its state, its name with the time, and what it is on, or else the last thing it
wrote (`botSaid` in its row of the chat index, `core/bot-said.ts`), or what it is for until it has written something. Its trouble
is on its face and in that line, not a third time at the end. What it wrote is for this list only: `agent.conversations.list.v1`
leaves it out.

**A chat adds only what is true now** to its name, and a read one is quieter than a new one:

* **A line under the name** while there is something to follow: the step the chat is on, what it needs, or a bot's own trouble
  (`followLine`, in the words of `core/bot-standing-words.ts`).
* **Its one dot stands in the margin** left of the name, so the dots make a line of their own and cut no name: blue for something
  new, as in Mini's own sidebar, red for a failed chat (with its word at the end). A spinner for work is at the end.
* **When it was last used,** for today's chats and for those under Earlier. The others have a day over them, and the row's menu says
  the exact time. It is said as short as it can be ("20m", "2h"); a screen reader hears it whole, on every row.
* **What there is no room for** is on a card beside the row (`RowCard`, the kit's `HoverCard` with `beside`), when the pointer rests
  there or the keyboard stays: the whole name, what is going on, the project, branch or chat it came from, a bot's job, the exact
  time. A row whose words all fit, with nothing behind them, opens none.

Colour is for what is going on. Orange is work and what waits on the person (a line beside it in the agent's colour), blue is new,
red has failed. Bots keep their faces, because a bot is somebody.

**One edge for words** (`--list-edge`): the name, the places, the search and every row start at one line.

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

For the page, the same day: the open item filled in ink in "Hearth Life OS Dashboard", and the plain words with strong headings of
Linear's docs, both on vibrant.design.

## Keep

* Every control that moved keeps its name, and the keyboard: Down from the search goes to the first chat and Up comes back past its heading (Enter there folds the group), one Tab
  stop for all rows, F2 renames, Delete asks.
* `list-head`, `conv-open`, `row` and `data-flip-key` are what the tests and the list's motion hold on to.
