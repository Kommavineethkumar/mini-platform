# Bringing things in and keeping them safe

People change tools only when their things come along. This page is the rule for every import, export, backup and restore in
Mini. The shared parts are in `ui/bring` (`@mini/bring`).

## Rules for an import

1. **Show it first.** The person sees what would be added, what is already here and what is left out with the reason, before
   anything changes. One button then says what it does: "Add 43 tasks".
2. **Never replace.** What is already here is skipped, or added as a copy when the person asks for that. An import does not
   edit or delete.
3. **One way back.** After an import the person can take back everything it added, in the moment (a toast) and later from the
   import window ("Last import: 43 tasks from Trello. Take them back"). Something they changed since stays, and the words say so.
4. **A file is untrusted.** Its size is checked before it is read, counts and unpacked sizes are capped (`unzip.ts`), paths are
   never followed out of the file, words are shown as text and never run, and nothing in a file is fetched. A web address is kept only when it is http or https.
5. **Say what does not come along.** Pictures, comments, people: if they are left behind, the preview says so in a line.
   Notes brings pictures too while “Pictures in notes” is on: the preview says how many and how large, each is kept by Files
   only after the press, one at a time and once, and one that fails leaves its name and never the note. Taking the import
   back leaves them in the Pictures folder and says so, as Files has no way to remove only what one import kept.
6. **Nothing is uploaded.** Files are read in the window.

## Rules for an export

* A format other tools read (Markdown, CSV, ICS, vCard, JSON, ZIP of these), made on the person's press.
* What Mini exports it can bring back, and a test does the round trip.
* Text that a spreadsheet would run as a formula is kept as text (`toCsv`), and read back as it was (`unguard`).
* A file with secrets in it asks first and says whether the file is encrypted.

## Bring something in

One sheet in the shell (`ui/shell/src/frame/bringIn/`) takes any files, folders and ZIPs, says what each thing is and which app takes
it, and opens that app's own import window with it. Ways in: "Bring something in" in the command bar, a drop on an empty pane, Settings,
General, and the last step of setup. It is on for everyone and not a lab: nobody sees it until they look for it, and every step after it is an
app's own import.

* **A new kind of file** goes in `ui/bring/src/kinds.ts`, told by what is in it and then by its name, with a made-up file in
  `kinds.test.ts`. When the content does not settle it, say `sure: false` and name the likely apps: the sheet then says it is not sure and puts
  the choice that changes nothing first. ZIPs and folders are `look.ts`.
* **A new app that takes files** calls `useBrought` with `onBroughtFiles`, gives its import window the files (`useGiven`, or `brought` on
  `ImportWindow`), and is added to `HANDS` in `frame/bringIn/things.ts` and `APP` in `places.ts`. It says "not yet" while its data is read, and why
  not when something half written is open. CONTRACT § 5, `file.bring`.
* A Google Takeout holds several things: each is a row of its own, and each app gets only its part, unpacked.
* Of a password file the sheet says how many entries it has and that anyone who opens it can read them. It goes to Vault or nowhere.
* An app that is not here is named, and is added only on the person's press, through its usual review.

## Boards

Canvas saves a board as one file (`apps/canvas/src/bring/boardFile.ts`, ending `.miniboard`) and reads back exactly what it wrote. The file holds
what a board shared with a team may hold: no people, comments, chat or history, no path or id of something on this computer. It also reads
Excalidraw, draw.io (packed pages too), Mermaid, outlines and tables of notes. Each reader draws through `making.ts`, which holds the
limits for all of them. The person picks a new board, or beside what is on the open one; both can be taken back.

## Shared parts

| Need | Use |
| --- | --- |
| Choose or drop files and folders | `BringFiles` (`drop.tsx`) |
| Files handed over by Mini | `useBrought`, `useGiven` (`brought.ts`) |
| What a file is and who takes it | `kindOfText`, `kindOfName`, `kindOfBytes` (`kinds.ts`), `lookAt` (`look.ts`) |
| Bytes and text with a size limit, old encodings | `readBytes`, `readText`, `decodeText` |
| Why a file was refused, in words | `FileRefusal`, `refusalWords` |
| CSV in and out | `readTable`, `parseCsv`, `toCsv`, `unguard` |
| Words out of a piece of HTML, nothing run | `htmlText`, `unescapeHtml` |
| Days as other tools write them, and which number is the day | `readDay`, `dayOrder` |
| What an import shows first, and the way back later | `BringPreview`, `LastImport` (`preview.tsx`) |
| ZIP in and out, one gzip file, bytes deflated bare | `openZip`, `gunzip`, `inflateRaw`, `zipFile` |
| A calendar file | `icsFile` |
| The window that shows what a file would add, with its questions, one button and the way back | `ImportWindow`, `DayOrder`, `ColumnChoices` (`importWindow.tsx`) |
| What was found, and what is left out and why, in words | `Found`, `leftParts` (`found.ts`) |
| Which column is which | `guessColumns`, `chosenColumns` (`columns.ts`) |
| Days in a table, whichever number comes first | `readDays` (`days.ts`) |
| How often something comes round, in words | `readOften` (`often.ts`) |
| Read a calendar file | `isIcs`, `readIcs` (`icsRead.ts`) |
| Save a file | `saveFile`, `saveCsv`, `saveIcs`, `saveJson`, `saveMarkdown`, `saveZip` |
| File names | `fileTitle`, `uniqueNames`, `dayStamp` |
