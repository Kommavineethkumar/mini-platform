# Clear empty, waiting and failed screens (Builder)

On for every made app. Nothing to turn on.

## What it does

An app is not always full of records with a fast connection. A made app also says in plain words what is going on, with one clear next
step, when:

| Situation | What the person reads | Who sees to it |
| --- | --- | --- |
| Nothing in it yet | What will be here, and a button that adds the first one | Builder writes it, and checks it |
| A search finds nothing | Nothing matches, with the words they typed, and **Show all** | The ready-made search does it; Builder checks others |
| A website or the AI model is slow | A line or grey rows where the answer will be | Builder writes it, and checks it |
| No connection, or no answer | What happened and what to do, and **Try again** | Mini gives the words, Builder places them and checks |
| A save fails | Mini's own line over the app, with what they typed to copy | Every made app has it ([builder-saves.md](builder-saves.md)) |
| They may only look | What others add shows up here, not "Add your first one" | Every app that marks its add buttons has it |

The words that Mini gives never hold an address, a code or a number of seconds. Those stay on the error for whoever repairs the app.

## Before an app is handed over

Builder opens the app four more times in hidden frames, at the same time as its other checks: with nothing in it, with a search that finds
nothing, with a website that waits and then does not answer, and as somebody who may only look. Only the situations that the app can meet
are tried. What it looks for:

| Kind | What it is |
| --- | --- |
| failed | Nothing says that it failed, it goes on saying that it waits, or only a note says so that goes away by itself |
| wait | Nothing says that it waits |
| again | It failed, and there is no way to try again |
| raw | A word of the code on the page: undefined, NaN, Invalid Date |
| blank | A list is empty and the screen does not say so |
| none | A search that finds nothing leaves a gap |
| wrong | A search that finds nothing shows the words for an empty app |
| start | The empty first screen has no way to begin |
| barred | Somebody who may only look can open a form that can't be saved |

What is found goes the same way as the look for keyboard and contrast ([builder-ease.md](builder-ease.md)): the model is asked once, for both
together, the app is looked at again, and the answer is kept only when the app works as before and less is wrong. A change to an app
answers only for what it brought. What is left shows in **Test**.

The look compares the words on the screen before and after, so it works in most languages. Two kinds go by words: `raw`, and `wrong`,
which knows an empty app by the English "yet".

## Where it is

- `apps/builder/src/core/app/clear.ts`: the look, and the words for what it finds.
- `apps/builder/src/core/app/smoke.ts` `lookClear`: which frames are opened.
- `apps/builder/src/core/app/everyday.ts`: the line of the ready-made search. `needs.ts`: the words for somebody who may only look.
  `reach.ts`: the words when a website or the model does not answer.
- `apps/builder/src/core/app/design.ts`, **States**: what Builder's model is told.
- `node tools/builder-eval/ease.mjs --clear app.html` looks from a terminal. `apps/builder/test/clear/` holds apps made carelessly on purpose.

## Known limits

- The words themselves are not judged, only that there are some and that they are not the code's.
- Only the first thing that asks a website or the model is tried.
- An installed app gets the new words with its next version.
