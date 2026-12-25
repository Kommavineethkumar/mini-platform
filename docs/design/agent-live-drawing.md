# Watch answers being drawn (Labs)

Settings › Labs › **Watch answers being drawn** (Agent app setting `labsLiveUi`, off by default). It turns on **Answers you
can press** (`labsGenUi`, [generative UI](../superpowers/specs/2026-12-10-generative-ui-design.md)) with it.

## What it does

When the Agent answers with a form, a choice or a table, its card is in the chat from the first word the model writes of it.
A small lit caret goes along the lines; what is behind it is there. A field opens from its left edge and closes only when
all of it is written. A table gets its rows one after the other. The card is as tall as what is drawn.

- **You can start before it is finished.** A field works as soon as its own part is whole. What you typed stays, whatever
  comes after it.
- **Buttons wait.** They are drawn pale and light up together when all of the card is there and has passed the check.
- **At the end the caret goes to the first empty field** and shows for a moment that it is your turn. It never takes the
  keyboard.
- **When it goes wrong** the card stays and says "That went wrong. Drawing it again." Only the parts that differ are drawn
  again. When it never comes it says "The agent did not finish this card."

With the switch off nothing changes: not the request to the model, not the card.

## Where the idea came from

A clip on X by @mattrothenberg of a font that turns typed shorthand into interface controls, and the site vibrant.design
(Letterfield's light that travels with the writing, a sign-up form lit where you are, words that are erased rather than
cleared). Ideas only; no art, font or code taken. From the clip: one caret, a box that opens behind it with its corners
closing last, a half-written field that is visibly half a field. Mini goes on from there:

1. **It is the real thing.** The clip draws pictures of controls. Here a drawn field is the field: it can be used while the
   rest is still being written, and it is never swapped for another one at the end.
2. **The caret has a steady hand.** Words come from a model in bursts. The pen stays about a third of a second behind and
   turns them into one movement; the further behind, the faster it goes.
3. **It hands over.** The clip ends when the drawing does. Here the caret ends where the person starts.

## What it may do

Nothing new. Drawing decides nothing:

- The text of an unfinished call reaches only the card (`tool_draft`, [HOST_API](../HOST_API.md)). The loop reads none of it.
  The call runs when the whole reply is here, through the same `buildSurface` check as without this.
- Only components and properties of the catalog are drawn, as text and kit components. No HTML, no style, no link.
- No button works before the check: it is disabled, `Surface` drops a press on it, and the card has no action to give.
- A bot, a sub-agent or a run nobody started by hand gets no drafts, as it gets no surfaces.

## How it is made

| Piece | Where |
| --- | --- |
| The host passes a named tool's arguments on as they are written (`toolDrafts`). Anthropic's own API is asked for them unbuffered (`eager_input_streaming`), and asked again without that if it refuses. | `crates/mini-caps/src/model` |
| Reads JSON that is still being written, and knows which part is open | `ui/genui/src/partial.ts` |
| A surface that is still being written: what can be drawn, what is ready, what was typed | `ui/genui/src/live.ts` |
| The pen and its sheet | `ui/genui/src/pen.ts`, `sheet.tsx`, `pen.css` |
| One step per card, through refusals, breaks and Stop | `apps/agent/src/core/surface-draft.ts` |
| The cards this view draws | `apps/agent/src/ui/liveSurfaces.ts`, `SurfaceCard.tsx` |

Everything in `ui/genui` is free of the Agent: another app gives `createLiveSurface` the text and draws `<DrawnSheet>`. Only
the Agent does so today.

**Order.** The model is told to write the title first, then the outermost part, then the parts from top to bottom, and in a
part its look before its words (`LIVE_ORDER`). When it does not, the card still comes out right: parts without a parent
stand under each other until it comes, and the pen goes back for what was filled in above.

**What was typed** is kept by path. At the end it goes to the same path, or to where the same field now reads. A choice that
is no longer offered is dropped.

**Reduced motion.** No caret and no travel: a part fades in when it is whole, and takes no room before that. With motion off
it is simply there.

**Screen readers** hear "The agent is drawing a card." once and the question when it can be answered. The words are never read
out as they come, and a part that is not drawn cannot be reached.

**Speed.** A piece of text is read once. Redraws are one per frame, and a part that did not change is not drawn again.

**Not every model writes in pieces.** Ollama sends a call whole. The card is then drawn in under a second at the end.
