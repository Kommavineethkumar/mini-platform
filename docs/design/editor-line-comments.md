# Editor: comments on a line

Labs, off by default (`labsComments`, "Labs: Comments on a line"). Code: `apps/editor/src/comments/`. It shows only in a team workspace or project. In a personal workspace nothing of it is drawn.

## What a person can do

- **Comment on this line**: in More, on the bar that comes up for selected lines, or Shift+Alt+N. A small composer opens in the Comments panel. It shows the lines that will be sent and says who will see them. Ctrl+Enter (⌘Enter) posts. Escape puts it away and keeps the words until the Editor closes.
- **Suggest a change**: under the words while writing, or editing, a comment. The commented lines go into a small code box to change, or to empty, which means "delete them". Words are optional then. See below.
- **Marks**: a line with open comments has a small speech bubble in the margin, filled while something in it is new. Press it, or F7 (Shift+F7 for the one before), to read, reply, Resolve or Reopen.
- **Comments panel**: from More or the count in the status bar. It has the open and resolved comments of this file, those whose lines are not in this copy, and the other files that have comments, those with something new first and with how many are new.
- **Next new comment**: beside "In other files", or Shift+Alt+F7 anywhere in the Editor. It goes through what is new in this file from the caret on, then opens the next file that has something new. F7 stays in the file and goes through all of its open comments.
- **The file as one of the team's shared items**: see below.
- **Who has the file open**: their marks stand by the file's name while the file has comments. Choosing a person goes to the line they are on.

## The file as a shared item

`sharedFile.ts`; "Shared items" in [collaboration-framework.md](collaboration-framework.md). While the file in front has comments, resolved ones too, the Editor names it with `mini.shared.show`, so Mini shows who else has it open, its discussion, "Hand to a teammate" and the team shelf for it.

- The key is the path the comments carry, from the workspace folder, with é always spelled one way. The title is the file's name. A file without comments, a draft, a file that holds keys, one outside the folder and a path of more than 120 characters are never named. Closing the file, leaving the workspace and turning the switch off take the name back.
- **A teammate's link** opens the file in the person's own copy, at the line they were on, with the Comments panel beside it. Nothing is counted as read by that. It opens in a tab, so unsaved words in other files stay as they are and nothing has to be asked.
- When the file is not here, the panel says "cart.js is not in your copy of this folder" and shows its comments, as "In other files" does.
- A key passes the same rules as a path in a comment (`mayHaveComments`), or nothing is opened.
- With the switch off, a link opens the file like any other and no comments are loaded.

## Finding the line again

Teammates have their own copies, so a line number means little. A comment keeps the line, its words (400 characters at most) and up to three lines with words above and below (80 characters each). `anchor.ts` finds it by one rule: **a comment on the wrong line is worse than one on no line**.

1. The words must be there exactly. Line ends do not count, and a second pass lets the indent differ.
2. If they stood once in the file when the comment was written and stand once here, that is the line, wherever it moved.
3. Otherwise the lines around decide: at least a third of what was remembered must still be near, with one line that says something (three letters or figures). The best match wins, then the nearest.
4. Otherwise it goes under "Not in your copy of this file", with the quoted line.

While a file is open its marks move with the text (CodeMirror maps them). A line that is edited keeps its comment and the panel says it changed. A line that is deleted loses its mark and is looked for by its words. After the file is closed and opened again, only the words count.

## A suggested change

`suggest.ts` holds the rules, `desk.ts` the edit (`apply`, `undoApply`).

- The thread shows the lines before and after, marked with − and + as well as by colour. Long lines break, so nothing of them is out of sight. **Copy** takes the new lines.
- **Apply** replaces the lines in the reader's own open copy, as one step to undo, and does not save. The toast has Undo change; typing after it does no harm, only those lines go back. Then the focus is on Resolve. Nothing is resolved by itself.
- Apply is there only when the comment's lines stand in this copy word for word, checked again as it is pressed. Otherwise one line says why: the lines are not here, say something else, or have the change already; the indent cannot be followed; it has letters that do not show; the file is only read. Viewers and guests see the change and Copy.
- **Another indent** is followed when one rule turns the quoted lines into the ones here (all of them deeper or shallower by the same, or each indent of the quote standing for one here, as with tabs for spaces). A new line whose indent that rule says nothing about stops it. So does a suggestion that changes only the indent. What is shown is always what would be written.
- **Never twice**: after applying, the mark covers the new lines. In a file closed and opened again, a line put before or after the quoted one is recognised, unless the comment already remembered it there. A copy that has the new lines and not the old ones finds the comment by them, if the lines around agree.
- Line ends are the file's own: the text here knows only line breaks, and Save writes them as the file has them.
- **Applied by** is information, not a lock: everyone has their own copy and may apply it too. Undoing it, with the toast or in the text, takes the name off again while the Editor stays open. When its writer changes the suggestion, those who applied it show as "before it was changed".
- Limits: only when all the commented lines were kept (400 characters), at most 200 lines and 8 KB. The whole entry is measured before it is sent (31 KB of the 32 KB allowed).

## Mentions, tasks, agents and what changed

