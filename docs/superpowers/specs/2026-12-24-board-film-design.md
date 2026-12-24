# The board explains itself (Labs: Live board) and Talk to the board

Asked for by the owner in December 2026: the Agent works on the left, the Canvas opens on the right by itself with a glow, and helps the person learn what is being done and how it works underneath, like a film or an article. It must not feel like a form. A small box and a thought bubble let them talk to it, on any board.

## What was decided

1. **The Agent writes words, Mini does the rest.** A scene is flat, and one field (`say`) is enough. Mini moves the view, draws close-ups from numbers, sets the pace, and lays the same scenes out as an article. This is what lets a small open model make one.
2. **There is always a film.** What the Agent has not explained is made from the cards (`compose`), or from the steps when there is no picture.
3. **Slips are put right, not sent back.** Other names for fields, a list sent as text, a card named by its title, "2.3 million" for a number, a text that is too long. What cannot be put right costs that part and not the scene, and is answered in words.
4. **The guide comes when it is needed**: once, with the result of the first picture, and again on an empty call.
5. **It gives way.** A press or a scroll on the board stops it. Reduced motion never starts it. It plays by itself once for each task, goes on when the Agent adds to it, and remembers how the person likes it told.
6. **What is typed goes to the Agent that has the work** only on the chat's own board. A shared board has other people on it, so there it is card changes, as before.
7. **On any other board the person's own model answers** (`labsBoardTalk`). It can move, reword and add, never delete, in one undo step.

## Where it is

| Part | File |
| --- | --- |
| Scenes: reading, filling in, guide | `ui/boardkit/src/film.ts` |
| Close-ups and code | `ui/boardkit/src/closeup.ts` |
| `board_explain` | `apps/agent/src/core/liveboard/film.ts`, `tools.ts`, `board.ts` |
| How it plays | `apps/canvas/src/film.ts` (rules), `useFilm.tsx` (view, clock, box), `filmPicture.ts` (drawings) |
| Bubble, box, bar, article | `apps/canvas/src/BoardDock.tsx`, `FilmArticle.tsx`, `boardDock.css` |
| Talk to the board | `apps/canvas/src/boardAsk.ts`, `useBoardAsk.tsx` |
| The light a pane arrives with | `ui/shell/src/frame/glowOpen.ts` |

## Not in this

When a chat should have a board at all, and the switch for it, belong to the live board (D82). No voice. No film on a shared board's box.
