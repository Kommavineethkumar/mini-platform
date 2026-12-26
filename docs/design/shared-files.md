# Shared files

Files, Labs switch `labsShelf` ("Labs: Shared files"), off by default. Code: `apps/files/src/shelf/`.

## What a person can do

- In a team workspace or project: a file's More menu has **Share with \<workspace\>…**. The dialog shows the name, the size, an optional
  one-line why, and who will see it. **Share file** puts a copy there. The file on disk stays, and later edits are not shared.
- The folder's More menu has **Shared files** (with "2 new" or the count). A search in Files says when shared files match too.
- One shared file shows its preview, who shared it and why, and **Discuss** (see "Gathering around a file"). **Save a copy** puts it in the open folder under a free
  name, with Undo. The sharer gets **Update shared copy…** once their own file differs. The sharer, and an owner or admin (a manager in
  a project), get **Stop sharing…** in the file's ⋯, which asks first.
- **Ask for a file…** and **Share with \<workspace\>…** for several picked files: see the two sections below.
- Marks: "New" and "Updated" for what somebody else shared or changed since the person last opened it (see "New since you looked"), and
  "Updated since you saved a copy".
- View params: `{ shelf: true }` opens the list; `{ share: "<path in the workspace>" }` opens the dialog for that file and waits for
  the person's press. Neither ever shares by itself.
- **Send to… > Share with your team** in other apps puts words here, Mini's **Search files** finds shared files too, and an agent can read
  them: see "Words from other apps".

Personal workspaces have no teammates, so none of it is there. People who can only look see the list, previews and comments, and can
save a copy.

## Gathering around a file

An open shared file is one of the team's shared items ([collaboration framework](collaboration-framework.md), "Shared items"), so Mini
shows who else has it open, its discussion with @mentions and "Hand to a teammate".

- **What is named.** `mini.shared.show({ key, title })` with the id of the share and the name teammates already see, while that file is on
  screen in Shared files. `null` when it closes, is no longer shared, or the workspace changes, then at once. A file on the person's own
  disk is never named, also not while it is open behind the sheet.
- **Coming in.** `mini.shared.onOpen` opens Shared files at that file, also when Files was closed. A key is a teammate's word: only one
  shaped like a share's id is looked up, and only in this workspace's list. A file that is gone gets one line. A half done share keeps its
  place, and the file opens after it. A key that comes just before the switch into its workspace is looked up again there (5 s).
- **One place to talk.** Our comments were about the whole file, and so is Mini's discussion, which also has mentions, unread marks and
  the hand-over. So where Mini has it (`info.available`) there is **Discuss** with its count and no comment box; what was written here
  before stays under "Earlier comments", and each person can still delete their own. Nothing is copied over: nobody writes in someone
  else's name. Without a discussion, comments work here as before. The box waits 0.6 s for Mini's answer, so it does not come and go.
- **Stop sharing** removes the copy and the earlier comments. The discussion is kept by Mini, and the question says so.

## New since you looked

- A file is new until this person opens it, saves a copy, or presses **Mark all as seen** (from four on). Seeing the list is not enough.
  An update makes it new again. It counts as looked at once its preview shows while Files is in front.
- A request is new until it was on screen once; its mark stays until Shared files closes.
- The folder's More button has a dot while there is any, with "2 new shared files" in its tooltip; the menu row counts them. Its name
  stays "More". The marks are words with a dot, and what arrives while the list is open is read out.
- What is new to a person is kept in this app's own storage on the device, per workspace, and never sent. (That they opened a file is
  told: "Who has opened it".) It reads the two lists that are open anyway.

## Ask for a file

**Ask for a file…** stands above the list in Shared files. It takes one line (120 characters), a day if there is one, and a person if any
are known: those who have shared or asked here, never a guessed list. The dialog says that everyone sees it and that no message is sent.

- Requests show under **Needed**, above the files: asked of you first, then by day, then the newest. Three show, then "Show all 6". The
  day is said in words: "Today", "By Fri, Jan 2", "Overdue since Dec 20". The folder's More menu counts what others need: "2 needed".
