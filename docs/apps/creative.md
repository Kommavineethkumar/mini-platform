# Creative

A per-app guide for Creative, in the style of [`canvas.md`](canvas.md). It describes what Creative on this branch does, how to reach each feature, every keyboard shortcut, and the rules a contributor must keep. Controls are named as the app shows them, in `code` style.

Creative runs live sessions for a workspace or project. One screen lists the sessions; the other is one session, a board of cards that people sort into lanes and vote on while they are together.

A few words used throughout. A **session** is one board with its own room. Its **kind** (`Meeting`, `Brainstorm`, `Build session` or `Review`) decides its three lanes. A **card** is one short piece of text in a lane. The **live session** is what starting a session adds: a host, a timer, raised hands, reactions and one card put on screen for everyone. A **view-only** member can read the board and the recap, and copy, but cannot write.

## The list of sessions

The first screen is headed `Creative`, with `Live sessions in <project or workspace>` under it (`Live sessions on this device` in a personal workspace).

- **Sections.** `On now` (sessions from the Schedule whose time is now), `Coming up` (soonest first) and `Earlier` (most recent first). A session started here has no times and counts from when it was made.
- **Rows.** Each row shows the title, the kind with its icon, and when: a planned session says `In 12 min` with its times once it starts within the hour, before that `Today`, `Tomorrow` or its date (the exact date is in the tooltip). A session on now also says `Live`, how long it has left (`12 min left`) and `Join`. A session where you left a card half written, new or being edited, says `Unfinished card` (kept until Creative is closed). The `x` at the end of a row removes it from the list; view-only members have no `x`.
- **Long lists.** A section shows 8 rows, then `Show N more`. Once the list holds more than 8 sessions a `Search sessions` field appears. It matches every word of the query in a title, in any order, ignoring case and accents; a search that leaves 16 rows or fewer shows them all. Escape clears it.
- **Starting a session.** Type a title in `New session`, choose the kind under it and press `Open session` (`Starting…` while it works). The field's placeholder suggests a title such as `Brainstorm · Dec 16`; pressing `Open session` with the field empty uses it. The kind last chosen is remembered on this device. N outside a field goes to the title, which shows a small `N` while it is empty.
- **Keyboard shortcuts.** The keyboard button in the header, or `?` outside a field, opens a sheet listing this screen's keys.
- **An empty list.** `No sessions yet` offers four start cards, one per kind (`Open Brainstorm` and so on). One press starts a session of that kind, with the title typed above, or with the suggested title. The keyboard starts in the title field.
- **When a start fails.** `Could not start. Try again.` shows beside the form, with a second sentence when the cause is known (offline, no access, or a list that takes no more sessions). What was typed stays.
- **Undo.** Removing a row shows `Session removed from the list` with `Undo` for 6 seconds. The time stands still while the notice has the keyboard. Undo puts the row back where it was and gives it the keyboard.
- **View-only.** The form is replaced by `You can join the sessions here. Your role cannot start one.`
- **Sent from another app.** Schedule's `Join in Mini` opens a session directly and adds it to the list. A link Creative cannot read shows a banner asking for a new link.

Coming back from a session, the keyboard returns to that session's row, or to the title field if the session was started from the form.

## A session

### The header

`All sessions` (the back arrow), the title, the kind and a tally (`12 cards · 5 votes`). A view-only member also reads `View only` there. People who can write rename the session by pressing the title, or F2 on it; if someone else renames it meanwhile, the draft stays and Save waits until they look. Beside the title, a quiet word says `Saving…`, `Saved` or `Not saved`, only when a save is slow or fails.

On the right: who is here (up to four faces, then `+N`, which opens People), the connection pill, and `More`. `More` holds, when they apply: `Copy summary`, `Put on a board`, `Make an app from this` (see Hand-offs below), `Show votes` (while votes are hidden, for whoever runs the session), `Show people` or `Hide people`, `Voting` (for whoever runs the session), `Keyboard shortcuts`, and, once a card has a vote and votes are not hidden, the order `Oldest first` or `Most votes first`, which this device remembers for each session.

### Lanes and cards

Each kind has three lanes, and a card always starts in the first:

| Kind | Lanes |
| --- | --- |
| Meeting | Agenda, Notes, Actions |
| Brainstorm | Ideas, Shortlist, Decided |
| Build session | To build, Building, Done |
| Review | Works well, Questions, To change |