All of it is part of the same switch. Nothing here adds a permission to the Editor.

### Mention a teammate

Typing @ in a comment, a reply or an edit lists the people of this workspace or project (`mentions.ts`, `Mentioning.tsx`). Arrow keys and Enter or Tab choose, Escape closes the list, and a press works too. The names come from the Portal's own list, which the Board app reads for other apps (`teamboard.project.people.v1`), together with the people who are in the comments already. Without the Board, or offline, only those are offered.

The words keep "@Ben Ito", and the entry keeps `people`: the id and name of each person, eight at most. The id decides who is meant, so two people of one name are not mixed up. An older Editor shows the same words without the chip.

**What reaches the other person.** An app can put something in somebody's inbox in two ways: a message with a mention, which needs the `collab.messages` permission the Editor does not have, and a task on the Board that is given to them. So a mention sends no notice. It marks the comment "For you" in that person's own Editor: on the comment, as a count on Comments in More, and in "In other files", where those files come first. The form says exactly that: "Ben Ito sees it when they open Comments." It stops being for them when they answer, or when the comment is resolved.

### A comment becomes a task

**Make a task** in the menu of an open comment (`task.ts`, `TaskForm.tsx`). A small form has the title, which starts as the first line of the comment, who it is for ("No one yet" at first), and "Include the lines". It says what the Board will show. The task's description names the file and the line, has the lines only when that is ticked, and ends with a link that opens the file at the comment.

Never two: the entry `k.<thread>` is taken first, only if it is free (`ifSeq`), then the task is made with `teamboard.task.create.v1`, then the entry names it. When the answer is lost, the Board is read again and a task that was not there before is the one. A place that was taken and never finished is free after two minutes. The same steps as Creative's cards (`apps/creative/src/cardTasks.ts`).

Everyone then sees "Task made" on the comment. The row is offered only to people who can write, when the Board app is installed here.

**Opening the task.** An app needs the `shell.views` permission to open another app, and the Editor does not ask for it. While that is so, the comment has "Copy link to task", for Mini's search or a message. The button reads the Editor's own manifest, so it becomes "Open" by itself if that permission is ever added.

### A link to a comment

**Copy link** in the same menu, and the end of a task's description: a shared item whose key is `comment:<thread>`. It holds no path and no words. Opening it opens the file at the comment, or shows the comment in the panel when the file is not in this copy.

### For agents

`editor.comments.list.v1` lists the open comments of one file, or of all files: file, line, words, who wrote them, whether a change is suggested, and whether it is for this person. It reads what this device has already received, so it answers only for a place whose comments were opened here in the last 30 days. It gives nothing with the switch off or in a personal workspace. It says that teammates wrote the words, and it never reads more of a file than its lines' numbers.

### What changed

`mini.shared.did`, once the change is saved and while that file is the item on show: "added a comment", "suggested a change", "resolved a comment", and in Edit together "opened it for typing together". Never a word of what was written. Something written offline is not reported later.

## Ask teammates to look at a change

`src/looks/`. Part of the same switch, only in a team workspace or project. The words are Reader's ("Who has looked", "Looks good", "Needs changes…"; [review-looks.md](review-looks.md)).

### What a person sees

- **Asking.** In Diff, or in More: **Ask teammates to look…**. From More the Editor goes to Diff first, so what is shared is on screen behind the dialog. The dialog says that teammates get the file's name and path, how many changed lines, and up to three lines around each. With more than one changed part, each can be left out, and teammates are told how many were. When the file is read again behind the dialog, a part that was left out stays out, and one that was not there before starts left out, with a line that says so. A part with a line that looks like a password or a key says so. Then "What to look at" (optional) and who should look; nobody chosen means everyone there. Nothing is sent before **Share**.
- **Getting it.** Comments has **Changes to look at** at its top, those that wait for this person first, with "For you" when they were named. The count is also on Comments in More. Nobody gets a message.
- **Looking.** A change opens over the editor's column, in the Diff view's look: the old and the new lines side by side when there is room, one column when not. Long lines break. A press on a line's number, or the arrow keys and Enter, writes a comment on that line. **Looks good** and **Needs changes…** (with a line of words) are at the bottom.
- **The one who asked** sees who said what as it arrives, can share the next version from the same file, and can close it. A next version replaces the lines. Answers to an earlier one stay, marked "for version 1", and count as not given yet. Comments on earlier lines stay with the line they quote. A next version is compared with the last commit or the last checkpoint once the edits of the one before are saved; edits that the comparison misses are named in the dialog. One person has one open change for each file, so asking again about it is the next version.
- **Words that were not sent** when a next version came, or when the change was closed, stand at the top under "Not sent" with the version they were about, to copy or put away. They are kept for the session, on this device.
- **Closing** takes the lines away for everyone, after a question. The answers and comments stay for 30 days, and with a comment the line it quotes (up to 200 characters); the question and the note say so. The person can delete all of it at once, open or closed.
- **Only looking** (viewers, guests): all of it is shown, with no way to answer or comment, and one sentence says so. **Offline**: what was last seen stays, and nothing can be sent. A link to a change that is not among it opens when the connection is back. A change sent in the moment the connection went says "Not sent yet".
- **A teammate with an older Mini** sees nothing of this: their Editor does not open this shared space. A link to a change tells them that the file is not in their copy.

