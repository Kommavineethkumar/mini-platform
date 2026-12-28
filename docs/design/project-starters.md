# Starting a workspace or project with a set

A new project is four empty apps, and nobody says where to begin. A **set** puts the first items in: tasks with days on Board, two
notes, the meetings on Schedule and a canvas, linked to each other. The person sees all of it before anything is made, and one press
takes it out again.

| Set | For | The day it asks for |
| --- | --- | --- |
| A launch | From agreeing what is in it to looking back | Launch day |
| A weekly team | How you work, a weekly meeting and a look back | First weekly meeting |
| Something to find out | A question, conversations and what you learned | Share it by |
| An event | The place, the people, the day itself and what is left after it | Day of the event |
| Work for a client | What was agreed, a weekly update and handing it over | Hand it over by |
| Hiring somebody | What the job is, fair conversations and a decision | Decide by |

Each set also brings a first step or two for everybody new, which open its notes. The last three name what people will ask about, and the
preview asks who looks after each. The note for a hiring set says that everybody in the place can read it, so what is thought of a
person is kept somewhere else.

## Where it is

* **Home**, as one card, in a workspace or project where nobody has made anything: no task, no note, an empty team shelf and no set
  used before. Only for someone who may add things. "Not now" is for good on this computer, and so is a place that turned out to be in
  use. It is a suggestion like the others there, so it waits when Home already shows one.
* **"Start with a set…" in the command bar**, at any time, also for a place in use. The canvas layout goes beside what is drawn.

## Rules

* **Everything is shown first.** The dialog lists every item under its app, with its day, and each can be left out. The button says how
  many it adds. Days follow the one the person picks: none is before today, meetings are on working days at ten, never two at once.
* **They are ordinary items.** Tasks go through the Portal like any other. Notes, events and shapes are entries of the rooms the apps
  already keep, so they show at once for everyone, and no app knows they came from a set.
