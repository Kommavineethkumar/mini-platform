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

### Labs: Weigh up a choice

Off by default. Turn it on in Settings › Labs (`Weigh up a choice`) or in Creative's own settings. It gives a session ways to decide together that are not voting: voting counts heads, these show why. Anyone who can write starts one from More › `Weigh up a choice` once the board has two cards: say what you are deciding (`Which one should we go with?` when left empty) and pick two to six cards. The cards in the Shortlist lane are picked to start with when there are two to six of them. The question opens for everyone with the lab on, and each person can close it for themselves; a small line (`Still weighing up: …`, `Open`) brings it back.

`Pros and cons`: each choice has a column with a small balance, for on the left and against on the right. Each reason is a weight on its pan, a reason ticked `Matters a lot` is a bigger one that weighs double, and the beam tips towards the heavier side on a springy curve. Under it, the lean in words (`Leans for · 4 for, 1 against`) and the reasons with who gave them. Your own reasons can be taken back.

`Impact and effort`: a square with impact going up and effort going right, its corners named `Quick win`, `Big bet`, `Nice to have` and `Not worth it`. Everyone places each choice themselves, at the same time, by dragging its chip from the tray onto the square (or pressing it to start in the middle, then moving it with the arrow keys, Shift for bigger steps, Delete to take it off). The others' places show as small dots in their colours and move as they drag. Each choice sits where the group put it on average, as a numbered disc inside a soft halo as wide as people's disagreement; a wide halo turns dashed. A list under the square says where each one landed in words (`Quick win · placed by 3 · people agree`).

One quiet hint at a time helps the group decide well: when people place a choice very differently (`Talk about it before you decide`), when a choice has only reasons for while the others have been questioned (`Nobody has said what could go wrong with … yet`), or when one is clearly ahead on reasons.

Whoever put the question, or whoever runs the session, presses `Decide` and picks the choice, with each one's lean and place beside it. The decision is a moment: the chosen card rises, a `Decided` stamp lands on it and sparks in the colours of everyone who weighed it fly out, and the session hears `Decided: …`. What stays is a record: the chosen card, its reasons and place, who weighed it and who decided, the strongest reasons for and against, and the other choices with their lean. It can be opened again. Copy summary and Save as file add a `Decisions` section with each question and what was decided, and why, or that it is still open.

Nothing here changes the cards, their lanes or their votes. A reason or a place is kept in the session under its own entry, so two people never overwrite each other. Under reduced motion the balances and dots move without easing and the decided moment is still.

The idea comes from the decision tools teams use beside a vote (pros and cons lists, the impact and effort matrix); Creative takes them further by letting the room watch a choice tip and settle live, by showing disagreement instead of hiding it in an average, and by making the decision itself a moment the session keeps.

### Labs: Game modes

Off by default. Turn it on in Settings › Labs (`Game modes`) or in Creative's own settings. Whoever runs a session can start a game from More › `Play a game`, over the whole board or one lane. A game takes over the top of the session for everyone with the lab on, and can be made smaller to a one-line strip on your own screen. Picks and builds are kept apart from votes, so a game never changes a card's votes.

- `Idea battle`: up to 12 cards meet two at a time, each card up to three times (every other card when there are four or fewer). Everyone picks one of the two; a match closes when its 20 seconds run out, or a moment after everyone here has picked. A level match is a draw. The leaders show as the battle goes, and it ends on a podium and the rest of the ladder.
- `Bracket`: up to 16 cards in a knockout, seeded by votes (by the order they were written while votes are hidden), so the top two can only meet in the final and the top seeds get byes. A level match sends the higher seed through. It ends on one winner, with the runner-up and how many upsets there were.
- `Hot seat`: one card per person who wrote (a few more when only one person did), each in the seat for a minute while everyone writes short builds on it (`And what if…`, up to 140 characters). It ends on every card with its builds.

Two cards slide in face to face. Each pick shows as a dot in its person's colour, and a line under the cards leans towards the side ahead. A ring drains the time and pulses in the last seconds. When a match closes the winner rises and the other card tips back, and a close call, a landslide or an upset is called out. Builds land around the card in the hot seat in their writers' colours, and a bracket's winner gets a burst of colour. Under Reduce Motion everything appears in place. Screen readers hear each start, each result and the end once, and every card can be picked from the keyboard.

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

### Labs: Idea maps

