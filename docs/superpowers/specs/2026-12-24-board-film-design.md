# The board explains itself (Labs: Live board) and Talk to the board

Asked for by the owner in December 2026: the Agent works on the left, the Canvas opens on the right by itself with a glow, and helps the person learn what is being done and how it works underneath, like a film or an article. It must not feel like a form. A small box and a thought bubble let them talk to it, on any board. After seeing the first build they asked for the Agent on the board to be subtle: shown on hover and focus, and minimal.

## What was decided

1. **The Agent writes words, Mini does the rest.** A scene is flat, and one field (`say`) is enough. Mini moves the view, draws close-ups from numbers, sets the pace, and lays the same scenes out as an article. This is what lets a small open model make one.
2. **There is always a film.** What the Agent has not explained is made from the cards (`compose`), or from the steps when there is no picture.
3. **Slips are put right, not sent back.** Other names for fields, a list sent as text, a card named by its title, "2.3 million" for a number, a text that is too long. What cannot be put right costs that part and not the scene, and is answered in words.
4. **The guide comes when it is needed**: once, with the result of the first picture, and again on an empty call.
5. **It gives way.** A press or a scroll on the board stops it. Reduced motion never starts it. It plays by itself once for each task, goes on when the Agent adds to it, and remembers how the person likes it told.
6. **What is typed goes to the Agent that has the work** only on the chat's own board. A shared board has other people on it, so there it is card changes, as before.
7. **On any other board the person's own model answers** (`labsBoardTalk`). It can move, reword and add, never delete, in one undo step.

## Close-ups for any work

A kind is a shape of thought and not a trade: `steps` (things in order, with a time in front where there is one), `compare` (two or three sides in words), `quote` (exact words, with the ones that matter marked), `parts` (a whole and its shares, or what each part holds), `bars` and `table`. `lanes`, `batches` and `sample` came from moving a database, and are kept for work done side by side, in groups, and checked in part. `pick` marks the one a scene is about, in every kind that has more than one.

There is no kind for a single big number: `say` tells it, and a number that needs a picture needs something beside it (`bars`) or around it (`parts` with a `total`). A timeline is `steps`, and is not to scale. A path that splits is `diagram`.

A new kind earns its place when a film in `test/films.ts` cannot say something without it. It needs its reader, its sizes in `CLOSEUP_MAX`, its drawing and its words, an example for the guide from another sort of work than the rest, and nothing in the Agent or in Canvas: both read the list from the kit.

A film made from the cards keeps every check when there are more cards than scenes, and sets options with the same facts side by side in a table.

8. **One pill, three sizes** (`BoardDock.tsx`): a face at rest, a line of words while it speaks, and the box and bar on hover, focus, a press or a picked card. It opens 120 ms after the pointer arrives and closes 380 ms after it leaves, stays for the caret and a draft, and folds after something was sent so that the board can be seen. The view keeps clear of the words only. More controls of the Agent go in the same quiet row (`tools`), not in a panel on the board.

## Where it is

| Part | File |
| --- | --- |
| Scenes: reading, filling in, guide | `ui/boardkit/src/film.ts` |
| Close-ups: kinds, reading, sizes | `ui/boardkit/src/closeup.ts` |
| Close-ups and code: the drawing | `ui/boardkit/src/closeupDraw.ts` |
| Films of seven kinds of work, as tests | `ui/boardkit/test/films.ts` |
| `board_explain` | `apps/agent/src/core/liveboard/film.ts`, `tools.ts`, `board.ts` |
| How it plays | `apps/canvas/src/film.ts` (rules), `useFilm.tsx` (view, clock, box), `filmPicture.ts` (drawings) |
| The pill (words, box, bar) and the article | `apps/canvas/src/BoardDock.tsx`, `FilmArticle.tsx`, `boardDock.css` |
| Talk to the board | `apps/canvas/src/boardAsk.ts`, `useBoardAsk.tsx` |
| The light a pane arrives with | `ui/shell/src/frame/glowOpen.ts` |

## Not in this

When a chat should have a board at all, and the switch for it, belong to the live board (D82). No voice. No film on a shared board's box.
