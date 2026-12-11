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