Off by default. Turn it on in Settings › Labs (`Idea maps`) or in Creative's own settings. It lets people draw links between cards, so a board of separate notes becomes a map of how the ideas hang together. A link is its own relation, beside stacks: a stack says two cards are much the same, a link says how two different cards are tied.

Hover a card and a small knob shows on its edge (the edge facing the next lane). Pull it: a thread follows the pointer on a spring, snaps to the card it is over with a ring round it, and letting go there links the two cards. Let go on nothing and the thread springs back; Escape puts it away. Pressing the knob without pulling, or `Connect to…` in the card's menu (for the keyboard and for touch), opens a list of cards: the ones already linked first, ticked (pressing one takes that link off), then the cards in other lanes with their lane's name, then the rest of its own lane, eight at a time with `Show all`.

Each line follows both cards wherever they go: across lanes, up a lane as votes reorder it, into a stack (it is drawn to the stack's top card while the stack is closed), and out of sight as a lane scrolls, when the end runs dashed to the lane's edge. A line across lanes runs between the cards' facing edges with an arrowhead at the card it points to; a line within a lane is an arc beside it. Lines are quiet until a card they touch is under the pointer or has the keyboard: then its links come forward and the rest step back.

Halfway along each link is a small pill: a dot, or the link's name. Pressing it names the link in one press (`leads to`, `because`, `needs`, `goes with`, `blocks`, `instead of`) or in your own words (up to 40 characters), turns it around, or takes it off (`Undo` puts it back). A link someone else makes draws itself on from its first card in their colour, then settles to the board's ink; linking two cards that are already linked pulses the link that is there. One link is kept for each pair of cards, either way round. Deleting a card takes its links with it, and its `Undo` brings them back.

With one lane at a time (a narrow window or a phone), a link to a card in another lane is a small tag on the card's lower edge naming that lane (`Ideas · 2` for two); pressing it shows that lane with the linked card in focus.

**Tidy as a map** (More, when the session has at least two cards) lays the linked cards out over the lanes, reading left to right: each card stands after the cards that lead to it, cards joined by links sit together, a loop is drawn as an arch back over the tops, and the biggest group comes first. Each card flies from its place on the board to its place on the map, the first column first; the ground fades in under them and the lines draw on after they land. Cards with no link wait in a row below (`Not connected yet`). The map follows the room: a link someone draws while it is open moves the cards it touches to their new places. Pressing a card on the map, or a card in the row below, flies the cards back and shows that card on the board with the keyboard on it (its lane first, with one lane at a time); `Back to lanes` or Escape flies them back too. On the map every card stands on its own, even one tucked into a closed stack. Under reduced motion the map comes and goes at once.

In a live session, people see each other connecting: while someone pulls a thread or has Connect to… open, everyone else sees a dashed thread in that person's colour reaching out of the card it starts at (to a ring on the card they are over, once they are over one) and a small tag by the card, `Ben is connecting`. It goes when they let go, or after twelve seconds without news from their window. Copy summary and Save as file add the links after the lanes, under `## Connections`, one line each: `- Faster sign-up → leads to → More people stay`.

Under reduced motion nothing draws on or springs: lines and the thread move straight to where they belong. Each pill says its link in words to a screen reader (`Link: Faster sign-up leads to More people stay`), and the status line says each link made, named or taken off.

The idea comes from the live board in Vinny's "Apps made together" prototype, where people build one thing together and see how its parts connect; Creative takes it into thinking together, with threads pulled between cards and lines that keep up as the board moves.

### Labs: Names off

Off by default. Turn it on in Settings › Labs (`Names off`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can press More › `Turn names off`, so people can add ideas and feedback without their name. It is kept in the session, so it holds for everyone, including people who do not have the lab on; the lab only offers the switch.

While names are off, a `Names off` pill with a small mask sits in the header for everyone, and each lane's Add box wears the mask too (it drops in lane after lane when names go off; under reduced motion it simply appears). The box reads `Add an idea without your name`. A card written then goes into the session with no name at all, not a hidden one: its foot says `Anonymous` beside the mask, and nobody can see who wrote it, the person running the session included. The pill opens a short note saying so, and whoever runs the session also sees a caution when fewer than three people are here, since then the cards are easy to place.

Only the person who wrote an anonymous card knows it is theirs, on the device they wrote it on: its foot says so when they hover it, and its menu offers `Put my name on it`. Signing puts their name on the card for everyone, with the mask lifting off and the name settling in for a few seconds; the card keeps a note that it was written without a name.

So that nothing else gives a writer away while names are off, Creative stops sharing which card each person is looking at (the people list and Playful sessions' reactions then show no card), the writing round counts cards without saying how many people wrote them, `Catch up` says `without names` instead of naming writers, the helper's summary counts only cards, and a card you wrote without your name is not marked new for you. Votes and reactions still show who gave them; they are not who wrote a card.

More › `Turn names back on`, or the button in the pill's note, brings names back for new cards. Cards already written without a name stay that way. Everyone here hears each change once: `Names are off. New cards go in without a name.`

The idea comes from Vinny's live-building prototype, "Apps made together", where everyone in the room adds ideas; Mini's take makes the anonymity real (no name is stored, not merely hidden), lets a writer step forward later, and makes every other live signal keep the secret.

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

**Knock first.** At the foot of the invite sheet, `Knock first` closes the door: everyone already in the session stays in, and anyone who arrives later meets a door instead of the board. The door has a little round window with the faces of who is inside, the host's name (`Hana asks people to knock`) and `Knock`. A knock shakes the door three times, with a ring going out at each, and the host sees a chip under the header, `Lou is at the door`, whose face nods in the same rhythm, with `Not now` and `Let in`; two or more knocking show as a count with `Let everyone in`. Let in swings the door open on its hinge onto the board (`You're in`). Not now tells them `Not just yet` and holds the Knock button for 20 seconds. A person who joined as a guest is marked `Guest` on the chip and, at the door, told that they can look and react while the workspace decides whether they can add cards. Escape or `Back to sessions` leaves the door.

The door travels in presence (`creative.door` from the host, `creative.knock` from whoever knocks), so nothing is written to the board or the list, and it opens again when the host leaves or unticks it. It is a courtesy, not a lock, and the sheet says so: anyone who can open the session can still read its cards. A door someone closed is honoured even by people who have not turned the lab on, so the ask reaches everyone; only a host with the lab on can close one. Under reduced motion nothing shakes or swings.

**Hop in.** This one is on for everyone, with or without the Labs switch. A session opened from a row on Home, a ticket from the Schedule (`Go in`, `Hop in`, `Go in early`) or the starting-now bar grows out of what was pressed: the screen opens from that row's box to the whole window, and a soft ring spreads from where it was, so the eye follows the row into the room (`hop.ts`). Under reduced motion, or with motion off, nothing is kept and the session slides in or simply appears as before. A press older than a second and a half is not used, so a slow open lands without a hop.

### Labs: Session templates

Off by default. Turn it on in Settings › Labs (`Session templates`) or in Creative's own settings. The list of sessions gets a `Templates` button in its header (not for someone who can only view the sessions); it opens `Start from a template`.

The gallery holds fifteen ready-made sessions, each with a warm-up, cards to start with and the steps it goes in: Retro, Pre-mortem and Interview debrief (`Look back`); Brainstorm, Wild ideas and Name it (`Ideas`); Design crit and Show and tell (`Feedback`); Planning, Kickoff, Weekly check-in and Pick one (`Plan`); Hack day, Pick what to build and Bug bash (`Build`). The chips narrow the gallery to one of those; `Surprise me` opens one at random. Each template is drawn as the session it becomes: a small board in its lanes with its first cards on it, and a ribbon of its steps, each as wide as its minutes, the warm-up hatched. Pointing at a template, or moving the keyboard to it, plays it through: the light walks the ribbon, the step's name shows under the template's name, and the lane each step works in lights on the small board. Under reduced motion nothing plays.

Choosing a template opens its setup page, which grows out of the tile: the title (`Retro · Dec 18`), `How long do you have?` (`Shorter`, `As planned`, `Longer`; the steps refit to the time and keep their shares, at least a minute each), the steps with what everyone does in each, and `Cards to start with`, each of which can be left out. `Start session` lists the session, writes the cards into their lanes and the steps into the session, and opens it. If the cards and steps cannot be written, the session still opens, empty.

In the session, one line over the board says how it goes: before it starts, the template's name, how many steps and how long; during a step, `2 of 5`, the step's name, what to do and the time left (`4 min left`, then `2 min over`), with a thin line filling as the time goes; after the last, `All steps done`. The lane the step works in is lit on the board. Whoever runs the session presses `Start`, then `Next: …` (it turns primary when the time is up) and `Finish`, or `Start again` at the end; anyone can hide the line for themselves until the next step. Screen readers hear each new step once (`Step 2 of 5: What went well, 6 minutes. Everyone writes what went well, one thing per card.`). The steps are kept in the session, so everyone with the lab on sees the same step; anyone with it off sees the cards and no steps. The steps are a guide, never a lock: nothing stops a card being written anywhere at any time.

Any session can become a template from its More menu: `Save as a template` opens a sheet filled in from the session (its title as the name, what it is for, the session's steps or one step per lane when it ran without, and its first twelve cards ticked). A small board and a ribbon show the template as the gallery will draw it. `Save template` keeps it in the workspace's `templates` room, so everyone in the workspace sees it on a `Made here` shelf at the top of the gallery, with who made it. Your own have a Remove button, and `Undo` puts one back while the gallery is open. A saved template is checked key by key like everything else in a room: cards and steps must sit in lanes the kind of session has, and nothing else rides along.

The idea comes from the ready-to-remix spirit of Vinny's live-building prototype, "Apps made together"; Creative takes it to how a session is run: a template shows the session it becomes before you open it, refits to the time you have, and stays with the session as one calm line.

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
| Weigh up a choice (Labs) | `apps/creative/src/decide.ts` (questions, reasons, places, the view, hints and words), `DecideSpace.tsx`, `decide.css`, `model.ts` (`Item`, validation), `Session.tsx` |
| Game modes (Labs) | `apps/creative/src/games.ts` (the game, pick and build entries, pairings, the bracket, standings and words), `GameStage.tsx`, `games.css`, `model.ts` (`Item`, validation), `Session.tsx` |
| Playful sessions (Labs) | `apps/creative/src/play.ts` (combos, chorus, waves, notes, moments and their words), `PlayLayer.tsx`, `PlayMore.tsx` (Say and moments), `playSound.ts` (the notes and cues, on or off on this device), `play.css`, `liveExtra.ts` (shares several live extras at once), `liveSignals.tsx`, `Session.tsx` |
| Move cards by holding them (Labs) | `apps/creative/src/holdMove.ts` (targets, paging, scrolling, lean and words), `HoldCarry.tsx` (the touch path and the copy that follows the finger), `holdMove.css`, `LaneSwitch.tsx` (no swipe while a card is carried), `Session.tsx` |
| Idea maps (Labs) | `apps/creative/src/links.ts` (which links are drawn, the card list, the words and the tidy map layout), `LinksLayer.tsx` (the lines, the knob, the pills), `IdeaMap.tsx` (Tidy as a map), `links.css`, `model.ts` (`Item`, validation, a card's links go with it), `Session.tsx` |
| Names off (Labs) | `apps/creative/src/namesOff.ts` (the names entry, anonymous cards, signing, which are yours on this device, words), `NamesMask.tsx` (pill, mask, card foot), `namesOff.css`, `model.ts` (`Card.anon`, validation), `round.ts`, `catchUp.ts`, `helper.ts`, `Session.tsx` |
| Live sessions from the Schedule (Labs) | `apps/creative/src/liveAhead.ts` (reading Schedule's answer, warmth, answers, nudges), `LiveTickets.tsx`, `liveAhead.css`, `App.tsx`, `Home.tsx`; Schedule's side: `apps/schedule/src/liveAhead.ts` (action `schedule.live.upcoming.v1`), `planLive.ts` |
| Life on the lane tabs (Labs) | `apps/creative/src/laneLife.ts` (who is in each lane, what is new, words), `LaneLifeWatch.tsx` (follows the board and the live session), `laneLife.css`, `LaneSwitch.tsx` (draws it in each tab), `Session.tsx` |
| Within thumb reach (Labs) | `apps/creative/src/thumbReach.ts` (what the dock offers, dots, slide side), `ThumbDock.tsx` (draws it, Raise hand), `thumbDock.css`, `Session.tsx` |
| Session templates (Labs) | `apps/creative/src/templates.ts` (the gallery's catalogue, refitting steps to a length, starting a session from a template), `guide.ts` (the steps kept in a session, their validation and words), `TemplateGallery.tsx`, `GuideLine.tsx`, `templates.css`, `model.ts` (`Item`, validation), `Home.tsx`, `Session.tsx`; saving your own: `saved.ts`, `SaveTemplate.tsx`, `MadeGallery.tsx` |
| Styles | `apps/creative/src/styles.css` |
| Tests | `apps/creative/test/` |
