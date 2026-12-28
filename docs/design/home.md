# The home page

What Mini shows in the first empty pane: when nothing is open, or in the first free column of a split. It answers three
questions in the order a person asks them: what do I want to do, what needs me, and where was I. In a team workspace it also says what the others did meanwhile.

## What is on it

| Part | Shows | Comes from | Not shown when |
| --- | --- | --- | --- |
| Greeting | "Good morning", with the account's name, and the date | This device's clock and the signed-in account | Never. Without an account there is no name |
| The question | Asks the Agent, as many lines as it takes (Shift+Enter for a new one), sent as the command bar sends it, in this pane | The Agent app | No Agent is installed |
| Ideas | Three things worth asking the Agent for, and "More ideas" (`agent-ideas.md`). A press asks, or opens the Agent with the words to finish | The shared list of ideas, for the apps that are here | No Agent is installed, the person has three chats with it, or the row was put away on this device |
| Your work across workspaces | Only with its lab on. What is left of today in each workspace, a lane each on one line of hours, the one in front first; events of two workspaces that are on at the same time, marked and said in words. Six workspaces, then "And 2 more workspaces". Under it one list from every workspace: what waits on the person, in the inbox's order, then their open tasks and the dated records of apps that are not from Mini, by day; each row with its workspace. Six rows, then "Show 3 more" | Schedule's own list; the inbox and the tasks of each organisation as its Portal gives them to the person; Board's list in a personal workspace; the apps' own `dates.items` | The lab is off, there is one workspace, someone else may be looking, or nothing of it is in another workspace |
| Kept on Home | Only with its lab on. What the person keeps here, from any app and any of their workspaces, in their own order: its name, then the line they wrote or its app, and the workspace when it is not the one in front. Five, then "Show 2 more". Under them, up to three widgets as cards of one height | The person's own list on this computer, and the widgets' data as the sidebar has it | The lab is off, nothing is kept, the page is a project's, or someone else may be looking |
| Right now | Requests waiting for an answer, rows that wait on the person, what is on now or starts within 15 minutes (a live session), runs that stopped early, chats and sessions that finished and were not looked at since, then what is at work, with the step it is on. Four, then "Show more" | `pendingRequests` and the sidebar's rows | Nothing is going on |
| With your team | What teammates did in this workspace or project since the person last looked: who has a shared item open now, discussions with new messages, unread inbox rows of this place, a changed team layout. Four, then "Show more". Last, one line for the items teammates changed that no row above names: "Priya and Sam changed 5 things since you were here", which opens "What changed" | Who is here, the discussions' index, the inbox, the team layout and the list of what changed, which Mini keeps already | A personal workspace, or no news |
| Polls | A question a teammate asked everybody here, with its answers to press; the others as rows; and what came of one that closed, until "Got it" (`collaboration-framework.md`, "A poll for everyone") | The room `core/asked` | A personal workspace, or no poll |
| Look back | A teammate asks how a piece of work went, and how many have written; and what came of one that closed, until "Got it" (`collaboration-framework.md`, "A look back") | The room `core/asked` | A personal workspace, or no look back |
| Goals | What this workspace or project is working toward, three at most: its name, how far it is by the work it is linked to ("3 of 7 done"), the day it is due, and a bar. A press opens the goal with its work (`project-starters.md`, "Goals") | The room `core/goals`, and the board and milestones once there is a goal | A personal workspace, or no goal |
| How the week went | A teammate's recap of this week or the last one: their own words, then goals, what was finished, decided and is still open, three lines of each, and in a workspace the week in the apps the team made, as far as this person may open them (`project-starters.md`, "How the week went"). A card above the page's sections, until "Got it" | The room `core/goals`, which is read for the goals, and the records of the apps that the recap marks | Nobody shared one, it was read, something in the place waits for the person, or a personal workspace |
| Your projects | Only with Projects on (a Labs switch). The projects of this workspace with something for the person since they were last in each: its tile and name, a band in the colours of the apps it is in, one line ("Waiting on you: Approve the budget · 1 changed", "3 changed: Launch notes, Pricing") and when the newest was. Four, then "Show more". A press goes into the project, where the cards say which things changed | The person's projects and the sidebar's rows, with a mark for each project on this computer | No project has news, the window is in a project (one line there), or someone else may be looking |
| Team shelf | The first three things on the shelf of this workspace or project, one line each: its name, then the line a teammate wrote, or its app and who kept it. "See the shelf" when it has more | The team shelf (`shelfRows`), which Mini keeps already | A personal workspace, an empty shelf, or nothing on it that opens here and is not on the page already |
| Today | The day's list, only with The desk at this hour on | See `docs/design/mini-vision/SHELL-IDEAS-BUILT.md` | The lab is off, or the day is clear |
| Pick up where you left off | Up to six tabs, chats, notes and sessions, most recent first, with what one came to when its app says so ("Creative · 3 decided, 5 actions · 2 hr ago"), then views closed lately | The sidebar's rows and `recents` | There is nothing to go back to |
| Coming up | In a project only. The next events that were made from its notes, canvases, sessions, files and chats: the day as a leaf of a calendar, the title, when it is and which thing it is for. Three, then "Show 2 more" | Schedule's own answer about each thing, read as the person | No event that is on or still to come was made from a thing of the project, or Schedule is not here |
| Work on these | In a project only. The open Board tasks its notes, canvases and sessions are on, and how many of all are done | Board's own answer about each thing, read as the person | No thing of the project is on a task, or Board is not here |
| Apps | The first eight apps and Library, opened in this pane, or as many as the person chose ("Make it yours"). In a project, the project's own apps first | The installed apps | The person hid them |
| In a project | The page is the project's while the window is in one (Projects, a Labs switch): see "Inside a project" below | The project and the sidebar's rows | The lab is off, the window is in no project or in "Not in a project", or someone else may be looking |

