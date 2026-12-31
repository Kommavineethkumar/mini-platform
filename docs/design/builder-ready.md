# Builder: ready-made apps

Start showed six pictures of apps (Project tracker, Request desk, Team leave…), and pressing one only put its description in the box.
With no AI model set up nothing could be made at all; with one, a person waited minutes for an app many people need in the same
form. A starter is now also a **finished app**: `Use this app` opens it in about a second, with no model, as version 1 of an app of
the person's own. It is changed afterwards like any other: by hand in Edit, or by asking once there is a model.

## On Start

- A press on a starter opens **one choice in place**, under the starters (`ui/ReadyChoice.tsx`): what is in the app in three lines,
  `Use this app` (the one main button, with the keyboard on it), `Try it first`, which opens the app in the list of all of them, and
  `Describe my own version`, which fills the box as before. Escape,
  Close or a second press gives the keyboard back to the starter.
- `More ideas` holds the rest. An idea that is no finished app (Chore chart, which Mini ships; Recipe box) fills the box.
- **See all** opens the list of all of them (below).
- With no model there is nothing to choose: a press on a picture makes the app at once, and one line by the box says what describing your own needs. "Ready-made" is always this; "template" is the code project under For
  developers, and stays at the foot of the page.
- On the working screen one line says that changing the app in words needs a model, with the way to connect one. An ask that is sent
  anyway stays in the chat with why. Try it, Edit text, Style, Map, Share and Publish work.

## The list of all of them

`ui/ReadyShelf.tsx`, a window over Start: search, five plain groups (Work, Team, Customers and sales, Home, Learning) and a picture of
each. A press shows one app: the app itself to try, what is in it, the choices below, `Use this app`, and `Describe my own version` when
there is a model. Escape goes one step back at a time; what was chosen for an app is still there while the list is open. A search that finds nothing offers to describe those words, again only with a model.

- **The pictures are the apps** (`ui/readyPictures.ts`): one copy out of sight draws an app's first screen with its examples and sends back
  its markup, which is shown with everything that could run taken out. One copy runs at a time, only for a card that is in sight; a card out of
  sight holds no frame. Pictures are kept while Builder is open, for light and dark.
- **Mini's launcher** has the command `Make an app` (`builder.launcher.make.v1`): describing an app, then the person's own starters, then the
  ready-made ones. Among its results the person's own apps are followed by up to three starters that fit, their own first: "stock list" finds
  Shop stock (`core/ready/launcher.ts`). A press opens this list on that app (`{ ready: "stock" }` in the view's params, or the id that
  `ownEntry` writes) and makes nothing by itself. An id that is not there shows all of them. When the person's own starters cannot be read,
  the ready-made ones still show.
- **One to try today** stands large at the top while nothing is searched for: one of the tools and games, another each day (`appOfTheDay`). Under
  an app that is open, a row shows others of its group.
- `findReady` needs every word that was typed, in the name or in the entry's `find` words, and leaves out "an app for my".

## Try it, and make it yours

`ui/StarterPage.tsx` runs the app in the sealed frame of every preview (no network, no downloads, a store of its own), drawn as in a
window and made smaller to fit. What is put in there is not kept. `Phone` shows it at the width of a phone, as it is. Beside it, `Make it yours`:

- **In sight:** its name, its colour, the face of its headings, and whether it starts with a few examples or with nothing in it.
- **Under More choices:** the screens it starts with, the fields it can do without, and the words of the main list's choices ("To do" may be
  "Waiting").

Every choice shows on the running app a moment later, with what was tried in it and the open screen kept. `core/starterChoices.ts` makes
each one with what changes an app by hand anyway (`fieldsEdit.ts`, `screensEdit.ts`, `app/look.ts`, `naming.ts`), so it knows no app by name: it
reads what a page can change and offers only that. A choice that cannot be made says why beside it, and Use this app waits. The page is put
in the style of the place first (`builder-styles.md`), so a colour picked here wins over the style's own.

## Starters of your own

`Keep as a starter…`, in the menu of an app on Start and under More on the working screen, keeps a copy of the app to begin new ones from
(`core/starters.ts`, `ui/useStarters.tsx`). The window shows its first screen and asks for a name and what it is for. An app that has a starter
already is offered `Update the one you have` first.

- **What is kept:** the page as it is now, its plan, its name and its icon. Not its history, and nothing that people put in it.
- **Where it shows:** first in the list of all of them, under `Yours`, with the words it was given. It is tried, made one's own and used as the
  others are (`Start from this`), and keeps its own look where a place has a style. Its name and words can be changed there; one that is removed
  can be put back until something else is done.
