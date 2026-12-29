# A change keeps the rest of the app (Builder)

On for everyone. Nothing to turn on, and nothing new on screen unless a change takes away more than it was asked to.

## What it does

You ask for one thing, such as "show the date on each cost". Everything else in the app stays: its views, buttons and fields, what
they do, its look, and what people saved.

- **Before the change is written,** Builder's model gets a short list of what the app holds, with the rule that whatever the ask does
  not name stays, and that something new is made like its nearest neighbour.
- **When it is written,** Builder compares the app before and after. If something went that you didn't ask to lose, it asks once for that
  to be put back. The chat's progress line says so meanwhile.
- **If it is still missing,** the change says it: "This change also took away the “Copy as text” button." `Put it back` writes the ask in
  the box, for you to send or change.
- **"Put the search box back"**, even many changes later, brings back the part as it was, not a new one made from its name.
- **A new look is one line.** "Make it green" sets the app's accent, and every other colour, size and heading follows. Before, a model
  that wrote the green into the page saw it changed back to the old accent.
- **A field taken off the page stays in the app's data,** so what people typed there isn't lost. Only asking for the data to go removes it.

## What counts as gone

Views and tabs, buttons, fields, headings of parts, how an app is worked by hand (dragging, keys, saving as a file), lists of saved
things and their fields, and most of the page's own CSS. A part counts only when no other has its name or its job, and it is not a loss when:

- the ask names it, or says to replace, simplify, start over or remove such things;
- it has other words now and is in the same place;
- a new look was asked for, for the CSS part.

If the model answers that the change can't be made without it, nothing more is asked and nothing is said.

## What it costs

A change where nothing is lost, which is most of them, takes as many requests as before; its prompt is up to about 500 words longer. A
loss takes one more request, of at most 6,000 tokens. The put-back is kept only when the app still passes every check and
less is missing than before it. Models with a small memory get the comparison and the line in the chat, not the extra request.

## Where it is

- `apps/builder/src/core/app/kept.ts`: what an app holds, and what is gone between two versions.
- `apps/builder/src/core/app/keepPrompt.ts`: the words for the model.
- `apps/builder/src/core/app/engine.ts`: `putBack`, and `earlierPages` for "put it back".
- `apps/builder/src/core/app/look.ts`: `styleWritten`, a look written into the page itself.
- `apps/builder/test/app-kept.test.ts`: a loss is seen, an ask is respected, and chains of changes.

## Trying a chain of changes

`tools/builder-eval` can make several changes one after another to an app and says what each one lost:

```sh
node tools/builder-eval/run.mjs --from app.html --then "Add a due date | Make it calmer, in green | Remove the search box"
```

## Not done

- It sees that a button is gone, or has nothing behind it any more, not that it does something else now. The worked example Builder tries on every version covers a part of that.
- An app that draws a view only after a press is read from its code, so a name put together while it runs isn't seen.