The cards other labs put on the start page (Seasons, Mise en place, The next thing) sit under the question. A suggestion (Mise en
place, The next thing) lies along the page, words on the left and answers on the right, so the apps stay in sight below it. In a
team's workspace or project where nobody has made anything yet, the suggestion is to start it with a set of first items
(`project-starters.md`); it waits while another is shown. Someone who has just been added there gets a welcome instead, and every
suggestion waits for it; in a place that has been going for a while it offers the story so far. Under it are the team's own first steps, if the team wrote any, which stay
until they are done or put away. The others are told that somebody joined, with a way to give them a first task and a hello; that one goes before
the other suggestions. After them comes "You invited …", for a person who has not joined yet. While a teammate is away, whoever covers
for them has a card for it above all of these, and no suggestion waits for that one, as it is up for days.

## Make it yours

"Arrange Home" opens a panel beside the page (under it in a narrow pane), so every change is seen on the page at once. The ways to it are the
quiet pencil at the end of the greeting, the "…" beside a section's title (with the pointer or the focus there, and on a right-click), a
right-click on an app, the command bar, and Settings › General, where search finds it. A page nobody arranged is the page above, with the pencil.

* **Parts.** Each part has a drawing, its name, a line on what it shows, and a switch. It is moved by its grip, with Alt and the up and down
  arrows, or with two buttons. A part that has nothing to show now says so. What this person can't have here (a team's parts in a personal
  workspace, a lab that is off) is not listed and keeps its place. While the pointer is on a row, its part is marked on the page.
* **Right now moves and can't be hidden,** because it holds what waits for an answer. The panel says so in place of a switch.
* **What stays put:** the greeting, the question under it, and the cards about people and handed over work, which come from teammates and go
  once they are read. They come right after the question, or after the ideas when those are first.
* **Two columns in a wide pane** turn at "Pick up where you left off": the lists before it are on the left, it and what follows on the right.
  When it is the first list, it is the left column. A part that takes the page's width (Apps, Your work across workspaces) starts a new pair.
* **Hiding a part takes nothing from another:** what "With your team" named is in "Pick up" again, and news that was not shown is not seen.
  "Keep on Home" brings its section back when it was hidden. Hiding from a section's own menu has an Undo.
