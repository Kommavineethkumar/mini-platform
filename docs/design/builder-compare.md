# Before and now (Builder, Labs)

**Switch:** Builder setting `labsCompare`, also in Settings › Labs as "Before and now". On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

## What it does

After a change, press **Compare** above the app's preview. The version before your last change is laid over the app as it is
now, cut at a line: left of the line is before, right of it is now. Drag anywhere on the app to move the line, or focus the
line and use the arrow keys (Shift for bigger steps, Home for all of now, End for all of before). The two labels at the foot,
"Before “make it green”" and "Now", show all of one side when pressed. Esc, or Compare again, stops.

Compare shows once there is a version before to compare with. In [Edit mode](builder-no-code.md#edit-mode) it is on the Try it
side. Point and Compare take turns: starting one stops the other.

## Why, and how it goes further

Builder already lists what a change did in words (Show changes). Most changes to a small app are things you see, not lines
you read, so the quickest answer to "what did that do?" is to look at both at once. Image-comparison sliders are a familiar
pattern; here the two sides are live copies of the app at the same size, with the same start data, and the before side is
named by your own words for the change.

References (same set as Point at your app):
- Panze, "AI App Builder Workspace (Agent + Code Editor)", https://dribbble.com/shots/27602401
- marked.dev, AI tag, https://marked.dev/explore?tag=ai

## Safety

The before version runs in a second copy of the same sandboxed preview document (opaque origin, the same sandbox flags and
CSP), with no channel back to Builder. While comparing, a layer over both copies takes the pointer, so neither app is
pressed. No capability or permission is added.

## Code

- `apps/builder/src/core/compare.ts`: the setting, the version before (`beforeOf`, from the head turn's parent snapshot),
  the line's keys and the label.
- `apps/builder/src/ui/PreviewPane.tsx`: the Compare button and `CompareLayer`.
- `apps/builder/src/ui/App.tsx`: reads the switch and hands the stage the version before.
- Tests: `apps/builder/test/compare.test.tsx`.
