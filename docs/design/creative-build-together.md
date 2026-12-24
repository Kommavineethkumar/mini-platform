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
5. **Point at a part to change it.** The loop is: point, write, vote, steer, build. It reuses Trail's card about a part
   (`aboutPart.ts`, `AboutChip.tsx`, the card's `about`), with no mechanism of its own:
   - **Point.** Where the person can write (not view only, not once the session ended), each part of the stage sketch is a
     button, "Write a card about the button “Save”". Pressing it does exactly what a press on Trail's sketch does in a review
     (Session's `startAbout`): the To build lane's add field takes the focus holding that part ("Add something to build, about
     the button “Save”") with the part's chip, which can be taken off; nothing is written until the person posts the card, and
     the card keeps the part. While that card is being written, the part on the stage keeps a dashed outline. The parts give
     under a press (the kit's press scale) and lift a soft accent edge under the pointer.
   - **Pins.** Every card in To build or Building (not Done) about a part on the sketch puts a small numbered pin on that part's
     corner: how many such cards there are, "2 cards about this" in words. One pin per kind and words, on the first part with
     them. A pin springs in when it appears and again when its number changes. Pins show in view only too, where the parts
     are only a picture. The pin sits beside the part, never inside it: the part Builder is changing now (the one the doing
     line quotes, "Changing the button “Save”") breathes a soft accent ring of its own, and a new part's glow stays on the
     part.
   - **Steer and build.** Up next, the cards to choose from, the ask on the stage and the bench person's sheet show a card's
     part as its chip ("About: Button “Save”"). The ask keeps the part (`about` on `tg:ask`), and Builder hears it the way its
     own "Change this" says a note on a part: "On “Save”: make it bigger" (cut to the link's 1200 characters from the end, so
     the part always goes).
   - **Built.** The log keeps the part of each built turn; once the stage says that turn is built, the part it was about rings
     once, in the colour the stage rings Built in. Creative's Trail lab need not be on for any of this: in a build
     session, Build an app together alone keeps the part and shows its chips.
6. **Made together.** The app remembers who shaped it, and says so.
   - **Credits.** From the built turns (`tg:log`), the session works out everyone who wrote a built card, voted on one or
     steered a built turn, and the bench person, whose Builder built it (together.ts `creditsOf`). Each person once, in the
     order of their first contribution (the earliest time the session holds for anything they did; ties by id, so every
     screen agrees), at most 24. Only the session's own people: a card an app wrote credits nobody. Each is said by first name,
     or by whole name where two people credited share a first name. Once a turn is built, a quiet line under the app's name on
     the stage says it: "Made together by Ana, Kenji and Jun", past five names "Ana, Kenji, Jun, Mia, Leo and 2 more", with
     every name in its title and label.
   - **Finish.** The bench person or the steerer (where they can write) sees a quiet **Finish** on the stage once a turn is
     built and nothing is building. It writes `tg:done` (the log's last built turn and who pressed it) and nothing else: no
     card moves or changes, and Done cards keep their "Built together" mark. Everyone with the session open then sees the
     finish moment: the stage unfolds, "Finished" fades in, the app's name lands large with a small spring, the sketch of its
     last screen settles in part by part, the faces of everyone credited pop into a row one beat apart over one soft bloom of
     accent light, then "Made together by …" and "Built on Ana's Builder". No confetti: the people are the celebration. After a
     moment it settles to a small **Finished** mark beside the app's name, the credits line, and **Keep building** for the
     bench person or the steerer, which takes `tg:done` away. While finished there is no Up next, no steering line and no Pass.
     A session that was already finished when it opened simply shows Finished. View only sees it all and presses nothing.
   - **The credit goes into the app.** Only on the bench person's own press of Finish, on their own device, and only when their
     Builder offers it (work.together 1.1's `credit` feature), Creative sends `credit` with `{ turn, names }`: the credits'
     names, words only. Builder (its switch on) keeps them with the app the session built there last, on that device, and says
     them in one quiet line under the app's name on its working screen: "Made together by Ana, Kenji and Jun". When the steerer
     presses Finish, or Builder is not open, or it is a 1.0 Builder, the app simply gets no credit this time; the bench person's
     next Finish sends it.

Stop: the bench person, and only they, can press **Stop** on the stage while Builder builds; Builder stops that turn and the
stage says "Stopped. Nothing changed", like Watch it work.

## How it moves

The person this is for watches the band more than they press it, so every moment is meant to feel physical and calm: springs,
not timed fades; transform and opacity only (the few exceptions are named below); nothing flashy. A moment plays only for a
change that happens while the band is on screen. What is already there when it opens is simply drawn. Each moment is decided
once, when its cause changes (`useMoment` in BuildTogether.tsx), and marked on the element it moves (`data-tg-move`, or a
class), so a redraw neither replays it nor drops it. The rules and timings are in `togetherMotion.ts`, with unit tests, and the
springs are the kit's own (`SPRINGS`), so this feels like the rest of Mini.

- **The wheel turns.** The ring glides along the row from the old steerer's face to the new one on the kit's glide spring,
  measured where each face is drawn (a FLIP). A face joining or leaving on the way only bends its path, and the faces slide to
  their new places (the kit's `useFlip`). The new steerer's avatar gives a tiny lift, a spring nudge of 3 px that comes back by
  itself. On their own screen their line opens in with a gentle slide and says "Your turn to steer, Jun".
- **The bench.** Taking it, the faces and "Builds on Ana's Builder" settle in from a few pixels left, a little small. Leaving,
  a still picture of them folds out softly over their place while the invitation settles in beside it.
- **Sending.** The steerer's words travel to the stage. The ask line starts drawn over the Up next words (or the chosen card, or
  the words they wrote) and glides into place on the glide spring. It moves its real self, so while the line it left closes
  above it, it still lands exactly in place. If either end is off screen, or on everyone else's screen, the ask arrives softly
  instead. A new ask cancels a flight still in the air.
- **The bench sheet** rises from the band's foot on the glide spring (a touch of overshoot). Once answered, it backs away down as
  its slot closes.
- **The steps.** One light sits under the ticket in progress and glides to the next as Builder moves on, its place and width on
  a spring. A ticket ticked while you watch draws its check, short stroke first.
- **The doing line.** Only a change of words moves it, never a publish that repeats them (spacing aside). The old line lifts away
  as the new one rises into its place, one cross-fade with a 5 px shift.
- **The sketch.** New parts glow in and gone parts fold away. Each opens or closes its own row, so the sketch grows and shrinks
  rather than jumping. Many parts at once arrive 40 ms apart, the whole stagger capped at 320 ms. A pin on a new part pops in
  once its part has landed. Two marks on one part play together instead of one silencing the other: a new part being changed
  glows in, then breathes, and a new part a built turn was about glows in, then rings.
- **How a turn ends** gets one quiet moment, played only when it ends while you watch. Built: a soft ring out from the words,
  in Built's colour. Stopped: a quiet ring that closes in and goes. Failed: the words give one small sideways nudge.
- **The band's height.** The steerer's line, the stage and the bench sheet each sit in a slot. A slot opens to its height as its
  part arrives and closes under a still picture as it goes, taking the band's gap in and out with it. The board below eases
  instead of jumping, as with Creative's notices. These slots, the sketch's rows and the check's stroke are the only things
  here that animate anything other than transform and opacity. They follow Creative's own pattern for a slot that opens.
- **Reduced motion**, Mini's Reduced or Off and the system's setting alike, plays none of this. No moment is decided and no mark
  is set. The ring and the light are simply at their places, parts simply appear and gone ones are not drawn, nothing leaves a
  picture, and the finish moment is simply there. Every rule in together.css has both reduced forms. A test holds this, as the
  kit's own motion scan does for the kit.

The shared motion tokens of Creative's motion stream (`--cr-*`, PR 545) were not on main when this was written. The band uses
the kit's tokens and springs only, so adopting those tokens later is a change of values, not of structure.

## How it travels

- **Creative ↔ Builder, on the bench person's device only:** the frame link `work.together.builder` (`@mini/sdk`
  `workTogether.ts`). Builder serves it while its switch is on; Creative asks `build` with `{ turn, ask, session, by, fresh }`
  after that person's press, and `stop` with `{ turn }`. Builder publishes what the session should see: the phase, the app's
  name, the planned steps and the one in progress, one line of what it is changing, and the app's parts (words only). Nothing
  about the person's other apps, files, code or keys is ever published. Link 1.1 adds `credit` with exactly `{ turn, names }`
  after that person's own press of Finish; Creative's range stays `^1.0.0` and it calls `credit` only when Builder's features
  include it. If Builder is not open, Creative offers **Open Builder
  beside** (a pane) and waits for the link.
- **Bench → everyone:** the bench person's Creative copies that state into the session's room (entry `tg:live`), at most once
  a second and at once on a change of phase. Everyone else draws the stage from the room: no one else needs Builder.
- **The session's own entries** (Creative's model, strict like every other item): `tg:bench` (who builds), `tg:wheel` (who
  steers), `tg:ask` (the ask on the stage, its card and turn), `tg:live` (the mirrored stage), `tg:log` (built turns, at
  most 24) and `tg:done` (finished, at the log's last built turn). `tg:done` is an entry of its own rather than a field on the
  log, so a press of Finish never races the bench's write of a built turn (each writes a whole entry); it counts only while its
  turn is still the log's last, so a turn built after it reopens the app by itself. An ask and a built turn from a card about a part keep that part (`about`: its kind and words only). Names are the session's own people; only the steerer's first name and the ask's words go to Builder.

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
- What leaves Builder is words: step names, part words, the app's name, one line of what it is changing. What goes to Builder
  of a card about a part is that part's words, never who wrote the card.
- What goes to Builder for the credit is first names only, and only from the bench person's press: never ids, never who
  voted for which card.
- With reduced motion, the finish moment is simply there, still, and settles the same way; the ring jumps, parts appear without glowing in and the pointer does not glide; pins simply appear, the
  part being changed keeps a still ring, and a built part's ring stays still instead of spreading out (see How it moves).