* **Cover.** None, or one of eight drawings in the theme's own tokens, so each has a light and a dark face; small or tall. The greeting stands
  on it, over a wash of the page's ground. The least contrast measured behind the words is 4.9 to 1 (a star at night, in the dark), and over 10 to 1 in light. A picture of the person's own is not offered: the shell has no safe
  place to keep one yet (a photo for a theme is read for its colours and dropped).
* **Apps.** The first eight, one row, two rows or all, always with Library at the end, and which apps come first, in the person's order.
* **Undo** goes back step by step while the window is open (Mod+Z in the panel). "Put back as it was" is Home as Mini sets it up, and one step.
* **One arrangement a workspace,** in the core setting `home.arrange`, beside `home.widgets`, so every window has the same at once. It holds
  only what was changed. What this Mini does not know (a part, a cover, a field) is kept as it is; a record of a newer format is shown and not
  changed. The last one read is also kept on the device (`mini.homeArrange.v1`), so the page comes up arranged. An account that is
  signed out or gone takes its record along.
* **A project's page keeps its own order,** because it is about the project and the same for everybody in it. The command goes to Home itself.

To add a part: a line in `state/homeParts.ts` where it belongs by default, and its drawing under the same id in `parts` in `frame/Home.tsx`.
Whoever arranged Home before finds it after the part that stands before it there. `frame/HomePartMini.tsx` can have a small picture of it.

## Inside a project

The sidebar turns into the project the person is in (`projects.md`), and so does this page. In order:

1. **The project** in place of the greeting: its tile, its name, and one muted line, which is what it is for (two lines at most, all of it
   in the tooltip) or else what is in it, in the words of its row in the sidebar. "Show everything" leaves the project.
2. **The question,** as it always is. Nothing about the project goes with it: what the Agent is given is the person's to say.
3. **What to start:** "New chat" (the project is the chip the person sees), "New note" and "New tab", each only when its app is here. With a
   folder in the project's environment, "New terminal" takes the place of "New note". What is made goes in the project, also in a team's
   project that had nothing in it. At the end of that line, only while other projects have news, is "New in Pricing and 2 other projects",
   and a press goes to the one with the newest.
4. **Right now,** only the rows the project holds, a run through its chat. A request always shows, because it waits on the person wherever
   they are. "2 more outside this project" says what was left out, and a press leaves the project. It is there also when nothing of the
   project's own is going on.
5. **Coming up:** the next events that were made from the project's things, with "Send to…" or a session's follow-up. A row is a small
   leaf of a calendar with the weekday and the day, the event's title, then when it is and which thing it is for: "Tomorrow, 10:00 AM to
   11:00 AM · for Spring launch plan". What is on now says "On now, until 11:00 AM". The soonest is first; three, then "Show 2 more". An
   event only the person can see comes from Schedule without its title and is "Busy". A press opens the event in Schedule. With no such
   event the section is not there.
6. **Work on these:** the Board's open tasks that the project's notes, canvases and sessions are on ("Add to a task…"). A row is the task's
   title, then its column, who has it and which thing it is for: "In review · Priya · for Launch notes and 2 more". Four, then "Show 3
   more"; the one that is due first comes first where Mini knows the day, which it does for the person's own tasks. A thin line in the
   head has a piece for each task, filled when it is done, with "3 of 7 done" beside it; over 24 tasks it is one bar. The person's own
   open tasks that are in the project are on the list too, once each, and count. When all are done the section is its head alone, "All 7
   tasks done", and when no thing is on a task it is not there. A press opens the task in Board. In a wide pane (880 px and up) it stands
   beside Coming up when both are there, else under it.
7. **In this project:** a card per app, the app with the most things first and larger. The band at the top of a card is in the app's colour
   and as long as that app's part of the project, as in the sidebar; the count says it in words. Things are in the sidebar's order, five
   in the large card and three in the others, and "Show 4 more" opens the rest in place. A row says "Open", or when it was last used if its
   app says so, and a press does what the project's row in the sidebar does. What was news when the person came in is first in its card
   and always in sight. Such a row says "Changed 2 h ago", or "New", in stronger ink beside a dot, and the head of the card says "7 · 2
   changed".
8. **With your team, the goals and the team shelf** only in a team's project while the window is in the team's own space for it, since they describe
   that place, and the cards that welcome someone there or hand work over. "Pick up where you left off", the suggestions of other labs and the day's list are not on this page.

