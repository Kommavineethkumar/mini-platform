# Rolling numbers

On by default (visual polish; it follows Settings › Appearance › Motion).

## What it does

A count that changes rolls to its new value the way an odometer turns. Only the characters that changed move: they slide
in from below when the number went up and from above when it went down, and the higher places start a moment after the
units, so the change ripples. A number that is simply there never moves, and nothing moves while the window is hidden.
Reduced motion dips the changed characters' opacity instead; with motion off nothing moves.

The text is always the number's own text, one span per character, so what a screen reader reads, what is copied and what
a test sees is exactly the value. The animation leaves nothing behind when it ends or is interrupted.

## Where it is used

- **Sidebar app badges**: the new-items count on a pinned app (it still takes its one small pop, `useBump`).
- **Agent run details**: the big step counter ("3 of 7" while a run goes, "12 steps" once it ends).

Other places can use `RollingNumber` from `@mini/kit` for any short figure that changes while you watch.

## Where the idea came from

affectUI's **Number Ticker** and the rolling digits on its Stat Card and Usage Meter (ideas only; no art, code or wording
taken). Mini's version moves only the characters that changed, which reads calmer than a whole figure spinning, and keeps
the text identical to the value so nothing that reads the page has to know it is animated.

## Where it lives

- `ui/kit/src/roll.tsx`: `RollingNumber`, and `roll`, `changedFromRight`, `rollWay` for other uses. Tests in
  `ui/kit/src/roll.test.tsx`.
- `ui/shell/src/frame/Sidebar.tsx`, `apps/agent/src/ui/RunView.tsx`: the two places it is used.

## Not yet seen

Not yet tried in a live Mini: how the roll reads at the badge's small size, and whether 0.6em of travel is right there.
