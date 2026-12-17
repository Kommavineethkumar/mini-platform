# Other ways kept together (Builder, Labs)

Turned on with the Builder setting `labsOtherWays` (also in Settings › Labs). Off by default.

## What it does

**Try another way** makes copies of an app ("Bolder", "Simpler", "More playful", …). Without this lab each copy is one more card
in **Your apps**, so after a few tries the list fills with near twins and the app you care about is hard to find.

With the lab on, Your apps shows each app once. A card that has copies gets a small button under it, "2 other ways". Pressing it
opens a row under that app with its copies, each named by what makes it different ("Bolder", "Simpler") or by its own name if
you renamed it. Opening, renaming and the More menu work as on any card. One app's other ways are open at a time.

The group stands where its newest member would stand, so an app you just tried another way of stays near the top.

## Where it comes from

Version stacks in Lovable's and Figma's file galleries, and photo apps that stack bursts and edits behind one picture.

## What Mini adds

- **Copies know where they came from.** A copy keeps the id of the app it came from (`copyOf`), and a copy of a copy points to the
  first app, so every way stays in one family even after renames. Older copies made before this lab are matched by name
  ("Habit tracker (bolder)" goes with "Habit tracker").
- **Named by the difference.** Inside a family the label is the change, not the whole name again.
- **Nothing is lost.** Turning the lab off shows every app as before; no app is moved, merged or deleted.

## Not done

- Not seen in a running Mini; covered by unit and render tests.