- **Share a file for this…** opens a list of the person's own files. Picking one opens the usual dialog with the Why line filled in, and
  nothing is shared before **Share file**. Files that can't be shared are there with the reason.
- A request with a file is done. The person who asked sees "Ben shared budget.xlsx for you" until they press **Done**; other people see
  the answer for a day. Two people may answer, and both files show. If the file is no longer shared, the request is needed again.
- **Take back** removes one's own request, with Undo. An owner, admin or manager can remove anyone's, after a question and without Undo,
  since nobody writes in someone else's name.

A viewer sees all of it and has nothing to press. Without a folder on this device a person can ask, but not answer.

## Several files at once

With "Pick several files" on, the bar under the list has **Share with \<workspace\>…**. The dialog lists each file with its size and, apart
from them, the ones left out with the reason. One Why goes with all. Files go one after the other, each as a share of its own, 50 at most.
What arrived stays: after a failure or Cancel the dialog says which did not go and offers to share only those.

## What changed

A person who saved a copy wants to know what is different now, and to have the new version without keeping two files. The person who
shares wants to say in one line what they did.

**On screen**

- *Before an update.* The sharer changed their own file: **Update shared copy…** opens a dialog with what differs between the copy
  teammates see and the file as it is now, a line **What changed (optional)** (120 characters), and who will see it. Nothing goes out
  before **Update shared copy** there. What was on screen is what goes, also when the file is saved again meanwhile.
- *After.* Under the file's name: "Version 3: New dates on page 2", for everybody, also in the list. **See what changed** puts the
  comparison where the preview was; **Show the file** goes back.
- *Compared with what.* The person's own saved copy when it is from an earlier version, otherwise the version before. With both, one
  link changes over. Text is compared line by line (the drawing of Compare two files), pictures stand side by side, anything else says
  size and date before and after.
- **Update my copy**, for a saved copy from an earlier version. As it was saved: replaced in place, with **Undo**. Changed by the person,
  or open here with edits that are not saved: nothing is replaced; they are told, and choose **Keep both** (the new version beside it,
  under a free name) or **See what changed**. Moved outside Files or gone: they are told where it was, and **Save a copy** is there.
- **Look at version 2** shows the version before, with **Save this version** and, for the sharer, **Bring it back…**. That goes through
  the same dialog and is a new version: nothing is rewound. Saving an old version does not count as "my copy".
- *Offline* what was opened stays readable; the rest says it needs a connection. *Someone who may only look* has all of it except
  updating and bringing back: their copy is on their own disk. *Nothing before* (version 1, or an older Files made the update): none of
  these buttons are there.

**Data.** An older Files refuses an entry of `shelf` with a field it does not know, so none of this is in that list. The room
`shelf-versions` has one entry per updated share, `id, by, at, versions`: at most three of `{ version, copy, sha256, size, pieces, at,
note? }`, the one in use and the one before (a third only while an update is on its way). It is opened with Shared files, not before.

- An entry counts only when the sharer of that file wrote it. The version in use is the one the list names; a line belongs to it only when
  its `copy` is the same. Unknown fields are left out instead of refused, so a later Files can add some.
- **Update:** the new bytes, then the entry with the new, the current and the earlier version, then the list at its exact revision, then
  the entry without the oldest, then the oldest bytes go. Until the list has changed, nothing teammates see has; if it is refused, the
  entry goes back to what it was and the new bytes go. If the answer is lost, all three stay until Shared files next opens.
- **Clearing.** Two versions of a file stay, so at most 4 MB of a 2 MB file, each in a room of its own (each fits: 2.8 MB of 4).
  Leftovers go when their sharer next opens Shared files, after ten minutes; those of a file no longer shared by anyone's after a week. A
  copy that any entry of the list names is never cleared.
- **An older Files** sees and updates the same list. It removes the version it replaces, so after its update there is no line and no
  version before from that moment; an earlier one that is still there can be opened.
- **On the device:** `kept`, by share: where the person's copy is, which version, and its hash. A rename or move in Files follows it.

## Words from other apps

