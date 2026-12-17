# App notes (Builder, Labs)

Turned on with the Builder setting `labsAppNotes` (also in Settings › Labs). Off by default.

## What it does

Above the box where you ask for changes there is one quiet line. With no notes it reads **Add notes Builder keeps in mind**;
with some it names the first and counts the rest, for example "Keeping in mind: It's for my team of nurses and 2 more". Pressing
it opens **Notes for this app**: one field per note (up to 8, one line each), a remove button beside each, **Add a note**, and a
few starters to begin from ("Keep the words short and friendly", "It should work well on a phone", …). Nothing changes until
**Save notes**.

Every ask after that, fixes included, goes to the model with the notes below it, as the person's own words about this app. A
note is kept with that one app; **Try another way** copies take the notes with them, because a copy carries everything the app
holds.

When an ask reads like a wish for every later change ("From now on, keep the words short", "Always use metric units", "Never use
red"), the chat offers it as a note once the change worked: **Keep “Keep the words short” in mind for every change?** with
**Keep as a note** and **No thanks**. Only the first sentence is offered, and "From now on" is taken off the front.

## Where it comes from

Lovable's Knowledge (project instructions the model reads on every edit) and the custom instructions most AI builders have. Those
live in a settings page; people forget they are there and forget what they wrote.

## What Mini adds

- **Always in sight.** The notes are named one line above where you type, so you can see what is being kept in mind before you
  send, and they are one press away. Nothing is hidden in settings.
- **Learned from how you talk.** People say "from now on…" in the chat, not in a settings page. Builder notices those asks and
  offers to keep them, once, and never keeps one without a press.
- **Small on purpose.** Eight one-line notes at most. A short list is read every time, by the model and by you.

## Safety

- The notes go to the model as the person's own words, below the change, with "unless one would break a HARD RULE". The
  engine's hard rules, the sanitiser and the permission check run as before, so a note never widens what the app may do: a note
  that asks for the network still meets "Allow" or is refused like any other change.
- The first request, sent back as history, never carries the notes; they go with the change only, so they are counted once.
- Off, no line is shown and nothing is added to what is sent. Notes already kept stay with the app and are used again when the
  switch is turned back on.

## Code

- `apps/builder/src/core/appnotes.ts`: cleaning, `standingNote` (reads a standing wish from an ask), `notesText` (what is sent),
  `notesLine` (the line above the box).
- `apps/builder/src/core/app/prompt.ts`, `engine.ts`: an optional `notes` argument for `createMessages` / `editMessages`, and
  `appNotes` on the turn request. With none, the prompt text is exactly as before.
- `apps/builder/src/ui/NotesDialog.tsx`; the line and the offer in `Thread.tsx`; state and saving in `App.tsx`; `Draft.notes`
  in `core/types.ts`, read back by `core/edit.ts` `revive`.
- Tests: `apps/builder/test/appnotes.test.tsx`.

Not seen running in a live Mini: checked with unit and rendered tests (happy-dom) only.
