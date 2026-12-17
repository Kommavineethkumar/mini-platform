# Try another way (Builder, Labs)

Turned on with the Builder setting `labsAnother` (also in Settings › Labs). Off by default.

## What it does

Under the change on show in Builder's chat there is a **Try another way** button, and the What changed sheet of any earlier
change has **Try another way from here**. Either one asks first:

- which name the copy will get, for example "Tally (another way)", and that the app you started from stays as it is;
- which version it starts from, when that is not the newest one;
- an optional direction: four chips (Calmer, Bolder, Simpler, More playful) fill the box with a plain ask, or you write your own.

**Make the copy** saves the open app, makes a new app with everything it holds (its files, surfaces and look) and the chat up to
that version, and opens it. With a direction, **Make the copy and ask** also sends the direction in the copy, so the new app
starts changing at once. The original is never touched, and the copy's own Undo still walks back through the turns it kept.

## Where it comes from

Lovable's Remix and the "try a variation" step most no-code builders have: duplicate a project to explore without risk. Builder
already had Undo and Go back to this version, which move back along one line. This adds a second line from any point on it.

## What Mini adds

- **A question, not a duplicate.** Lovable's Remix makes an identical twin and leaves you to think of what to change. Here the
  copy is made with a direction, so trying "what if it were bolder?" is one press, and the copy's name says which way it went.
- **From any version.** A copy can start from an earlier change (from What changed), which makes "go back and try that
  differently" safe: nothing after that point in the original is lost.
- **Plain names.** "Tally (bolder)" in Your apps tells you which copy is which without opening them. A copy of a copy is
  renamed, not stacked: "Tally (bolder)" copied calmer becomes "Tally (calmer)".

## Limits

- Only html apps made in the chat. A page made in the visual editor has no turns to copy from.
- A version whose source was pruned from the history (very long chats) can't start a copy; the button is left out there.
- Not seen running in a live Mini yet: checked with the unit and screen tests in `apps/builder/test/another.test.tsx`.
