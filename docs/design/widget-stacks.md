# Widget stacks

Several widgets can share one spot on the Dashboard. One of them is in front; the others wait behind it. The strip under the
tile has a dot for each widget, arrows to flip through them, and a pin.

Code: `apps/dashboard/src/core/stacks.ts` (who is in a stack, the edits, the rule), `apps/dashboard/src/ui/Stack.tsx` (the
strip, flipping, and the "Stack" part of Edit widget). Tests: `apps/dashboard/test/stacks.test.ts`, `stacks.ui.test.tsx`.
To look at it without a host: `apps/dashboard/lab/index.html?stacks=1`.

## What is stored

A stack is the same `stack` value on its tiles (`Instance` in `core/types.ts`), saved with the rest of the dashboard, so it is
exported, imported, undone and shared with a team's layout like any other change. The first tile of a stack in the dashboard's
order holds the spot; the order of the dots is the order of the tiles. `stackPin` marks the one tile that stays in front, and
`stackWhen` the part of the day a tile comes forward in. `tidyStacks` keeps this honest on every read and edit: a stack of one
is a tile again, a stack holds at most six, one pin a stack, and all tiles of a stack have one size (the size of the spot).

Tiles behind the front one are still read on their schedule. The rule needs to know what they would show.

## Which widget is in front

`autoFront` decides, and `WHY_WORDS` says why in one sentence (the strip's tooltip and its name for screen readers):

1. A pinned widget.
2. A widget with something to show, before one that is empty, still loading, or failed.
3. Among those, one with something due, late, running or waiting now (an `endsAt` within the hour, a `since`, a `warn` or
   `danger` tint, or requests waiting in Needs you).
4. Then one set for this part of the day ("Bring forward: in the morning").
5. Then one whose content changed in the last ten minutes.
6. Then the first in the stack.

After a press or a key in the tile in front, it stays there for 20 seconds (`HOLD_MS`), so ticking a row off or using the add
box does not make the stack flip away under the hand.

A widget the person flips to by hand stays until the stack's own choice changes (`frontOf`). Flipping past a pinned widget is
a look at the others while Mini is open; the pin is what the stack opens on.

## A layout for each size, and one state for the whole stack

`stripFor` gives the strip its layout: a small tile shows the dots alone (the pin is in its More menu and on P), a medium one
adds the arrows and the pin, large and extra large also say why in a word or two (`WHY_SHORT`). The strip sits on the card's
lower edge, half in the gap, so the card keeps its whole height.

When every widget in the spot is still loading there is one skeleton. When every one is empty the stack says so once
("Nothing to show in this spot now.") with "Check again"; a widget flipped to by hand, or pinned, says its own words. A widget
behind that could not load has a marked dot, and says what failed with "Try again" when it is in front. The stack flips all
the same.

## What a person can do

* Flip: the dots, the arrows, the arrow keys on the dots (Home and End too), a sideways scroll or a swipe.
* Pin and unpin: the pin on the strip (P on the dots), the tile's "More" menu, or "Keep in front" in Edit widget.
* Make a stack from a tile's More menu: "Share a spot with…" lists the other widgets. This is the way by touch.
* Change one widget of a stack: "Widget in this spot" at the top of Edit widget picks which one, and brings it forward.
* Make a stack: Edit widget › Stack › "Share a spot with". Add another there, change the order, take one out, or unstack all.
* Make a stack by dragging, while editing: hold Shift and drop a widget on another (`beginDrag` in `ui/gridctl.ts`). With Shift
  held the tiles do not move out of the way, and the one under the pointer shows a ring. Without Shift a drag reorders, as before.
* Move or resize a stack while editing: it moves as one, and a new size is the size of every widget in it.

The new tile slides in from the side it was flipped from, or fades in when the stack chose it. With reduced motion it is
swapped without movement.
