# Highlights in answers

A person marks a part of an answer, and finds it again: in its place when the chat is opened, and on one page with those of all chats.

## Where it is

* **In an answer:** select words. A small bar stands beside them with four colours, a pencil (highlight and add a note) and "Ask about this
  part", which quotes just those words in the message box. Cmd+Shift+U (Ctrl+Shift+U) highlights in the colour used last.
* **On a highlight:** a press offers the colours, its note and tags, Ask about this, Copy, Save to Notes, Make a flashcard, See all highlights
  and Remove, with Undo.
* **Highlights** (the ⋯ menu, the command palette, and the top of **Kept** in the chat list): every passage by chat, with a search over the words,
  notes, tags and chats, a colour and a tag to narrow it. A press opens the chat at the very words. What is on show goes to Notes, to
  Flashcards or onto the clipboard at once.
* **Pin to the top** in the menu of a message or an answer keeps it in one line over its chat.

## Rules

* **One way of doing it in Mini.** A highlight is known by its own words and what stood around them (`@mini/sdk/passage`), as in Articles, and the
  colours are those of Articles and the Browser. So it holds when an answer is drawn anew, and is not shown where its words are gone. It
  stays on the page of all of them then.
* **The answer is not changed.** Marks are painted over it (CSS highlights, or boxes where the engine has none) by one piece beside the thread
  (`ui/marks/AnswerMarks.tsx`). Messages are drawn as before.
* **Mini's own card for selected words stays.** The bar goes on the side of the words that the card leaves free, and does not repeat its rows.
* **Only an answer's own words.** Steps, cards, the message box and the person's own messages are not marked.
* **One record for each chat** (`ui:marks:<chat>`), so a deleted chat takes its highlights and pins with it. At most 200 highlights of 1,200
  characters and 10 pins in a chat. A row a newer Mini wrote is stored again as it was.
* **A highlight over others takes their place,** with their notes and tags, and that can be undone when there was something to lose.
* **Nothing leaves by itself.** The agent is not told of highlights. Notes and Flashcards open their own sheet, where the person saves. Several
  highlights go into the message box of a new chat, to be read over and sent, and the agent writes the cards.
* **By keyboard:** each highlight is a button over its words. The group is one Tab stop, and the arrow keys go from one to the next.

## Files

`apps/agent/src/core/marks.ts` (what is kept, finding, words out), `apps/agent/src/ui/controllerMarks.ts` (reading, changing, undo),
`apps/agent/src/ui/marks/` (the bar, the marks, the page, the pinned line), `sdk/js/src/passage.ts` (finding a passage again).
Tests: `apps/agent/test/marks.test.ts`, `apps/agent/test/marks-ui.test.tsx`.
