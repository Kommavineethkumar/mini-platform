# Builder: records a workspace shares

An app Builder made kept its records on one person's Mini. Shared as an app, everyone got a separate, empty copy: a sales
pipeline or an expense app was of no use to a team. Now the people of one workspace can work on the same records.

Numbers that name shared records (INV-0042), each given once in a team: see [builder-record-numbers.md](builder-record-numbers.md).

## What a person sees

One line in the app, drawn by Mini and not by the app, says who can see the records:

- **Only you can see these records**, with **Share**. This is how every app starts.
- The question also opens when someone chooses "The app and its records" in Mini's Share window (`builder-share.md`).
- After Share: "Everyone in the workspace can see and change them. Guests and viewers can only look." The person chooses
  whether their own records go along. Where the app is open in a project it says so first: "Everyone in the workspace, not only the people of Hiring, can see…".
- Everyone else who opens the app is asked: **Open the shared records** or **Keep using mine**. Who already made records of their own,
  and may add here, can also press **Open them with my 3 records**: what is not there yet goes along, nobody else's is written over,
  and their own copy stays. Who chose their own records, or goes back to them, keeps that choice in the line, counted as they add to them. Somebody with nothing of their own
  sees the app's examples until then, so the question says "You don't see them yet": a name put on an example would tell nobody. Nobody's private records are
  sent, moved or deleted by someone else's choice.
- **Manage**: report a problem or ask for a change, use only my own records again, or, for the person who shared and for admins, stop
  sharing for everyone. **Report a problem or ask for a change…** opens Mini's own window for it, also for someone who may only look
  ([where it goes](builder-team-apps.md)). The page only asks Mini to open it; which app it came from is Mini's word.
  Stopping can keep a copy for oneself: where a
  record is there twice, the newer one stays. An owner or admin can also delete the shared records, then or later from Share.
