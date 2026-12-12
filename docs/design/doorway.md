# Doorway

Labs, off by default: Canvas `labsDoorway` ("Doorway") and Creative `labsDoorway` ("Doorway in Creative"), both in
Settings › Labs. The kit holds the one implementation (`ui/kit/src/doorway.tsx`, model in `doorwayModel.ts`, looks in
`doorway.css`), so any app with a shared room can use it.

## The reference

A motion post of a team card: the avatars of a team unfold from a stack into a list, people added at the bottom slide
into it, the "3 online / 7 members" counts roll to their new numbers, and the card grows on a spring.

## What Mini does with it

The reference animates a list someone opened. In Mini the list changes on its own, because people really arrive and
leave a shared board while you work, often several at once and over a flaky connection. So Doorway is about presence
changes, not about opening a card:

- **Unfold.** The people already here when you open a board or the People list unfold from the first place, a beat
  apart, as in the reference. Nothing is announced: nobody arrived.
- **Step in.** A newcomer pops in at the end of the stack (or slides into the People list) with a ring that blooms once
  in their own colour. Everyone else keeps their place and makes room on a spring.
- **Waves.** People who arrive close together come in as one wave, a beat apart, even when the room reports them one
  at a time, so five people joining at once read as a line, not a flash. A wave never waits more than six beats.
- **Ghosts.** Someone who leaves does not vanish. Their chip turns hollow (their colour as an outline, shape glyph and
  initials kept, so it never relies on colour) and the People list says "left", for six seconds. Then it folds and the
  gap closes on a spring.
- **Coming back.** A return inside those six seconds, on the same session or a new one, is a return: the ghost fills
  in again with one pulse. A dropped connection never makes someone blink out and walk in again, and it is not
  announced, because for everyone else nothing changed.
- **Pointers have a doorway too (Canvas).** A teammate's pointer flies out of their chip in the header onto the board
  where they are, and flies back into their chip and fades when they leave. Between network updates the pointer follows
  on a quick spring instead of jumping from sample to sample.
- **While you were away.** A frame that is hidden (a parked pane, a background window) keeps the changes instead of
  playing them to nobody. When you look again it says once, in a quiet line beside the stack, what changed net of the
  comings and goings in between ("While you were away, Asha joined, Ben left and Chen came and went."), and the
  arrivals replay as a wave.
- **Order that moves (Creative).** In the People list, anyone whose place changes, because a hand went up or the host
  changed, travels to their new row instead of jumping.
- **Counts roll.** The "+N" past the stack's limit rolls up when it grows and down when it shrinks, and counts only
  people still here (ghosts never count).

## Motion, theme and access

- Every move is a spring from the kit's `spring.ts` (the one Glide moved there). Two named springs were added there:
  `pop` (a small thing arriving, one soft bounce) and `follow` (a pointer between updates).
- Reduced motion (Settings › General › Motion, else the system): nothing travels, blooms or rolls. People appear, turn
  into a ghost and go in place, and every change is still announced.
- Theme: colours come only from tokens, each person's `--peer-N` hue, `--ground`, `--muted` and `--faint`, so light,
  dark, every theme pack, custom packs and packs published to the organisation through the portal all restyle it. A
  pack can set its own token `x-arrival` to colour the ring that blooms around a newcomer (each person's own hue
  otherwise); pack tokens reach app frames through the `pack` message. Forced colours draws the ghost as a dashed outline.
- Words: each change is announced in a polite live region ("Asha and Ben joined. Chen left."), including the "while you
  were away" line. Ghost chips and rows are hidden from assistive technology: they are no longer here.

## Not built, and not checked

- Board bots (Tag a bot on the board) do not join a board's presence today, so they have no doorway; if they ever do,
  they arrive like anyone else.
- Not seen in a running Mini or a real browser, and never with several real people on one board: the springs, the
  pointer's flight from the chip and the replay are checked as markup, phases and words in tests with fake timers.
