# Test and fix (Builder)

**Test** stands with the tools under your app. It shows the app live at several sizes, in light and dark, says what is wrong in
plain words, and puts a problem right with one press. It is on for everyone, and takes the place of the lab "Every size at once".

## What a person sees

- **Live copies** on a phone (390 px wide), a tablet (768) and a wide screen (1280), or at a width they drag to: one at a time or
  together, in Light, Dark or Both, on any screen of the app. All are drawn to one scale. What is done in a copy stays there.
- **A list** beside them, or in a sheet that comes up in a narrow window: "8 things to fix", or "Everything looks right" with what
  was looked at. Each line has how bad it is in words (Doesn't work, Hard to use, Could be better) and where. Pressing it rings the
  part in every copy it is true of, going to its screen, or opening its form, first. The exact words are under Technical details.
- **Fix** on each line and **Fix all** above them. Fixes are made one at a time and can be stopped. After each the app is tested
  again, and the line says Fixed, or Still there with what to do next. A fix is a version, so Undo takes it back.
- **A number** on the Test button, only when there is something to fix.

## What is tested

Copies run out of sight, two at a time, at each size in light and dark: every screen (tabs and sections), the forms that "Add" and
"New" buttons open, and once with nothing in the app. One more copy presses the buttons of every screen, except those that delete
or clear. Builder's smoke run and its page check are part of the test too.

| Found | How |
| --- | --- |
| Errors | What the page's own code throws, in a test and while the person uses the app or a copy |
| Runs off the side, cut off, on top of each other | Measured in the copy. A part inside something that scrolls is not cut off, and the part that causes it is named, not its neighbours |
| Too small to tap | Under 32 px, on a phone |
| Hard to read, can't be seen | The contrast of the words with what is behind them, in each theme |
| No name | A button or field that a screen reader has no words for |
| Blank | A screen that shows nothing when the app has nothing in it |

The same problem at several sizes is one line. The accent colour is the person's own choice, so it is not reported as faint.

After a change the app is tested once more by itself, one copy at a time and without opening forms or pressing buttons, for the
number on the button.

## Fixing

Some problems need no model: a wide table gets its own scrolling, a small button grows, faint words get one of the app's own
colours, and a button with no name gets the one its code gives away. Such a change is tried on a copy first. It is kept only when
the next test no longer finds the problem and finds nothing new. Otherwise Builder is asked for one change, with what was measured
and to leave the rest alone, through the same turn as any other change. Without a model the quick fixes still work, and the others
say that they need one.

## Safety

The copies run in `sandbox="allow-scripts allow-forms"`, with no origin, no dialogs and the preview's content policy. They have a
storage of their own that ends with them, and nothing can be sent. Every message out of a copy is checked for its frame, its channel
and its shape (`readReport`), and a selector is used in a rule only when it is a plain one.

## Not done

- Text over pictures and gradients is not measured, and what is drawn on a canvas is not looked at.
- Parts that show only after several steps, such as the second page of a form, are not reached.
- Phones are Chromium at a phone's width; nothing is run in Safari.
- An error met only while using the app is marked Changed, not Fixed, after its fix, since a test may not meet it again.

## Code

`apps/builder/src/core/testFrame.ts` (what runs in a copy), `core/testRun.ts` (findings and their words), `core/testFix.ts` (fixes
and the change asked for), `ui/testCopies.ts` (runs the copies), `ui/useTestFix.ts` (tests, fixes, undo), `ui/TestFix.tsx` and
`TestFix.css`. Tests: `apps/builder/test/testfix.test.tsx`.