Every "Send to…" in Mini (a note, a page, an answer, terminal output, a task) can end on the team's shared files.

**On screen**

- **Share with your team** in Mini's "Send to…" list opens the share dialog with the words as a Markdown file: a name made from the
  title that the person can change, the size, where it came from, the first lines with **Show all**, the Why line, and who will see it.
  Nothing leaves this device before **Share file**. The words are shown as text, never drawn as a page.
- After **Share file** the shared file is open, with "You sent this from Notes". Teammates are not told where it came from.
- *It can't be shared* (switch off, a personal workspace, someone who may only look, too big): one line says why and what to do, and that
  nothing was shared. *It didn't go* (offline, full): the dialog stays with the words. In all of these **Save as a file** puts the words in
  the open folder under a free name, so nobody has to go back for them.
- A half done share keeps its place; the words open after it. A switch of workspace closes the dialog, so words meant for one team are
  never one press away from another. A layout that is restored does not offer words again that were shared, saved or cancelled.
- **Mini's search.** "Search files" also shows shared files by name, under the person's own, "Shared by Ben". Opening one opens it in
  Shared files.

**Decisions**

- *Offered always, for now.* Mini offers every app that takes words; an app can't say "only in a team, with the switch on". Only the
  shell's own list (`NEEDS` in `ui/shell/src/state/intents.ts`) can hide one. Until then the dialog answers in words with a way on.
- *The way back* needs `shell.views` ("Open other apps"), which Files does not have. That is a new permission for everybody who has
  Files, so it is not added here. `CAN_OPEN_APPS` in `sent.ts` turns the button on once the manifest has it; a test holds them together.
- *The search reads the copy on this device* of the list (Mini keeps one of every shared room), never the network: a worker can't open a
  room. The view notes beside it who this person is and what the place is called (`shelf:place:<scope>`). A list nobody opened here for 30
  days, or that was closed to this person, says nothing.
- *An agent reads through the view*, not the worker: looking at a file leaves no copy of it here, so there is none to read. Mini starts a
  hidden Files when none is open.

**For agents.** `files.shared.list.v1` (what is shared: name, who, when, kind, size, why, what changed, and what is asked for) and
`files.shared.read.v1` (the text of one, by id or exact name, in parts of 40,000 characters). Both change nothing and mark nothing as seen.
Teammates' words come back marked as content (`untrusted`). With the switch off or without a team they say so and open nothing.

**What changed.** `mini.shared.did` after the person shared a file that is now open, updated it, brought a version back, or answered a
request: "updated the file", never a name or a word of it. Not for a teammate's change, an agent, or when nothing differed.

## Groups

Forty shared files are one long row. A group ("Press kit") gathers some of them under a heading.

**On screen**

- *Putting a file there.* An open file's ⋯ has **Move to a group…**: pick one, or **New group…** and type a name, or **No group**. The
  same choice, **Group (optional)**, stands in the share dialogs, also for several files, and stays while the dialog is open. When the
  picked group goes meanwhile, a line under the field says so. The ⋯ also holds **Stop sharing…**, so the buttons beside it are what people do with the file.
- *The list.* Files with no group first, then the groups by name, each a heading with its count that folds. A folded one says when
  something new is in it. Folding is this device's own. A file that is opened from a link, or that the person just moved, unfolds its group.
- *The heading's ⋯* has **Rename group…** and **Take the group apart**, which leaves the files shared and has Undo.
- *The groups can't be opened:* the files are there without them, and one line above the list says so and has **Try again**.
- *The filter* finds by group name too, and shows what it finds unfolded.
- *Nothing in a group:* the list is as it was. *Offline:* the groups are there, changing them waits. *Who may only look* sees them and
  can fold them. *An older Files* shows the same files in one list.

**Data.** An older Files refuses an entry of `shelf` with a field it does not know, so groups have a room of their own, `shelf-groups`:
one entry per group, `{ v: 1, kind: "group", id, name }`, and one per file in one, `{ v: 1, kind: "in", id: <share>, group }`. It is
opened with Shared files or a share dialog, never before.