- **Adding.** Each lane has an add field at its foot (`Add an idea` and so on). Enter adds the card and keeps the keyboard in the field; Shift+Enter starts a new line. The field grows to about six lines. A card holds up to 500 characters, and the field counts down from 20 left. Pasting a list offers `Add N cards`, one card per line, in the order of the list. A long list goes in groups of 25 (`Add the first 25 of 40 cards`, then `Add the last 15 cards`), and what is left stays in the field. Enter adds what is in the field as one card, unless the list is too long for one card: then it adds the cards. Words typed and not added yet are still in the field when you go to the list, or to another session, and come back; so is an edit of a card that you have not saved or cancelled, open on its card. If the card was deleted meanwhile, your words show in a notice to copy.
- **First cards.** While the board has no cards, some lanes offer suggested first cards (for a brainstorm, `What if we…?`). One press adds it as an ordinary card. Once the board has a card, an empty lane shows one quiet line saying what belongs in it.
- **On a card.** Its label, if it has one, the author, the vote button with its count, and the card's `⋯` menu. Marks may show: `On screen`, `New` (someone else just added it, for 3 seconds), `Moved here`, `Top` (the clear leader by votes in a lane of 3 cards or more) and `Saved`. A long card folds behind `Show more`.
- **The card menu.** Who voted (`Voted by Asha, Ben and 4 others`), then `Put on screen` or `Take off screen` (the host, while the session runs), `Edit`, `Copy` (its words; left out while `Card stacks` is on, when the key still does it), `Label`, `Move to <lane>` for each other lane, and `Delete`.
- **Labels.** A card can carry one label: `Idea`, `Question`, `Risk` or `Action`. It shows at the top of the card as a small chip with its icon and word (colour is never the only signal). `Label` in the card menu opens the four labels and `No label` in place, with `Back`; L on a card steps to the next label and, after `Action`, back to none. The summary and the recap name each card's label. Cards written before labels existed have none.
- **Keys.** With the keyboard on a card, 1, 2 or 3 moves it to that lane, Delete deletes it, and Ctrl+C (Command+C on a Mac) copies its words, for people who can only look too; the card says `Copied` (see [Keyboard](#keyboard)).
- **Delete and Undo.** `Card deleted` with `Undo` for 6 seconds. Undo brings the card back with its votes and gives it the keyboard. A deleted card, whoever deleted it, folds away where it stood (it fades and shrinks a little) while the cards under it close the gap; a card moved to another lane does not. A picture of the card does this, so nothing in it can be pressed or is read out, and when more than 3 cards go at once they simply go.
- **Moving and Undo.** A card moved to another lane, from its menu, with a key or dragged, shows `Card moved to <lane>` with `Undo` in the same place for 6 seconds. Undo moves it back, with the keyboard; a stack goes back whole (`Card stacks`, Labs). If someone else has moved or deleted the card meanwhile, their change stays and the notice says so. Only the latest step, a move or a delete, can be undone.
- **Finding a card.** Once the board holds more than 12 cards, a `Find a card` search shows over the lanes (S goes to it), with a chip for each label in use and its count. It matches every word in a card's text or its writer's name, in any order, ignoring case and accents. The lanes then show only the cards that match, on your screen alone (`2 of 9` beside the lane, `3 of 24 cards match` under the search; `No matches in this lane` where there are none), and stacks lie flat. Enter goes to the first card found; Escape clears the words, then the label. A card you add meanwhile always shows. The recap and the summary stay whole.
- **Drag.** With a mouse or a pen, a card can be dragged onto another lane. Lanes that take it are marked, the one under the pointer says `Drop here`, and a line shows where the card will stand. A lane's list scrolls when the card is held near its top or bottom. Escape calls the drag off. A drop does what `Move to` does, and the status line says `Moved to <lane>.`

### Voting

By default anyone who can write votes once on as many cards as they like. Whoever runs the session (the host while it runs, else anyone who can write) can change that in `More`, `Voting`:

- **A vote limit.** `No vote limit`, `3 votes each` or `5 votes each`. With a limit, a line above the board shows a dot for each vote (filled once given) and `2 votes left` in words. With none left, a vote not given is drawn dashed and stays pressable: pressing it says `You have used all 3 of your votes. Take one back to vote for another card.` in that line and to a screen reader, and votes nothing. A vote can always be taken back. A vote for a deleted card is free again; a limit lowered below the votes given leaves them where they are.
- **Hidden votes.** `Hide votes until I show them` hides every count: each person's vote button says `Voted` on their own votes and nothing on the others, the header tally and `Top` marks leave votes out, the cards keep the order they were written in (`Most votes first` is not offered), and the recap and summary leave counts out. The line above the board says `Votes are hidden until they are shown.`, with `Show votes` for whoever runs the session (also in `More`). When they are shown, the counts roll in one card after another (not under reduced motion), and everyone hears `Votes are shown.`

The rules are one entry of the session's room (`rules`, validated in `model.ts`), so they reach everyone like a card does; the last person to set them wins. The room itself does not check who set them: the controls are offered only to whoever runs the session.

### One lane at a time

At 760 px wide or less, the board shows one lane at a time, with a row of lane tabs above it (each with its card count). Swipe the board sideways with one finger to go to the next or previous lane. A card you move to another lane is followed there.
With `Life on the lane tabs` (Labs) on, the hidden lanes' tabs also show who is there and what is new.
With `Within thumb reach` (Labs) on, a small dock at the foot of the screen holds the lane before and after, `Add a card` and, once live, Raise hand.

### Touch

- When a finger is the only pointer (no mouse, trackpad or pen), cards are not draggable; the card menu's `Move to` moves them. With `Move cards by holding them` (Labs) on, holding a card carries it.
- On a touch screen, every Creative control, the live bar's controls, the filter chips and the rows of the card, session and reactions menus are at least 44 by 44 px. The card menu button is always visible. In a narrow lane the vote and the menu move to their own line.
- When the on-screen keyboard opens, the add field or the card being edited is scrolled back into sight.

### The live session

The board works without starting anything. Above it, a section says `This session has not started.` For someone who can start it, `Start session` adds a timer, raised hands and reactions. Others read `The host starts it. You can add cards while you wait.` (or `The host starts it.` when view-only). If starting fails: `Could not start the session. Try again.`

Before it starts, the section reads `Starting adds a timer, raised hands and reactions.`

While it runs, the live bar shows `Live`, the title, the kind and the running clock, and who hosts. Everyone has `Raise hand` and `React` (five reactions behind one button). The host also has `Timer` and `End`, which asks `End for everyone?` with `End session` and `Keep going`. When the host has left, someone can `Take over as host`. The raised-hands count opens People.

- **Time left.** A session from the Schedule shows how long is left (`12 min left`) with a thin line that shrinks, then `Almost out of time` under 2 minutes (its clock icon breathes softly, never flashing) and `Time is up` at the end.
- **On screen.** The card the host puts on screen shows above the board under `On screen for everyone`, with `Full view` and, for the host, `Take off screen`. Another card put there fades in over the old one.
- **Full view.** Shows that card big over the whole window, with its vote. It follows the host. If the host takes the card off screen, Full view closes and says `The host took this card off screen.`
- **People.** A column beside the board (below it on a phone) lists everyone here, with `Hand up` beside raised hands. It shows while the session runs or someone else is here, unless the person chose otherwise in `More`.
- **Reactions.** A reaction from someone else rises near the board and fades, at most three at once.
- **The end.** The start section comes back as `This session has ended.`, and the host can `Start again`.

### Recap

Once the board has cards, a folded `Recap` sits under it. Open, it shows `Most votes` (the three cards with the most votes, with their labels, lanes and counts), then `By lane`: each lane with its card count and its cards, most votes first, with labels and counts (five a lane, then `Show N more`, which opens the rest in place, and `Show fewer`), and the total. The small copy button beside a lane's count (`Copy Actions`) copies that lane alone, as it reads in the summary, and says `Copied Actions`. `Copy summary` (the recap's main button) copies a Markdown outline (title, kind and day, then each lane with its cards, most votes first, each with its label as `Risk: …`) and reads `Copied`. If the clipboard is refused, it says `Could not copy. Select the text instead.` and selects the recap. `Save as file` hands the same outline to the downloads as `<title>.md` (`Sent to your downloads`), or says `Could not save a file here. Copy the summary instead.` `Copy summary` in `More` copies the same outline. While votes are hidden, the recap and both outputs leave the counts out. When a session ends, the recap opens by itself once per session in each tab.

### Hand-offs to Canvas and Builder, and from them

One press hands a session's work to another app, with the same words and icons Canvas and Builder use
([cross-app flow](../design/cross-app-flow.md#canvas-creative-and-builder)). Nothing of who wrote or voted leaves Creative.

- `Put on a board` (`More`, and the recap's foot, once the board has cards) opens Canvas and puts the session there: the title,
  a frame per lane named for it, and a sticky note per card with its label word first (`Risk: …`), most votes first and
  `3 votes` on the note. While votes are hidden, no count goes and the cards keep the order they were written in.
- `Make an app from this` (`More`, the recap's foot, and each card's own `More`) opens Builder's Start screen with the prompt
  box filled in: for the session, a sentence and the cards as an outline, the lanes that say what to build first (Decided, To
  build, To change, Actions); for a card, its words. Builder makes nothing until the person presses `Make it` there.
- When Canvas or Builder is not installed or is turned off, the session says so in its message line, with what to do. Where
  Creative may not read the list of installed apps, it opens the other app anyway and its own line says nothing: the shell
  says so if the open is refused.
- `Start a session about this` (Canvas, with a frame or shapes selected) and `Get feedback in a session` (Builder) open the
  `Start a session about this` sheet here, over the list of sessions (a session that was open stays as it is, listed there, and
  comes back on `Cancel`): `From Canvas: <name>` with `Open in Canvas`, the title, the kind (Brainstorm unless
  the other app chose, Review from Builder) and the starting cards, each ticked so any can be left out. Nothing is added until
  `Start session`; `Cancel` changes nothing. Started, the kept cards go into the first lane as the person's own (`3 cards from
  Canvas added to Ideas.`), and the header says `From Canvas: <name>` with the way back for as long as Creative stays open.
  A send Creative cannot read, or one sent more than 10 minutes ago, is said on the list and offered nowhere; the same send is
  offered once.

### Labs: Cards light up with votes

Off by default. Turn it on in Settings › Labs (`Cards light up with votes`) or in Creative's own settings. Cards then glow in the session's colour as they gather votes, in four steps against the most-voted card on the board, which is always the brightest; the count stays in words on the vote button. A vote that lands flicks the card once. The first three people who voted show as small faces on the card's top edge, in the colour they have in the header (a steady colour of their own if they are not here), with `+N` for the rest; the faces are pictures only, since the vote button and the card's menu already say the names. While any card has a vote, `More` adds `Dim cards without votes`: on your screen only, the cards nobody voted for fade back so the lit ones stand out; a dim card comes back under the pointer or the keyboard, and the card on screen is never dimmed. While a session's votes are hidden the lights stay off and the faces are not shown, since either would tell what the counts hide; they come on when the votes are shown. Under reduced motion there is no flick and the faces simply appear; under forced colours a lit card keeps an edge that thickens with its light.

### Labs: Catch up on a session

Off by default. Turn it on in Settings › Labs (`Catch up on a session`) or in Creative's own settings. Opening a session you have been in before shows one quiet line over the board: the faces of who added things, then `Since you were here: 3 new cards and 5 votes, from Asha and Ben.` The new cards are marked `New`, and cards with new votes say how many (`2 new votes`). `Show me` walks through them one at a time in board order: each press brings the next card into sight (its lane first on a narrow window), lights a ring round it for a moment and says it in the status line, while the keyboard stays on the button; the button then reads `Next (2 of 3)`, and `Done` closes the line. The `X` dismisses it at once. Only other people's cards and votes count, cards that have since left the board are skipped, and while the votes are hidden they are left out of the line and the marks. A first visit says nothing. When you were last here is kept on this device only (local storage), set when the board loads and again as you leave or hide the window; nothing is sent to anyone.

### Labs: Comment pins

Off by default. Turn it on in Settings › Labs (`Comment pins`) or in Creative's own settings. A `Comment` pill sits at the foot of a session's board, with the number of open comments beside it. Press it (or `C`), then choose a card or a spot in a lane, and write: a small pin in your colour drops there for everyone in the session, with a ripple where it lands. `C` on a card that has the keyboard comments on that card at once; `Escape` stops placing.

Open a pin to read its short thread and reply (`Enter` sends, `Shift+Enter` is a new line). Type `@` to mention someone: the names of people in the session and in the thread come up, and the person you mention sees the pin glow and gets a note. While someone is writing a reply, three dots show on the pin and `Ana is replying` in the thread. A new reply gives the pin a little wiggle and a dot until you read it. `Resolve` lets the pin go in a burst of its colour and takes it off the board; it stays in the list, where `Open again` brings it back. A thread only you wrote in can be deleted.

A pin on a card sits on the card's corner and follows it when it moves lane; a pin on a spot keeps its place in its lane. Pins closer than a fingertip gather into one round bubble with their count, which fans them out when pressed, and pins a lane has scrolled away wait at its edge (`2 comments below`). The number beside `Comment` opens the list of every comment, ones that mention you or have news first, with the resolved ones behind `Show resolved`. Comments are kept in a room of their own beside the session (`p.<session>`); which ones you have read is kept on this device only.

### Labs: Card reactions

Off by default. Turn it on in Settings › Labs (`Card reactions`) or in Creative's own settings. Each card gets a `React` button beside its vote (it shows with the card's menu: under the pointer, with the keyboard in the card, and always on touch). It opens one row of the same five marks a live session's reactions use, Agree, Applause, Love, Laugh and Not sure, so a session has one set of reactions; Left and Right move along the row as well as Up and Down. A reaction shows as a small pill under the card's text with its count; yours is pressed and on the session's colour. Pointing at a pill says who reacted (`Agree: Asha, Ben and you`), and a screen reader hears the same with what pressing does (`Press to add yours.`, `Press to take yours back.`). Pressing a pill adds yours or takes it back, and the status line says so. Reactions are kept apart from the votes: they never count toward a vote limit or the order by votes. While the votes are hidden, each person sees only their own reactions, because a heart can give a favourite away as surely as a count; everyone's come back when the votes are shown. A deleted card takes its reactions with it, and its Undo brings them back. People who can only read the board see the pills but cannot press them.

The recap then gives a few small awards under `Most votes`, headed `Reactions`: for each mark, the card with clearly the most of it (`Most loved`, `Most laughs`, `Most agreed with`, `Most applause`, `Most doubts`), with how many people gave it. A tie names nobody, and a card can win more than one. `Copy summary` and `Save as file` add the same as a `Reactions` section after the lanes. While the votes are hidden there are no awards, in the recap or the summary.

### Labs: Card stacks

Off by default. Turn it on in Settings › Labs (`Card stacks`) or in Creative's own settings. After a busy session a lane often holds several cards that say much the same thing; a stack puts them in one pile under one card, so the lane reads as a few themes, the way sticky notes are grouped on a wall afterwards. To make one, drag a card onto the middle of another (the card under the pointer shows a dashed ring and `Stack here`; over its top or bottom edge the lane takes the card as before), or open the card's menu and pick `Stack onto`, which lists the other cards in the lane, nearest first. A card stacked onto a card that is already in a stack joins that stack, and a stack dropped on another card goes in whole, so a stack is always one card on top and a pile under it. A stack stays in its lane; stacking onto a card in another lane moves the cards there.

The top card shows the edges of the cards under it and a small `2 more like this` button; a screen reader also hears the votes of the whole stack (`3 votes in this stack`, left out while the votes are hidden). Pressing it opens the stack in place: the cards under it follow the top card, set in a little, and pressing it again closes it. Open stacks are yours alone. Each card keeps its own votes, reactions and label. The menu of a card in a stack has `Take out of the stack`, and the top card's menu has `Spread out the stack`; the status line says what happened. A card going into a closed stack slides up under the top card, so you see where it went. Deleting the top card leaves the cards under it on their own, and its Undo puts the stack back; deleting a card in a stack takes it out, and Undo puts it back in. People who can only read the board see stacks and can open them, but not change them. On touch, cards are stacked from the menu.

A stack can carry a name, the theme its cards share. The top card's menu has `Name the stack` (`Rename the stack` once it has one); a short field opens on the card, Enter or `Save` keeps the name, Escape leaves it as it was, and saving it empty takes the name off. The name sits above the top card's words with the stack mark, so it reads as the pile's theme rather than the card's. The recap lists every stack under `Themes`, the ones with the most votes first, then the biggest: its name (or its top card's words while it has none), its lane, how many cards it holds and their votes, which are left out while the votes are hidden. `Copy summary` adds the same list as a `## Themes` section. A name belongs to its top card: deleting that card takes the name with it, and Undo brings both back.

### Labs: Session marks

Off by default. Turn it on in Settings › Labs (`Session marks`) or in Creative's own settings. Each session gets a small mark of its own: a mirrored field of glyphs drawn from the session, in the colour of its kind, with the kind's own glyphs (a brainstorm sparks, a meeting is rings, a build is blocks, a review is lines). Two sessions seldom look alike, and a session looks the same on every device. The mark leads each row on the list and sits beside the title inside the session.

The mark fills in as the board does: one glyph lights for each card, so an empty session is an unlit outline and a session with fifteen cards or more is a full, glowing face. Inside a session the glyph lights the moment a card lands. The list shows each session as full as it was when you last looked at it on this device (kept for the 80 sessions you looked at most recently); a session you have not opened here shows its whole face. The mark also says where the session is in time: a live session's glyphs twinkle, one still to come is faint, and a finished one is still, with no glow. The words beside it (`Live`, the kind, the time) stay as they were, so the mark is never the only signal, and screen readers skip it. Reduced motion stops the twinkle and the coming-up motion.

The idea comes from vibrant.design's [ASCII Glow Focus Cards](https://vibrant.design/feed/kratz70-ascii-glow-focus-cards) by Sean Galt, whose cards carry a glowing generated glyph picture; nothing is copied.

### Labs: Writing round

Off by default. Turn it on in Settings › Labs (`Writing round`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can start a few quiet minutes of writing from More › `Writing round`: `Write for 3 minutes`, `5 minutes` or `10 minutes`. The round is kept in the session, so everyone with the lab on sees it.

While the round is on, the cards other people write in it wait face down at the foot of their lane, in a small pile of card backs that says how many and from whom (`3 cards face down, from Ben and Asha`), never what they say. Your own cards show as usual, and so do cards written before the round. The lane you are writing in is lit warm, like the one desk lamp left on, and the rest of the board dims a little. A line above the board says `Writing round`, how full it is (`7 cards from 3 people so far`) and the time left as a clock; a thin lamp line drains as the time goes and warms in the last half minute. Screen readers hear the time left in words. Whoever runs the session can press `Finish now`, or `Finish the writing round` in More.

When the time is up, the face-down cards turn over into their lanes one after another, in the order they were written, and the session hears it once: `The round is over. 7 cards from 3 people turned over.` Reduced motion shows them at once. Face down is a courtesy, not a lock: the cards are in the session as always, and anyone with the lab off sees them while the round is on.

The idea comes from vibrant.design's [Letterfield Lamp-Lit Writing](https://vibrant.design/feed/sfggeag-letterfield-lamp-lit-writing) by Anirudh Pareek, a warm writing surface where only the words being written are lit; nothing is copied. Mini takes it from one writer to a group: everyone writes on their own before anyone reads, so the first idea in the room does not pull the others towards it.

### Labs: Reveal together

Off by default, and it adds to the Writing round, so turn on both in Settings › Labs (`Reveal together`) or in Creative's own settings. Writing apart is only worth it if the ending is a moment the whole group shares, so this lab makes the round's end one.

While a round is on, a strip under the round's line shows a face for each person here: lifted with a moving pen while they write, filled in with a tick once they are done, faint while they are not writing. A lane someone else is writing in shows a dashed ghost at its foot (`Someone is writing here`, `2 people are writing here`). Nobody sees a word, and a ghost never says who. Each window shares only the lane it is writing in and whether its person is done, through the live session's presence; nothing is saved.

Anyone can press `I'm done`, and `Still writing` takes it back (so does starting to type again). When everyone here is done, at least two people, the round ends by itself: the person who started the round, or if they have gone whoever sorts first, ends it, as long as they can run the session. Otherwise `Everyone is done` waits for whoever runs it.

Every ending, by the clock, by `Finish now` or by everyone being done, ends on the same count: `3`, `2`, `1` over the board, with the face-down piles shivering, and then the cards turn over as before. Finishing early moves the round's stored end to three seconds from now, so every screen counts to the same moment rather than to a message.

Once the cards have turned over, cards from different people that say the same thing light up together for a few seconds, each set in its own colour, with one line naming them (`Asha and Ben both wrote about onboarding`, `4 people wrote about pricing`), and screen readers hear it once. One person's cards alone never make one, a card an app wrote is left out, and an anonymous card is counted, never named.

### Labs: Playful sessions

Off by default. Turn it on in Settings › Labs (`Playful sessions`) or in Creative's own settings. It changes how a live session's reactions and greetings look; nothing new is saved to the board.

A reaction rises from the card its sender is looking at, or from the foot of the board when they are on no card, with their initials on a small chip in their colour. Each kind moves its own way: Agree nods, Applause claps, Love floats up slowly, Laugh wobbles and Not sure tilts and hesitates. The same person sending the same reaction again within a moment and a half does not stack another mark: the one mark pops and counts up (`×2`, `×3`, up to `×9`). At most six marks are in the air at once.

When several people send the same reaction within a couple of seconds (three, or everyone when fewer are here), the separate marks give way to a chorus: one larger mark in the middle of the board, ringed with a dot in each person's colour, with a line under it (`Chorus: 3 people, Applause`). The same reaction cannot start another chorus for a few seconds after.

More › `Wave at everyone` (shown while someone else is here) waves at the room. A small stack of notes at the foot of the screen, at most three, says who waved (`Ben waved at you · Wave back`, `Ben waved at everyone · Wave back`) and who just arrived (`Asha is here · Wave hello`), and says `You waved at everyone` when you wave. A wave that answers yours within twenty seconds is a high five: `You and Ben high-fived`, with two hands meeting, and no button, so two people cannot wave at each other for ever. Each note goes by itself after a few seconds, and stays while the pointer or the keyboard is on it.

More › `Say something` (shown while someone else is here) opens one small field at the foot of the screen: `Say something at your card`. While you write, three dots in your colour sit on the card you are on for everyone; `Say it` or Enter puts your words (one line, at most 80 characters) in a small bubble on that card, or at the foot of the board when you are on no card, for seven seconds. Escape closes the field and takes the dots down, and the keyboard goes back where it was. Nothing said is kept; a screen reader hears each person's note once (`Ben says: Ship it`).

The board celebrates a few group moments: everyone here has added a card (`Everyone's in: all 4 of you have added a card`), everyone here has voted (not while the votes are hidden), and 10, 25, 50 and 100 cards. One line appears at the top with a small spark, and a handful of tiny cards in the colours of the people here pop out of it and tumble away. Each moment shows once per visit, only when a card or a vote makes it true, never for what the board already had when it opened or because someone left. A wave is shared for six seconds and then taken down; people already waving when you open the session are not announced.

More › `Play sounds` (a checked row, off until you turn it on, kept on this device only) adds soft sounds. Each person has a note of their own, taken from their colour in a five-note scale, so a room of reactions plays as a small tune: Agree is a soft pluck, Applause two quick taps, Love a warm rising pair, Laugh three bouncing notes and Not sure a falling bend, and a combo climbs one step with each press. A chorus is everyone's notes at once, a group moment everyone's notes rising one after another, a wave a small hello, a high five two bright taps and a note at a card one soft tick. Turning sounds on plays one hello so you hear what you chose. The sounds are quiet and short, at most one every 90 ms, never while the window is hidden, and silent where there is no audio. Sounds are made on the device; there is no audio file.

Under reduced motion nothing moves: the board's still line says who reacted, a chorus is one still line, the notes, bubbles and writing dots appear and go without moving, and a moment is its line alone. A screen reader hears each note and each chorus once. The marks and the chorus take no pointer, so they never get in the way of the cards.

The idea comes from Vinny's live-building prototype, "Apps made together", where people wave, react and see each other at work; Creative takes it further by putting each reaction where its sender is and letting the room answer together.

### Labs: Move cards by holding them

Off by default. Turn it on in Settings › Labs (`Move cards by holding them`) or in Creative's own settings. It is for touch screens, where a card cannot be dragged.

Rest a finger on a card for about a third of a second. A soft ring gathers round the card while you hold, then it lifts: a copy of it follows your finger a little larger, with a deeper shadow, leaning into the way you move, and the card left in the lane dims. The phone gives one short tap where it can. Lanes the card can go to light up as they do for a mouse drag, and the one under your finger shows `Drop here`.

- Let go over another lane to move the card there, at the end of the lane. Let go in its own lane, or anywhere else, to put it back; the copy springs home.
- With one lane at a time (760 px wide or less), hold the card over another lane's tab for a moment, or at the left or right side of the screen, and that lane opens under your finger. Letting go on a tab moves the card into that lane, and the copy shrinks into the tab.
- Near the top or bottom of the board it scrolls, faster nearer the edge.
- With Card stacks on, the middle of another card puts it into that card's stack (dashed outline), as dropping one card on another does with a mouse.
- A finger that moves before the hold is a scroll or a lane swipe, as before, and picks nothing up. Holding a button, a field or a card being edited does nothing new, and a second finger lets the press go.

A screen reader hears what was picked up and where it went (`Picked up “Try a shorter standup”…`, `Moved to Shortlist.`, `Shortlist is open.`, `Put back.`). Under reduced motion the copy follows without leaning, the board does not scroll by itself, and it goes when you let go, without flying. In forced colours the target tab and card are outlined in the system highlight.

### Labs: Everyone heard

Off by default. Turn it on in Settings › Labs (`Everyone heard`) or in Creative's own settings. It is for whoever runs a live session, and only they ever see it.

While the session runs, a small ring sits beside the people in the header with a count beside it (`4 of 6`, how many people here have added a card). Each dot is one person here, in their colour and in the order they came in, never sorted by how much they wrote:

- **Filled:** they have added a card since the session started. The dot blooms the moment they add their first one.
- **A small centre:** they are joining in with votes, reactions or stacks, with no card yet.
- **Open:** quiet so far. Someone who came in less than two minutes ago shows faint and is never called quiet.
- **A soft halo:** the one person writing most of the cards, once there are at least six cards and three people here.

When something becomes worth a look (someone quiet for a while, or one person writing most of the cards), the ring's edge warms and the chip glows once. It does not glow again for the same thing.

Pressing the ring opens a short panel titled `Everyone heard`, `Only you see this`, with a larger ring (each dot says who and how they are taking part) and a few calm sentences, such as `Ravi and Ben have not added anything yet.` or `Asha has written about half of the cards so far.` Then gentle ways to bring people in, each shown only when it fits:

- `Give everyone 2 minutes` starts the live timer for everyone, labelled `Everyone adds one card`. It names nobody, and it is not offered while a timer is running.
- `Wave at Ravi` (with Playful sessions on) sends Playful sessions' own wave, which only that person sees.
- `Start a writing round` (with Writing round on) starts a three-minute round so everyone writes at the same time.
- `Hide for this session` puts the ring away on this device until the next session.

The session's first two minutes say nothing about balance. When it is the host who is writing most of the cards, the panel says so to them alone and suggests asking the room first. While names are off on the board, the ring does not show at all, since saying who has not written would tell who wrote the anonymous cards. It works from the board on the host's device, and stores and sends nothing except the timer or the wave the host chooses. Under reduced motion nothing blooms, breathes or glows.

### Labs: Live sessions from the Schedule

Off by default. Turn it on in Settings › Labs (`Live sessions from the Schedule`) or in Creative's own settings. It reads Schedule's planned live events and nothing else. Without Schedule the row says so in a line (`Planned live sessions show here once Schedule is installed and turned on.`), and if Creative has not yet been allowed to read them, the line points to Requests. The rest of Creative is unchanged.

Live events planned in Schedule for the next two weeks show at the top of the list of sessions, under `Coming up live`, as a row of tickets. Each ticket has a stub with the day, the title, the kind of session, the host, `Repeats` for a repeating event and `You're invited` when you are on its list. The tickets arrive one after another along the row. A ticket warms up as its start nears: a thin fuse along its foot burns down over the last hour, the ticket breathes gently in the last ten minutes, and it lights up in the session's kind colour once it starts, with `Go in` (or `Hop in` once it is under way). The ticket's own session drops out of `Coming up` below, so nothing is listed twice.

Under a ticket, `I'm in`, `Maybe` and `Can't make it` answer for you (the host is not asked), and the faces of who is going sit beside a line such as `Ana, Kenji and 3 more are in · 1 maybe`. A face that joins while you look drops in. Your answer punches a hole in the ticket and turns into a pill with `Change`; in the last ten minutes, `Go in early` appears. Each person writes only their own answer; the others in the same place see it, and it is not sent anywhere else.

`Plan a live session` opens Schedule's new event, already marked live and set to the kind you last started; you choose the title, the time and who to invite there. People who can only read the Schedule see a line saying so instead.

Five minutes before a session you host, are invited to, or said `I'm in` or `Maybe` to, a quiet bar slides down (`Design review starts in 5 min`, with `Asha hosts · 2 others are in` under it) and `Go in early`. When it starts, the same bar turns in place: the bell gives way to the live dot, and it says `Design review is starting`, with `Go in` taking you straight into the session. Each nudge comes once, even after a reload, slides back up when closed with its own button, and never shows while you are already in that session. `Can't make it` means no nudge. Under reduced motion the tickets and the bar do not move, and the fuse is a still line.

The idea comes from the build-alongs in Vinny's "Apps made together" prototype, a host, a time and an RSVP; Creative takes it further by letting a planned session warm up on its ticket as the start nears, and by giving the moment it starts its own place.

### Labs: Invite people to a session

Off by default. Turn it on in Settings › Labs (`Invite people to a session`) or in Creative's own settings. A session in a shared workspace or project shows `Invite` beside the people at the top. It opens a sheet with a QR code, one line on who can join (`Anyone in Studio can join with this link.`), the link with `Copy link`, `Copy invite message` (the session's name, how to open it and the link, ready for a chat) and `Show to the room`, which fills the window with a large code, the session's name in its kind's colour and how many people are already here, for a shared screen or a projector; Escape or `Done` goes back to the sheet. The code draws itself as round dots that ripple out from the middle, the three corner eyes landing last; under reduced motion it is simply there. The code is dark on light paper in both themes, so cameras can read it. A session on this device only has no `Invite`, because nobody else could open it.

The link is Mini's own deep link, `mini://open?app=dev.mini.creative&view=main&session=…&ws=…` (`prj=…` for a project's session). It names the session and where it lives, never its title or cards. Pasted into Mini's search, it opens that session for someone already in that workspace or project, with the title the list there has; for anyone else the shell says `That link is for a workspace you are not in.` A session that is no longer in the list says so on the list, and nothing opens. Opening a session by its link never adds it to the list or changes it. Links clicked outside Mini do not open Creative yet, so the hint under the link says to paste it into Mini's search.
### Labs: Warm-ups

Off by default. Turn it on in Settings › Labs (`Warm-ups`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can start a quick game for everyone from More › `Warm up`:

- `This or that` (30 seconds): two choices, everyone picks a side.
- `Quick poll` (45 seconds): one question and two to four answers.
- `One word` (60 seconds): everyone says one word.
- `Idea sprint` (2 minutes): as many ideas as the room can write, towards a goal of five ideas a person (10 to 100).
- `Pass the pen` (20 seconds a turn): one piece written a line at a time, each person in turn. It needs someone else in the session.

Choosing one deals a prompt that fits the session's kind (a meeting gets `How much of this meeting do we need?`, a build gets `Ship today or polish tomorrow?`), ready to go: the keyboard is on `Start for everyone`, so Enter starts it. `Shuffle` deals another prompt, every word can be changed first, and nobody else sees it until it starts. Escape puts it away.

Once it starts, everyone with the lab on sees a panel above the board, with the clock and a thin line that drains as the time goes. Picks show as they happen: in This or that a knot on a rope between the two sides leans towards the side more people picked, and each side shows the faces of the people on it; in a poll each answer's bar grows with its share; in One word each word joins a cloud, and a word said again grows a size. A line under it says who picked the same as you (`You and Ben picked Coffee.`). You can change your answer until the time is up.

An idea sprint has no answers of its own: each idea is a real card, put straight into the lane new ideas go to, and every card written on the board while it runs counts. A meter fills towards the goal (`7 of 15 ideas. Can we get there?`), with a dot in its writer's colour dropping in for each idea; reaching the goal makes the meter glow once for everyone, and a small tally shows how many ideas came from each person. The box keeps the keyboard, so ideas can come one after another.

In Pass the pen, the people in the session take turns, the starter first and then the others by name (twice round when there are three or fewer, 12 turns at most). The faces sit in a row and a small pen slides from one to the next. Whoever holds it gets the box with the keyboard already in it and writes one line (`Pass to Ben`, or `Finish it` on the last turn); everyone else watches `Ben is writing` and then the line arrive under the ones before. A turn with no line after 20 seconds passes by itself. The pen moves on as soon as a line comes, so the piece is done as soon as the last turn is. The result card is the whole piece: `Pass the pen · A rainy Tuesday: It was raining. / Then the sun came out.` Only the person whose turn it was can write that turn's line. Whoever runs the session can press `Finish now`, or `Finish the warm-up` in More. The session hears the start and the end once.

When it is over, the winning side or answer is marked, and a moment later (so a late answer still counts) the result goes on the board as one card in the lane new ideas go to (a meeting's Notes, a brainstorm's Ideas): `Warm-up · Coffee or tea? Coffee 5, Tea 3`. It is put there by whoever started it, or, if they have gone, by whoever runs the session; `Put it on the board` does it at once. The panel says `On the board, in Notes` and a copy of the result flies to its card on the board (or drops towards the board when that card is out of sight). Then the panel folds to one line that says what it came to (`Tea 1, Coffee 0 · On the board, in Ideas`); the arrow opens it again. Someone who arrives after the result landed sees it folded. The result stays above the board for 10 minutes or until you close it. Reduced motion keeps the panel still and folds it without moving.

When a session's board is empty and someone else is there, whoever runs the session sees one line above the board with the faces of the people here: `Ben is here. Start with a warm-up?`, with `This or that`, `One word` and `Idea sprint`. One press deals that game. `Not now` puts the offer away for this visit, and it goes by itself once there is a card or a warm-up. Before a planned session starts, while people gather for it, the same offer shows even when the board has cards on it: `Ben is here early. Warm up while you wait?`, with the faces swaying gently in turn.

Once a warm-up is over, whoever runs the session sees `Play again` in its header, folded or not. It deals the same game again, starting from the prompt after the one just played, so the room gets a new question with one more press. Each person's answer is their own entry in the session, so nobody's answer can overwrite another's.

The idea comes from Vinny's "Apps made together" prototype, whose live rooms start with a quick shared moment (pick the day-two adventure, say you're in); nothing is copied. Mini makes it the first minute of any session, deals the prompt so starting takes one press, and keeps the result on the board. The sprint and the pen take the prototype's "build together" feeling into writing: a goal the whole room fills, and one piece passed from hand to hand.

**Knock first.** At the foot of the invite sheet, `Knock first` closes the door: everyone already in the session stays in, and anyone who arrives later meets a door instead of the board. The door has a little round window with the faces of who is inside, the host's name (`Hana asks people to knock`) and `Knock`. A knock shakes the door three times, with a ring going out at each, and the host sees a chip under the header, `Lou is at the door`, whose face nods in the same rhythm, with `Not now` and `Let in`; two or more knocking show as a count with `Let everyone in`. Let in swings the door open on its hinge onto the board (`You're in`). Not now tells them `Not just yet` and holds the Knock button for 20 seconds. A person who joined as a guest is marked `Guest` on the chip and, at the door, told that they can look and react while the workspace decides whether they can add cards. Escape or `Back to sessions` leaves the door.

The door travels in presence (`creative.door` from the host, `creative.knock` from whoever knocks), so nothing is written to the board or the list, and it opens again when the host leaves or unticks it. It is a courtesy, not a lock, and the sheet says so: anyone who can open the session can still read its cards. A door someone closed is honoured even by people who have not turned the lab on, so the ask reaches everyone; only a host with the lab on can close one. Under reduced motion nothing shakes or swings.

**Hop in.** This one is on for everyone, with or without the Labs switch. A session opened from a row on Home, a ticket from the Schedule (`Go in`, `Hop in`, `Go in early`) or the starting-now bar grows out of what was pressed: the screen opens from that row's box to the whole window, and a soft ring spreads from where it was, so the eye follows the row into the room (`hop.ts`). Under reduced motion, or with motion off, nothing is kept and the session slides in or simply appears as before. A press older than a second and a half is not used, so a slow open lands without a hop.

### Labs: Present a board

Off by default. Turn it on in Settings › Labs (`Present a board`) or in Creative's own settings. While a session is live and the board has cards, the host's `More` menu offers `Present the board`. A sheet suggests a path (`Every card`, `One stop per lane` or `Most votes`, plus `Last time` when an earlier show exists); each stop can move up or down or be left out, up to 40 stops, and `Start presenting` begins. Everyone in the session then sees the show over the board: one stop at a time, a card large, a stack fanned out or a lane as a small grid, flying out of its place on the board and back into it when the show moves on (it slides in from the side when that place is out of sight). The host moves with `Next` and `Back`, the dots along the bottom, or the arrow keys, Page Up, Page Down, Space, Home and End; the last stop's button reads `End the show`. Each stop also puts its card on screen with the live spotlight, so people without the lab still see it on the stage.

The audience reacts with the buttons along the bottom or keys 1 to 5. Reactions rise in each person's own colour, the stage warms with how much the room answered, and each dot along the bottom keeps that warmth, so the host sees where the room leaned in. The writer of the card on screen sees `Your card is up`. `Explore on my own` (or Escape) steps out to the board; a `Rejoin` chip brings them back to the current stop, and the host sees how many are exploring. When the show ends, the three stops the room answered most stay on screen for a few seconds. Anonymous cards stay anonymous. The show is one entry in the room (`show`), so a person who joins late lands on the current stop. Under reduced motion stops simply appear and nothing rises; under forced colours the dots and the current stop keep system colours.

### Labs: Life on the lane tabs

Off by default. Turn it on in Settings › Labs (`Life on the lane tabs`) or in Creative's own settings. It changes only the lane tabs of a narrow window (one lane at a time); a wide window shows every lane and is unchanged.

- **Who is there:** in a live session, a hidden lane's tab shows a small face in each person's colour, with their shape and initials, for everyone on a card in that lane (two, then `+N`). Faces overlap like a stack of chips and move from tab to tab as people move.
- **What is new:** when someone else adds cards to a lane you cannot see, its tab shows how many (`+2`, up to `9+`) in the session's colour, popping each time it grows. Opening the lane clears it. Your own cards, and cards added to the lane you have open, never count. A card that is deleted or moved on stops counting.

A screen reader hears each tab's name, its cards, what is new and who is there (`Shortlist, 5 cards, 2 new, Amy Park here`), and one line when cards arrive out of sight (`2 new cards in Shortlist.`). Under reduced motion nothing pops. In forced colours the faces and the count are outlined.


### Labs: Within thumb reach

Off by default. Turn it on in Settings › Labs (`Within thumb reach`) or in Creative's own settings. It shows only in a narrow window (one lane at a time); a wide window is unchanged.

On a phone held in one hand the top of the screen is the hardest to reach, and that is where the lane tabs and the live bar sit. A small dock rests at the foot of the screen instead, clear of the home indicator:

- **The lanes either side:** one press goes back or on (`Back to Ideas`, `On to Shortlist`). At the first or last lane that button is dimmed. The tabs stay at the top for reading.
- **Add a card:** the lane's own wording and its name (`Add an idea · Ideas`); a press takes you to that lane's add field, wherever it is in a long lane. Someone who can only look sees the lane's name instead.
- **A dot per lane:** the shown lane's dot stretches long, and with `Life on the lane tabs` on, a hidden lane with cards new to you glows in the session's colour.
- **Raise hand:** once the live session has started.

The dock rises in once, the lane's name slides in from the side the lane came from, and the dock steps down out of the way while you write or edit a card or carry one, coming back when you are done. Every target is at least 44 px. Under reduced motion nothing moves; in forced colours the dock and its dots are outlined. In a right-to-left language the arrows turn round.

### Labs: Lively motion in Creative

Off by default. Turn it on in Settings › Labs (`Lively motion in Creative`) or in Creative's own settings.

Creative has grown many small animations, each tuned on its own. This switch gives them one feel. Every movement is one of nine moments, and each moment's curve is drawn from a real spring rather than a hand-picked curve:

- **Arrive:** a new card, a person joining, the stage opening. One soft bounce.
- **Settle:** a lane, a slot or the recap easing into place. No bounce.
- **Leave:** something going away. Quick and plain, so the eye moves on.
- **Lift and drop:** a card picked up tilts a touch and grows; a pin or a ticket dropped lands with a clear bounce.
- **Nudge:** a pin or a vote meter waggles once to ask for a look.
- **Cheer:** a vote, a reaction or being caught up pops a little more than anything else.
- **Glide and follow:** things that travel or track a pointer, with no bounce.

A busy room moves quicker: with five to eight people in a session each moment takes a little less time, and with nine or more less still, so a full room is never left in constant wobble. The shapes stay the same, only the timing tightens.

Lists that arrive together come in one after another, on one shared step, and never take longer than the cap however long the list is. Floating reactions in Playful sessions now last exactly as long as the reaction does, so a love mark is no longer cut short.

Under reduced motion nothing travels, grows or turns: the moments become short fades and loops stop. With Mini's motion turned off, nothing animates. A hidden window stops its loops.

For contributors: the moments are `--cr-<moment>-dur` and `--cr-<moment>-ease` on `:root`, always defined. With the switch off they equal the kit's own timings, so using them changes nothing until it is on. In script, `crMotion(moment)` gives the timing for the current motion level and `crAnimate(el, frames, moment)` plays a Web Animation that drops movement under reduced motion. Distances (`--cr-rise`, `--cr-pop-from`, `--cr-nudge-by`, `--cr-lift-scale`) go to nothing under reduced motion, so a keyframe built on them is safe without its own reduced rule.

### Labs: Live windows

Off by default. Turn it on in Settings › Labs (`Live windows`), and turn on `Live windows in Notes` too. A session's More menu
has `Copy a live window`; pasted on a line of its own in a note, the session shows there as a small live window: lanes filling,
the newest card arriving, who is there and `Hop in`. Watching from a note never shows you in the session. The rules are in
[design/live-windows.md](../design/live-windows.md).

### Messages

The session shows one message at a time at the top, the most pressing first: a room that could not open, then `Undo`, then a failed change, then being offline (`You are offline. Changes are kept on this device and sent when you are back online.`), then a quiet confirmation. While the link is down, a `Reconnecting` pill shows over the board, then `Back online` for 2 seconds. A board that takes more than 250 ms to load shows three placeholder lanes.

### What happens to your writing

Nothing typed is lost silently.

- **A failed add** shows the text in a `Card draft` banner to copy, with why (`Could not confirm this card was added. Check the board before adding it again.`), and `N more to review` when there are several.
- **A failed edit** opens the card's edit again with what was written, so Save can be pressed again.
- **A failed vote, move or delete** says so in one line; doing the same thing again to the same card puts the line away. A failed delete also takes its Undo away.
- **A card someone else changes while you edit it** shows `This card changed.` with the new text, and Save waits.
- **A card someone else moves while you edit it** (in another tab or by another person) opens in its new lane with your draft. On a phone it stays in the lane you are looking at, with `This card moved to <lane>.`, until you close the edit.
- **A card someone else deletes while you edit it** leaves your draft to copy: `This card was deleted while you were editing it. Copy your draft if you still need it.`

### For screen readers

The session has one hidden status line. It says what a key press did (`Voted for …`, `Moved to Agenda.`, `Saved …`), `The session has started.` and `The session has ended.` to everyone, and `The host put a card on screen.` with the card's text to everyone but the host. Reactions are said once per burst (`Amy reacted`). Time left is said only when it becomes `Almost out of time` and `Time is up`.

### Reduced motion and high contrast

Under reduced motion (the system setting or Mini's own), nothing slides, eases or floats: cards, notices, the stage and the recap simply appear, a deleted card simply goes, lists do not scroll on their own while dragging, and a reaction shows as one still line (`Amy reacted`) for 2 seconds. Under forced colours, each mark, chip, dot, pressed vote, pressed `Raise hand`, drop line and the card on screen keeps an edge or fill in a system colour.

## Keyboard

### The list of sessions

| Key | What it does |
| --- | --- |
| N | Go to the title in `New session`, to name one |
| `/` | Go to `Search sessions` (only when the search shows) |
| `?` | Show the keyboard shortcuts |
| Escape | In the search, clear it |
| Arrow keys | In the kind choice, choose another kind |
| Enter | In `New session`, start the session |

### A session

| Key | Where | What it does |
| --- | --- | --- |
| `/` | Anywhere outside a field | Go to the add field of the first lane shown |
| S | Anywhere outside a field | Go to `Find a card` (only when it shows) |
| Enter | `Find a card` | Go to the first card found |
| Escape | `Find a card` | Clear the words, then the label |
| `?` | Anywhere outside a field | Show the keyboard shortcuts (also in `More`) |
| Enter | Add field or card edit | Add the card, or save the edit |
| Shift+Enter | Add field or card edit | New line |
| Escape | Add field | Clear what is typed; again on an empty field, leave it |
| Escape | Card edit | Cancel the edit; the keyboard goes back to the card |
| Up, Down | On a card | Previous or next card in the lane |
| Left, Right | On a card | Nearest card in the next lane that has cards (mirrored right to left) |
| Ctrl+C (Command+C on a Mac) | On a card, with no words selected | Copy its words |
| V | On a card | Vote, or take your vote back |
| E | On a card | Edit |
| L | On a card | Next label: Idea, Question, Risk, Action, none |
| `1`, `2`, `3` | On a card | Move it to the first, second or third lane, with `Undo` for 6 seconds; the keyboard goes with it |
| Delete or Backspace | On a card | Delete it, with `Undo` for 6 seconds |
| F | Anywhere outside a field, while a card is on screen | Open or close Full view |
| Escape | Full view | Close it |
| C | On a card, or anywhere outside a field (Comment pins, Labs) | Comment on the card, or start placing a comment pin |
| F2 | On the title | Rename |
| Escape | Renaming | Cancel |
| Left, Right, Home, End | Lane tabs | Show another lane |
| Escape | While dragging a card | Put it back |
| Escape | People | Return to what opened it |

A lane is one Tab stop: Tab lands on the last card focused there, or its first card. Apart from Ctrl+C, the card keys never act with a modifier held; none acts in a field or while a menu or dialog is open. These keys are read from one list (`src/shortcuts.ts`), which the `Keyboard shortcuts` sheet shows; `test/session-voting.test.tsx` checks that every key there is in this table. Once someone reaches a card from the keyboard, a line under the board says `Arrow keys move between cards. V votes, E edits, L labels, 1 to 3 pick the lane` (view-only: `Arrow keys move between cards`); using the pointer puts it away.

## Rules for contributors

Creative's tests hold most of these; keep them when changing it.

- **Draft protection.** Never drop text a person typed. Card edits and renames are written with `room.patch(id, change, base)` against the value the edit started from, so a newer change by someone else is not overwritten. Open edits live in the session (`CardActions.kept` and `keep`), not in the card, so they outlive a move or a delete. Failed adds and orphaned edits go to the `Card draft` banner. Words in an add field outlive the session's screen: `App.tsx` keeps them (`unsent`, by session and lane, in memory only) until they are added, cleared, or the person or workspace changes. Drafts are retired when the room is replaced, turns read-only, closes or loses access.
- **Focus never falls off the page.** Each screen calls `useKeepFocus(screen, recover)` (`src/keepFocus.ts`). When what had the keyboard leaves and nothing else took it, `recover` picks a sensible place nearby. A new thing that can take focus and then disappear needs a case there.
- **Lists that reorder use `useFlipSettled`** (`src/flipSettled.ts`), not the kit's `useFlip` directly, so a card or row still playing its entrance is measured where it will rest.
- **Notices at the top of a screen go in a `NoticeSlot`** (`src/undo.tsx`), so the screen eases down to make room and back up when the notice goes. One message at a time.
- **Keep views.** The board is built with `keepViews(previous, boardOf(...))` (`src/model.ts`), and `CardItem` and `LaneColumn` are memoised, so a vote or a new card redraws one or two cards. Keep card props and the `act` object stable.
- **Reduced motion, twice.** Every animation or transition that moves something is turned off both in `@media (prefers-reduced-motion: reduce)` and under `:root[data-motion="reduced"]` (Mini's own setting). In script, motion runs only when `motionLevel() === "full"`.
- **Forced colours.** A custom mark drawn by a wash, shadow or fill keeps an edge or fill in a system colour under `@media (forced-colors: active)`.
- **Tokens only.** Spacing uses the kit's `--sp-*` tokens (a 1px hairline aside); font sizes, weights, line heights, radii, shadows and colours use kit tokens too. `test/a11y-tokens.test.tsx` and `pnpm lint:style` check this.
- **Touch.** Dragging starts only from a mouse or pen (`grabbable`), and no card is draggable when touch is the only pointer (`useTouchOnly`). Targets on a coarse pointer are at least 44 px.
- **Words.** Plain words, no codenames or ids as labels, no exclamation marks. Lines that tests read are exported constants in `src/Session.tsx` (for example `CARD_KEYS`, `EDIT_GONE`, `STAGE_LABEL`); change them there.

## Where this lives in the code

| Feature | Files |
| --- | --- |
| Opening a session, handover from other apps | `apps/creative/src/App.tsx`, `model.ts` (`parseParams`) |
| The list of sessions, search, start cards | `apps/creative/src/Home.tsx`, `model.ts` |
| Board, cards, drag, stage, Full view, recap | `apps/creative/src/Session.tsx`, `model.ts` |
| Find a card | `apps/creative/src/FindCards.tsx`, `model.ts` (`findCards`), `Session.tsx` (`lanesFound`) |
| Voting rules, labels | `apps/creative/src/model.ts` (`rulesOf`, `votesLeft`, `veil`, `LABELS`), `Session.tsx` (`VoteMeter`) |
| Present a board (Labs) | `apps/creative/src/present.ts`, `showItems.ts` (the `show` entry), `PresentShow.tsx`, `present.css` |
| Keyboard shortcuts sheet | `apps/creative/src/shortcuts.ts`, `KeyboardSheet.tsx` |
| Save as file | `apps/creative/src/saveFile.ts` |
| Add and edit field | `apps/creative/src/CardField.tsx` |
| Lane tabs, swipe, touch-only | `apps/creative/src/LaneSwitch.tsx` |
| Title and save word | `apps/creative/src/SessionTitle.tsx` |
| Who is here, reactions, Reconnecting | `apps/creative/src/PeopleHere.tsx`, `liveSignals.tsx`, `Reconnecting.tsx` |
| Undo and notices | `apps/creative/src/undo.tsx`, `slide.ts` |
| Focus and list motion helpers | `apps/creative/src/keepFocus.ts`, `flipSettled.ts`, `cardLeave.ts` |
| Live bar and People list | `ui/kit/src/live.tsx` |
| Cards light up with votes (Labs) | `apps/creative/src/lightUp.ts`, `Session.tsx`, `styles.css` |
| Catch up on a session (Labs) | `apps/creative/src/catchUp.ts`, `Session.tsx`, `styles.css` |
| Card reactions (Labs) | `apps/creative/src/reactions.ts`, `model.ts` (`reactionsOf`), `Session.tsx`, `styles.css` |
| Card stacks (Labs) | `apps/creative/src/stacks.ts` (stacks, names, `themesOf`), `model.ts` (`Stack`, `StackName`, `removalOf`), `cardLeave.ts`, `Session.tsx`, `styles.css` |
| Session marks (Labs) | `apps/creative/src/marks.ts` (the glyph field, `litCount`, `markWhen`, what is kept per session), `SessionMark.tsx`, `Home.tsx`, `Session.tsx`, `styles.css` |
| Comment pins (Labs) | `apps/creative/src/pins.ts` (pins and replies, threads, mentions, gathering close pins, what you have read), `PinBoard.tsx` (the layer over the lanes, the `Comment` pill, a thread, the list), `pins.css`, `Session.tsx` (one mount, `data-lane`) |
| Writing round (Labs) | `apps/creative/src/round.ts` (the round entry, which cards are face down, piles, counts and words), `RoundBar.tsx`, `model.ts` (`Item`, validation), `Session.tsx`, `styles.css` |
| Invite people to a session (Labs) | `apps/creative/src/invite.ts` (the link, what it may carry, who can join), `InviteSheet.tsx`, `door.ts` and `KnockDoor.tsx` (Knock first), `door.css`, `invite.css`, `hop.ts` (Hop in, on for everyone), `App.tsx` (opening by link), `Session.tsx`; the shell's copy of the link rules in `ui/shell/src/state/openLink.ts`; the QR encoder in `ui/kit/src/qr.ts` |
| Playful sessions (Labs) | `apps/creative/src/play.ts` (combos, chorus, waves, notes, moments and their words), `PlayLayer.tsx`, `PlayMore.tsx` (Say and moments), `playSound.ts` (the notes and cues, on or off on this device), `play.css`, `liveExtra.ts` (shares several live extras at once), `liveSignals.tsx`, `Session.tsx` |
| Move cards by holding them (Labs) | `apps/creative/src/holdMove.ts` (targets, paging, scrolling, lean and words), `HoldCarry.tsx` (the touch path and the copy that follows the finger), `holdMove.css`, `LaneSwitch.tsx` (no swipe while a card is carried), `Session.tsx` |
| Live sessions from the Schedule (Labs) | `apps/creative/src/liveAhead.ts` (reading Schedule's answer, warmth, answers, nudges), `LiveTickets.tsx`, `liveAhead.css`, `App.tsx`, `Home.tsx`; Schedule's side: `apps/schedule/src/liveAhead.ts` (action `schedule.live.upcoming.v1`), `planLive.ts` |
| Life on the lane tabs (Labs) | `apps/creative/src/laneLife.ts` (who is in each lane, what is new, words), `LaneLifeWatch.tsx` (follows the board and the live session), `laneLife.css`, `LaneSwitch.tsx` (draws it in each tab), `Session.tsx` |
| Everyone heard (Labs) | `apps/creative/src/heard.ts` (who has added a card, who is joining in, who is quiet, who is carrying a lot, and the words), `HeardRing.tsx` (the ring, the panel and its actions), `heard.css`, one mount in `Session.tsx` |
| Within thumb reach (Labs) | `apps/creative/src/thumbReach.ts` (what the dock offers, dots, slide side), `ThumbDock.tsx` (draws it, Raise hand), `thumbDock.css`, `Session.tsx` |
| Warm-ups (Labs) | `apps/creative/src/warmup.ts` (the warm-up and answer entries, prompts, counts, the cloud, the result card and words), `WarmPanel.tsx` (dealing one and the live panel), `model.ts` (`Item`, validation), `Session.tsx`, `styles.css` |
| Lively motion in Creative (Labs) | `apps/creative/src/motion.ts` (the springs, `crMotion`, `crAnimate`, the switch), `motion.css` (the `--cr-*` moments, reduced motion), `motionAlign.css` (existing animations on the shared moments) |
| Live windows (Labs) | `apps/creative/src/glanceLink.ts` (what a window shows, serving and watching `work.glance.creative`), `App.tsx`, `Session.tsx` (Copy a live window); Notes' side: `apps/notes/src/liveWindows.ts`, `ui/LiveWindowBlock.tsx`, `markdown.tsx`; the window: `ui/kit/src/liveWindow.tsx` |
| Styles | `apps/creative/src/styles.css` |
| Tests | `apps/creative/test/` |
