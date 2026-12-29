# Builder: showing an app to the team while it is being made

An app in Builder could be seen by its maker only, until it was given to people (`builder-share.md`). This page says what was hard,
what a person can do now, and what goes where.

## What was hard

| Side | What happened |
| --- | --- |
| Maker | To get an opinion they had to share a version, which puts it in the Library as something to add |
| Maker | What people thought came back somewhere else: a chat, a board, a review session on this device |
| Teammate | To try an app that was not finished they had to add it and give it permissions |
| Teammate | "The button in the middle" was the only way to say which part they meant |
| Teammate | A good start could not become an app of their own |

## The path

It is there where Builder is open in a workspace or project, and nothing about it shows in a person's own copy.

1. **Show to the team…** in the app's More menu. The window says what teammates get, takes one optional question ("Is the first
   screen clear?") and has one button, **Show it**. Nothing is sent before that press.
2. Teammates find the app on Builder's first screen under **Shown in Garden**, with who shows it and what was said about it. Nobody is
   called for it. **Ask a teammate to try it** in the maker's window opens Mini's own "Hand to a teammate", which tells that
   person, with a word from the maker.
3. They try it in Builder's sealed preview, with the comments beside it. **Select a part** lets them press a part of the app, and the
   comment then says which one it is about. Pressing that part's name in a comment lights it up in the app.
   Each part with an open comment has a numbered mark on it, and the comment has the same number. A press on a mark brings its comment
   forward. **Mark the comments on the app**, under it, turns the marks off for someone who wants to try it undisturbed. For the maker,
   **See them on the app** shows the same, and **Change this** goes from there back to their own app with the comment in the box.