- Once shared records are open, the line also says who else has the app open ("Asha has it open too."), and, when teammates
  changed something since the person was last here, **3 new changes**. That opens a list, newest first, eight at a time with **Show 12 more**
  under them: "Asha added Acme", "Asha added Beta, Ben changed it", "Ben and Lee changed Print the flyers", with the time, and under a change what is different now ("Status: Done, Due date: 4 Jan
  2027", two fields at most) or, for a new one, what it belongs to ("Request: Door lock sticks" under a note). A press on one opens that record in the app. **Got it** clears the list.
- A change that put the person's own name in a field ("Owner: you") stands first, and the line says so before it is opened: **3 new
  changes, 1 with your name**. The name is the one `mini.people()` gives the app, compared as it is written. The field that names
  the record does not count, so a contact called Kim is not work for Kim.
- A spreadsheet that someone brought in is one line ("Asha brought in 120 leads from a spreadsheet"), and so is taking it back, with
  **Put them back** for all of them at once (`sdk/js/src/teamImports.ts`). What has the person's own name in it keeps its line.
- When someone removed a record, the list says so ("Ben removed Acme") with **Put it back** beside it. That brings it back for
  everyone, as it was, and the others read who did, also whoever had removed it. A guest or viewer sees what was removed and has no button.

- When a teammate works on the same records with another version of the app, the line says so: "Kim has a newer version of this app."
  **Manage** says which one, and that Mini's Library or Kim has it. Whoever has the newer one reads there who is still on an older one, before they
  take a field away. A maker often has the next version first, so with more than two people the line waits until a second person has it.

- **With no connection** the app stays as it is and everything can be changed. The line counts what waits: "You are offline. 3 changes wait and
  are sent when you are back." **3 waiting** lists them ("You changed Acme", "Stage: Won") with **Take back** beside each. Back online it says
  how it went, for 20 seconds: "You are back. 3 changes were sent, and 2 from others came in."
- **When a teammate changed the same record meanwhile**, what only one of them touched is joined by itself, and so are the photos both put in one field of it, and the entries both put in one list (two labels, two terms somebody paid). Only what both of them changed is asked about,
  and what the teammate did stays until then: "You and Asha both changed Acme." **Choose** shows both beside each other. The fields of one record are
  one question, so "Approved" never ends up under the name of the one who sent it back; a long text is asked about by itself. For a field that is
  **Use mine** or **Keep Asha's**, and for a long text also **Keep both**, one under the other. For a record that one of them removed and the other changed it is
  **Keep it** or **Remove it anyway**, or **Bring it back** or **Leave it removed**. What was changed in a record that somebody joined into another goes to that one, without a question where nobody else changed the same there. **Leave it** answers everything with what is there now. Closing the app does
  not lose the question, and it goes by itself once somebody made the record what this person wanted.

- **Comment** in the line (**4 comments** once there are some) opens the records, the ones people talked about first, with a box to find one by
  name. A press on one shows what was said about it, oldest first, and a box to answer. So the talk about a task stays with the task, in the
  app, whatever the app looks like. A change in the list above has **Comment** beside it too.
- What an app writes down by itself (a table named as a log, history or activity, whose entries each link to a record) is not in that list,
  unless somebody said something about it already.
- The app's own page can lead there: `mini.comments("deals", deal.id)` is `null` where nobody can comment, else `{ count, open(), hand() }`, `hand` only for someone who may hand it over. `open()`
  opens Mini's comments at that record, after a press only, and closing them goes back to what was pressed. The app learns how many there are and no word of
  them, and it can't write one. Ready-made apps have the button on a record's page, and so has the window Mini draws for a record.
- A comment is new like a change is: **1 new comment, with your name** when it has `@Kim` or Kim's whole name in it. A press on it opens the talk.
- **Open comments go along with the record that is open.** The page of another record, or Mini's window for one, and they are about that one; leaving a
  record's page closes the comments on it. A record that a teammate sent opens with its own comments in place of the last one's. What was begun, an answer too, is there
  again with its record. They stay put while something is sent or somebody writes (a meeting can turn the page for them), and go along with that person's next press in
  the app. Mini's window makes way for the comments, so its end closes none. The app only says what is on show (`mini.viewing`); `onOpened` in `teamBar.ts` does the rest.
- **`@` in the box** offers the names of the people who use the shared records; one more letter leaves fewer. The arrow keys and Enter or Tab
  pick one, a press does too, and Escape closes the list alone. Where two people share a first name the whole name is written, and then it is
  new "with your name" only for that one of them.
- **Reply** under a comment answers it: the answer stands under it, and the talk goes to the end of the list, where new comments are. Whoever is
  answered reads "Ben answered you on Acme" in the list of what is new, by name or not.
- **Resolve** puts a talk away for everyone, and whoever asked reads "Ben resolved what you said on Acme". **Show 1 resolved** brings it back in sight, with
  **Reopen**. Somebody who replies to it opens it again. Whoever may comment may do both.
- **For you** marks a talk that waits for the reader: somebody named them there, or answered them, since they last said something. Its record stands first in
  the list, and the line says **4 comments, 1 for you**. Their own reply ends it, and so does Resolve.
- **Change** puts one's own words in the box to write them anew. The comment stays where it was, says "changed", and is not new again.
- **Take back** removes one's own comment and puts its words back in the box, to be changed or let go. What was begun and not sent is still
  there when the comments are opened again, until the app is closed. Guests and viewers read.
- Someone who removes a record takes its comments out of sight. They come back with it.
- **While the app is closed**, Mini's own **What changed** ([collaboration-framework.md](collaboration-framework.md)) says that something was
  done here: "Priya added a deal", "commented on a deal", "shared these records". One line for each kind of record, never which one or
  what it says. A press opens the app with the list above already open, one's own name first.

- The line is drawn again when a teammate comes or goes. The keyboard stays on the button it was on; where that button is gone it
  goes to the last one, which only closes.

The line is not shown in a personal workspace, or to someone who may neither share nor see anything shared.

### A record is one of the team's items

While records are shared, the one a person has open is a shared item of Mini's, as a board or a note is (CONTRACT § 5, "Shared items").

- Teammates see who has it open, in "Here now" and as faces in the view's header, and can go there. It can be kept on the team shelf and
  linked to: **Copy link** in the view's options, and it can be put in a message in any app.
  Where not everyone may see the records ([who can do what](#who-can-do-what)), these places call it what it is, "A request", and not its name.
- **Hand to a teammate…** is under a record's comments, on its page in a ready-made app, in the window Mini draws for a record, and in the
  view's options. Mini's own form opens: who gets it, and a note. They have it in their inbox, and a press there opens the app at that record.
- Naming someone in a comment with an "@" puts it in their inbox in Mini, and an answer there stands with the comments (`made-app-links.md`). A name
  without one tells them in the app only; when they do not have it open, the line says so and points to handing it over.
- Putting a teammate's name on a record ("Owner: Ben") does the same: **You put Ben's name on Acme.** with **Hand it to Ben…** and **Not now**, for two
  minutes, when Ben does not have the app open. Only for a change made by hand that the Portal has; two names get a button each.
- Several records given one after another, or together, are one offer: **You put Ben's name on 5 deals.** with **Hand them to Ben…**. The form opens on the
  first of them, and its note names the others ("Also yours now: Birch, Cedar and Dune."), so Ben gets one line in the inbox and not five.
- The form then has Ben chosen already, and so it has from any of the ways above in the app when Ben is the one teammate named on the record. The app gives
  Mini the name and id it knows; Mini chooses only somebody the team has under both, and nothing is sent before **Hand over** is pressed.
- The other way round, a record handed over gets the name of whoever has it now, where the app says which field that is: `mini.handed((table, id, name) => …)`
  runs for the person who handed it over, by any of the ways there are, and with `null` when they take it back. The team apps put it into the field
  in their `HOLDS` ("With", "Who"; a function where it depends on the record: whoever answered an interview stays its interviewer), and taking it back puts back who had it before, unless somebody changed it meanwhile. An app that says nothing changes nothing:
  who *has* a laptop is not who looks after its record. When the app is not open in that window, the field stays as it was.
- So that the name is the one the team has, a box for a person ("Taken by", "Owner", or a field that holds a teammate's name already) offers the
  teammates' names under it while the records are shared (`teamNames.ts`). Anything else can still be typed, and an app's own list for a box stays.
- Whoever is sent a record and still keeps their own in this app reads "What you opened is in the records Asha shares with Design.", with
  **Open the shared records** and **Not now**. Nothing is joined without the press. When the records are not shared any more, it says that.
- The talk about a record is one conversation in two places: the app's comments and, once somebody is named or something is handed over or asked,
  Mini's own discussion of the item. Each person's Mini brings what they say along.

## How it works

Only the levels are the Portal's own work. The records are in the team rooms Mini already has (`collaboration-framework.md`), the same
ones Team board uses, always in the scope of the workspace, also when the app is open in a project.

| Part | Where |
| --- | --- |
| Joining, leaving, sharing, stopping | `sdk/js/src/teamRecords.ts` |
| The line | `sdk/js/src/teamBar.ts` |
| Between the page's `mini.table` and the shared store | `sdk/js/src/teamRecordsPage.ts` |
| The way from a built page to the rooms | `bridge()` in `apps/builder/src/core/installedRuntime.ts` |

- An app gets a random key once (`Draft.teamKey`), carried in its package, so two apps with one id never meet.
- Rooms: `<key>.comments` holds what people say about records. `<key>.reports` holds the reports people share (`builder-app-reports.md`). `<key>.sharing` holds who shared, when, and whether it is on. `<key>.t-<table>` holds one table, an entry per record.
- `<key>.views` holds the views the team shares ([saved views](builder-app-views.md)).
- `<key>.starts` holds the templates a new record can start from ([templates](builder-app-starts.md)).
- `<key>.meets` holds where the team's meetings are in the records ([going through them together](builder-app-meetings.md)). What is decided is a comment on the record.
- `mini.table` is the same for the app either way. A record in a room is the record of `builder-app-records.md` without its
  `id` (the entry's own) and `updatedAt` (the time of the entry).
- A shared record also says who added it: the app reads `addedBy` (a name) and `mine`. The name is the one the workspace knows
  the person by when they add it. It is there to show, not as proof: someone with their own program could write another name.
- `mini.people()` gives the app the names of those who joined and may change records, to suggest when work is given to someone. Someone who may only look finds only their own name added, so the app can still say what is theirs.
  Each person's own app writes their entry (`p-<id>` beside `sharing`) when they join and takes it off when they go back to their
  own records; stopping clears them all. The entry also says which version of the app they have, as Mini told the page; for someone with two devices, the newer. It is not the workspace's member list, which an app does not get. Someone taken out of
  the workspace stays named until sharing stops.
- Sharing turns the switch on first, straight to the Portal, and only then sends the person's own records. If the connection goes
  before the switch is on, nothing left the device and nothing waits to be sent. After it, they wait like any change.
- An app open twice on one computer follows one choice: joining or leaving in one counts for both.
- Two people changing different fields of one record both keep their change. When both change the same field, the first one
  stands, and the second person is told. An edit form that saves every field says what the record was when
  it opened, `update(id, values, opened)`, so a field the person left alone does not go over a teammate's change. A field that both
  changed is not replaced in silence either: the first Save says what is there now ("Changed since you opened this: details (now “Blue
  lanyard”). Save again to use yours instead."), and the second one saves. An app that
  leaves `opened` out can still put an older value back; the model is told to give it.
- Undo of a change is `restore(was, saved)`: it puts the record back only while the fields that were changed still read as saved, and is null
  when a teammate changed one of them since or removed the record. The ready-made apps then say "What somebody changed since stays".
- An act on many records (an import, a change of the ticked ones, taking one back, an Undo) names for each record what it was when the act was
  worked out, and the Portal refuses only the ones a teammate changed since. Those stay as the teammate has them, the rest is done, the
  page says how many stayed, and Undo leaves them alone. An act that only makes sense whole (joining two records, deleting one and emptying
  the links to it) is taken back instead, with "Nothing was changed". `store.many()` answers with the places that were refused.
  No removal goes out without the revision the person last saw. `apps/builder/test/app-at-once.test.ts` plays two people in any order.
- Offline, the shared records are still there, and changes go out when the Portal is back. Sharing, and stopping, need the Portal.
  The Portal takes a change whole or not at all. So one it refuses because a teammate changed the same field is taken apart on this device
  (`sdk/js/src/teamJoin.ts`): the fields nobody else touched are sent again from what is there now, and the rest is kept as a question,
  in `team/v1/<key>/<scope>/clash`, for a hundred records at most. It is worked out against the record as it is each time, and is gone when sharing stops or
  the person goes back to their own records. A removal waits together with the revision the person last saw, so it does not take a teammate's later change along unasked.
  A change that is refused for another reason (the person may only look by now, or the record is too large)
  is said with why, and the person can copy what they wrote, as for one that is refused at once.
- A change that waits can be taken back until it is on its way: `room.waiting()` lists them and `room.takeBack(id)` takes one out of the
  queue. When the same record was changed several times offline, that is one change, and taking it back undoes all of it.
- A change the Portal did not keep (it was restored from a backup, or an admin deleted the records meanwhile) stays on the
  device. The line says so and offers **Send again** and **Let them go**. Send again leaves a record alone when someone else
  changed it since.
- When sharing stops, the shared copy is taken off each device the next time the app is open there.
- What is new comes from the room itself: each entry says who changed it last, and when. The app keeps, on this device, up to
  when the person has seen the records; what is on screen for three seconds counts as seen. The list grows until **Got it**, or
  until they come back after more than half an hour away: then it starts from what they had seen when they left. One's own
  changes are never in it, and joining does not make every old record new. That is kept under a key of its own
  (`team/v1/<key>/<scope>/visit`), written when something came and otherwise every ten minutes, never together with what the
  person chose: the app may be open twice, and one that only looks must not put an older choice back. **Got it** in one window
  reaches the other.
- Someone else's record is **added** when it was made since, or when this device never had it (made on a device that was
  offline, or brought along when its maker shared). One's own that a teammate changed is **changed**. The room keeps only who
  changed a record last, so everyone who changed it is named only for what came while the app was open.
- What a changed record was, and what a removed one held, the room does not say. Each device knows how it last had a record: from
  what is open, or, for what happened while the app was closed, from its own copy before the Portal's answer replaces it. That is
  kept beside the rest (`team/v1/<key>/<scope>/was`: the newest 100, 512 KB together) until it is read, and goes when sharing
  stops. A record that this person removed is kept there for a week, so they hear when someone puts it back. `room.removedBy(id)` says who removed a record. A record is put back only while it is gone, so it never goes over one
  that someone else brought back first.
- Comments are entries of one more room, `<key>.comments`: the table, the record's id and the words, 1,000 letters at most. Who said it is the
  Portal's word; the entry also holds the name they had, shown only once Mini no longer knows them. The record itself is not touched, so nobody's edit meets a comment. They are not sent while the
  Portal is away: a question that arrives a day later answers nothing. When the connection goes at that very moment, it waits and says
  **Not sent yet**. The room takes 2,000; close to that, those on records that are gone make place. They are deleted with the shared records.
  An app's own code is not given them, and does not write any: the line answers only a person's key or press. The Agent does not read them.
  An app published before this shows no comments until it is published again.
  A comment that answers one says so by `re`, the id of the comment its talk began with (`sdk/js/src/commentTalk.ts`); that one can be gone. One whose words
  were changed keeps when it was said in `said`. Resolving writes an entry of one's own beside them, `d-…`, and the last one for a talk counts, unless
  something was said there since. So nobody writes in anybody else's comment for any of it. An app published before this shows the answers as comments.
- Who has the app open is the room's presence, sent for one table only. Someone whose app is hidden or closed is gone from it.

**On show.** The app says which record's page is open (`mini.viewing(table, id)`); Mini's own window for a record and the comments say it
themselves. `sdk/js/src/teamShown.ts` looks the record up in the shared ones and only then sends `shared.show`, with the key
`record:<table>:<id>` and the record's name. So a private record is never named, whatever the app's code says. When sharing stops, the kept
records are deleted or a level comes to leave somebody at `none`, the page sends `shared.gone {under: "record:"}`: Mini takes the records' names
off the team shelf, "What changed" and its list of discussions. Comments come before the
window, and the window before the page. "Hand to a teammate" shows the record, waits for Mini's `shared.info` about it and then asks for the
form (`shared.ask`); without an answer in 4 s the line says so. The key that comes back in `sharedItem` is another person's word: the page's boot
only takes it apart (`installedRuntime.ts`), and the line opens it once the shared records are in use here.

## Times

A field `datetime` holds a time as its writer's clock shows it, `2026-12-29T02:30`, with no zone. In a team in two countries that is
two moments, so a shared record also says which one was meant.

- **What is kept.** Beside each such field, `~at:<field>` holds the same words with the writer's zone on that day: `2026-12-29T02:30+05:30`.
  Text that holds a time in that form gets one too. The app never sees these.
- **What is read.** Everybody gets the moment on their own clock: the page, "What changed", questions after a clash, Undo, the Agent's
  look-ups, scheduled work, other apps, and Mini's own views of the records (`timesHere` in `sdk/types/recordTimes.ts`; around the room, `sdk/js/src/teamTimes.ts`).
- **What is written.** A time that nobody changed goes back exactly as it came, so saving a record never looks like a change to its times.
  A new or changed one is this device's.
- **Before this.** A time without the words beside it is shown as it was written, as before. A Mini from before this ignores them, and when it
  changes the field they no longer match it and count for nothing. They still go along with every save as they are, because the Portal
  compares the whole record: the time can be changed again, and the next one who does puts their own words there.
- **Whose time it is.** Every time is in the reader's own time. While somebody's times come from another zone (`TeamRecords.abroad`), the line
  that says who shares the records adds "Times are in your own time.", a form says so under each field for a time, and a record's window gives
  what the other clock shows under each such time ("21:00 where it was written"). In a team in one zone none of this appears. An app's own code
  asks with `mini.written(table, id)`, the times of that record that came from another zone.
- A `date` is a day and not a moment: it reads the same everywhere. JavaScript reads "2026-12-31" as midnight in London, which is still the day
  before in New York, so an app's own script gets a `Date` of its own (`core/app/days.ts`): a day alone says that day in every zone, by its parts
  and in words, and is over when the reader's own day is. "Today", cut from `toISOString()`, is the day on the reader's clock. Times are left as
  they are, and so is Mini's own code in the page. An app that names no `Date` gets none of it.
- The ready-made shift, helper, room and course apps keep an end as an hour alone ("17:00"). `mini.ends`
  (`core/app/ends.ts`) reads it on the clock its start was written on, and puts it back as it came.
- Private records keep no zone.

## Files

A record holds a short note of its file (`builder-app-records.md`, "Files"). The file goes to the workspace after its record
(`sdk/js/src/teamFiles.ts`):

- **Where.** Each file has a room of its own, `<key>.f-<id>`, in pieces of 60,000 characters, and `<key>.files` lists what was sent,
  so everything can be found when it has to go. The rooms keep the same levels as the records.
- **When.** Saving a record never waits for its file. The file goes in the background, again after a lost connection, and when the app
  is opened next. A teammate who opens it before it has arrived waits up to a minute, and is then told why it is not there.
- **What was there before.** A file added to a shared record by an earlier Mini stayed on its owner's computer. It is not sent by
  itself: the line above the app says "Share 3 files", and its owner chooses.
- **Offline.** A device keeps the 60 files that were opened last, up to about 32 MB.
- **When it ends.** Stopping with a copy brings the files along, and does not go on when one of them cannot be fetched. Deleting the
  shared records deletes the files. A file that no record names is marked, and goes after a week, so putting a record back finds it.
- **An older Mini** shows the name of a teammate's file, as before. When it deletes the shared records it does not know their files:
  those go when an owner or admin next has a newer version of the app open.

## Who can do what

Sharing gives everyone who may write in the workspace the same say. Whoever shared can change that: a level for everybody, and
another one for single people.

| Level | Can |
| --- | --- |
| `none` | nothing: the records stay out of sight, and the app keeps its private ones |
| `view` | read, and read the comments |
| `add` | also add records, comment, and change or remove the records they added |
| `edit` | also change and remove anyone's records |
| `manage` | also choose who can do what, stop sharing, and take out what others said |

- A comment is changed only by whoever wrote it. `manage` can take it out, and `edit` can once the record it is about is gone.
- Nothing set means `edit` for everybody, as before there were levels. So does an app shared earlier.
- Whoever shares keeps `manage`, and so do the workspace's admins and owners. Guests and viewers never get past `view`, whatever is set.
  `manage` is given to a person, never to everybody.
- The levels are entries of `<key>.sharing`: `roles` (`{all, owner}`) and `role-<userId>` (`{can}`). A `role-` entry counts only
  while there is a `roles`. A level nobody knows reads as `view`.
- **The Portal decides** (`crates/mini-portal/src/service/collab_roles.rs`), for every request, so an app's own code or another
  program meets the same answer. A change the person may not make comes back as `not_yours` and the rest of the request goes through; the rooms of
  someone at `none` answer `collab_forbidden`. Live messages about a room with levels carry no content, so nobody is sent what they may not read.
- A room of a made app answers `made: {can}`, the person's own level. A Portal without this says nothing there, and then Mini
  offers no levels: a choice nobody keeps would be worse than none.
- `sdk/js/src/teamRoles.ts` holds the same rules for the screen, so what would be refused is not offered. In the app's store:
  `team.may("add" | "edit" | "remove" | "manage", table?, id?)`, `team.roles()` and `team.setRole({can, person?})`.
- A record without the id of who added it (from an older app) belongs to whoever changed it last.

Where people meet it:

- **Mini's window** (`ui/shell/src/frame/AppRolesDialog.tsx`): "Who can do what" lists everybody at once and then each person of the workspace,
  with the level they have. It opens from **Who can do what…** in the line above the app, for whoever has `manage`, also in the
  question before sharing, so the level holds from the first record on. A page cannot list the people of a workspace, so the page asks
  Mini for the window (`shared.roles` with its key, CONTRACT.md § 5) and Mini takes the workspace and the app from the frame that asked.
  An older Mini does not answer, and after three seconds the line says to update Mini.
- **In a project, one press keeps the records to its people.** Where the app is open in a project that not everybody of the workspace is in, the
  window offers "Only Hiring": everybody goes to `none`, each person of the project keeps the level they had (viewers look), and what was said of
  others is taken back, all with one Undo. It is a list and no link to the project: whoever joins the project later is named in the window ("Dee is
  in Hiring and cannot see it") with **Let them see it**, and whoever leaves it is taken out by hand. Whoever runs the workspace sees the records all
  the same. The question before sharing points there. The rooms stay the workspace's (`forProject` in `ui/shell/src/state/appRoles.ts`).
- **Handing a record over**: in Mini's window, a person at `none` can't be chosen and it says why; one at `view` can, and it says that they can't finish it.
  Mini reads the levels itself (`readReach` in `ui/shell/src/state/appRolesStore.ts`), so an app published earlier has it too.
- **The line above the app** says what this person can do where that is less than changing everything, and whether everybody sees the records.
- **The app's own controls**: `mini.can("add" | "edit" | "remove" | "manage", table?, recordOrId?)` for code, and two marks for the page:
  `data-mini-needs="add leads"` on New and its form, `data-mini-needs="edit leads" data-mini-record="<id>"` on what changes one record.
  Mini hides what this person may not do and shows it again when the level changes (`apps/builder/src/core/app/needs.ts`). With records of
  one's own everything is there. The ready-made apps do this; Builder's instructions tell the model to.
- **Mini's window for a record and the one for several** (`openRecord.ts`, `bulkPanel.ts`) leave out Edit, or say which ones are not theirs.
- A change an app tries all the same is refused by the Portal, taken back in the page and said, with the words to copy.

## When somebody leaves

Records hold a person by name, so nothing in the app changes when that person leaves the workspace: a repair stays "taken by Cal", its
reminder waits for somebody who will not see it, and the next one of what repeats is Cal's again. Mini shows this to whoever may change the
records, on Home and in **Who can do what**, and a person chooses who gets them. Nothing moves by itself. How it works is in
[project-starters.md](project-starters.md) under "Records of the apps the team made".

For an app this asks only what makes it readable anyway: a field for who has a record is called what people call it (Owner, Assignee,
Taken by) and is listed in the action's `output`. Then its records can be handed over with nothing written for it.

## What a record was before

People see who changed what and when, and take a mistake back without taking a teammate's work with it.

- **Where**: History in the line Mini draws, on a record's page (a ready-made app, Mini's own window for a record, or an app that
  shows `mini.comments(table, id).history`), and in the comments on a record. Mini draws the list in a window of its own
  (`sdk/js/src/teamPastView.ts`), so every app has the same one.
- **One record**: each change with who, when, and every field as it was and as it became. **Put back…** says first what will be
  different. Fields that someone else changed since are not ticked and say whose change that was; the person can tick them.
- **Everything**: all changes, the newest first, and **Removed** with what is still gone. Four or more of the same by one person in
  one go are one line, "Priya removed 40 customers", with **Put them all back…**. What somebody changed since stays as it is.
- **Putting back is a change like any other.** It carries the record as the person saw it (`base`), so the Portal keeps what changed
  in other fields meanwhile and refuses where the same field changed (`conflict`). A removed record comes back only while it is
  gone (`ifSeq: 0`), so two people who do it at once bring it back one time. It is told as "put back" in the list.
- **The Portal keeps it** (`crates/mini-portal/src/service/collab_past.rs`), written in the same transaction as the change, so it covers
  every device, the Agent and other apps. What one person does to one record within three minutes is one change, ten minutes at most.
- **Who sees it**: whoever sees the records sees what happened to them. Someone who only looks is not told what was removed. Putting
  back needs the level that the change itself needs. **Delete this history…** and **Delete for good…** are for `manage`, and are in the audit log.
  With a removed record that goes for good, the comments on it go too.
- **A field that an update gave another name** ([builder-updates.md](builder-updates.md), "When a field changes") is told under the name it
  has now, and goes back with what the record keeps beside it (`also`), so the earlier version shows it too.
- **Files** are told by name and go back with their record. A file that no record names is kept for a week, and the window says so when it may be gone.
- `made: {past: true}` says that the Portal keeps it. An older Portal does not say so, and then Mini offers no History.

## The Agent, other apps and scheduled work

These run in `worker.js` with no page, and a worker has no way to the Portal. While shared records are what this person uses
(`team/v1/in-use` in the app's storage):

- A look-up answers from the copy on this device and says so: it is as fresh as the last time the app was open.
- The ordinary actions to add, change and remove are refused, and say what to use. The private records are never used instead.
- Shared records have two actions of their own per table: `<app>.<table>.change-shared.v1` (`external`) and
  `<app>.<table>.remove-shared.v1` (`destructive`). Other people see the result, so they are not the `local` kind that an
  agent in Full mode may do without asking: Mini asks the person every time, in every mode, unless the person made a rule.
- `<app>.<table>.change-many-shared.v1` (`external`) does up to 50 with one question, each checked on its own (`builder-agent-records.md`).
- The app's page answers them, or a copy of it that Mini opens out of sight, with the person's own access to the workspace. So
  an agent working for a viewer or a guest can only look, and what it adds carries that person's name.
- They settle only once the Portal has the change. When it is known to be out of reach, nothing is sent, then or later. When it
  stops answering half way, the app looks whether the change arrived, and says so when it cannot tell.
- Scheduled work reads the shared copy. If it would change records, nothing is saved and the run says why. Every person's Mini
  runs the same job, so each would add its own copy. **Run now** in the open app works: that is one person's change.
  Mini does not count such a run as failed, so the app's other jobs are not paused with it.

## What is enforced, and where

- **The Portal** checks on every call that the person is in the workspace, that guests and viewers only read, who may
  delete a whole table, and the person's level in the app ("Who can do what" above). It knows the app from the app's token.
- **Mini's script in the page** keeps to the switch: off until someone shares, and off again when they stop. The Portal does
  not know about the switch. A member who writes their own program against the Portal can read what is left there after sharing
  stopped, until an admin deletes it. The line says it is kept.
- **The app's code** is given neither the token nor a way to the rooms, and the line only answers a press a person made. That stops
  a slip or a simple trick. It is no wall: the app and Mini's script are in one page, and code that sets out to get round it can,
  as any installed app can use team rooms by itself. Only add an app from someone you trust.
- Someone taken out of the workspace gets nothing more from the Portal. Mini moves them to Personal within about a minute, where
  the app shows nothing of that workspace. What was already on their computer is not erased from the disk.

## Limits

- History starts when the Portal that keeps it is in use. It goes back 90 days, 50 changes for a record, and 10,000 changes or 8 MB for a
  table; the oldest go first. It needs a connection to the Portal. Private records have none.
- History of an app published before this shows in the line and in Mini's own window for a record; the app's own page has the button once it is published again.
- The list of new changes is kept per device. A record that was never on this device, or was removed before the person last read
  the list, cannot be put back from here.
- A room holds 2,000 entries, 64 KB each, 4 MB together. That is per table. An app alone on one Mini can keep 20,000 records.
  Sharing with more than 2,000 in one table is refused before anything is sent.
- What changed is told only of what a person did by hand: within a few seconds of a press or a key, and once the Portal has it. What the
  app does by itself, what its actions do for the Agent and what is changed offline is not. An app published before this tells nothing
  until it is published again.
- With a connection, two people who change the same field in the same second are told at once, as before: the first one stands. Records are asked about only when
  the change waited. An app published before this joins nothing by itself and drops the later change with a message, until it is published again.
- An app published before this does not say its version, so nobody is told that someone has that one. Guests and viewers write nothing, so theirs is not known either.
- An app published before this names no record to Mini, and one opened from a hand-over just opens. It is up to date once it is published again.
- The comments offer **Take back** only to whoever wrote one. An admin can delete the shared records with all of them.
- A level is for the whole app, not for one table or record: whoever can see the app's records sees all of them, and what is said about them. There is no "only my manager sees this one": do not share salaries this way.

## Other ways, and what a switch would take

| Way | For | Against | To switch later |
| --- | --- | --- | --- |
| **Team rooms, off until shared** (this) | Works now, offline too; nothing new to run; exposes the least | 2,000 records a table; the switch is kept by the page | |
| Always shared, like Team board | No question to answer | Private records become visible to the workspace by opening an app | Easy, one line, but it widens who sees records, so it is the owner's decision |
| Rooms of a project | The audience follows the project by itself | The levels above already keep records to chosen people, with a list that is kept by hand | Moderate: records are copied to new rooms |
| Tables of their own on the Portal | Many more records, rules per record, the switch enforced there | New server work, migrations, offline from scratch | Large. The app's code stays the same, since only the store behind `mini.table` changes |