An empty project has one calm line in place of the cards. A thing whose row is private or hidden is neither shown nor counted, and while
Mini is locked, presenting, or someone is beside the person, the page is the usual one. The page follows when the person goes to another
project; the question being typed and the focus stay, and coming in never takes the focus from the sidebar. The cards come in once,
quickly, and not at all with reduced motion. What is in Right now can also be on a card, because the cards are all of the project.

## Rules

* **Nothing is made up and nothing is fetched for it.** Every row is something Mini already lists; a section with nothing in it
  is not drawn, so first use is the greeting, the question and the apps. The exceptions are the next two rules and the goals.
* **Your work across workspaces reads, and only with its lab on** (`labs.acrossDay`). It asks Schedule for today's events and the apps that
  are not from Mini for the next seven days (`dates.items`, four apps a workspace at most), through their own read-only actions, as the
  person, in each workspace they have. Each organisation's Portal is asked for what waits on the person there and for their tasks, which
  gives nothing they could not open; a personal workspace's Board is asked for its tasks. It asks when the page comes up, when the window
  comes back to the front and on a workspace switch, and otherwise at most every five minutes while the page is in sight. What it read is
  kept in memory until Mini closes and is never written down, and nothing read in one workspace is sent to another. Each action is a line
  in the activity log, under the person's name, where Activity folds look-ups away.
* **It says whose a thing is, and says it once.** In a team's workspace a record shows only when its app says that it is the person's
  (`yours`); the others stay in the app. A task somebody also asks about is one row. What the list shows before "Show more" is not
  repeated in "With your team" (its inbox lines) or in "Pick up where you left off" (its tasks).
* **A row opens where it lives:** in a pane beside, or by going there when there is no room for one. Opening what somebody asked marks it
  read, also in the inbox of an organisation that is not in front; when that fails, it is unread again and a message says so.
* **Coming up and Work on these ask, and only while a project's page is in sight.** They ask Schedule and the Board as the person, through
  those apps' own read-only actions, in the workspace in front: once for each thing the app can know, 24 things at most for both together
  and four questions at a time, the things put in last first. The Board is asked about notes, canvases and sessions; Schedule about
  those and about chats and what is open from Files, the Reader or the Editor, by the way back such an app gives with "Send to…". The board
  everyone in a place shares has no name of its own in that way back, so Schedule is not asked about it. They ask when the page comes up,
  when the project's things change, and when the window comes back to the front after a minute. What was said is kept in memory for one
  project and never written down, and each question is a line in the activity log, as above. A private or hidden thing is never asked about
  or named. A thing with no answer in 2.5 seconds adds nothing, and nothing is said about it. The two sections come in together when all
  have answered, or after 1.2 seconds with what is there. They never come in while the pointer or the focus is in "In this project", nor
  does Coming up while it is in Work on these, since it would move what is being pressed; then they wait for the next answer or visit.
* **A workspace that did not answer is never shown as free.** Each app has 2.5 seconds. After that the lane keeps what it last said
  today and says "Couldn't be read just now".
* **A clash is between two workspaces, for five minutes or more,** and is shown with a sign, an edge and words. A private event Schedule gives
  as busy is "Busy". An event that Schedule says is not the person's is left out, and so is a task whose column Board does not name.
* **Goals read one small room** when the page comes up, and the board and its milestones only where there is a goal, at most every five minutes and when
  something there changes.
* **An event opens in its own workspace:** in this pane for the one in front, else in a pane beside, or by going there when there
  is no room for one. A lane's name goes to that workspace, and its tasks open Board there.
* **In a narrow pane the lanes are one list,** six rows and then "Show 3 more". Larger text gets the list sooner, so this section
  measures its own width instead of using a container query.
* **Kept on Home is the person's own list** (`labs.keptOnHome`). "Keep on Home" in a sidebar row's menu or the command bar puts a
  thing on it, and so does dropping the row on the section, which says so while it can take it; over the rest of the page a drop opens
  the row, as always. What was kept last is on top. It may hold what a project may: never a private tab, never sign-in details in
  an address. Names follow what is open. Its row's own menu writes a line, moves it and takes it off, with an Undo; Alt with the up and
  down arrows moves it too. Taking something off closes nothing.
