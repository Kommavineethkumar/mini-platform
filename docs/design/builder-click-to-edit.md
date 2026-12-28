# Click to edit (Builder)

Press any part of your app in **Edit** and change it there: what it says, how it looks, and what it does. It is made by hand and
at once, with no model. It is what **Select a part** does in the no-code view, so it is on without a switch; with "Point at your app"
(`labsPointAt`) turned off in Labs it is off too.

## What a person sees

- A panel opens beside the part (a sheet along the foot of the app under 720 px) with the part's plain name, a way up to what it is in and
  down again, and only the tabs that fit: **Words**, **Look**, **Behavior**. Pressing another part moves it there.
- **Words:** text, a button's label, a field's label and hint, a picture's description. Pressing a part twice goes straight to typing.
  Words the app writes from what it saved or worked out are shown and not changed here: the panel says where they come from.
- **Look:** text color and background (the app's own colors first, then any), text size, weight, corners, room, alignment, width, and hide.
  Two colors that are hard to read together get a warning. In a drawn list the title is "Rows like this" and a change is for all of them.
- **Behavior:** a press opens a screen, opens a website, or shows or hides a part you press next; it can ask first. A field in the page can be
  required, take an email, phone, web address or numbers, and start with a value. A drawn field sends to Fields, which owns it.
- **Or say it:** a plain ask ("make it red", "move it up") is done at once; anything else goes to the model about just that part, by itself
  or in a list with other parts. See [Point](builder-point.md#say-it-and-it-happens).
- Undo takes back one change, Undo all takes back all of them, Done keeps them as one version. Escape, Try it, another tool and a press
  outside the app keep them too: nothing is lost by leaving. Undo in the header takes the changes in hand first, then versions.
- "3 changed by hand", under the app, lists every look and press made by hand, each with **Put back** or **Show again**.
- Keyboard: Tab or the arrows move over the parts, Enter picks one, the up arrow in the panel steps out, Escape closes it and gives the part the focus back.

## Where a change is kept

In the app's own page, so history, publishing, the checks and the model all see it (`core/hand.ts`):

| Change | Where |
| --- | --- |
| Words, hint, field settings | in place, in the tag |
| Look | one `<style data-mini-hand>` block, a rule with the part's name above it for each part |
| What a press does | `data-hand-press`, `-to`, `-closed` and `-ask` on the tag |

A tag without an id gets `data-hand="heading-my-plants"`, which the rule goes by. The preview finds the tag by its place in the page's text
(`markSource`, taken off again before the app's script runs), so nothing is guessed from what is on the screen. Part of a list that the script draws is found by
the nearest tag of the page and a short path under it.

What a press does is run by one small handler Mini adds (`core/app/press.ts`): there is never code made from what a person types.
A website opens through `mini.open`, which shows the address and asks. Every message from the preview is checked (`readPart`), every value is
checked again when it is written (`cleanLook`, `webAddress`), and the page goes through `sanitize` as always.

When the model changes the app it is told to leave these alone (`HAND_TEXT`). If it writes the page again without them they are put back on the same
parts (`carryHand`); what it kept and changed on purpose stays as the model has it.

## Arrange

Under the tabs a part of the page itself can be moved up or down, copied, removed, or followed by a new heading, text, button, divider or note
(`core/arrange.ts`). Alt with an arrow moves it and Delete removes it, in the panel and on the part, never while typing.

- The change makes a new page, which the stage runs in place of the kept one. Every step in `useHand` holds the page it is on, so what is changed
  next goes by the places in that page, and Undo runs the one before. Done keeps all of it as one version.
- `whyFixed` says when a part must stay: the code looks up its id, class, name or data, or that of something inside it; a tag is not closed; or it
  stands in a line of words. When it cannot be known, it stays. The panel says so, and Hide it in Look does what Remove would.
- A copy gets ids and names of its own, what pointed inside the first one points inside the copy, and looks by hand come along. Looks of a
  removed part go with it.
- A new part goes after the nearest place the code does not fill.

## Not done

- Dragging a part, or moving one into another part. Move up and Move down go among the parts beside it.
- Moving, copying or removing a part that the app's code goes by, and anything the code draws. Ask for it, or hide it in Look.
- Words that the script puts together, or that stand in it more than once, are not changed by hand: the app may go by them.
- A look for the phone alone, or for dark alone. The app's own colors follow light and dark; a color of your own does not.
- A press on a drawn row, and more than one thing on a press.
- The list of what was changed by hand has looks and presses. Words go back with Undo or Versions.
- If the model removes the part that a rule or a press was for, that rule or press does nothing. It stays in the list to be put back.
