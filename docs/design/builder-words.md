# Edit text in place (Builder, Labs)

**Switch:** Builder setting `labsWords`, also in Settings › Labs as "Edit text in place". On while the no-code view (`labsNoCode`) is on, until the person moves this switch, in [Edit mode](builder-no-code.md#edit-mode). Where [Click to edit](builder-click-to-edit.md) is on, its Words tab does this and Edit text has no button.

## What it does

Press **Edit text** above the app's preview, then click any piece of text in your app: a heading, a button's label, a line
of a list. A text box opens right over it, in the same font and color, with the words selected. Type, then press Enter (or
click away) to keep them, or Esc to put them back. The app shows the new words at once.

The change is saved as its own step in the chat ("Change “Add habit” to “New habit”", answered "Changed the words in
place."), so Undo, the step list and Before and now treat it like any other change. No model runs, so it takes no time and
costs nothing.

Only text that stands alone can be typed over: a button whose label holds an icon and words is edited at the words, not
the whole button. Text longer than 300 characters is a rewrite, which stays the chat's job.

When the words cannot be changed in the page itself, because the app's script writes them or the same words appear in more
than one place, Builder hands the same change to the AI, pointing at the place you clicked (as Point at your app would), so
you still never have to say where it is.

Point, Compare and Edit text take turns: starting one stops the others. Edit text waits while another change runs: words
pressed then open no box, and the app is still not pressed.

## Why, and how it goes further

Fixing a word is the most common small change, and asking an AI for it is slow and can change more than you meant. App
builders like Lovable added direct "visual edits" for this reason. Here the change is written into the page's source at the
exact place the words stand (spacing kept, the new words escaped, scripts, styles, comments and the title left alone), so a
typo fix never touches anything else, and it becomes a real step in the history rather than a hidden tweak.

References:
- Lovable, Visual Edits (click an element in the preview and change it directly)
- Panze, "AI App Builder Workspace (Agent + Code Editor)", https://dribbble.com/shots/27602401
- marked.dev, AI tag, https://marked.dev/explore?tag=ai

## Safety

The editor runs inside the same sandboxed preview document (opaque origin, the same sandbox flags and CSP). It only reads the
page, lays one text box over it and reports the old and new words; while Edit text is on it swallows clicks, so editing
never presses the app's own buttons. The source change replaces text between two tags with escaped text, so it cannot add
markup or script. No capability or permission is added.
