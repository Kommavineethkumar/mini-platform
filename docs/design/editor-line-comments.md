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

## Data

One shared space, `comments`, for the workspace or project (`mini.collab`).

| Entry | Holds |
|---|---|
| `t.<id>` | path in the project, lines, quote, lines around, words, author, time; `suggest`, the other lines, when there are any (empty to delete them) |
| `r.<thread>.<id>` | one reply |
| `s.<thread>` | resolved or not, by whom, when |
| `a.<thread>.<id>` | one person has the suggestion in their copy: who, when, and a hash of which one |

One entry for each reply and one for the state means two people never write over each other. A comment with no words of its own says "Suggested a change", so an Editor that knows no suggestions still shows words. Everything read is checked again (`model.ts`): shape, sizes, a clean path inside the project. An entry whose last writer, as the portal recorded it, is not the author it names is not shown. Words are only drawn as text, without the characters that hide or turn text around.

What a person has read is kept on their own device (`mini.editor.comments.seen.v1:`), as thread ids and times.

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
- Mentions, notifications outside the Editor, and comments in Preview, Table or Diff.
- Comments inside a second file kept beside.
- Finding a line that was edited while the file was closed (it is listed, not guessed).
