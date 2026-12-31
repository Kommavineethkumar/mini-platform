# Builder says what is done, and goes on where it stopped

Making an app takes minutes. In that time the AI model can stop answering, the person can press Stop, and Mini can be closed. This
page says what the person sees of the work while it runs, and what is left when it is cut off.

## While it works

The chat shows the ask, then a short list of what is done, then the line that says what is being done now:

> ✓ Planned what it will do
> ✓ Wrote the first version
> ✓ Tried it out and found: a button does nothing when it is pressed
> Fixing what it found…

Each line is said once it is true and never before (`core/app/doneWords.ts`, `TurnRequest.onDone`). A step that found nothing to do
says nothing. In the box under the app only the last two lines show. When the change is done the list goes: the reply says what
came of it.

## When it is cut off

| What happened | What it says |
| --- | --- |
| The model stopped answering | "This change isn't finished yet", the reason, and what is kept |
| The person pressed Stop | "You stopped this change", and what is kept |
| Mini was closed, or the computer went to sleep | "Mini closed before this change was ready", and what is kept |

"What is kept" is one of four things: the plan is ready; part of it is written, about so many lines; it is written and not tried yet; it
is written and it starts, or has something still to put right. For a change it adds that the app is as it was. The sentence ends with what
**Go on** does from there: it starts writing from the plan, writes the rest, puts right what was found, or gives it the last checks.

Go on is one press. Beside it are **Change what I asked** (the words go back in the box) and **Discard**. After a stop the words are in the
box already. Asking for something else lets the kept work go.

With no app yet, the stage says all this. When Mini is opened again, Start says it too, in one line for the app that was open.

An answer that could not be used (it was empty, only words, or a change that stops halfway and can't be gone on with) is asked for
once more by itself. When that one can't be used either, Builder says so and offers Try again.

## An app that works is kept

Once a version starts with nothing wrong found, an AI model that stops answering ends the last looks at it and no longer the turn. The
app is kept, and one line says that the last checks were left out. No later look asks the model again in that turn.

## How it is kept

- `core/app/unfinished.ts` holds the shape (`Unfinished`), what is worth keeping, and the words. The engine reports what it has through
  `TurnRequest.onKeep` and takes it back through `TurnRequest.resume`.
- `ui/useUnfinished.ts` writes it beside the app under `builder:unfinished:<project>`: at once after each step, and every three seconds
  while a reply is written. It is never part of the app, its versions, a shared copy or an export.
- It counts only for the version it was made on, for 30 days, and while no other view of Builder is making the same app.
- It is let go when the change is kept or refused, when Builder asks a question instead, when something else is asked, and with the app.
- Under 600 characters of a reply are written again from the plan. More than about 900 KB does not fit beside the app: then only the plan
  is kept.
- A part that was written is gone on with from its exact last character, the way Builder already does for a reply that ran out of room. When
  the rest does not fit it, Builder writes it afresh from the plan.
- A turn of a session (Build together) is not kept this way: the group asks again itself.