* **What is kept opens where it is.** Here it does what its row in the sidebar does. In another workspace a note, a chat, a task, a file
  or a page opens in a pane beside, or by going there when there is no room for one; anything else goes there and opens once it is listed.
* **What is kept stays on this computer,** in one file a workspace of at most 24 things (`mini.homeKept.v1.<workspace>`), so nothing
  of a team's is with the person's own. No app and no Agent reads it. When an account is signed out or gone, its files go; not
  when the list of workspaces could not be read. A file of a newer Mini is left as it is.
* **Up to three widgets can be kept there too.** "Keep on Home" is in the Widget Gallery and in a widget's own menu in the sidebar and the top
  bar, for a widget that lists the sidebar or the Dashboard, since Home draws a whole card. They stand at the end of Kept on Home in the
  order they were put there, one to three across by the room there is. A card has the app's colour along its top and is drawn as the
  sidebar draws it: small when the widget has a small size, and with three rows when it is a list, has a box to type in or more than one
  button. Its buttons work in place, and a press anywhere else opens what it opens in the sidebar. Its menu, or Alt with the left and
  right arrows, moves it; "Take off Home" has an Undo. What a widget shows is chosen in the sidebar or the top bar, and comes along.
* **Home is not a second Dashboard.** There are never more than three widgets, none is suggested, nothing says that there could be one, and Home
  has no button to add one. They are not on a project's page.
* **A widget on Home is asked for only while it can be seen.** Home tells the host which are on screen (`watch`, holder `home`) and takes that
  back when the page goes or the window is hidden. Nothing asks by a clock. What the sidebar hides of a widget is hidden here, and the whole section goes while
  someone else may be looking. A widget says that it is out of date, paused, off or without its access in the sidebar's words; one whose
  app is not in the workspace is not drawn, and comes back with the app.
* **The widgets kept on Home are a list for each workspace** in the core setting `home.widgets`, beside `sidebar.widgets` and `topbar.widgets`, so
  every window has the same. It holds which widget and what it was set to show, never what it says. The list of an account that is
  signed out or gone is dropped.
* **One thing, one row.** A request stands for its run, a run for its chat, and what is in Right now is not in Pick up. One app
  takes at most three places in Pick up while another has something to show. What is kept on Home is not in Pick up. What is in Right now is not in With your team, and
  what is in With your team is not in Pick up. There an item is one row too: its discussion says who is
  at it now. The team shelf leaves out what those two show, and Pick up leaves out what the shelf shows.
* **What is on now is one press away.** A row its app gave a time (`time`, `state/rowTime.ts`) is in Right now from 15 minutes
  before it starts until it ends, in any app, also while that app is closed: "Creative · Brainstorm · 12 min left" and "Join"
  while it is on, "In 5 min" before. It comes and goes by Mini's own half-minute clock. What is on stands before what is about to
  start, then the one that ends or starts first. A snoozed one is not shown, nor is the one open beside the page.
* **What is over counts from its end.** In Pick up a row with a time sorts by when it ended ("1 h ago"), however long ago it was made,
  and one that has not started is left out. The menu bar's list goes by the same rule (`leftOffAt`, `state/rowTime.ts`): one live
  session at most, first while it is on ("On now · 12 min left").
* **News is what was not seen here.** With your team keeps a mark for each workspace or project on this computer. A row is seen
  once it was in view for two seconds and the person still moved, typed or pressed after that; the mark is written when the page
  is left (something opens in its pane, the window is hidden or locked, another workspace), so nothing goes while it is being
  read, and a look away of under five minutes is the same look. "Show more" says how many there are, so those count as seen with
  the rest. A new message, or another notification about the same task, is news again. Pressing a row clears it at once. Without
  a mark, news goes back a week. The person's own messages, bots and team layout are never news to them.
