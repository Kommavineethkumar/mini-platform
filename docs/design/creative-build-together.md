# Build an app together (Creative and Builder, Labs)

**Switches:** Creative setting `labsTogether` ("Build an app together") and Builder setting `labsTogether` ("Build together
from Creative"), both in Settings › Labs, both off by default. The session needs Creative's switch on for everyone who should
see the stage; the one person whose Builder builds needs both.

## What it does

A build session in Creative (the To build, Building and Done lanes) can make one app together, live, with everyone watching.

1. **Someone takes the bench.** One person in the session runs Builder on their own device and presses **Build on my
   Builder**. Everyone sees the bench above the lanes: that person's face, "Builds on Ana's Builder", and the app's name once
   there is one. Only that person's Builder ever builds, and only what they press **Build it** on. If they leave, the bench
   says so and anyone else can take it.
2. **One person steers at a time.** The wheel is a soft ring around one face in the bench row: "Kenji is steering". The
   steerer chooses what gets built next from the To build lane. The card with the most votes carries an **Up next** ribbon,
   so the group's choice is the default, and the steerer can pick another card or write their own words. **Send to build**
   puts the ask on the stage for everyone; the card moves to Building.
3. **The bench says yes.** On the bench person's screen, a calm sheet slides up: "Kenji sends: *A packing list with a checkbox
   per item* · **Build it** · Not this one". Someone else's words never run on a person's Builder without that person's press.
   Not this one puts the card back in To build with a quiet "Not built this time".
4. **Everyone watches it build.** The stage shows what Builder is doing, as it does it, for everyone in the session:
   - the steps Builder planned for this change, as a row of small tickets (the current one lit, done ones ticked), from
     Builder's own plan (Steps made for each build), never on a timer;
   - one line at a moving Builder pointer: "Changing the heading “Packing list”" (from Watch it work's reading of the reply);
   - a sketch of the app's screen that grows part by part, headings as text, buttons as pills and fields as boxes, in page
     order; a part that is new since the last look glows in, and a part that is gone folds away.
   When the change is in, the stage rings once ("Built · turn 3"), the card moves to Done with a small "Built together" mark,
   and the wheel turns: the ring glides from the steerer's face to the next person's ("Your turn to steer, Jun").
5. **Point at a part to change it** (milestone 2). Press a part on the stage sketch and a card about that part starts in To
   build, tied to it (Creative's card `about`), with a numbered pin on the part. The loop is: point, write, vote, steer, build.
6. **Made together** (milestone 3). The stage keeps a short log of the turns (what was asked, who steered, when). Finishing
   shows the app's name with everyone who wrote, voted or steered a built turn: "Made together by Ana, Kenji and Jun".

Stop: the bench person, and only they, can press **Stop** on the stage while Builder builds; Builder stops that turn and the
stage says "Stopped. Nothing changed", like Watch it work.

## How it travels

- **Creative ↔ Builder, on the bench person's device only:** the frame link `work.together.builder` (`@mini/sdk`
  `workTogether.ts`). Builder serves it while its switch is on; Creative asks `build` with `{ turn, ask, session, by, fresh }`
  after that person's press, and `stop` with `{ turn }`. Builder publishes what the session should see: the phase, the app's
  name, the planned steps and the one in progress, one line of what it is changing, and the app's parts (words only). Nothing
  about the person's other apps, files, code or keys is ever published. If Builder is not open, Creative offers **Open Builder
  beside** (a pane) and waits for the link.
- **Bench → everyone:** the bench person's Creative copies that state into the session's room (entry `tg:live`), at most once
  a second and at once on a change of phase. Everyone else draws the stage from the room: no one else needs Builder.
- **The session's own entries** (Creative's model, strict like every other item): `tg:bench` (who builds), `tg:wheel` (who
  steers), `tg:ask` (the ask on the stage, its card and turn), `tg:live` (the mirrored stage) and `tg:log` (built turns, at
  most 24). Names are the session's own people; only the steerer's first name and the ask's words go to Builder.

## References, and how it goes further

Vinny's "Apps made together" prototype (an app builder page with teammates' cursors, comment pins, a helper that adds blocks
from a prompt, "Kenji is editing", and a home feed of live building rooms) is the reference. It shows several people editing
one canvas at once. Mini goes further in three ways:

- **The group decides, then one hand moves.** Instead of six cursors fighting over a layout, ideas are cards, the group
  votes, and the wheel makes turn-taking visible and fair: everyone gets to steer, and the ring moving to your face is the cue.
- **Builder is the one editing, in the open.** The reference's "Kenji is editing" outline becomes Builder's own plan and pointer,
  seen by the whole room at once. Nothing on a timer: every tick on the stage is something Builder really did.
- **Credit is built in.** The app remembers who shaped it, turn by turn, and says so.

## Honesty and safety

- Nothing builds without the bench person's own press, on their own device. No agent permission is widened: Builder does
  what it does when that person types an ask.
- What leaves Builder is words: step names, part words, the app's name, one line of what it is changing.
- With reduced motion, the ring jumps, parts appear without glowing in and the pointer does not glide.