Nobody's file is ever changed by any of this.

### Data

A shared space of its own, `change-looks`, so that changes never use up the room for comments, and an older Editor never meets an entry it does not know.

| Entry | Holds |
|---|---|
| `c.<id>` | the change: path, version, the changed parts (where each begins on both sides, and its lines with their signs), what to look at, who is asked, what it was compared with, how many parts were left out, by whom and when; `closed` once it is, and then no parts |
| `a.<id>.<person>` | what one person said, about which version and which lines (a hash of them) |
| `m.<id>.<one>` | one comment on a line: version, side, line, its words, who and when |

- An entry counts only when its last writer, as the portal recorded it, is the author it names; an answer also only when its id names that person. An answer whose hash is not that of the lines on show counts as one for an earlier version, so nobody can change the lines under an answer.
- A change is at most 60 KB (the limit for one entry is 64). It is measured as the parts are chosen, and refused with words that say what to do before anything is sent.
- Letters that hide or turn the text around are shown by their number ("⟨U+202E⟩"), since they matter in code that is being looked at.
- When a person shares, what was closed over 30 days ago is taken out.

As a shared item a change is `change:<id>`, so Mini shows who else has it open, its discussion and "Hand to a teammate", and a link opens it. `mini.shared.did`: "asked teammates to look", "shared a new version", "said it looks good", "said it needs changes", "commented on it", "took back an answer", "closed it".

### Not done

- An agent action for the changes that wait.
- Asking about several files at once, and a day to look by.
- Taking a teammate's lines into one's own copy (a comment on a line can suggest a change).

## Data

One shared space, `comments`, for the workspace or project (`mini.collab`).

| Entry | Holds |
|---|---|
| `t.<id>` | path in the project, lines, quote, lines around, words, author, time; `suggest`, the other lines, when there are any (empty to delete them) |
| `r.<thread>.<id>` | one reply; `people`, here and in `t`, the people mentioned |
| `s.<thread>` | resolved or not, by whom, when |
| `k.<thread>` | the task made from it: being made or made, its id on the Board, its title, by whom, when |
| `a.<thread>.<id>` | one person has the suggestion in their copy: who, when, and a hash of which one |

One entry for each reply and one for the state means two people never write over each other. A comment with no words of its own says "Suggested a change", so an Editor that knows no suggestions still shows words. Everything read is checked again (`model.ts`): shape, sizes, a clean path inside the project. An entry whose last writer, as the portal recorded it, is not the author it names is not shown. Words are only drawn as text, without the characters that hide or turn text around.

What a person has read is kept on their own device (`mini.editor.comments.seen.v1:`), as thread ids and times. Beside it (`mini.editor.comments.me.v1:`) are who they are there, what the place is called and the day its comments were last opened, for the agent action.

## Privacy

- Nothing about a file is shared before someone presses Post comment under the sentence that says what teammates will see. The sentence names the suggested lines too while there are any.
- "Has this file open" is sent only for a file that already has comments, so its path is already known. In the shared comments it is a comment's id and a line number, never the path or any words. As a shared item Mini is told the path and the file's name, which show in Here now and wherever Mini lists shared items. The panel and the switch in Labs both say so. "Show teammates what I have open" (Settings, Privacy and data) keeps it out of Here now.
- Files that hold keys (`.env`, `*.pem`, `.ssh` and the others Files keeps closed) never have comments. A quoted or suggested line that looks like a password brings a warning, and such a line is left out of the lines around.
- Drafts and files outside the workspace folder never have comments.

## Limits

- A comment or reply has 4,000 characters. The space holds 2,000 entries or 4 MB. From nine tenths on, the panel says so and offers to clear threads resolved over a month ago, after a question.
- Paths are compared from the workspace folder. Two people who chose different folders of one project as their workspace do not see each other's comments in the file itself, only under "In other files".
- The app lets people change only their own words. The portal lets any teammate who can write change any entry, so a comment another person wrote over disappears instead of showing false words, and clearing old threads removes everyone's.
- A reply sent while its thread is being deleted is left without a thread. It is not shown, and clearing removes it after a month.

## Not done

- "Share a copy" from the Editor to Shared files. Opening Files with `{ share }` needs the `shell.views` permission, which the Editor does not have, and an app can read only its own settings, so it cannot know whether Shared files is on. "Show in Files" leads to the file, and its More menu has it.
- Suggestions in replies, and applying several at once.
- Knowing, after a file was closed and opened, that a deletion was applied and then not saved: Apply is offered where the lines still stand.
- A notice in the inbox for a mention (it needs `collab.messages`), and opening a task from here (it needs `shell.views`).
- Where a task stands on the Board, shown on the comment, and making another when that task was deleted there.
- Comments in Preview, Table or Diff.
- Comments inside a second file kept beside.
- Finding a line that was edited while the file was closed (it is listed, not guessed).