4. The maker sees one line on the working screen, "There is a new comment on this app from your team", and **Read** opens them.
   **Change this** puts the comment in the box to read and send, as any other ask (one on a part goes in the [list](builder-point.md#several-parts-each-with-its-own-words) above it); **Mark as done** ticks it off for everyone.
   When more than one is open, **Change all 3** puts them in the box as one list, to shorten before it is sent.
   **Reply** answers it: the answer stands under the comment, for the maker and for the team. On a teammate's first screen, an app says
   "1 new reply" when someone answered them, and "new version" when the maker showed another one since they last opened it.
   The window starts with what the team said. What there is to do from there is a step of its own, with a way back: show a newer
   version, change the question, or stop showing the app.
5. **Show version 5** gives the team the version on screen, with a word on what is new in it. That starts with what the maker asked
   for since the version that the team has, and is theirs to change or empty before anything is sent. Under it are the open comments,
   with a tick at those that were asked for in their own words. Once the version is shown, the ticked ones read "done in version 5" to
   everyone. A teammate who has the older one open is told and presses **Show it**, so
   the app does not change under their hands. A comment keeps the number of the version that it was written on.
   Undo and another ask give a number out again: a version is known by its page, and a comment on the one before says "on an earlier
   version 5".
6. **Looks good** and **Needs changes** are a teammate's answer to the version they see. Each person has one; pressing it again takes
   it back. The maker sees who said what in the same window and as one line where they publish, "Ben wants changes in this version".
   It never stops them. An answer is for its own version: once the maker shows another, it is said to be about the older one.
   **Ask which version they prefer**, with the maker's question, puts an earlier version beside the one on screen, or one that was undone.
   Teammates go between the two with the switch in the header, comment on either, and press **I prefer version 3** in place of the two
   answers above. The maker reads "Ben and Chen prefer version 3" there and where they publish, and **Go to version 3** takes the app
   to it, with Undo and Redo as for any version. What was said counts for those two versions only, and
   isn't brought up where the maker publishes another one.
   **Show what changed**, under the app, is there wherever two versions can be compared: the two to choose from, a suggested version and
   the maker's own, a copy and the maker's newer version, and the version that was open before the maker showed another. A pointer goes
   to each part that is new or changed and rings it, as in [Show where it changed](builder-where.md), and a line counts them.
7. **Make my own copy** starts an app of the teammate's own from the page they see. The maker's app does not change.
8. **Suggest to Asha…** is in that copy's More menu. The note to the maker starts with what was asked for since the copy was made, and
   can be changed before anything is sent. The maker reads "Ben suggests a version of this app", tries it beside their own (a switch in
   the header goes between the two), and sees what more it would ask people for. **Use this version** makes it the next version in the
   maker's own chat, under the app's own name and icon, and Undo goes back. If the maker changed the app after the copy was made, the
   switch also has **Both**: the app with what each of them changed, to try and then to use with **Use both**. When they changed the
   same part there is no such version; the screen says so, and that the maker's changes are not in the suggested one. The teammate reads "Asha used the version you suggested", and what they suggest next
   starts from there. Until Asha shows the version with it, the copy is ahead of what the team has, and nothing older is offered to it.
   When Asha goes back to before it and shows that, the suggested version is there to use again. A copy can also be shown as an app of
   its own.
9. A copy hears of the maker's newer version: "Asha shows version 5 of Habits, which you copied", with what is new in it. **See it**
   opens that version beside the copy, with the same switch. **Use both** puts what the maker changed into the copy and keeps what was
   changed there; **Use this version** takes the maker's as it is. Either is the next version in the copy's own chat, Undo takes it out
   again, and what is suggested after it starts from there. The line shows once; **Suggest to Asha…** goes on saying which version the
   copy has and which one Asha shows.
10. **Stop showing it** says first that the comments go too, then removes the page, the comments, the answers and the card.
    An app that is deleted in Builder is still shown, and the line that offers Undo says so. Its maker opens it on Start as the team has it,
    and stops it there.

### Trying it together

An app that keeps records for a team can't be judged by one person alone: does the board fill up, does the other one see who took a job?

1. **Try it together** is under the app, and in the maker's window. An app that keeps records in tables
   ([records](builder-app-records.md)) starts again, and what anyone adds to it this way is there for everyone who does the same, at once. The line under it says
   who is here: "Ben is here too. You see what each other adds and selects."
2. The app's own code runs as it will when it is finished and its records are shared ([shared records](builder-team-data.md)): it reads
   who added a record, and `mini.people()` gives the names of those who are trying it.
3. They are records to try with. Nobody's own records are read, and none of these go into an app that someone copies or adds. They stay
   when the maker shows a newer version, or suggests one, so the same example can be tried with both. **Clear…** takes them away for
   everyone, and asks first. They also go when the maker stops showing the app.
4. Without that press the app is tried alone, as before: what is typed in it stays in its frame and is not kept.

5. **Select a part**, which is how a comment gets its place, also shows it to whoever tries the same version at that moment: a dashed ring
   in the app, in the colour that this person has all over Mini, with their name on it, and "Ben points at Button: Add" under the app.
   **Go to it** brings it into view. It lasts as long as the part is selected, and is never stored. This works in every app, with
   records or without.

### Sharing out what is left to do

With ten open comments and one maker, the maker is what everyone waits for. A teammate can do one of them instead.

1. **I'll do this**, under an open comment on a teammate's app, opens the person's own copy of it with that comment in the box, to read and
   send. Where they have no copy yet, it makes one. Under the comment everyone reads "Ben is doing this", so no two people do the same;
   Ben has **Go on with it** and **Leave it to others** there. **Change all** in the maker's window leaves out what a teammate does.
2. When Ben suggests the copy, the window asks which of the comments they took it answers, ticked where Ben asked for them in the
   comment's own words. The comment then says "In the version that Ben suggests".
3. Asha tries it and uses it as any suggested version. When Asha shows the next version, those comments are ticked already.

The maker can still change anything themselves. A word that nothing came of ends after a week, so it holds nobody up.

### Suggesting other words

"The button should say New habit" is the most common comment there is. It should not need a model, or the maker to type it again.

1. A teammate selects a part and presses **Suggest other words**. The box holds the part's own words; what they type over them shows in the
   app at once, on their screen only. **Suggest them** makes it a comment that reads: Change “Add habit” to “New habit”.
2. **See it in the app**, under that comment, shows the words in the version on screen, for anyone, until it is pressed again.
3. **Use these words**, for the maker, changes those words in the page and nothing else, as [Edit text](builder-words.md) does: a step of
   its own in the chat, with no model, that Undo takes back. The comment is then ticked in the window for the next version. A teammate who
   presses **I'll do this** gets the words in their copy the same way.

The button is there only for words that stand in the page itself, once: not for what someone typed into the app, or what its script
writes. If the maker changed that part in the meantime, the comment goes into the box as any other does. The comment always shows exactly the
words that would be put in, whatever text came with them from the room.

### Handing an app over

For when someone goes on leave, changes teams or has done their part.

1. **Hand it over…** in the maker's window asks everyone there whether they can carry on with the app, with a note for whoever does. The
   card on Start says "Can you carry on with this app?", or to someone who may only look that Asha is looking for someone. **Ask a teammate** tells one person. **Keep it yourself** takes it back.
2. A teammate opens the app, reads the note and presses **Carry on with it**. They get an app of their own that starts from the version
   the team has, with the open comments in the box as one change to ask for. The first one to press has it; the maker reads "Ben carries
   on with this app". Until Ben's is shown, **Give it back** is there, and **Keep it yourself** in Asha's window; Ben keeps the app they
   started.
3. Once Ben's is shown, it takes the place of Asha's in the list. The comments that were open there stand under Ben's, as said "on Asha's
   version 4", and are Ben's to tick off. In Asha's window, **See theirs** opens it.
4. Asha's app and the chat with Builder behind it stay where they are. When the app keeps records, its key for shared ones goes along
   ([shared records](builder-team-data.md)): what the workspace shares in it opens in Ben's too.

This hands over the work in Builder. The app that people already added stays its owner's; passing on that one, so that people get its next
version from Ben, is in Share: [Who looks after an app](builder-share.md#who-looks-after-an-app).

### Rules for the team's apps

What all the apps made in one place should have in common, like how dates are written or what a customer is called, is said once.

1. Start has **Rules for Garden's apps** once someone there showed an app. Its window lists the rules, each with who wrote it, and
   anyone who may write in the workspace adds or removes one. There are eight at most, each one line. **Put it back** undoes a removal.
2. Builder keeps to them in every app someone makes there: they go to the model with each ask, plan and question, next to the person's
   own [notes for the app](builder-notes.md). A line over the box, "Keeps to the 3 rules for Garden's apps", says so and opens them.
3. **Keep to them in …** in the same window turns them off for one app. **Bring this app in line…** puts an ask in the box for an app that
   was made before a rule.

A rule is written by someone else than the person who asks, so the model is told what it is: how the team's apps look, read and work.
The person's own words come first, and a rule is no reason for a permission or a web address. Whatever a rule says, Builder checks the
page and asks for each permission as before.

The same window has two things that code can check, so they are kept apart from the rules:

- **Words**: what the team calls things. "Say job, not task or ticket" goes to the model with each ask and plan. A new app that still
  says "task" on its screens is read once more for it, unless the person asked for that word by name. Only what people read
  counts: the names of tables, fields and saved keys stay as they are. There are twelve at most, and no word is said both ways.
- **Colour**: one of the soft colours that a plan picks from. A new app in **Mini standard** gets it, with its icon, whatever colour the plan
  picked. A colour that the person names in the ask wins, and so does [a style](builder-styles.md) with a colour of its own.

What the apps shown there already have in common is offered for one press: a word that two of them use for the same kind of record, and
the colour that most of them have. Nothing is agreed on by itself. In an app that was made before, the window says which words it has
otherwise, **Bring this app in line…** names them, and **Use the team's colour** changes the colour as a version of its own, with Undo.
An icon that was drawn for the app keeps the colours it was drawn in.

Words and colour are read only in the place they were written in. A copy of an app in another workspace takes none of them along.

### Hearing of it without opening Builder

The team's **What changed**, on the home page and in the command bar, has a line for an app that someone did something to: "Asha showed
version 3", "Ben thinks version 3 looks good", "Chen commented". A press opens the app. It says what was done, never what was written, and
nothing is said of what someone took back, or of the maker's ticks on comments that a new version answers. It follows Mini's own
rules ([What changed](collaboration-framework.md)): someone who keeps what they have open to themselves is not in it.

### Asking for an app

Under the apps shown, **Asked for in Garden** has what someone needs an app for and has not made.

1. **Ask for an app** takes a sentence or two. Everyone there reads it, with who asked. Until someone asks, that button and one line
   are all there is, and a viewer sees nothing.
2. **I want this too** adds a teammate's name. What most people want comes first.
3. **Make this** puts the words in the box above, with "Asha asked the team for this". The teammate reads them, changes what they like
   and presses **Make it** as for any app of their own. Only then does the team read "Ben is making it". Two people may make the
   same one. Closing the note first makes an app that has nothing to do with the ask.
4. When Ben shows that app, the ask has **Try Keys**, and Asha finds it at the top of the list. The window where he shows it says who
   waits for it.
5. **Take back**, or **Remove** once there is an app, is for the person who asked, and takes along what the others said to it.

An app made in one workspace can go on in another: see [Move or copy an app to another workspace](builder-carry.md).

### Asking for a fix or a change in an app the team uses

Most apps are used by people who did not make them. What is wrong in one, or what they would change, got back to the maker in a chat, or
not at all.

1. **Report a problem or ask for a change…** is in the app's menu in the sidebar, in its settings in Library and in the command bar, and
   under **Manage** in Mini's own line in an app that shares its records. The app's page in Library ([Library](library-made.md)) has it too,
   and says there how many people open it when it is one's own. It opens over the app: **Something is wrong** or **Something
   should change**, a box, and what others in the team asked already, each with **I want this too**.
2. **Send** puts it on the team's list and sends it to the maker as a message from the person, with the version they have. The maker's
   inbox has the message, with **See what people ask for in Habits**. Somebody who may only look can't write on the team's list: theirs goes
   as the message alone, and the window says so before they send. A guest can't write messages either: they copy the words and send them their own way.
3. The maker has the same window as **What people ask for…**, on the computer where the app is made. **Change this…** opens the app in
   Builder with the words in its box, to read before they are sent, and the list then says that they are working on it.
4. **Answer…** says that it is in the app, or not now, with the reason. In Builder, **Tell them** after the change, **It's in the app** and
   **Not now…** do the same. Everyone who asked or wanted it gets the answer as a message from the maker, ten people at most, and "Fixed, in version 0.3.0" stands
   on the list. When they can't get that version yet, the message says that it comes with the next one.
5. **It still happens…** and **Ask again…** put an answered one back among those that wait, with new words. **Take back** takes away one's own.

**Change in Builder**, in Mini's menu for any app, offers **Suggest a change…** where the app is not among one's own apps. That goes on the
same list, and so does all that was suggested before. In Builder, the list is **Asked for in Garden**, where it says "A change to
Habits" or "A problem in Habits". Nobody is offered to make an app of it.

It goes by the app's id in Mini, which everyone who has the app shares. People keep the version they have until the maker sends the new
one, as with any change. A teammate who made a copy of their own has another app: what is asked of this one does not go there.

### Whether it is used

The maker's window starts with how many people opened the app last week and the week before, and a small picture of up to eight weeks.

- They are totals for everywhere the app is shared, and never say who. One or two people read as "fewer than 3 people". The maker is not counted.
- Mini tells Portal once a day that a person has the app open, only in a team's place, and only while **Show teammates what I have open** is on. Someone who turns that off is not counted. The window says both.
- Portal keeps who was counted until that week is over, to count each person once, and then the number alone. Only the person who
  shared the app can read it (`GET /packages/{id}/use`, [Portal API](../PORTAL_API.md)). A Portal from before this does not count, and the window says that.

### Before two people make the same app

While someone describes an app on Start, one line under the box says when the team already has one like it:

- "Asha already shows Meeting room keys, which may be what you need.", with **Try Meeting room keys**. The words in the box stay.
- "Asha asked the team for an app: “…”", with **Make it for Asha**. That makes the app from the person's own words, and Asha reads that
  they are making it once they press **Make it**.
- "Chen is making an app that Asha asked for: “…”", with **I want this too**.

It comes once the typing rests for half a second, names one thing at a time, and never holds anyone up. The cross puts that one away
while Start is open. The same line is there where someone asks the team for an app.

What is alike goes by plain words, on the person's own computer: the app's name, what it is about and the ask it was made for, without
the words that every description has. One word in common is enough only when it is about all that both say, because a line that is wrong
half the time is not read. It does not find two descriptions that say the same in different words.

The open app is one of the team's shared items (CONTRACT § 5), so Mini can show who else has it open, keep its discussion and hand it
to a teammate. Only an app that its maker shows is ever named there.

### Building it together

Until here the team tries one person's app, or each goes on with a copy. This is for two or more people who build the same app at the
same time. Each has the whole app in their own Builder, and there is one app that they all have.

1. In the maker's window: **Build it together…**. It says what the others get, and that nobody sees the chat or what was kept in the
   app. A teammate who can add to the place finds **Build it with Asha** on the app, and gets it as it is there now.
2. A line over the app says one thing at a time, the most pressing first: what the others added that is not here yet, what somebody made
   that is in nobody else's app yet, what somebody is asking Builder for at this moment, or that this is the newest version.
3. What a person makes is shown to the others as soon as it is a version, before it is in the app: "Ben made “A list with checks”. It
   isn't in the app yet." **See it** opens it to try, beside one's own and both together. From there it can be put into one's own app, or
   added for everyone.
4. **Add mine to the app** gives it to everyone. Nothing changes in the others' apps by that: they see it first too, and **Bring it in**
   puts it into theirs. Undo goes back to before.
5. When both changed the app at once, one of them is first. The other is told, and brings that in before adding. Where they changed
   different parts, both stay, and **Together** shows what comes out. Where they changed the same part, the person chooses for each such
   place between their own, the other's, or both where both only added something. Nothing is chosen for them, and the button waits.
   What was made is never thrown away: it stays a version in the app of whoever made it, and the others read that a choice was made.
6. The button with the people on it lists who is here, what is not in the app yet and what was added by whom. There a person leaves, or
   the maker stops it for everyone. Everyone keeps their app as it is.
7. Someone who asks Builder for a change before they brought in what is new hears of it first, and so does someone who asks for what a teammate
   made already ([In a copy of one's own](builder-says-first.md)).
8. Offline, people go on with their own app. What they made is shown to the others, and can be added, once they are back.

## What goes where

| Part | Where |
| --- | --- |
| The rooms, and what is taken from them | `apps/builder/src/core/teamApps.ts` |
| What is asked for, who wants it and who makes it | `src/core/teamAsks.ts`, `src/ui/TeamAsks.tsx` |
| The entries that ask for a fix or a change, as Builder and Mini's window read them | `sdk/types/appAsks.ts` |
| Asking and answering from inside an app | `ui/shell/src/state/appAsksStore.ts`, `ui/shell/src/frame/AppAsksDialog.tsx`, `InboxAppAsk.tsx` |
| Whether an app is used | `ui/shell/src/state/appUse.ts`, `crates/mini-portal/src/service/app_use.rs` |
| Saying that the team has one like it | `src/core/teamSame.ts`, `src/ui/TeamSame.tsx` |
| The marks on the parts that were commented on | `src/core/teamSpots.ts` |
| Who does which comment, and in which version it is | `src/core/teamWork.ts` |
| Other words for a part | `src/core/teamWords.ts` (with `words.ts`), `src/ui/TeamComposer.tsx` |
| Handing an app over, and who carries on | `src/core/teamHand.ts` |
| What people add while they try it together | `src/core/teamTry.ts`, `src/ui/TeamTogether.tsx` |
| What the answers say, in words | `src/core/teamAnswers.ts` |
| Rules for the team's apps | `src/core/teamRules.ts`, `src/ui/TeamRules.tsx`, `src/core/appnotes.ts` (what the model gets) |
| The team's words and the colour of its apps | `src/core/teamHabits.ts`, `src/ui/TeamHabits.tsx`; the look check of a new app in `src/core/app/engine.ts` |
| Two versions to choose from, and who prefers which | `src/core/teamPicks.ts` |
| What the team's "What changed" says of an app | `src/core/teamDid.ts` |
| Opening them, what is new, the shared item | `src/ui/useTeamApps.ts` |
| Start's list, the teammate's screen, the maker's window | `src/ui/TeamShelf.tsx`, `TeamAppView.tsx`, `TeamDialog.tsx` |
| The app in its frame, and what changed in it | `src/ui/TeamPreview.tsx`, `src/core/whereChanged.ts` |
| A copy of one's own, and what it started from | `src/core/teamCopy.ts`, `teamBase.ts` |
| Two people's changes in one page | `src/core/teamMerge.ts` |
| Building it together: the room, one's own app beside it, the line and the look | `src/core/teamBuild.ts` (pages in `teamPages.ts`), `teamOwn.ts`, `src/ui/useTeamBuild.ts`, `BuildTogether.tsx` |
| The ask that comments make, and which of them a version answers | `src/core/teamTodo.ts` |
| Suggesting that copy back, and using it | `src/core/teamSuggest.ts`, `src/ui/TeamSuggested.tsx` |

- One room, `team-apps`, has a card for each app, the comments, the answers, the maker's ticks and what is asked for. A
  suggested version is such a card too, with the app and the version that it started from. Each app's page is in a room of its own in
  pieces, because a page can be larger than one entry. The card names the pieces and what they add up to, so a page that is half
  there is never shown.
- The team gets the page and its header (name, description, icon, what it asks for). It never gets the chat with Builder, the older
  versions but for the one that the maker puts beside it, or anything kept in the app. Words written into the page itself do go along, and the window says so.

## What is enforced, and where

- **Who may read and write:** Portal, by the workspace's or project's roles. A viewer can try an app and read the comments.
- **Whose word it is:** every id ends with the account that wrote it, and an entry that Portal says someone else wrote is left out. So
  nobody can show an app as another person, tick off a comment for its maker or change what someone said.
- **What an app can do:** in the preview it has no network, no model, no files and none of the person's records, whatever its header
  asks for. A copy asks for its permissions as any app does when it is added.
- **What an app can do while it is tried together:** ask Builder to keep or drop a record of a table that its page declares, and nothing
  else. Builder decides: at most 300 records of 8 KB, and 40 changes in ten seconds from one person, so an app that answers each change
  with another one stops there and says why. The records go out under the name of the person who pressed **Try it together**. A viewer
  sees them and can't change them.
- **Which version is the newest** while an app is built together: one entry names it, and it is written only if nobody else wrote it in
  the meantime, so two people who add at the same moment can't both be first. A version is never changed once it is there.
- **What is read:** names, comments, icons and headers are checked and cut to length, and a page that does not match its card is not run.

## Limits

- Rules count from when the team's room has opened, a moment after Builder. Whether an app keeps to them is up to the model; nothing
  checks it. The styles that an admin sets have their own rules, which the [vibe check](builder-styles.md) does look at.
- An ask says that someone is making it until they say otherwise or show the app. That they stopped is not noticed by itself.
- What was asked of an app is read on the list of each place that has it, up to twelve places. A message that did not reach someone is said
  so and not sent again by itself.
- What people ask for is offered as the maker's on the computer that has the app in its Builder. On another one of theirs, the window opens the same
  list from the app's menu, without **Change this…**.
- What a person has read is kept on each device, so an app can be new again on another one.
- **Show what changed** compares what each version shows when it starts. A change further in, behind a press, is not found, and what the
  person typed doesn't count. The team has no page of an older version, so someone who opens the app after the maker showed a newer one
  has nothing to compare it with.
- A mark stands on the part at the place where it was when the comment was written, in that version only. In an app that lists things
  in another order by then, that can be another one of them. A comment on another version has no mark.
- An app that was handed over is a new app: it starts at version 1, and people who added Asha's to their Mini get Ben's only once they
  add that one. Versions that were suggested for Asha's stay with that one. When Asha stops showing it, its comments go too, also from Ben's.
- A picture or file added while an app is tried together stays with the person who added it; the others see its name. An app that keeps
  what it has with `localStorage` instead of tables can't be tried together.
- Showing needs a connection. A comment written offline waits on the device and says so.
- The team has one version of each app at a time, or two while the maker asks which one they prefer, and one suggested version from
  each copy. Mini before this shows a teammate the first of the two only.
- Two people's changes go together line by line, from the version that both started from. Lines that both changed, or that lie beside
  each other, and a name that both added, are not put together: nothing is guessed. That the two work well together is not checked, so
  the screen asks people to try it first. When the version that both started from is no longer kept, there is only the other person's
  version to use. A copy keeps one page of the maker's beside its own versions, the last that it took in.
- A copy that took in a version doesn't know what the maker's app asked for then. When the next one is put together with it, everything
  that either asks for stays, also what one of them took away.
- An app that is built together keeps the pages of its newest versions; an older one can be read about and not opened.
  When the page that two apps both came from is not on the device any more, the choice is between the two whole apps.
- Building together shares the page. The app's name and icon stay each person's own. The version that the team tries and comments on is
  still the one that its maker shows. To take something out for everyone, take it out of one's own and add that.
- Someone who builds with an older Mini sees none of this, and nothing of theirs is lost by it.
- Someone who may arrange a workspace can remove any entry in its rooms, as in every room.