- **Storage:** Builder's own. `builder:starters` is the list and `builder:starter:<id>` each page. Every change is made on the list as it is then,
  and a list that cannot be read is not written over. 60 at most.
- **Shared with an organisation** (`core/teamStarters.ts`): the page, its name, icon and words. The build plan stays with the person's own copy,
  and the window says that words and examples written into the app go along before anything is sent. What was read is kept for offline use
  until the Portal answers that it is no longer there or no longer theirs to open.

## What the Agent can do with them

Asked for a stock list app, the Agent need not have a model write one (`core/ready/use.ts`, in Builder's worker, so Builder may be closed).

- **`builder.starters.find.v1`** looks through the person's own starters and the ready-made ones, with the same search as the list. Their own come
  first; at most 20 at once. When their own cannot be read, it says so and gives the ready-made ones.
- **`builder.starter.use.v1`** makes an app from one, as `Use this app` does: version 1, with its plan and a name no other app has. The Agent may
  give it a name, a colour, or a start with nothing in it. A name that two starters have is refused, and the Agent is told to use the id.
- **The app is only in Builder.** It is under Your apps, and Builder opens on it next. Nothing is installed, shared or published: that stays the
  person's own press on Publish.
- When none fits, `builder.draft.create.v1` keeps the person's words for Make it, as before.

## One engine, small descriptions

`core/ready/`:

| File | What it is |
| --- | --- |
| `index.ts` | What Start and the list need: names, groups, words to find them by, icons, three lines each, and three asks to go on with. `makeReady(id)` loads the rest on a press. |
| `spec.ts` | What an app is described with: tables, views (list, board, month, summary), record pages, widget, reminders, examples, plan. |
| `compose.ts` | `composeApp(spec)`: one page in the format a model writes (`app/format.ts`), cleaned by the same sanitiser. |
| `since.ts` | What a ready-made app has gained since a copy was taken (below). |
| `renew.ts` | Today's app joined with a copy that draws its page in a way of its own (below). |
| `app.txt`, `look.txt` | The script and the styles every ready-made app shares. Parts of both between `//#name` and `//#end` go only into apps that use them. |
| `work.ts`, `home.ts`, `people.ts`, `trade.ts`, `upkeep.ts` | The specs of the lists; `specs.ts` puts them together. |
| `tools.ts`, `pages/`, `made.ts` | The apps that are a tool or a game (below): their entries, their pages, and what makes an app of one. |
| `picture.ts` | The line pictures of kinds of things, and the larger one on an empty screen, drawn for these apps. |
| `teams.ts`, `together.ts` | The apps made for a team (below): their entries, and the part that all of them share (`together.txt`, `together-look.txt`). |
| `launcher.ts` | What Mini's launcher shows of them. |
| `use.ts` | What the Agent can do with them: find one, and make an app from it. |

- **The page is an ordinary made app.** Its words and choices are constants at the top (`TABLES`, `SHOW`, `VIEWS`, `PAGES`), then its
  examples, then the functions that draw them, with a comment on each. The fields are read from the declaration as the app runs, so they
  can be changed by hand (`builder-fields.md`). A model asked for a change edits those constants first; the
  plan kept on the first turn (`planOf`) says so, and says what the app is for.
- **Forms, boards, calendars, charts and Undo are the kit's blocks** (`app/blocks.ts`), so a ready-made app gets better with them.
- **41 to 57 KB each,** some 36 KB of it the shared script and styles, so Builder warns about the size of one from 58 KB (64 KB for a page with no
  such script). `test/ready.test.ts` holds them to it, so a new part of the shared script or styles goes between `//#name` and `//#end` when not
  every app needs it.
- The files that hold the apps load only when one is used or pictured.
- **Parts an app may use,** written once in `app.txt` and there only for the apps that name them: `steps` (a number with − and + in the list and
  on its page), `bar` (how far something is), `every` (one button for all that are left, "All invoiced"), a `files` field for several photos or
  papers, a `repeat` field for work that comes back (`often` in a spec's words shows how often under a title), and the helpers `money` (with a currency to pick at the foot of the app; each table with amounts has a field `currency`, so everybody who shares the app reads the same one), `total`, and `day`, `clock` and `dayGroup` for a date with a time.
  Four of them are for work that goes from one person to another: `acts` on a page (buttons for the next step of a record, as "Fixed", then
  "Sign off" or "Send back"; one can go on to the comments for the reason), `own` (fields the app fills in itself, so the form does not ask),
  `stays` on a linked list (its records stay when the page's record is removed), and `fresh`, which is told what the form was opened with.
  `ticks` is for a tick that is a record of its own: in Members and fees one under Fees is a payment with its amount, so a fee that changes
  later changes nothing that came in.
  Two are for what happens outside the app: `hands` (the field that says whose a record is, by table: it follows when the record is handed over
  in Mini, whoever had it before, and goes back when the hand-over is taken back; Mini tells the app only for whoever may change the record), and
  `others` on a page (what another app keeps about this record, found by the names it goes by, only read, and asked for once).
- **Customer accounts is for a team that looks after customers it already has.** An account has its health, renewals, meetings and follow-ups. A
  renewal set to Renewed adds the next one a year later (`Renewed` is one of the words in `sdk/types/recordLinks.ts` that finish a record), and a
  follow-up added on a meeting takes that meeting's account.
  Its page shows the requests of that customer from whichever app keeps them (Support, or a made app): the ones from the account's name or from
  who to call there, open ones first. Each person sees what they may see in that app, and nothing is copied into the account.
- **What comes back at home and in a small business.** On the Shopping list something can be bought every week: once it is in the basket the next
  one waits under Later until its day, so the list holds only what to buy now. In Monthly budget an expense is Paid or To pay; only what is paid
  counts as spent, and paying the rent puts the next one under To pay. An expense written down as already paid can come back too. A standing
  order comes back once it is delivered, not paid yet. What was in it stays with the delivered one, so an order with nothing in it offers
  what that customer had the last time (`start` on a linked list: what stands under its words while it is empty).
- **Team leave goes on in the new year.** People can be looked at for any year. A booking may take only the mornings or the afternoons, which
  is half of each day, and a day in Days off for all (a public holiday) is taken off nobody's leave. Extra days are records of their own, each
  for one year, so what is left over from the year before is brought over with one press, and changed where a team allows fewer.
- **A rota copies its week instead.** It is planned ahead and no shift is ever "done", so nothing could start the next one. "Same again next
  week" adds the shifts of these 7 days a week later, leaves out those that are there, and leaves the person out who has another shift then.
- **Without work that comes back, on purpose:** apps where each record happens once (Customers, Hiring, Interviews, Job search, Decisions,
  Feedback, Reading log, Leave, Guest list) and those with a way of their own (Plants counts the days since the last time, Members has terms,
  Contracts has a day of notice).
- **Site visits is the base for people who look after places.** A visit can be planned for a day to come; what is found on it is a repair
  with photos that keeps its place and its visit. A repair goes To fix → To check → Done in an app that is shared, with Send back in between,
  and straight to Done for one person. Who signed it off is written down. It is a courtesy, not a lock: whoever fixed it can sign it off too.

## Apps people already use

An app made from a ready-made one is a copy, so it stays as it was when a later Mini brings a better one. Reports, printing, comments and
the like are Mini's and reach it by themselves. The rest is found by `since.ts`, and offered first among the ideas under the latest change
("Keep photos with each request, let a request come back every day, week or month, save a list's search and filters as a view and select
several at once"). **Make it** puts it in at once as a step of its own, with Undo and without a model:

- **Fields**, in the declaration: a `files` field where a list keeps no file, a single photo that can be several, and a `repeat` field where the
  date and the status it goes by are still there. A field that is new in a spec is offered to earlier copies with no more work.
- **What the shared script learned**, as the lines before and after (`SCRIPT_STEPS`): views, selecting several, an order by hand, and archived records in a summary. They go in only when each line
  they take the place of is there once, as Mini wrote it. Add a step when a change of `app.txt` is one that earlier copies would miss.

The records are not touched: a new field is empty, one photo becomes the first of several, and a teammate who has the earlier version still
sees that one. Only an app whose page draws its fields from its declaration is offered this (the 24 lists, since December 25), and a photo
stays single when its script reads the field by name. Nothing is offered that was hidden, taken off or undone before, or turned down.

### Copies with a page of their own

The apps made for a team, the tools, and every copy taken on December 24 draw their pages in a way of their own, so single things cannot be
put in by rule. The same goes for a list that got a new table or works something out in another way (Days off for all in Team leave), once
`since.ts` has nothing more for it. `renew.ts` joins three pages instead: the app as it was taken (the first version in the history), the copy as it is, and
today's app. What the person changed counts first, and what only Mini changed comes with it.

- **The declaration** is joined by meaning: tables, fields, their words and choices. A field of the person's own stays, and one that was
  taken off stays off.
- **The look**: the person's colour, font, spacing and layout stay. The softer look comes only where nobody changed the look.
- **The rest** is joined by lines (`teamMerge.ts`, `mergeMine`). Where both changed a line it is joined by words, and where that cannot be,
  the person's line stays.
- **How it was taken**, its name and the choices made before it opened, is put on today's app first, so none of it reads as a change.

It is offered as "See what's new in Project tracker", first among the ideas. **Look at it** opens both side by side with what comes, what
stays and, if anything does, what goes. The joined page is tried out of sight meanwhile, and **Update my app** can be pressed once it has
done nothing wrong that the app didn't do before. It goes in as one step, without a model, and Undo takes it back. Taken back or turned
down, it is not offered again until there is more.

Nothing is offered when the joined page would not hold together (`renewal` says why, for tests): a name or part that is there twice or
missing, a table, a field or a part of the person's own that would go, an error that the copy did not have, or an app that kept its
records another way. The records themselves are never touched. When a ready-made app changes, nothing has to be done for this;
`test/ready-renew.test.ts` joins two pages that Mini wrote then.

| Keeps photos, files or papers | Can come back |
| --- | --- |
| Request desk, Follow-ups, Customers, Decisions, Equipment, Hiring, Content plan, Job search, Stock, Contracts, Budget, Feedback, Plants, Site visits; of the team's apps Purchases, Interviews and Support | Project tracker, Request desk, Follow-ups, Content plan, Lesson planner, Site visits, Orders and deliveries |

## Tools and games

Some things people need are no list of records: a workout timer, a meeting timer, a score keeper, a wheel that picks, a mood calendar, a price
calculator, a quiz, a board to look back at a project, a till for a stall, a class register, sums to practise, a room planner, kitchen timers,
colour palettes, an invoice maker (it prints with `mini.print`), shared costs and habits. Each is a page of its own (`pages/<id>.html`, in the format a model writes, on the kit) with
its plan and header in `pages/<id>.ts`. They are held to the same checks (`test/readyPages.ts`, run in four parts side by side, and `test/ready-pages-use.test.ts` uses some as a person does), keep what a person puts in, and save a
widget from the person's own use. One that is used brings no other: each page is a file of its own. Name, colour and headings can be chosen
before use; the rest is changed by asking.

## How they look

All of them have the soft look of the apps that Builder makes (the word `soft` in a style, `app/kitLook.ts`): the page has a pale wash of the
app's colour at the top, white cards have round corners and a soft shadow in place of a grey line, and what is large is a light tone with deep
words, never a solid block. `STYLES` in `spec.ts` gives each its colour. A page that draws a card of its own takes the class `panel`, or the
tones `--accent-light`, `--accent-mid` and `--accent-deep`. The lists share the rest, so one that is changed is changed in all of them:

- **Colour means something.** A spec names the colour of each status or kind in `hues`, as a place on the colour wheel (`null` is grey). The same
  word has the same colour in a list, on the board, over a group and on its own page. A word that stands for no kind keeps the accent.
- **Each record has a picture in front** (`lead` in `show`): initials for a person (`face`), a picture for a kind of thing (`mark`), a leaf of a
  calendar for a date (`leaf`), a ring for how far something is (`ring`), a cover for a book (`cover`). They are hidden from screen readers,
  since the words beside them say the same.
- **People and things can be cards** (`cards` on a view), a week can show who is on each day (`weekStrip`), and a summary can show the parts of a
  whole (`mixBar`).
- **A line is ticked off** with `tick`. `tickOn` keeps the box to one view, where the line isn't struck through either: guests are ticked off
  under "At the door" of Guest list, and people who are here aren't done with.
- **A wide window keeps the list** and opens a record beside it. A narrow one opens it in place of the list, with a way back.
- **An empty screen** has a picture, one line on what goes there, and the button that adds the first one.
- A person's own list, made from a sheet or in words (`own.ts`), gets the same: colours for the words of its choices, and a picture from its fields.

`test/ready-look.test.ts` checks that these colours can be read all around the wheel, in light and dark.

## Made for a team

Most apps can be shared; these are made for several people from the first minute. Each does a job that a team has together and that no app of
Mini's has: **Launch check** (every area says Ready, or Not ready and what is missing, and then it is go or no go), **New starters** (what
somebody new needs before, on and after the first day, and who does it), **Incidents** (what is wrong, who leads and who helps, what is known, a look back, and what to do
after), **Event day** (what to do before and who is booked for what it may cost, the day minute by minute with one press to move
the rest, and what went wrong and well) and **Access desk** (who asks for a system,
who says yes, who sets it up, everything to take away when somebody leaves, and a review where each owner says what stays). Access desk only
keeps the record: it gives and takes nothing by itself and says so with "To do by hand". The sixth is **Interviews** (who talks to each
candidate, what everybody thinks, and what is decided and why). The seventh is **Support** (who asks for help and who answers, everything that
was said, the answers worth keeping, and whether it gets better from week to week). It sends nothing: a reply is copied to paste where the
person wrote. The eighth is **Helpers** (what there is to do, how many people it takes, and who signed up), for a school, a club or volunteers:
a few people plan and many come now and then. The ninth is **Purchases** (who asks to buy something, who says yes, what each
budget has left, and the list that closes the month). It pays and orders nothing: somebody orders it where they usually do and says here what it cost.
The tenth is **Sign-offs** (what each client asked for, what they have seen, what they want changed, and who signed off what), for a studio, an
agency or somebody who works alone.
The eleventh is **On call** (who can be reached now and until when, the times nobody has, and what one shift hands over to the next). It rings
nobody: it says whom to tell. What is still open can name an incident of the team's Incidents app, and goes along at every handover until it is done.
The twelfth is **Contract desk** (who asks for a contract, each draft with its document, who said yes to which draft, what the other company
answered, and after it is signed the last day to cancel and what was promised), for a legal team or the one person who looks after contracts.
"Suppliers and contracts" (`trade.ts`) stays for whoever only wants a list of what is paid for and when it renews.
The thirteenth is **Front desk** (what is done every day at opening, during the day and at closing, messages with who has read them, and what was
left out in the last seven days), for a reception, a practice, a library or volunteers who take turns.
The fourteenth is **Campaigns** (what goes out when and where, each piece from the first draft to a yes, the pictures with who made them and until
when they may be used, and what it brought), for a marketing team. It publishes nothing: the words are copied to where they go out.

**Articles** (each article from the first idea through writer, editor and last reader, every word that changed marked, release days with the
articles in their order, pictures with who has to be named, and corrections) is for a small publisher, a magazine or a club letter. It publishes
nothing either.

The fifteenth is **Field jobs** (who goes to which customer, who is there now, what was done with its photos, what is left for the next shift,
and the parts from the van), for a team that works at other people's places. "I am here", "Not finished" and "Done" are entries with their time,
so whatever is written without a connection falls into its place later, and the last thing said holds.

The sixteenth is **Rooms** (every room with its bookings along the hours, which one is free for the time somebody needs, and what has to be got
ready), for an office, a practice, a school or a club house. Room planner (`tools.ts`) stays for whoever arranges the furniture of one.
The seventeenth is **User research** (whom the team talks to and what they said, the findings with how many people said each, and three votes for
everybody on what to build). A vote is a record of its own, so two people who vote at once, or offline, both count; each person's first three
for open ideas do. A decision has a reason, and once something is out it says whom to tell: the people who asked for it.
The eighteenth is **Homes** (what tenants asked for until they know it is fixed, the visit agreed with them, and inspections room by room beside
the last move-in), for whoever looks after rented homes. "Site visits" (`upkeep.ts`) stays for places where nobody lives.

The nineteenth is **Product roadmap** (what customers ask for, what comes when, what is in each release, and who is told when it is there), for a
product team. Bugs and feedback stays the place for what is broken and who mends it, and Launch check for whether everything is ready on the day.
User research stays the place for conversations, findings and votes.
The twentieth is **Client work** (each client with the jobs that come back every month or year, the papers still missing, and the last day), for
an accountant's office or any other that does the same work for many clients. Whoever does a job does not check it: somebody else says that it is
right or what has to change. Sending it in starts the next one with the same papers; when two people send it in at once, one next one stays.
For a small construction firm there is **Site diary** (which crews were on each building site, what they did with photos, what held them up, and
the materials a site still needs). Faults to put right stay in Site visits, and crews are planned in Branch shifts.

For the team of a small hotel, a guest house or a hostel there is **Guest rooms** (which rooms are ready, what guests asked for or found broken,
and lost property). The desk says once a day who leaves, who stays and who arrives; each room then has one next step, from "They have left" to a look
by a second person before the next guest. The plan is for one day: on the next one a room with a guest is to clean again and any other is empty until
the desk says more. A room can't be used while something open says so. Who works today is read from an app that plans shifts, and never written there.
It takes no bookings and no payments, and it asks for room numbers instead of guests' names. Rooms stays the place for meeting rooms, Homes for rented
homes, and Front desk for what a desk does every day.

For people who plan trips for others there is **Client trips** (each trip with its bookings, which one is on hold until when, the papers of the
travellers, and the changes the client must hear of). Mini's own Trips app is for people who go together; here the client and the travellers are
not in the app. It books, pays and sends nothing: the plan and each change are copied for the client, without prices and notes.
There is also **Lab samples** (every sample from the door to the report: what to measure in it, the values, and who checked them), for a small
lab that measures water, food, soil or parts for others. Whoever measured a value does not check it, and a value somebody has looked at is never
written over: it is measured again, and both stay. What is normal is copied into each measurement, so a later change leaves old results alone.
Beside it is **Shared machines** (who has which machine and when), for a lab or a workshop. It is the page of Rooms with other words and
examples, exchanged when the page is built (`pages/machines.ts`), so what is put right in one is right in both. A word that is no longer there fails
a test. Equipment log stays for what is lent and brought back, and Shared machines is for what is booked ahead.

For whoever plans training for others there is **Courses** (the next dates of each course and who comes, a waiting list whose first gets the place that comes free, who came,
what they thought and what should change, and who has to do a course again): a few people plan and many
sign up now and then. The places are worked out from the sign-ups, so two people who take the last one at the same time are both on the list and
the second waits. Whoever was on a date that is called off waits for the next one. When a date moves, whoever signed up for the old one is asked whether the new one suits them. It sends nothing: the message to them is copied.

For a sports club, or any team that plays, there is **Matches** (who can play and who is in the team, who drives and who needs a lift, and who
brings the kit). An answer holds for the time and place it was given for, so when a match moves everybody is asked again. A seat goes to whoever
asked first, and somebody who asked for a full car moves up when a seat gets free. A parent can answer for a child. Fees and who belongs to a
team stay in Members and fees, whose groups give each team its players; pitches are booked in Rooms, and what the club lends is in the Equipment
log.

Then **Car workshop** (`garage.ts`: which cars are here and what each one waits for, a customer's yes to more work with its price, parts on
their way, the hours still free in the next seven days, and each car with what was done, what its owner turned down and what is due next), for
whoever repairs cars, vans or bikes that come in. How far a car is, is worked out from what is still open, so nobody keeps a stage by hand; work
found on the way counts only once somebody wrote down who said yes, and a car can't be ready while that is open. That yes is to a price: when the
work costs more, the customer is asked again. Parts taken from the shelf have
the fields Field jobs has, so Branch stock takes them off the same way; a part on its way is a record of its own and leaves no stock. Lifts and
bays are rooms: Rooms books them. Field jobs stays the place for work at the customer's.

Three are for work in several places, each with a manager and people who may only add: **Branch stock** (what every branch has of every item,
what is on its way from one to another, and what runs low; it takes off what Field jobs used, each part once,
and says which lots to use first when an item has a use-by date; with one place, such as a supply cupboard, it leaves out what only compares places), **Daily numbers** (each branch enters its day, and everybody sees them together
with what is still to enter) and **Branch shifts** (who works where and when, who cannot come, who can step in, and a swap of two shifts).

- **They are pages like the tools, over records.** Their tables are declared, so Mini's own parts work on them with nothing in the app:
  sharing from the line at the top, who added what, comments, handing over, mentions, the Agent and search.
- **`together.ts` puts the shared part in.** A page says `/*together*/`, `<!--together-->` and `//together` where the styles, the form and the
  script go, and gives its tables (`TABLES`), what goes with a record that is removed (`PARTS`), the fields that hold a name (`WHO`), and the fields the app
  sets itself (`QUIET`). It gets a form for every table, Undo over several records, people with their initials, Only mine, copying as
  text, views by keyboard, and the widget and reminders. A helper that a page never names is left out of it, so the page stays small.
- **Who somebody is comes from Mini** once the app is shared (`mini.people()`); before that a name is typed once. Names are suggested from the
  team and from the records, and a part nobody has says so.
- **What nobody has can be taken with one press** ("Take it", "Be the buddy"), and what somebody may not do is not offered to them: buttons
  carry `data-mini-needs`, and the names, boxes and states of records ask `mini.can` where Mini has it. What was said stays readable.
- **Mini's own apps work on them too.** What is planned is kept as a date, so it stands on Schedule; when something
  was said is kept as text, so it doesn't. What ends has a state with "Over" or a yes or no called `done`, which the Board can
  set, and the app never expects that its own button was pressed. A name in `who`, `lead` or `buddy` goes before anything the app would say.
  The form of a record adds it to the Board where Mini offers that (`mini.links`), and what has a task there says how far it is.
- **One goes on where another stops.** New starters asks once whether it may look at the candidates of an app that keeps them
  (`mini.records("candidate")`, [made-app-records](made-app-records.md)). Whoever is hired there and is not on the list yet is offered at the
  top, and one press opens the form with the name and the job. It only reads: Interviews and the Hiring tracker stay as they are.
  Event day does the same with guests (`mini.records("guest")`): how many come stands with the event that is next, how many are here on its day,
  and that number can be written down in the look back.
  Product roadmap does the same with ideas from Bugs and feedback (`mini.records("report")`): each comes over as a request in one press, and is
  not offered again. What was decided as "Build it" in User research (`mini.records("idea")`) comes over the same way as an idea to place on
  the roadmap, and one idea opens the other. User research looks back with the same call: the idea there says where it stands on the
  roadmap, and once it is live, "It is out" is the next step, with the people to tell.
- **What is over helps the next one.** A new event in Event day starts with the plan, the list and the suppliers of the last one, each on its new
  date and to be asked again, and shows what went wrong until somebody puts it on the list or leaves it. What is due after the day stands under After.
- **They look soft, like the icons of apps.** White cards with round corners and a gentle shadow on Mini's own page, one pale shade where the
  eye should go first, bars and rings a little lighter than their colour, and a pale colour for each person that stays the same everywhere.
  Words keep their contrast: a shade behind them is pale and the words on it are darker.
- **Everybody thinks for themselves first.** In Interviews what the others answered shows once one has answered too, and a decision says how
  many said yes, who has not answered, and why it was decided so. That is a courtesy on the screen and no lock: the page says that everybody who
  uses the app can read what is written.
- **Each says what everybody can read.** They keep names, dates and work, and nothing about health, pay or papers. Client trips says which
  paper is there and until when it is valid, never its number, and asks for no copy of it.
- **They stay quick with thousands of records.** Every change by anybody draws the page again, so a page reads, sorts and groups a table once
  for each drawing (`once`, `rows`, `partsOf`, `partsBy`, `get` in `together.txt`), never again for each row, and draws long lists a hundred at
  a time (`upTo`, or `firstOf` where a list stands in groups). What is copied as text is given to `copyText` as a function,
  so it reads as quickly. A list to pick from that stands in every row goes through `optionsFor`: a hundred rows with thousands
  of choices each stop the browser. A page with several views draws the one in front (`draw` in `interviews.html`): what the others would show is
  worked out once they are opened. `node tools/builder-eval/big.mjs --ready <id>` says how long a new page takes
  with 5,000 records: it should open in under a second. Look at it with `--parents 40` too: a few rooms or studies with thousands of
  records each.
- **Two people can do the same thing at once.** In Support, whoever writes a reply hears that somebody else has the request, or replied first.
  What a record says of itself can be older than what stands with it (a teammate was offline, a task was moved on the Board), so where it
  matters the app goes by what stands with it: nobody waits for somebody whose words came last.
- **Several people mark one list.** In the Class register each person has one record a month, a line for each day, so leaders who mark
  different people never write over each other. A record a day for each person would reach the limit of a shared table within a term.
- **Many people sign up at once.** In Helpers everybody adds a line of their own and nobody changes a line of somebody else, so people who
  may only add can sign up and say that they can't come, also when an organiser wrote their name down. The last word of a person counts. Who
  signed up first has the places and the rest are in reserve, in that order, and move up by themselves when a place comes free. That is worked
  out from the records, so two people who take the last place in the same moment, or somebody who was offline, end with the same list
  everywhere. Somebody without Mini is a name that an organiser writes.
- **A client is not somebody in the app.** Sign-offs keeps what the team shows to a client and what the client said, in rounds: somebody looks
  first, it is sent the way the team always sends things, and the answer is written down in the client's own words with who gave it and when. Mini
  sends nothing. The page says that whoever can open the app sees every client in it and each round before it is sent, so it stays with the team, and
  "Copy where it stands" gives one client's work without a word about another. A sign-off is for the file or link the client saw, so
  a round that went out keeps both, and anything else is the next round. Each change
  the client wants is a record of its own, so two people can tick them off at once. Removing a client takes the pieces, their rounds and their changes along, and Undo brings all of it back.
- **A yes is for one draft.** In Contract desk who has to say yes is asked for a draft and not for the contract, so nobody agrees to words they have
  not seen: a new draft waits for new answers, and the same people are asked again with one press. How far a contract is, is worked out from its
  last draft and the answers to it, and is never set by hand. Answers are records of their own, so people who may only add can give them, and several
  at once. For somebody who is not in the team whoever looks after contracts writes the answer down, and it says so. Mini signs and sends
  nothing. The page says that everybody who can open the app reads every contract in it, and that a second copy of it, shared with fewer people, is the
  place for the others.
- **A yes is for exactly one draft.** In Campaigns each yes keeps a short mark of the words, the picture and the files it was given to. When
  any of them changes, also by somebody who was offline or in the same moment, the piece asks for the yes again and says why. Every draft and
  every answer stays, and a change that was wanted is worked into the next draft, which starts from the words of the last one. A yes
  asked for in the inbox counts the same way, for the words the draft had when it was asked. Nobody is
  offered a yes to their own piece unless they are the one who is asked, and a yes that somebody gave elsewhere is written down in their name.
- **A last read is for exactly one text, and nobody writes over anybody.** In Articles the last read keeps a short mark of the text it was given
  to, so a comma changed later asks for it again. What the next person changes is a version of its own, shown against the one it was written from.
  Two versions written from the same text at once both stay: the newer one shows what the other changed, until somebody says that it is in.
  Whoever hands in a first text has met its day, so that date goes and the release day's counts from there.
- **What people say is a record, so two at once both count.** In Branch stock nobody writes how many there are: what came in, went out, was
  sent or was counted is added, and the app works out the rest, also from entries that arrive late. In Branch shifts "I cannot come" and "I can
  take it" are answers of their own, so somebody who may only add can say them, and whoever plans gives the shift. A swap changes both
  shifts or none, and nobody is given two at once, in whatever branch the other one is.
- **Hours nobody is planned for show by themselves.** A branch can say from when until when somebody has to be there. Each day that has shifts then
  names the hours without anybody, under the week and in Needs somebody. With one branch the page asks for no branch anywhere.
- **A day's list starts anew every day.** In Front desk each person has one record a month for each daily job, with a line for each day, so two people
  who tick the same job at once count once, and somebody who was offline adds to the day instead of replacing it. Who is at the desk is read from the
  app that plans the shifts (`mini.records("shift")`) after one question; Front desk plans none itself. A message says who has read it, and the
  page says that everybody can read all of them, so nothing about a visitor's health or papers belongs there.
- **Who asked hears the answer.** In Product roadmap a request and an idea are two records, so ten customers who ask for the same are ten people to
  tell. "It is out" takes what is finished and moves the rest to the next release. After that, and after a "Not now", everybody who asked stands under
  To tell with a message to copy; the app sends nothing, and why it is not now is never in that message. What was told is kept with the answer
  it was, so an idea that comes out after a "Not now" puts its customers back there. An idea can be removed; what the customers said is
  then to sort again.
- **What is read is each person's own line.** In Notices a person has one record with a line for each notice: its round and what they answered. So
  people who may only add can say it, nobody writes over anybody else, and a notice that is sent round again gets a new round instead of a
  time, since the clocks of two computers differ. Who has not read it is worked out from `mini.people()`, and whoever may only look puts a
  notice away on their own computer and isn't counted. The page says that everybody can see who has read what.
- **What somebody says about a room is a record of its own.** In Rooms the last word counts, so somebody who may only add can say that a room is
  ready or that something is missing. A second booking at the same time is refused with the rooms that are free then; where two were made at once on
  two computers, the first stays and the other one shows under To get ready with a free room to move to. A repeat makes a booking for each week; the
  later ones with the same words, person, room, hour and day of the week are changed or removed together from the one that is open. No booking names a patient or a visitor.
- **What is still to do is worked out, not typed.** In Client trips nobody keeps a list beside the plan: a booking on hold, a night without a bed, two
  things at the same time, a passport that runs out too early and a change the client has not heard of stand under To do because the records say
  so, and go when the records do. Whoever changes a day or a time that was booked writes the change down by saving it. Times are those of the
  place, as on a ticket, so they are text and the same for everybody, and a flight may land before it left. Whoever has the form for a booking
  open while somebody else books it reads that there before saving.
- **A crew has one entry a day on a site.** In Site diary the form says who already wrote it. When two people wrote it at once, or offline, both
  stay to read, the hours of the first count, and it says so. A working day without an entry shows as a gap once the diary has begun.
- **The shift rota of one place stays as it is** (`people.ts`). Branches, answers and swaps did not fit in it under the size limit.
- **An example can be tried out.** What is added to one is an example too, so the others stay until there is something of one's own. The main
  button never adds to an example: it asks first for what the new record belongs to (`withOwn`), and a record that could do without one stays
  the person's own when they pick an example for it in the form; that one is kept with it (`test/ready-first.test.ts`).

## What every one does

Examples show until the person adds something of their own, and a line says so. A record that needs another (a loan needs an item, a
task a project) asks for that one first and goes on to the other. A person is told what is missing beside the field. Remove takes what
belongs to a record with it, and Undo brings all of it back. Escape does not throw away what was typed. Search and filters show only
when there is enough to look through. A list draws 100 rows and a button for more. A record found in Mini's search, or pressed in the widget,
opens as a press on it does. The widget and the reminders (nine in the morning of the day) are worked out from the person's own
records, with dates written out, so they stay right while the app is closed.

## Adding one

Write a spec (or, for a tool, a page in `pages/` with its entry in `tools.ts`), and give it an entry in `index.ts` with its group and the words people look for it with. The tests run every spec through Builder's checks,
the sanitiser, the manifest and the smoke run (`test/ready.test.ts`, `test/ready.smoke.test.ts`). Look at each view in light, dark and a
narrow window. Leave out what Mini already ships (chores, bills, trips, belongings). When an app needs something the composer lacks, add it as a part any app
can use.