- **A name stands in one place,** so a rename is one write whatever is in the group. Two people who rename at once end with the later name,
  two who move the same file with the later group, and a file that is moved into a group while somebody takes it apart stays where it was and
  the person is told; when that word comes later still, it is in none. Every write is made at the exact revision and tried again on top of
  the newer one, so everybody sees the same. When the answer to one is lost, Files says it can't tell, not that nothing changed.
- **Two groups with one name are shown as one** (upper and lower case do not count): two people may start "Press kit" at the same moment.
  Renaming or taking it apart does it to both, and when only part of it could be taken apart, Files says that and has Undo for it. So does renaming a group to the name of another: they become one, and the dialog says so.
- **A group exists only while a file is in it.** An empty one is not shown and not offered. Who opens Shared files clears what is left of
  one after ten minutes, and the entries of files that are no longer shared.
- Anyone who can share can group: it is the team's list, and no file is lost by it. Teammates are not told who did it.
- *Room:* 2,000 entries are 2,000 files and groups together. When it is full, the file is shared all the same and the person is told
  that it is in no group.

## Who has opened it

The person who shared a file wants to know whether anyone has looked.

**On screen**

- Under an open file: **Opened by Ben and Priya**, for everybody who can see it. A press shows when: "Ben, 10:42". From four people on it
  says "Opened by Ben, Priya and 3 others".
- **Nobody has opened it yet** is only for the person who shared it.
- *After an update* it starts again: "Nobody has opened this version yet. Opened before the last update by Priya"
- *Told before.* On top of Shared files: "Teammates see which shared files you open. A file counts as opened after 2 seconds, or when you save
  a copy." It stays until **Got it** is pressed, once in each team on this device, and nothing is noted before it was on screen.
- *Not shown* are people who may only look (the Portal takes no write from them), an older Mini, and what was opened before this was
  there. The list says so behind the press, because "nobody" would be too strong a word without it.

**What counts.** The preview of the version in use was in front for 2 seconds with Files in front, or a copy of it was saved. Not a file in
the list, not an earlier version, not an agent that reads, and never the person who shared it. The first time for each version is kept,
not how often or how long. Offline nothing is noted, also not later.

**Data.** The room `shelf-opened-<id>`, one per shared file and one entry per person: `{ v: 1, by: { id, name }, version, at }` under their
own account id. An entry counts only when that account wrote it, and only for a version there has been.

- *Why a room for each file.* 200 files × 20 people are 4,000 entries and one room holds 2,000. With its own room a file has as many
  entries as people opened it (about 150 bytes each), nobody writes over anybody else's, and only the open file's is read. The cost: the
  list itself does not say who opened what.
- *An update* writes nothing here: an entry from an earlier version is what "before the last update" is made of.
- *Cleared with the file.* **Stop sharing** clears it. If an older Files did that, every Mini that wrote there noted the room and clears it
  the next time it opens the list, after ten minutes.

## Data

| Room | Entries |
| --- | --- |
| `shelf` | one per share: `id, name, size, why?, by {id, name}, at, updatedAt, version, sha256, pieces, copy` |
| `shelf-copy-<copy>` | one version's bytes: `p0000…`, each `{ d: <up to 30,000 base64 characters> }` |
| `shelf-talk-<id>` | one per comment: `id, text, by, at` |
| `shelf-versions` | one per updated share, see "What changed" |
| `shelf-groups` | one per group and one per file in a group, see "Groups" |
| `shelf-opened-<id>` | one per person who opened the file, see "Who has opened it" |
| `shelf-asks` | one per request: `kind: "ask", id, what, by, at, due?, to?`; one per answer: `kind: "answer", id, ask, by, at` |

Each version has a room of its own. A 2 MB file is 2.8 MB as base64 and a room holds 4 MB, so an old and a new version do not fit in one.

Requests have their own room because an older Files checks every entry of `shelf`, and a new field there would hide the file from it. An
answer has the id of the file it names, and counts only when the same person wrote it and shared that file.

