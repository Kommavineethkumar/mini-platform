# Editor: comments on a line

Labs, off by default (`labsComments`, "Labs: Comments on a line"). Code: `apps/editor/src/comments/`. It shows only in a team workspace or project. In a personal workspace nothing of it is drawn.

## What a person can do

- **Comment on this line**: in More, on the bar that comes up for selected lines, or Shift+Alt+C. A small composer opens in the Comments panel. It shows the lines that will be sent and says who will see them. Ctrl+Enter (⌘Enter) posts. Escape puts it away and keeps the words until the Editor closes.
- **Marks**: a line with open comments has a small speech bubble in the margin, filled while something in it is new. Press it, or F9 (Shift+F9 for the one before), to read, reply, Resolve or Reopen.
- **Comments panel**: from More or the count in the status bar. It has the open and resolved comments of this file, those whose lines are not in this copy, and the other files that have comments.
- **Who has the file open**: their marks stand by the file's name while the file has comments. Choosing a person goes to the line they are on.

## Finding the line again

Teammates have their own copies, so a line number means little. A comment keeps the line, its words (400 characters at most) and up to three lines with words above and below (80 characters each). `anchor.ts` finds it by one rule: **a comment on the wrong line is worse than one on no line**.

1. The words must be there exactly. Line ends do not count, and a second pass lets the indent differ.
2. If they stood once in the file when the comment was written and stand once here, that is the line, wherever it moved.
3. Otherwise the lines around decide: at least a third of what was remembered must still be near, with one line that says something (three letters or figures). The best match wins, then the nearest.
4. Otherwise it goes under "Not in your copy of this file", with the quoted line.

While a file is open its marks move with the text (CodeMirror maps them). A line that is edited keeps its comment and the panel says it changed. A line that is deleted loses its mark and is looked for by its words. After the file is closed and opened again, only the words count.

## Data

One shared space, `comments`, for the workspace or project (`mini.collab`).

| Entry | Holds |
|---|---|
| `t.<id>` | path in the project, lines, quote, lines around, words, author, time |
| `r.<thread>.<id>` | one reply |
| `s.<thread>` | resolved or not, by whom, when |

One entry for each reply and one for the state means two people never write over each other. Everything read is checked again (`model.ts`): shape, sizes, a clean path inside the project. An entry whose last writer, as the portal recorded it, is not the author it names is not shown. Words are only drawn as text, without the characters that hide or turn text around.

What a person has read is kept on their own device (`mini.editor.comments.seen.v1:`), as thread ids and times.

## Privacy

- Nothing about a file is shared before someone presses Post comment under the sentence that says what teammates will see.
- "Has this file open" is sent only for a file that already has comments, so its path is already known. It is a comment's id and a line number, never the path or any words. The panel and the switch in Labs both say so.
- Files that hold keys (`.env`, `*.pem`, `.ssh` and the others Files keeps closed) never have comments. A quoted line that looks like a password brings a warning, and such a line is left out of the lines around.
- Drafts and files outside the workspace folder never have comments.

## Limits

- A comment or reply has 4,000 characters. The space holds 2,000 entries or 4 MB. From nine tenths on, the panel says so and offers to clear threads resolved over a month ago, after a question.
- Paths are compared from the workspace folder. Two people who chose different folders of one project as their workspace do not see each other's comments in the file itself, only under "In other files".
- The app lets people change only their own words. The portal lets any teammate who can write change any entry, so a comment another person wrote over disappears instead of showing false words, and clearing old threads removes everyone's.
- A reply sent while its thread is being deleted is left without a thread. It is not shown, and clearing removes it after a month.

## Not done

- Mentions, notifications outside the Editor, and comments in Preview, Table or Diff.
- Comments inside a second file kept beside.
- Finding a line that was edited while the file was closed (it is listed, not guessed).