* **They are linked.** Each task links to the first note (Board's own links), the notes link to each other, and the first note goes on
  the team shelf, which is where a teammate looks first. After it, that note opens.
* **All or nothing.** When a part does not go through, what was made before it is taken out and the dialog says why. If even that
  fails, the command bar keeps the way back.
* **Taking it out leaves what somebody has worked on.** An item goes only if it is still as it was made: a note, an event or a shape by
  its number in the room, a task by when it last changed and whether anybody commented. The canvas layout goes or stays as one. What
  stays is named. "Undo" is on the notice, and "Take out the first items" is in the command bar for a day, on the computer it was
  made from.
* **Two people cannot fill a place at the same moment.** The room `starters` (Mini's own, app id `core`) holds one entry, `place`:
  which set, who and when. It is written first, against what was read, so the second person is told who was first.
* **An app that is off is left out,** and the dialog says so.

## Where the code is

`ui/shell/src/state/starterSets.ts` holds the sets as data and makes the plan (pure). `starterValues.ts` writes a plan the way each
app keeps it; `starterValues.test.ts` runs the apps' own checks over every set, so a change to what an app takes shows there.
`starterMake.ts` makes and takes back, `starters.ts` is the offer, the dialog's state and what was made last. The screens are
`frame/StarterCard.tsx` and `frame/StarterDialog.tsx`.

A new set is one more entry in `STARTER_SETS`. Keep it small: at most eight tasks, two notes and three meetings, in words that
read well with any name in `{name}`.

`starters.e2e.test.ts` starts a project as one person and reads it as another, on a Portal of its own.

## A team's own sets

"Save this as a set…" in the command bar, or at the end of the list of sets in a place that is in use, keeps the shape of a workspace
or project for the next one (`frame/KeepShapeDialog.tsx`). Everyone in the workspace can start from it: it is in the same list, with
who saved it, and goes through the same preview.

* **What is kept.** A task's title and its day. A note's title, its headings and its checklist lines, unticked. An event's title, kind,
  length, time and how it repeats. The names of frames on the canvas, as empty columns. The team's first steps, with the note each one
  opens when that note is in the set too. The topics of "Who to ask", never who looks after them. Everything else stays: descriptions, comments,
  who did what, the rest of what was written, who was invited, join links. A set goes to the whole workspace while a project may not be
  open to all of it, so the dialog lists every line it keeps and each item can be left out.
* **Days** are counted from the day the project led up to, which starts out as the last day anything was due. A weekly series keeps
  its weekday.
* **The name** gives way: wherever the project's name stands as a word of its own, the next one's will. The dialog marks each place.
* **The two lists for people.** Starting from a set that has them, the preview shows the first steps to tick and asks who looks after
  each topic now; a topic with nobody is left out. A place that has a list of its own keeps it: the set's is left out, and the write
  is refused when a teammate was first. "Undo" takes the lists out too, unless somebody has changed one or ticked a step since.
* **How much.** Forty tasks, six notes, twelve events, six frames, ten first steps and thirty topics in a set, and twelve sets in a workspace. The dialog says what
  does not fit. Notes from the team shelf come first, since a set's tasks link to its first note.
* **Where.** One entry `set-…` for each in the workspace's core room `starters`, beside the entry that says who started the workspace.
  Whoever may add to the workspace may save one and take one out, with "Undo". It is read as someone else's word: what is not right
  is left out.

What is kept is decided in `state/shapeOf.ts` (pure), read and written in `state/savedSets.ts`.

## The welcome for someone new

A person who has just been added to a workspace or project gets one card on Home there (`frame/NewHereCard.tsx`). It is not the
product tour (`state/welcomeTour.ts`), which shows Mini itself.

* **What it says.** The place and what it is for, who started it and with which set. Up to six people: who leads it first, then who is
  here now, then who looks after it, each with what they are on now ("What the team is on", below). A name opens what is known about
  that person. Up to three things: a task that is already theirs, then what the team keeps on its shelf, then a
  task nobody has. Under them stand the apps teammates made or added for this place that the person does not have yet, in one row
  (`state/teamMade.ts`). It comes from the catalogue, which lists for each person only what they may add, and pressing it goes to the Library's page for what the team made,
  where everything the app may do is said first. The first thing is marked "Start here" and has the button. Opening it moves the mark to the next, and after the
  last the card goes. With nothing to open it offers to go to what a teammate has open. In a place with nothing to open, read or ask
  about yet, it offers "See what your team can do" (below), the one place that list is mentioned unasked.
* **Who gets it.** Mini keeps, on this computer and for each account, which places the person knows. The first time it looks, somebody
  who joined the organisation in the last two weeks is new in all of them, and everybody else in none. A place added later is new.
  Whoever made the place is not welcomed to it, nor is somebody alone in it.
* **How long.** Until "Got it", or three days from when it first showed. The page's other suggestions wait while it is up.
  Mini starts on Home for that time, where it would start with the Dashboard. A page the person or the organisation chose stays.
* **What a teammate left** for them (see "Someone joined" below) comes first.
* **A guest or a viewer** is told on the same card what they can do here: open and read everything that is shared, but not change it,
  and for a guest that they cannot write messages either. "Ask for access…" is next to it ("Who can see this" in
  [collaboration-framework.md](collaboration-framework.md)). No task is offered to take, since the Portal would refuse it.
  "See what you can do here" opens the list below.
* **It only reads.** Nothing is written for the team, so nobody can see who has or has not looked. It is held back while Mini is
  locked or the person is presenting. A read that fails shows nothing, and it is tried again when Home next comes up.

The rules are in `state/newHere.ts` (pure), what is read and kept in `state/newHereStore.ts`.

## Apps the team works in

What a team shares opens in apps, and somebody new may not have them all. Home then says so, "Your team works in Canvas and Cookbook
here", with what cannot be opened without them, and one press adds them (`frame/TeamAppsCard.tsx`).

* **Which.** An app counts when something of it is on the team's shelf or named in the first steps, or when teammates changed two or
  more things in it in the last month. Your own changes do not count.
* **Only what comes with Mini.** Those are installed from this copy of Mini, for the person, as the goals on first run are, and an app that
  needs a review is left to the Library. Any other app is not offered here. One that is installed and turned off was the person's choice.
* **"Not now"** is kept on this computer for those apps in this place. A further app brings the line back. "Add the apps your team
  uses" stays in the command bar as long as one is missing.
* **While the welcome is up** it has the button, and the line of its own waits. It also waits behind the team's news.
* **Nothing is told to the team**, so nobody can see who has which app. An app that could not be added is named, with why, and the
  others are in all the same.

The rules are in `state/teamApps.ts` (pure), what is read, kept and added in `state/teamAppsStore.ts`.

## Someone joined

The team's side of the same day. When somebody new is in the place, Home says so to the others, and "Get Ben started…" opens a dialog
with three things, all optional: a first task, a time to say hello, and a few words (`frame/FirstDayCard.tsx`, `FirstDayDialog.tsx`).

* **Who is told.** Each computer remembers who was in a place, so the first look says nothing and later ones know who came after. In a
  place of up to 12 everyone is told, in a larger one only whoever leads it, made it or looks after it. Never a viewer, and nobody
  while they are being welcomed themselves. It goes with "Not now", after three days, or when a teammate has helped. The dialog is
  also in the command bar, for anybody in the place, at any time.
* **A first task** is an open one that nobody has, the one due first on top, or a new one written there, which goes on the board with
  their name. In a board with none free the field for a new one is all there is. A viewer is offered none.
* **A hello** is 30 minutes, at the times Schedule's own "Find a time" would give for the two, with the same words about what they go
  by. It becomes an ordinary event in Schedule, so it reminds both of them, and is held in Mini where Creative is turned on.
* **Nothing is chosen beforehand**, and the button says what it will do. All of it is done or none: when a teammate took the task a
  moment before, the dialog says so and shows the board as it is now. The notice takes everything back, except what somebody has
  worked on since, which it names.
* **What the new person sees.** Their welcome shows the words with who wrote them, that task first ("From Asha"), and when the hello
  is, read from Schedule each time so a moved one is right. It shows also to somebody who has put the welcome away or was never
  welcomed, once for each hello, for two weeks.
* **What is kept.** One entry in the place's `starters` room, `hello-<them>~<who left it>`. The Portal records who wrote an entry, and
  one that names another writer is ignored. Everyone in the place can read it, and the dialog says so. Entries older than 60 days go
  when the next hello is left. Nobody is told whether the new person has looked.

The rules are in `state/firstDay.ts` and `state/firstDayTimes.ts` (pure), what is read and written in `state/firstDayStore.ts`.

## A week later

A week after a teammate got somebody started, Home says so to that teammate, and to nobody else (`frame/WeekInCard.tsx`): "You got Ben
started in Atlas a week ago". It stays for a week, until "Got it", or until they leave Ben something new.

It comes sooner when Ben has done all of the first steps: "Ben has done the first steps in Atlas". That is the moment to choose what comes
next, so there is no second line after the week. Somebody who had done them before the hello is not named.

* **It says what everybody in the place can read already:** whether the first task is finished or open, how many of the first steps are
  ticked, and how many other open tasks are theirs. When no step is ticked it says nothing about steps, because ticking them is up to
  the person. Ben is not told that somebody looks, and nothing is counted or kept.
* **"Choose what comes next…"** opens the dialog from "Someone joined" with the words for a second time: another task, 30 minutes
  together, a few words. What is left there is news on Ben's Home as the first one was.
* A day that was got ready before the person came does not start the week, because nobody knows when they came. The hello after it does.

The rules are in `state/weekIn.ts` (pure), what is read in `state/weekInStore.ts`.

## Someone is coming

The day can be ready before the person is. "Get ready for someone who is coming…" in the command bar keeps a first task, which can
be written there too, and a few words for somebody who has not joined the workspace or project yet (`frame/ComingDialog.tsx`).
When they open Mini here for the first time, both are on their Home.

* **Who it is for** is found by the address they will join with, so they need not have been invited yet. The address is not kept where
  the team can read it: what is written is a hash of it that is of no use in another organisation. The name is only for the team, until
  the person brings their own. For somebody who is here already the dialog turns to "Get Ben started…" instead.
* **The task stays free on the board** until they take it, because the Portal gives a task only to somebody who is in the place. The
  dialogs say for whom it is kept, and nobody is kept from taking it. On their Home it says "Kept for you by Asha", and "Take the first
  task" makes it theirs. If somebody was faster, only the words are left.
* **Nothing is sent**, to them or to the team. What waits is listed in the dialog, where whoever wrote it can change it or take it out.
* **On Home**, whoever invited somebody here is offered to get ready for them, until something is ready, they are here, or "Not now".
  The Portal tells only an owner or admin of the organisation who was invited, so nobody else is offered it there.
* **When they come**, "Priya joined Design" says to whoever got ready what is on Priya's Home, and offers a time to say hello.
* **What is kept.** One entry in the place's `starters` room, `coming-<hash>~<who keeps it>`, for 60 days.

The rules are in `state/coming.ts` (pure), what is read and written in `state/comingStore.ts`. `state/coming.e2e.test.ts` gets a day
ready as one person and takes it up as another, on a Portal of its own.

## Nobody else is here yet

Somebody who makes a workspace is alone in it until they invite people, and that is done in the Portal app. Home says so in one card,
"You are the only one in Design", with "Invite people…" (`frame/InviteCard.tsx`, `state/inviteStore.ts`).

* **It opens the Portal's own dialog** on Members, with this workspace ticked. Mini sends nothing itself.
* **Only for somebody who can do it**: an owner or admin of the organisation, online, in a workspace of a team, with the Portal app on.
  Never in a personal workspace or a project. It goes away once somebody is here or an invite waits, and "Not now" is for good for that place.
* **"Invite people…" in the command bar** is there for the same people, also once there is a team.
* **It comes last on Home.** One suggestion shows at a time, and a waiting card is hidden by a `~` rule in the stylesheet of the card
  before it. A rule in `home.css` that says `display` for these cards has to be in `:where(.home)`, or it shows them all at once
  (`frame/oneSuggestion.test.ts`).

## What your team can do

Most of what a team has in Mini is found only by somebody who knows its name. "What your team can do here…" in the command bar, and the
last row of "Here now" › More, name eleven everyday jobs in three groups, each one press from what does it (`frame/CanDoDialog.tsx`,
`state/canDoStore.ts`).

* **A job, not a feature.** "Find out who to ask", and never the name of a dialog. One short line under it says what is there.
* **Only what works now.** Somebody who may only look is not offered "Say you are going away", and reads "See what everyone was asked" where
  a teammate who may write reads "Ask everyone a question". With something shared in front the first row is about that: "Talk about “Launch plan”". The list goes away when another place comes to the front.
* **A guest or a viewer** gets "What you can do here…", also behind the "View only" mark in the top bar. It begins with why they may only look
  and "Ask for access…", and lists what works for them: read what is shared, write a note only they see, and, for a viewer, a message to
  a teammate. A guest cannot send messages, so no line promises one.
* **Never pushed.** It does not open by itself, has no badge and does not count what was tried. Somebody alone is not offered it. The
  welcome mentions it once, only when it has nothing better to offer.
* **"Try new things for teams…"** opens Settings › Labs at the Team set. It turns nothing on.
* **Nine is the most.** A new feature takes the place of a line, is named in the line under the job it belongs to, or waits in the command
  bar. Decisions and open questions are in the list of discussions, and the recap of the week opens from the goals.
* **After an update** the "What's new" note names up to four of these jobs under "New for your team", when they came after the version the
  person had (`state/newForTeam.ts`). Each opens in one press, and the note leads to the whole list. Nobody working alone sees that part.

## First steps

The things everybody new has to do in a place, written once by the team: "Read the brief", "Say hello to Asha", "Ask for access to the
test machine". The welcome says what matters today; this list is the same for everyone and stays longer.

* **Writing it** (`frame/FirstStepsDialog.tsx`). Up to ten steps, one line each, in the order the team puts them. A step can open an item
  of the team's: one from the team shelf, or one that is open here now. The dialog is in the command bar ("First steps for everyone
  new…"), and Home offers it to whoever is told that somebody joined a place without a list. Anybody who may change the place may
  change the list, and "Undo" puts it back. When a teammate changed it meanwhile, the dialog says so and keeps what was typed.
* **On whose Home it is** (`frame/FirstStepsCard.tsx`). It comes with the welcome and stays after "Got it", until every step is done, it is
  put away, or 30 days have gone. Whoever wrote it does not get it. Anybody else can put it on their own Home from the dialog.
* **Ticks are shared, and the card says so.** What somebody ticked follows them to another computer, and the team sees in the dialog
  how far each one is, as does whoever opens "Get Ben started…". Putting the list away is told to nobody. A viewer cannot write to the
  place, so their ticks stay on their computer, and the card says that instead.
* **What was missing in them.** Whoever works through the list knows best what it leaves out. "Something missing?" on the card tells the
  person who wrote it, in one line (`frame/MissingStepDialog.tsx`), and says that everybody in the place can read it. They find it on
  their Home, once their own first steps and welcome are not in the way, and "Add it to the steps…" opens the list with it as a new
  step to put into words. It can be put away too. The dialog shows what waits to anybody who may change the list, also when the
  writer has left. A viewer is not offered it, because they could not tell anybody.
* **What is kept.** In the place's `starters` room, one entry `first-steps` and one `steps-<them>` for each person who ticked something.
  The Portal records who wrote an entry, and ticks under another person's id are ignored. A step keeps its id when its words change,
  so its ticks stay. Ticks older than 180 days go when the list is next changed. What somebody missed is an entry `missing-<word>` of
  theirs, and `missing-seen` says which of them were looked at.

The rules are in `state/firstSteps.ts` (pure), what is read and written in `state/firstStepsStore.ts`. What was missing: `state/stepsMissing.ts` and
`state/stepsMissingStore.ts`.

## Who to ask

Somebody new knows neither whose job a thing is nor whom they may bother. A short list says it: "Billing, Ben", "Design, Asha". The
team writes it once, for a workspace or a project (`frame/WhoToAskDialog.tsx`).

* **Reading it.** Each topic with the person, what they say of themselves ("Out today") or that they are here now, and "Write a message",
  which opens a new message to them in Portal. The person writes it and sends it; Mini sends nothing. Without Portal here, the list
  only says who it is. Everyone in the place can read it, viewers too.
* **Finding it.** By typing the topic in the command bar: "invoices" offers "Ask Ben about Billing". The list itself is under "Who to
  ask…" there, in "Here now" behind More, and on the welcome card, where a face says what to ask that person about.
* **Writing it.** Up to 30 topics, each with a person and, if it helps, more words it is found by. Anybody who may change the place may
  change the list, and "Undo" puts it back. A project's list can also name somebody from the rest of its workspace. Nobody is told
  that they were named, and the dialog says so, so that they are asked first.
* **When somebody leaves**, their topics stay and say that the person is not in the team any more, until the team names another one. Mini
  says it only when it could read everybody: a guest of one project may not see its workspace.
* **What is kept.** One entry `who-to-ask` in the place's `starters` room. It holds names and what the team typed, and nothing about how
  often somebody is asked.

The rules are in `sdk/types/whoToAsk.ts` (pure), what is read and written in `state/whoToAskStore.ts`. The list is read when the command bar opens
in a team's place, when somebody is welcomed, and by its dialog. Agents read it with the team's words (below).

## What the team is on

A new teammate asks "what is everybody working on?" before anything else. Mini answers from the work, not from a status somebody has to
keep up to date (`state/onNow.ts`, pure; what is read in `state/onNowStore.ts`).

* **What counts.** For each person, at most three things: tasks of theirs that have begun, then what they changed in the last two weeks,
  then the task they have next. A task has begun once it has left its board's first column. Moving a card or giving a task away is not
  work on it, so the board's own changes do not count. What somebody took back does not either.
* **Where it shows.** One line beside a name on the welcome and in "Meet your team", such as "Working on “Final copy”". Opening a person
  in "Meet your team" lists all of it, and each row opens the thing. The find field there looks through it too, so "budget" finds whoever
  is on the budget. "The story so far" begins with it, under "Under way now".
* **What is already said is not said again.** When a row on the welcome is the thing somebody worked on, their line says the next one.
* **Only what the reader may open.** Tasks come from the Portal's list for this reader, changes from the rooms this reader is in, and an
  app they cannot have is left out. Nothing is written, and nobody is told who looked. With no answer the line is simply not there.

## Meet your team

A new teammate sees names. This says who the people are: each person writes a few words about themselves, once for a workspace, and
everybody in it reads them (`frame/MeetTeamDialog.tsx`).

* **What somebody can say.** What they do here, the best way to reach them, their usual hours, and one thing that is good to know. All
  of it is optional, and nothing is filled in for them: Mini does not suggest a job, and does not guess hours from when they are here.
  What they are on now is the one thing Mini says itself (above).
* **Reading it.** Whoever is here now comes first, then who wrote something, then the rest by name, each with "Write a message". Hours
  stand in the reader's own time, with the person's own under them where the two clocks differ, and with "outside their usual hours"
  when that is so. What the team asks somebody about (above) is shown with them.
* **Finding somebody.** By name, by what they do, or by what they are on: "About Asha" in the command bar, and a find field in the list from seven people on.
* **Finding a time.** "Find a time" beside somebody, where the workspace has Schedule (`frame/FindTimeDialog.tsx`). It offers the next times
  when neither is busy, by Schedule's own rules, in the usual hours of both where they wrote them, with what time that is for the other
  where the clocks differ. When the two days do not meet it says so, and offers what is early or late for the reader, never the other
  way round without saying it. "Invite" puts an event in the workspace's Schedule after looking once more that the time is still open;
  Undo takes it out, unless somebody changed it. The hello on a first day goes by the same hours.
* **Where it opens.** "Meet your team…" in the command bar and in "Here now" behind More, and the welcome card, which also says what each
  person does. The list begins with "Introduce yourself". It has a button of its own on the first steps card, and on the welcome while
  there is nobody to read about yet, until something is written.
* **Writing it.** Only the person, for themselves. An entry counts only when its author is the person it is about, so words that somebody
  else puts under a name are never shown. "Undo" and "Take it away" work as for every list here. In the next workspace the form starts
  from what they wrote in the last one, on this computer, and nothing is shared there until they press "Save".
* **What is kept.** One entry `about-<person>` in the workspace's `about` room. Viewers can read but not write. Somebody who left is
  not shown.

What is kept is in `sdk/types/aboutPeople.ts`, how it is said in `state/aboutPeople.ts` (both pure), what is read and written in `state/aboutStore.ts`.
Agents read it with who is on the team, and find somebody by it.

## The words you use

"The NPI review slips to next QBR" says nothing to somebody who came on Monday, and few people ask twice. The team keeps its own words
in one list (`frame/TeamWordsDialog.tsx`).

* **Looking one up.** By typing it in the command bar: the row says what it means, so nothing has to be opened. The whole list is under
  "Words we use…" there and on the welcome card. The words are the workspace's, also from a project in it, and viewers can read them.
* **Where it is used.** In a discussion, and in what teammates write to you on Home, a word of the list has a dotted line under it.
  Resting on it, with the pointer or the keyboard, shows what it means and who wrote that; pressing it opens the list there. Each word is
  marked once in a text. "NPI" and "IT" are found as they are written, "Ship room" in any case, and never inside another word, a link or a
  file's name. Only words of the same workspace are marked, because another one may mean something else. Whoever knows them all switches
  the marks off in the list, on that computer.
* **In the apps.** The same marks are in Canvas chat, in the Board's comments and decisions, in check-ins with their replies and the round,
  and in a project's check-ins in the Portal. An app draws them with `useTeamWords(mini.words)` of the kit and reads nothing itself: Mini
  hands the list to an app that came with it, and to no other (CONTRACT § 5, "The team's words").
* **Asking.** A word that is not there is asked with one press. Teammates who may change the workspace hear of it once, with "Explain it",
  and it waits at the top of the list until somebody has. Whoever asked is told once when it is explained.
* **Writing.** Anybody who may change the workspace may add, change and take out words. If a teammate has changed one meanwhile, the form
  shows what they wrote before it saves over it. Everything has "Undo", which leaves what somebody has changed since.
* **A list from somewhere else** is pasted: one word to a line, then a colon, a dash, a tab or a table's bar, and what it means. Bullets
  and bold are left out. Mini shows what it read before it adds anything. Words the team has stay as they are, and a word somebody asked about is answered.
* **Agents** look a word up before they guess what it stands for, and answer "who do I ask about billing?" from the same list, with who left
  the team and who covers for somebody who is away (`platform.team.words.read.v1`). They can write down what a word means when the person
  tells them to: the person sees the word and the meaning first, and the list says "Ben via Claude" (`platform.team.words.explain.v1`).
  They never change a word that is explained already.
* **What is kept.** One entry `word:<id>` for each in the workspace's `words` room: the word, what it means, who asked, who wrote it and through which agent. At
  most 500, a word of 60 characters and a meaning of 400. An entry without a meaning is a question. Nothing is kept about who looks what up.

The rules are in `sdk/types/teamWords.ts` and, for finding words in a text, `sdk/types/wordMarks.ts` (both pure), what is read and written in `state/teamWordsStore.ts`. The list is read when a team's place
comes up and kept live after that, because the command bar finds words by typing them.

## Hand over your work

Somebody goes on holiday, moves to another project or leaves, and what was with them stays with them: tasks nobody does, questions nobody
answers. "Hand over your work…" (`frame/HandWorkDialog.tsx`, in the command bar and in "Here now" behind More) gives it to one teammate in one go.

* **What it lists.** Everything that is with the person in the place in front, all of it chosen: open tasks with the due ones first,
  discussions handed to them that are still open, what they are named for in "Who to ask", and in a workspace the open records of the
  apps the team made that name them (below). Only people who may change the place can take
  it on. The button says what will move. Meetings stay with whoever holds them, and the dialog says so.
* **What moves.** Each thing where it is kept: a task on the board, and only while it is still with the giver; a discussion as "Hand to a
  teammate" does it, with a line in it; a topic in the list; a record in its app. Anything somebody changed a moment before stays as it is and is named, and the
  dialog stays open with what is left. "Undo" gives back what nobody has touched since; the lines in the discussions stay.
* **What the teammate finds.** A card on Home (`frame/HandedWorkCard.tsx`): who handed it, their note, and each thing one press away. It
  stays until "Got it". Handing over twice before that makes one card, not two. The other suggestions wait behind it.
* **Somebody who left** cannot hand anything over. While open work here is still with them, the dialog offers "Whose work", and the person
  who is looking may take it on too. Mini says it only when it could read everybody in the place, and never of an owner or admin of
  the organisation, who is in every place of it without being named there. There is no way back for tasks, discussions and topics, as
  nothing can be given to somebody who is not here. Records are put back with "Undo", because an app keeps a name and not a person.
* **Home says it** (`frame/WorkLeftCard.tsx`) to those who are told that somebody joined: "Cal left, and 3 things in Atlas are still
  theirs". It opens the dialog on that person's work. The place is read for it every six hours at most, and "Not now" holds on that
  computer until somebody else leaves.
* **What is kept.** One entry `over-<them>~<who handed it>` in the place's `starters` room, until "Got it": the note and the names of the
  things. Everybody in the place can read it, and the dialog says so.

The rules are in `state/handWork.ts` (pure), what moves things in `state/handWorkDo.ts` (loaded with the dialog), and what Home shows in
`state/handWorkStore.ts`.

### Records of the apps the team made

An app made in Builder shares its records with the workspace ([builder-team-data.md](builder-team-data.md)) and keeps who has one in a
field, by name. When that person leaves, nobody is reminded and nobody sees that it waits.

* **Which records.** Open ones whose field says who has the work and holds this person's name: owner, assignee, lead, reviewer, "taken by"
  and words like them, and "who" where the record can be finished, is due or has a time (not beside "asked by", where "who" may be whom it is for). A field that says what somebody did ("added by", "decided by") is what
  happened and stays. Finished records and the app's own examples are left out. In a list of people only that one name changes.
* **Whose name it is.** The whole name, in any case. A first name alone counts only when nobody else who is known has it. When somebody
  who is here has the same name, nothing is guessed. Who used an app is kept beside its records, so a person is found there after they left.
* **Who sees them.** Only records that the person who looks may change are listed. On Home they are said to those who are told that somebody
  left, and to whoever manages the app. "Who can do what" of the app says it too, with the way to the dialog.
* **Who can get them.** A teammate who may not change records in an app gets none of it, and the dialog says why. Records are listed by app,
  so one app's can go to one person and another's to somebody else.
* **What goes along.** All that the app does with the name: its reminders go to the new person, and work that repeats is theirs from the
  next time on, because both are read from the record. The history of the record says who changed it.
* **What the teammate reads.** How many records in which app, and the app a press away. Not what they are called: the note can be read by
  everybody in the place, and not everybody there may see the app.
* **Undo** puts the name back where nobody has put in another since, and keeps whatever else changed in the record.
* **Not found:** somebody who never opened the app and has nothing else here, and private records, which are on their own device.

The rules are in `state/handRecordsLogic.ts` (pure), what reads and changes them in `state/handRecords.ts`.

## While you are away

Handing work over gives it away. Somebody who is out for a week wants it looked after and to have it when they are back. "Going away…"
(`frame/AwayDialog.tsx`, in the command bar and behind "More" in "Here now") asks for the day they are back, who covers, and what that person should know.

* **Said once.** Days away that the person shared in Schedule (`schedule-away`) are what the dialog starts with: the day after the last of them,
  the words and the cover. From a project's Schedule it takes the days and the cover and leaves the words, because what is said here is read in
  the whole workspace and in the person's others, which the dialog names. While it is not known yet whether the one they named is here, nobody
  can be asked: the button waits and says so. After sharing days that have begun, Schedule offers "Ask Ben to cover…", which opens it (`mini.collab.away`). For
  days ahead, Home and one notice offer the same on the first of them ("Your days away have begun", `state/awayDays.ts`), until it is said or
  "Not now". A status counts as soon as it is written, so it cannot be said ahead, and Mini says nothing in anybody's name.
* **What teammates see.** It is said as their status, so it stands wherever a person is looked for or chosen: "Asha says: Away, until Monday.
  Ben covers". When somebody who is away is about to be asked, written to, handed a discussion or given
  a task on the Board, the form says so before it is sent, and "Choose Ben instead" is one press; nothing changes by itself. The Board knows
  only the days shared in Schedule, not a status. It goes by itself as the day begins.
* **What the person sees first.** Which of their open tasks, in the workspace and all its projects, are due before they are back. Nothing
  changes hands; "Hand over your work instead…" is there for whoever wants that.
* **What the one who covers finds.** A notice, once for each absence, and a card on Home (`frame/CoverCard.tsx`) for as long as it lasts: until
  when, the note, and one list by day of what is theirs meanwhile: the tasks that are due, the meetings the other runs and the days they are on
  duty, each one press away in its own place (`state/coverThings.ts`). It is read with their own access from the shared schedules and the
  duties, so a private event is never in it. "I’ll cover" tells the other that they said yes, with an Undo. Nothing waits behind this card,
  because it is up for days. What was read stays: a task is read again when that task changes, and the meetings when a schedule of this workspace does. There they keep a note for when the other is back, and add to it as things come up.
* **Back again.** "I am back" on Home ends it early, for everybody. Home then says what came of the tasks that were due
  meanwhile ("2 done, 1 with Ben now, 1 still yours") beside what was noted for them, until "Got it". "Back to work…" opens the Board's own
  page with those tasks (`params: { back: { at, tasks } }` for its view `mine`), where one can be asked for back.
* **What is kept.** Who covers is part of the entry in the workspace's `status` room (`cover: { id, name, note? }`), so it counts only when the
  person who is away wrote it, and it is not told to their other workspaces, whose work it is not about. Changing the words of a status
  keeps the cover while its end stays the same. Which tasks were due is `gone-tasks~<who is away>` in the `starters` room, by id alone, so any
  computer can say what came of them; after "Got it" it stays without tasks until that day, so that nobody is asked to say the same absence again. "I’ll cover" is `yes-<them>~<who covers>`. The note for later is `back-<them>~<who covered>` in the `starters` room, until "Got it".
  Everybody in the workspace can read both, and the forms say so. An older Mini shows the status without who covers.

An agent can do the same for the person, who is asked first: say that they are away and who covers, read what they look after for others,
add a line to what they keep for them, and read what was kept for the person ([collaboration-framework.md](collaboration-framework.md), "What someone says of themselves").

What an entry may say is `sdk/types/teamStatus.ts`, the rules are in `state/cover.ts` (pure), the reads and writes in `state/coverStore.ts`.

## The story so far

For somebody who joins halfway, or comes back: one page about what happened in a workspace or project and what is next
(`frame/StoryDialog.tsx`). It opens from the welcome card, when the place is older than a day, and from the command bar for anybody in
the place, viewers too ("Read the story so far…").

* **What it says.** The latest project update from the Portal, with its health. How many tasks are finished and open. What is under way now: the tasks people have begun, with who has each. What is next: open
  milestones, and the tasks and events of the coming three weeks, with what is late marked. Then week by week, the newest first:
  milestones closed, tasks finished, notes written, events, Creative sessions, earlier updates, and what was put on the team
  shelf. It ends with who started the place and with which set. A year is told, four weeks at first.
* **Where it comes from.** What the apps and the Portal already keep. Nothing is written, nothing is kept, and nobody is told who
  looked. Each person sees only what they could open anyway. "Only me" events are not in the team's room, so they are not here.
* **It says no more than is known.** A board keeps no list of when each task was finished, so a finished task stands in the week it was
  last changed, and its line says "last changed". An event is one that was on the calendar, not one that people came to. A series is
  one row in a week, with how often it was. A Creative session is its kind and title, once its time is over; one held for an event stands
  in that event's place, and both stay when they cannot be matched for sure. What did not answer is named, so
  nobody takes a part for the whole.
* **Every row opens its item** where it lives. One whose app is not here is only read, and so are milestones and updates.

What is told is decided in `state/storySoFar.ts` (pure), read in `state/storySoFarStore.ts`. `storySoFar.e2e.test.ts` has one person work
in a project and another read it.

## Goals

What the team here is working toward, in words, and how far it is (`frame/GoalsDialog.tsx`, "Goals…" in the command bar and behind "More" in
"Here now"). Five at a time, so that they stay goals.

* **How far comes from the work.** A goal is linked to tasks and milestones of this place, and says "3 of 7 done" from them. Nobody types a
  number in. A milestone brings every task in it, and a task linked twice counts once. A goal with no work linked says so and has no bar.
* **It is about the work, not about people.** Nobody's name stands on a goal, and nothing is counted for a person.
* **What is on the team shelf can be linked too,** to have at hand. It counts for nothing, and is only on the shelf because its owner put it there.
* **Reached is a person's word.** All the work done does not mean the goal is, so "Mark as reached" is a press. Reached goals stay under "Reached
  lately" for sixty days, with "Open again".
* **On Home** the first three are a section of their own, for everybody in the place (`frame/HomeGoals.tsx`, [home.md](home.md)).
* **In check-ins.** In a project, "Use in check-ins" hands one goal to Check-ins: its id, words and day, on a press, as no app may read what a
  team has here. What people say of it there, and how sure they are, is shown under the goal (`state/goalWords.ts`) and changes nothing about it.
* **Everybody who may write here may change them,** and each change has "Undo". When a teammate changed the same goal a moment before, the
  dialog says so and keeps what was typed. Somebody who may only look sees them without the buttons.

A goal is an entry `goal-<id>` in the room `goals` of the place (Mini's own, app id `core`): its words, its day and the ids of what it is linked to. No title
of a task or an item is copied there, so a name that changes or is taken back is not left behind. The rules are in `sdk/types/teamGoals.ts` and their words in `state/goals.ts` (both pure), the reads and
writes in `state/goalsStore.ts`, and `goals.e2e.test.ts` has one person set a goal, another move it by finishing a task, and a third only look.

## How the week went

A short recap of a week that a person shares with everyone in the place (`frame/WeekDialog.tsx`, "How the week went…" in the command bar and in
"Goals"). Mini finds the lines and a person decides which ones to say, so that nobody has to write it from nothing and nothing is said by itself.

* **The lines come from the work,** in four parts: how far each goal is and which one was reached; what was finished; what was decided; and what is still open, by its day when that is past or within a week, the rest as a number. All of it is
  already shared here. A board keeps no list of when a task was finished, so one counts in the week it last changed, and can be unticked.
* **What was decided comes from four places:** what was marked as decided in the comments, with the item it is about; what a meeting decided, with
  the meeting (Schedule's room `schedule-talk`); what a poll came to, in the week it closed, unless two answers were level; and the Board's decisions, which are then not counted as tasks. A task labelled "Decision" is one
  once it says when it was decided, came from a workshop, or is in the last column. Until then it is a question, and stays an open task.
* **The apps the team made in Builder** are under the lines, in a project those that were put into it in the Library ([library-made.md](library-made.md), "By project"): for each app with something that week, what was added, what was finished
  and what is late, as numbers to choose from and with the names for whoever reads it. A record is finished when its status, its tick or a date like
  "Returned on" says so, on the day that first said it in the app's history. It is late when a date that is named as one to keep ("Due", "Deadline",
  "Follow up on") is past and it isn't over; what was called off is neither. A list that never says when something is over has only what was added. Examples an app came with don't count.
* **Each person reads there what they may open themselves.** Who can see an app's records is chosen for each app, and a recap is read by everyone
  in the place. So the recap holds a mark for each app that was chosen (`madeMark`) and no name, no number and nothing else of it.
  Each reader's Mini looks for the marks among the apps they have and may open, and works out the week from the records the Portal gives them. An app
  they can't open is not mentioned, also not by a count. The other way round, this part is as things are now: a week that is over
  is told as it ended, but a record that was taken out since is gone from it, and somebody who gets an app later sees its week from then on.
* **Nothing is sent by itself.** Every line can be taken out, and there is a field for a person's own words. Nobody sees any of it before "Share recap".
* **It is about the work, not about people.** No line says who did a thing, and nothing is counted for a person.
* **This week or the last one.** On a Monday or Tuesday it opens at the week that is over. Earlier weeks are in the same list when they have a recap.
* **On Home** a teammate's recap is a card until "Got it" (`frame/WeekCard.tsx`), and is news again when it was changed. It waits while something
  there waits for this person, and hides Mini's own suggestions.
* **One recap for a week,** which everybody who may write here may change, with "Undo". When two write at the same time, what the first one shared
  comes into the form of the second beside their own words. Somebody who may only look reads it.

It is an entry `week-<its Monday>` in the room `goals`, so that Home reads both at once. It holds words, not links: it says how things stood when it
was shared. Only the apps' part is looked up again (`state/madeWeek.ts` has its rules, `state/madeWeekStore.ts` the reads, `frame/WeekMade.tsx` shows it). Whoever shares the next one takes out those older than half a year. The rules are in `state/weekRecap.ts` (pure), the reads and writes in
`state/weekRecapStore.ts`, and `weekRecap.e2e.test.ts` has three people read, change and take back one. `madeWeek.e2e.test.ts` has three people read the week of two made
apps, one of them without access to one.

## Kick off a project

The first day of a project, in one place (`frame/KickOffDialog.tsx`). It opens from the command bar ("Kick off this project…"), and Home
suggests it for a new project that others are in already while nothing says what it is for. It waits behind "Start with a set". Only
somebody who looks after the project sees either, because only they may change what the Portal says of it.

* **What is asked.** What it is for, by when it should be done, and a first meeting. Each can be left out, and nothing is chosen
  beforehand.
* **Nothing is kept twice.** What it is for is the project's description and the day is its target date, so Portal, the welcome for
  someone new and agents have them without asking here. The meeting is an ordinary event in Schedule.
* **A time for everybody.** The next open times when nobody in the project is busy, within the usual hours that people wrote about
  themselves. When no time suits all of them, each one says for whom it is early or late. The time is checked again before it is taken.
  With more than 24 others, the meeting is left to Schedule, where whoever sets it chooses who comes.
* **Everybody else in it is told** on their Home, with what it is for, the day and the meeting as Schedule has it now, until "Got it" or
  for two weeks (`frame/KickOffCard.tsx`). Kicking it off again takes the place of what was said, and is news again.
* **All of it or none.** What a teammate changed while the dialog was open is never written over. When one part fails, the parts before
  it are taken back. Undo in the notice does the same, except for what somebody has changed since.

The rules are in `state/kickOff.ts` and `state/kickOffTimes.ts` (pure), and `kickOffStore.ts` reads and writes: one entry, `kick-off`, in the
core room `starters` says that it happened. `kickOff.e2e.test.ts` has one person kick a project off and two others find it.

## Wrap up a project

The last day of a project, in one place (`frame/WrapUpDialog.tsx`). It opens from the command bar ("Wrap up this project…"), and Home
suggests it when at least three tasks are finished and no task or milestone is open. Only somebody who looks after the project sees
either, because only they may change where it stands. "Not now" holds until more is finished.

* **What is asked.** How many tasks are finished and open. Where what is still open goes on: the workspace, or another project in it
  that is not finished itself, or nowhere. How it went, in a few words that everybody reads. And whether its shape is kept as a set,
  which opens the step from "A team's own sets" afterwards.
* **What happens.** The project is marked completed in the Portal first. If that is refused, nothing else has happened. The words are a
  project update, so they are also in Portal, in the story so far and in the news. Nothing in the project is taken away.
* **A task that goes on is a new task in the other place.** The Portal keeps a task on one board. The new one has its words, day,
  labels and person, and says which project it is from. The old one is given back and says where it went. Its comments stay with the old
  one. Somebody who is not in the other place, or a bot, is left out there, and the notice says how many go without a person. A task
  that a teammate changed a moment before stays with them.
* **Everybody in it is told** on their Home, with the words, until "Got it" (`frame/FinishedCard.tsx`). A project that is opened again
  and finished again is news again.
* **The way back.** Undo in the notice opens the project again, takes the words back and puts each task back, except one that somebody
  has worked on since: that one stays where it went. Later, the same dialog has "Open it again".

What counts as finished, the words and where a task may go are in `state/wrapUp.ts` (pure). `wrapUpStore.ts` is what Home knows, and
`wrapUpDo.ts` does it, loaded with the dialog. `wrapUp.e2e.test.ts` has one person finish a project and another find their task in the next.

## What Home asks for

All these cards look when Home comes up, and several need the same two things: the core room `starters` and who is in the place. They ask
through `startersIn` (`state/coreRooms.ts`) and `membersIn` (`state/firstDayStore.ts`), which share one read among those that ask while it
is under way or within a quarter of a second after it (`state/sameRead.ts`). A write from this window and any event from the Portal end the
sharing, so nobody is given an answer from before a change. Whoever reads in order to write asks for itself, with `readCoreRoom`.
`frame/homeAsks.ui.test.ts` counts what a project with nothing up asks for. A new card that needs either of the two uses the same calls.
`frame/homeFirstDays.e2e.test.ts` walks two people through the first days of one project on a real Portal, and says what each finds on Home.