* **A project's news is since the person was last in it.** The mark is a time for each project, set when they go in, when they leave,
  when the window is closed or hidden inside it, and by "Mark as seen" in the row's menu. A project met for the first time starts now, so
  there is no news on the first day. What waits on the person is said until it is answered, whatever the mark. The order is what waits,
  what stopped early, what finished, what is at work, then what changed; the first is named and the rest is counted. "New" is a thing
  that was put in since and has changed after that: putting it in was the person's own doing, so it is no news by itself.
* **Going in keeps the news for the visit.** Coming in moves the mark, so what was news at that moment is kept in memory, for this window
  only, and the cards say it. A thing stops saying it once it was in front of the person, and keeps its place in the card, so that no row
  moves under the pointer. All of it goes when they leave the project. What changes while they are inside is not added. What finished,
  stopped or waits is said in Right now and not on the cards as well. Nothing is marked on the first visit, after "Mark as seen", or when
  the person came in while Mini was locked or presenting or someone was beside them. A reload is not a visit: the mark was set when the
  window closed, and nothing is marked on the page that comes back. The project's rows in the sidebar stay as they are.
* **What Mini knows of a change is the time its app gives the row.** It does not know who made it. So a change from when the thing was in
  front of the person, in any window of Mini here, is taken as their own and is not news; Mini keeps the time each thing of a project was
  last in front, with the marks. A change they made on another computer can still show. A page's time is when it was last looked at, a
  Board task's is when it is due, and something with a set time has that one, so none of these ever counts as changed. A thing that has no row
  in the sidebar now says nothing.
* **A project's row may name what another list has.** It says where something is, not the thing again, so "One thing, one row" does not
  hold for it.
* **Their own come first.** Of the discussions with new messages, those of items the person wrote in, was handed or asked to hear about
  stand before the others, and the last line names one of them ("What is yours" in
  [collaboration-framework.md](collaboration-framework.md)).
* **A teammate is live, not news.** Someone at a shared item is shown for as long as they are there, first, and in at most two of
  the four places while there is other news. The row goes there, so a teammate with nothing shared open has no row.
* **What changed is one line, never a list.** It counts items, leaves out what the rows above it show ("4 other things"), and is not
  one of the four places. For somebody who is back from being away, it first says what came of the items they handed over: "While you
  were away, Sam finished Launch plan". It has the mark of the "What changed" sheet: looking at the page does not clear it, looking at the sheet
  does. It comes in once the Portal has answered, at the end of the section. The person's own changes are never in it.
* **The shelf is there from the start.** It is drawn from what this computer saw last, so the page does not move when the Portal
  answers. The first time in a workspace there is nothing to draw from, and it comes in once the Portal has answered. A viewer
  sees the same rows; keeping, moving and taking off are in the sheet.
* **Teammates' words are checked.** Who is here and the discussions' index are written by other people's computers: every field is
  parsed, names and titles are cut and cleaned, a time ahead of ours is now, and an app is only ever given an item's key.
* **One primary action:** asking. Everything else is a quiet row or tile.
* **Private stays private.** Private and hidden rows are never read; while Mini is locked or the person is presenting, the page
  keeps the greeting, the question and the apps only.
* **The page measures its pane** (a container query), so a third of a split reads as well as a full window. The other empty panes
  of a split keep to "Open something here" and the apps.
* **A wide pane shows both lists side by side** (880 px and up), so a busy day is in sight without scrolling. The page's width does
  not follow the work, and with a list on it the page starts at one height, so a row that comes or goes never moves the question.
* **The page does not repeat itself.** A request the page shows has no toast on top of it, as on the Requests page
  (`state/homeShown.ts`); a screen reader hears "1 waiting on you" instead.
* **The keyboard and the pointer get the same.** The arrow keys go between the question, the rows and the tiles by where they are.
  With nothing focused, typing starts the question. A row's right-click or menu key opens the menu it has in the sidebar.
* **There is always a way to it.** "Home" in the command bar puts the panes out of sight, as when another app opens over them, so
  everything stays open; the focus goes to the question, and Undo layout change brings the panes back.
* **A question is asked once.** The words travel with the open (`openView` hands them to an Agent that is already running) and leave
  the layout once the Agent has them (`state/agentHandoff.ts`), so a restart or a press on Pick up never sends them again.
* **Tokens only,** so every theme, material and contrast setting carries it. The one ornament, the light of the hour, is the lab's.