- **Share:** bytes first, each piece confirmed by the portal, then the entry in `shelf`.
- **Update:** the new version's bytes, then the entry at its exact revision (`writeNow`), see "What changed". The version before stays.
- **Stop:** the entry goes first, then the bytes, the comments and who opened it, its place in a group and its answer to a request.
- **Answer:** the file is shared first, then the answer is written. An answer whose request or file is gone is cleared by its writer's
  Files after ten minutes, and by anyone's after a week.
- **Half-finished work:** the room's name is noted on the device before the first byte is sent, and cleared when Files next opens the
  list online. What could not be sent is dropped, so nothing goes out later on its own. If the answer to the last step is lost, both
  versions stay until the list shows which one is in use.
- **Opening:** size, piece count and SHA-256 must match, or the copy is not shown and cannot be saved.

The device keeps, in the app's own storage per workspace: which version of a share was looked at, which requests were on screen,
which version was saved and where, which local file is behind each of the person's own shares, and which rooms still need clearing. Also who the person is in the team and what
it is called, for Mini's search (`shelf:place:<scope>`), and which sent words were dealt with (`shelf:sent`, the last 30, a digest and never
the words). Words that were sent have no local file, so the device notes none for them.

## Limits

2 MB a file; 60 characters of a group's name; 200 characters of why; 2,000 characters a comment and 1,000 comments a file; up to 2,000 files on the list.

## Privacy and trust

- What Mini is told about an open file is its share's id and name, which the workspace already sees.
- That a person opened a file is told to those who can see the file, after the line that says so was on screen. See "Who has opened it".
- Which app words came from, and the way back to them, is shown to the person who sent them and never written to a room.
- Nothing about a file goes into a room before **Share file** is pressed. The folder is never sent, and the path behind a share stays in
  this device's storage.
- Refused, also when another app asks: paths `policy.ts` blocks, anything hidden or inside a hidden folder, Trash, links to other files,
  and names that usually hold keys (`id_rsa`, `*.p12`, `credentials.json`, …). This goes by name and cannot recognise a secret in an
  ordinary file.
- Everything out of a room is checked first: a plain file name with no path or text-turning characters, the limits above, no unknown
  fields. A row whose `by` is not the account that wrote it is left out.
- Text is drawn as text. Pictures are drawn through `<img>`. In a shared Markdown page, links to files and pictures lead nowhere, since
  they would point into the reader's own folder.
- Mini's local cache of a shared file's bytes is removed after it is opened, so looking leaves no copy behind. The list and the comments
  stay cached, as in every shared room.

## Known gaps

- "Share with your team" is offered in every "Send to…" list, also where it can only say why it can't share, until the shell's `NEEDS` knows
  about it. The way back to the sending app waits for the `shell.views` permission. See "Words from other apps".
- Words shared this way have no file behind them, so they are not updated in place: to change them, share again or save a copy first.
- Mini's search knows a shared file once this computer has seen the list with it, so one shared while Files was closed shows after Files
  was open again.
- The hash shows damage and mismatched pieces. It does not prove who wrote the bytes: anyone who can edit the workspace could write a new
  entry with a matching hash under their own name.
- A display name is what the sharer's device said; the account id is what is checked.
- If the sharer's device never opens Files again after a half-finished share, those bytes stay in the workspace, unlisted.
- Another device of the same person does not know which local file is behind a share, so it offers no update.
- Saving uses the host's `create` directly instead of `files.create.v1`: an action's input stops at 2 MB and base64 is a third larger.
  Both refuse to replace a file.
- A request reaches people only when they open Files. A request taken back while someone was sharing for it leaves a shared file whose Why
  still names the request.
- Groups don't nest, and a file is in one at most. An agent and Mini's search do not know them, and neither does "shared files match too"
  under a search in Files: the filter in Shared files does.
- No more than one version to go back to, no notice outside Files when something is shared.
- Replacing a saved copy writes over it: Mini has no "replace only if unchanged" for files. It is read and checked just before. Undo
  lasts while the file is open in Shared files.
- A copy saved before this was built, or on another device, is not known here: it is compared with the version before, and there is no
  **Update my copy**.
- Tables are compared line by line, as text.
