# Shared files

Files, Labs switch `labsShelf` ("Labs: Shared files"), off by default. Code: `apps/files/src/shelf/`.

## What a person can do

- In a team workspace or project: a file's More menu has **Share with \<workspace\>…**. The dialog shows the name, the size, an optional
  one-line why, and who will see it. **Share file** puts a copy there. The file on disk stays, and later edits are not shared.
- The folder's More menu has **Shared files** (with "2 new" or the count). A search in Files says when shared files match too.
- One shared file shows its preview, who shared it and why, and **Discuss** (see "Gathering around a file"). **Save a copy** puts it in the open folder under a free
  name, with Undo. The sharer gets **Update shared copy** once their own file differs. The sharer, and an owner or admin (a manager in
  a project), get **Stop sharing…**, which asks first.
- **Ask for a file…** and **Share with \<workspace\>…** for several picked files: see the two sections below.
- Marks: "New" and "Updated" for what somebody else shared or changed since the person last opened it (see "New since you looked"), and
  "Updated since you saved a copy".
- View params: `{ shelf: true }` opens the list; `{ share: "<path in the workspace>" }` opens the dialog for that file and waits for
  the person's press. Neither ever shares by itself.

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
  An update makes it new again. It counts as looked at once its preview shows while the page is visible.
- A request is new until it was on screen once; its mark stays until Shared files closes.
- The folder's More button has a dot while there is any, with "2 new shared files" in its tooltip; the menu row counts them. Its name
  stays "More". The marks are words with a dot, and what arrives while the list is open is read out.
- Kept in this app's own storage on the device, per workspace, and never sent. It reads the two lists that are open anyway.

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

## Data

| Room | Entries |
| --- | --- |
| `shelf` | one per share: `id, name, size, why?, by {id, name}, at, updatedAt, version, sha256, pieces, copy` |
| `shelf-copy-<copy>` | one version's bytes: `p0000…`, each `{ d: <up to 30,000 base64 characters> }` |
| `shelf-talk-<id>` | one per comment: `id, text, by, at` |
| `shelf-asks` | one per request: `kind: "ask", id, what, by, at, due?, to?`; one per answer: `kind: "answer", id, ask, by, at` |

Each version has a room of its own. A 2 MB file is 2.8 MB as base64 and a room holds 4 MB, so an old and a new version do not fit in one.

Requests have their own room because an older Files checks every entry of `shelf`, and a new field there would hide the file from it. An
answer has the id of the file it names, and counts only when the same person wrote it and shared that file.

- **Share:** bytes first, each piece confirmed by the portal, then the entry in `shelf`.
- **Update:** the new version's bytes, then the entry at its exact revision (`writeNow`), then the old bytes go.
- **Stop:** the entry goes first, then the bytes and the comments, and its answer to a request.
- **Answer:** the file is shared first, then the answer is written. An answer whose request or file is gone is cleared by its writer's
  Files after ten minutes, and by anyone's after a week.
- **Half-finished work:** the room's name is noted on the device before the first byte is sent, and cleared when Files next opens the
  list online. What could not be sent is dropped, so nothing goes out later on its own. If the answer to the last step is lost, both
  versions stay until the list shows which one is in use.
- **Opening:** size, piece count and SHA-256 must match, or the copy is not shown and cannot be saved.

The device keeps, in the app's own storage per workspace: which version of a share was looked at, which requests were on screen,
which version was saved, which local file is behind each of the person's own shares, and which rooms still need clearing.

## Limits

2 MB a file; 200 characters of why; 2,000 characters a comment and 1,000 comments a file; up to 2,000 files on the list.

## Privacy and trust

- What Mini is told about an open file is its share's id and name, which the workspace already sees.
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

- The hash shows damage and mismatched pieces. It does not prove who wrote the bytes: anyone who can edit the workspace could write a new
  entry with a matching hash under their own name.
- A display name is what the sharer's device said; the account id is what is checked.
- If the sharer's device never opens Files again after a half-finished share, those bytes stay in the workspace, unlisted.
- Another device of the same person does not know which local file is behind a share, so it offers no update.
- Saving uses the host's `create` directly instead of `files.create.v1`: an action's input stops at 2 MB and base64 is a third larger.
  Both refuse to replace a file.
- A request reaches people only when they open Files. A request taken back while someone was sharing for it leaves a shared file whose Why
  still names the request.
- No folders, no versions to go back to, no notice outside Files when something is shared.
