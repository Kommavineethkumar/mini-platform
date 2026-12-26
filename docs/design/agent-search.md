# Finding anything said in a chat

The Agent could find words in the open chat (⌘F) and could say which chats hold some words (the box over the chat list). Between the two
was a gap: you knew the chat, and then looked for the message by hand. The search over everything said closes it. It shows the messages
themselves, and opens a chat at the exact words.

## Three searches, one line through them

| Where | Answers | Goes on to |
| --- | --- | --- |
| The box over the chat list | Which chat | **See every message** under its results opens the search over everything said with the same words |
| **Search chats**: the Agent's **Search** button, the last row for any words typed | Which message, in any chat | A press opens the chat at that message, with the find bar open on the words |
| The find bar, ⌘F | Where in this chat | Its layers button looks for the same words in every chat |

## The page

* **Results are messages, under the chat they are in.** Three of each chat, the rest one press away. Who said it, the words marked, when,
  and whether it came with a file or code.
* **Beside them, the message in place**: the one before, the message whole, and the one after, for the result under the pointer or the
  keyboard. A narrow window leaves this out.
* **Filters**: who said it, when, what it has (code, a file, a link), and where (a project, all bots, one bot). A filter alone is a search
  too, such as every message with a file.
* **"Words in quotes"** are found side by side. Without quotes a message must hold every word, in any order. A chat whose words are only
  spread over several messages comes last and says so.
* **Best match** puts words side by side, the start of a word and the chat's name first, then what is newer. Newest and oldest first are
  there too.
* **Recent searches** are the last eight that led to a chat, on this device's storage for the person. Clear forgets them.
* **Keyboard**: in the Agent's search, type, then Up to the last row and Enter. Then Down into the results, the arrows through them, Enter to open, Escape back to the box, and Escape
  in an empty box back to the chat.

## How it reads

Answers live in the runs of a chat, not in the chat's own record, so a search over messages reads both. Chats are read eight at a time,
the ones the host's word index names first, so what was asked for is there at once while the older ones are still being read. The line
under the filters says how far it is. What was read is kept while the page is open, so the next letter costs no reading, and only a chat
that changed is read again. Closing the page lets go of it when it is large.

Nothing leaves the device and no model is asked. It looks through the same chats as the box over the chat list, archived ones too,
which say so. A chat that can't be read is counted, with **Try again**.

A message on another branch of a chat is not searched, only the branch that is open there.

## Marks along the chat

While the find bar is open, the matches on screen have a small mark beside the scrollbar, the current one stronger. A match in the part of
a long chat that is not drawn yet has none; Next still goes there.

## Code

`core/saidSearch.ts` (reading a chat into messages, words, filters, order), `ui/controllerSaid.ts` (`c.saidSearch`: reading, opening,
recent searches), `ui/said/` (the page), `ui/FindInChat.tsx` (the find bar, its marks, and opening at a result).