## Why it looks like this

Before, the page was one muted line and two centred clusters of small buttons that named some apps twice, and with The desk at
this hour on, a drawn room filled the window around them. References looked at for the redesign: the galleries on vibrant.design
(its bento and dark interface collections, for grouped rows on one quiet surface with a hairline between them, and an icon, a
title and one muted line per row), Notion's Home (a greeting, recent pages, the day's events) and Raycast's (what you use most,
one press away). The ideas are theirs to share; the layout, drawing and words are Mini's own.

## Code

`ui/shell/src/state/home.ts` (what is on it, pure), `frame/Home.tsx`, `frame/HomeSection.tsx`, `frame/home.css`; With your
team is `state/homeTeam.ts` (rows and marks, pure), `state/homeTeamStore.ts` and `frame/HomeTeam.tsx`; its last line is
`activityNews` in `state/teamActivity.ts`; the shelf's rows are
`shelfShown` in `state/homeTeam.ts` and `frame/HomeShelf.tsx`; Your projects is `state/homeProjectsNews.ts` (pure),
`state/homeProjectsNewsStore.ts` (the marks) and `frame/HomeProjects.tsx`; what changed in a project, for it and for the visit, is
`state/homeVisit.ts` (pure); inside a project it is `state/homeProject.ts` (pure),
`frame/HomeProject.tsx` and `frame/homeProject.css`; Coming up is `state/homeComing.ts` (pure) and
`frame/HomeComing.tsx`, Work on these is `state/homeWork.ts` (pure) and `frame/HomeWork.tsx`, both are asked for in `state/homeWorkStore.ts`
and stand together in `frame/HomeAhead.tsx`; how they and the next one ask an app is `state/askApp.ts`; Your work across workspaces is `state/acrossDay.ts` (the hours) and
`state/acrossWork.ts` (the list), both pure, `state/acrossDayStore.ts` (when it reads, opening), `state/acrossWorkStore.ts` (reading the list, marking read),
`frame/HomeAcross.tsx`, `frame/HomeAcrossWork.tsx` and `frame/homeAcrossCommands.ts`; Kept on Home is `state/homeKept.ts` (pure),
`state/homeKeptStore.ts` (saving, opening), `frame/HomeKept.tsx` and `frame/homeKeptCommands.ts`, and its drop is in `frame/sidebar/dnd.ts`; its widgets are
`state/homeWidgets.ts` (pure), `state/homeWidgetsStore.ts` (keeping, saving) and `frame/HomeWidgets.tsx`; the pane itself is
`EmptySlot` in `frame/Panes.tsx`; Arrange Home is `state/homeParts.ts` (the list of parts), `state/homeCovers.ts`, `state/homeArrange.ts` (pure),
`state/homeArrangeStore.ts` (saving, Undo), `frame/HomeArrange.tsx` with `frame/useReorder.ts` and `frame/HomePartMini.tsx`, `frame/HomePartMenu.tsx`,
`frame/HomeCover.tsx` and `frame/homeArrangeCommands.ts`. Tests: `state/homeArrange.test.ts`, `frame/homeArrange.ui.test.ts`, `state/home.test.ts`, `frame/home.ui.test.ts`,
`frame/firstRunPane.ui.test.ts`, `state/homeTeam.test.ts`, `frame/homeTeam.ui.test.ts`, `frame/homeShelf.ui.test.ts`,
`state/homeProject.test.ts`, `frame/homeProject.ui.test.ts`, `state/homeWork.test.ts`, `frame/homeWork.ui.test.ts`,
`state/homeComing.test.ts`, `frame/homeComing.ui.test.ts`,
`state/homeProjectsNews.test.ts`, `state/homeVisit.test.ts`, `frame/homeProjects.ui.test.ts`, `state/acrossDay.test.ts`, `state/acrossWork.test.ts`, `frame/homeAcross.ui.test.ts`, `frame/homeAcrossWork.ui.test.ts`,
`state/homeKept.test.ts`, `frame/homeKept.ui.test.ts`, `state/homeWidgets.test.ts`, `frame/homeWidgets.ui.test.ts`.
