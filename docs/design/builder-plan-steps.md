# Steps made for each build (Builder, Labs)

Settings > Labs > **Steps made for each build** (Builder setting `labsPlanSteps`, off by default).

## The ask

While Builder makes an app, the stage used to show the same three steps for every build: Read your request, Write the app, Try it
out. The ask was for the model itself to decide the steps of each build or change from the prompt: how many there are, what each
is called, the app's name and more, and for the screen to show them live as the work really goes, in the spirit of a "print
button" microinteraction (a small dark pill whose icon shows a sheet of paper moving through a printer).

## What we took from the reference, and what Mini adds

We took the idea only: a dark slot, and a sheet that feeds out of it. Everything is drawn with CSS and kit tokens; no art is
copied. What Mini adds:

- **Each step is a sheet.** The step in progress feeds out from under the slot's lip, printed with the step's own name. Lines of
  ink draw in on it as the model really writes (one more line per 600 characters streamed, five at most). When the next step
  starts, a new sheet feeds and the finished step lands on the list below with a tick.
- **The slot names the app** the moment the model has planned a name, with its icon and a count ("2 of 4"). The window title
  uses the planned name too, until the app has its own. A short "what it is for" line sits under it.
- **Mini's own last step.** The model's plan ends where Mini's own check begins: the last row is always **Try it out**, printed in
  the accent ink, and only the engine moves it (when the smoke run really starts). While Builder fixes what that found, the
  engine's own line shows under it.
- **A change to a live app** gets the compact shape: one dark pill over the app ("Step 2 of 3: Add a total row") with a small
  sheet in its glyph that feeds once per step, a row of short ticks for the steps, and the quiet line that the app below is the
  last version until the change is ready.
- **The chat** says the step too: while the reply is written, the turn's line reads "Step 2 of 4: Add a total row" instead of a
  line count.

## The protocol

When the lab is on (and the model is not a small-memory one), one short instruction is added under the person's request
(`STEPS_ASK_NEW` or `STEPS_ASK_CHANGE`). The reply then carries, before anything else, one line:

    @@STEPS {"name":"Grocery list","for":"Plan the week's shopping","icon":"list","steps":["Lay out the list","Add and tick items"]}

and, where the work of each step begins, a line with only `@@STEP <n>` (1-based). For a change the JSON has only `steps`, and the
markers go between edit blocks, never inside SEARCH or REPLACE text. Models often wrap a marker in the comment of the language it
sits in, so `<!-- @@STEP 2 -->`, `// @@STEP 2` and `/* @@STEP 2 */` on their own line are read and taken out as well.

Every one of these lines is taken out (`stripSteps`) before the reply is read, applied, checked and stored, on the first reply and
on every repair of the turn. Nothing of them reaches the app or the version history.

## Validation and fallback

- Only a complete line counts as the plan, and only the first `@@STEPS` line of a reply.
- The JSON is read as it is, then once more with smart quotes made plain. Each string loses control characters, angle brackets
  and backticks, and its whitespace runs. `name` must be 2 to 40 characters, `for` is cut at a word at 90, `icon` must be a kit
  icon (or a name the header already maps to one). Steps may be strings or objects with `title` or `t`; each is cut at a word at
  48 characters; empty ones and repeats (any case) are dropped; five at most. Fewer than two steps: no plan at all.
- A marker before the plan, out of range, or going backwards is ignored; the step in progress never goes back.
- With no plan (the model ignored the ask, a small-memory model, a bad line) the press shows the three steps a build has always
  shown. With the lab off, the request and the reply are exactly what they were.

## Honesty

Nothing moves on a timer. The steps move only on the model's own markers, the ink only on text really streamed, and Try it out
only when the engine starts the smoke run. Before the first marker the steps are shown as **being written together** (no step is
claimed to be in progress). Plan, review and repair turns never feed the press.

The reader is incremental (`stepReader().push(chunk)` scans only the new text) because it runs on every streamed chunk; the
engine tells the app only when the plan, the step or the marking changes, or after 400 more characters.

## Motion and accessibility

Transform and opacity only, on kit tokens (`--dur-settle`, `--ease-settle`, `--dur-slow`, `--dur-loop-slow`). Under reduced
motion (`data-motion="reduced"`, or the system setting unless Full was picked) nothing travels or loops: sheets, ticks and ink lines
fade in. A hidden frame stops the glyph's loop. The slot uses the inverse surface (`--ink-fill`, `--on-ink`), so it is dark on a
light theme and light on a dark one.

A polite live region says one sentence per state ("Making Grocery list. Step 2 of 4: Add and tick items."). The steps are a list;
each says its state in words (", done", ", in progress", ", not started", ", being written with the others"), and the step in
progress has `aria-current="step"`. The sheet itself is decoration and hidden from screen readers.

## Not done

- The planned steps are not kept with the version; the chat's history shows the turn as before.
- The plan's name does not rename the app: the `@@APP` header still names it, and the person can rename it as always.
- Steps are not shown for a turn run outside the chat's send (Words, Look and similar quick edits).

## Files

- `apps/builder/src/core/planSteps.ts`: the protocol, validation, the reader, `stripSteps`, the asks and the rows (pure, tested in
  `apps/builder/test/plansteps.test.ts`).
- `apps/builder/src/core/app/engine.ts`: `TurnRequest.steps`; the ask, the feed and the stripping (`test/app-engine-steps.test.ts`).
- `apps/builder/src/ui/Press.tsx`: `PressStage` and `PressPill`; `BuildProgress.tsx` shows them when given `press`
  (`test/press.ui.test.tsx`). Styles: `apps/builder/src/press.css` (its own file: Builder's styles.css keeps opacity-only motion, `test/styles.test.ts`).
- `apps/builder/src/ui/App.tsx`, `Thread.tsx`: the lab switch, the running turn's steps and its line.
- `ui/shell/src/state/labs.ts` (`plansteps`), `ui/shell/src/pages/settings/search.ts`, `apps/builder/manifest.json` and
  `packages/catalog.json` (`labsPlanSteps`).
