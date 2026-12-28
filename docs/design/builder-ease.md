# Made apps for everyone: keyboard, screen reader and contrast (Builder)

On for every made app. Nothing to turn on, and nothing new on screen.

## What it does

An app made in Builder can be used without a mouse, with a screen reader, and by eyes that need clear colours. Two things see to that.

- **Builder looks before it hands an app over.** It opens every screen, moves to the controls as Tab does and presses them as Enter
  does, in light and in dark, and writes down what a person who works that way would trip over. It puts most of it right by itself. For
  the rest it asks its model once. Each fix is looked at again, and kept only when the app works as before and less is wrong.
- **The page helps by itself.** Every made app carries a small piece of help, in the preview and when it is installed: a row that only a
  mouse could open takes Tab and Enter, arrows move through tabs and menus, a person's place is kept when a list is drawn again, a
  dialog has its name, and a note that comes up is said aloud.

What is still left shows in **Test**, each with a press to put it right.

## What is looked for

| Kind | What it is |
| --- | --- |
| reach, keys | It can be pressed with a mouse only, or Enter does nothing on it |
| dialog | A dialog that the keyboard can't get into or out of, or that does not say what it is |
| name, field | A button that is only a sign, or a field without a label |
| contrast | Words below 4.5 to 1 against what is behind them (3 to 1 for large words), in light or in dark |
| ring | Nothing shows where the keyboard is |
| lost | After a press the person's place is gone, and Tab starts at the top again |
| said | A note comes up without a word to a screen reader |
| state, picture, order, heading | A switch that does not say if it is on, a drawing without words, a Tab order that jumps, a screen without a heading |

Left alone: words that are crossed out or switched off, words over a photo, and light borders of fields, which are the kit's choice.

## A change to an app

A change answers for what it brought. What was there before stays as it is until the person asks, or presses it in Test. When the person
named a colour in the ask, their colour stays, and Test says so if it is hard to read.

## What it costs

The look runs beside the other checks, in a hidden frame of its own, and takes one to nine seconds. It never takes the keyboard from
what the person is typing meanwhile. Fixing by code costs one more look. The model is asked only when something that is in somebody's
way is left, once, for at most 6,000 tokens, and never when it has a small memory.

## Where it is

- `apps/builder/src/core/app/ease.ts`: the look, and the words for what it finds.
- `apps/builder/src/core/app/easeFix.ts`: what code puts right, and the one request for the rest.
- `apps/builder/src/core/app/engine.ts` `makeEasy`: when it happens and what is kept.
- `apps/builder/src/core/app/easeHelp.ts`: the help inside every made app.
- `apps/builder/src/core/testRun.ts`: what is left, in Test.
- `tools/builder-eval/ease.mjs`: the same look from a terminal, over your own files or the ready-made apps (`--fix` also puts right what
  needs no model). `apps/builder/test/ease/` holds apps made carelessly on purpose.

## Known limits

- A look is not a person. It can't tell whether a name is a good one, or whether the order of a page makes sense when it is read aloud.
- At most eight screens and fourteen presses on each are tried.
- An app that is installed gets the help in the page with its next version.
