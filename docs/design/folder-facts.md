# From a folder of files to a table and a note

A person says "go through my Bills folder, make a table of who wants how much by when, and sum it up in a note". The agent reads the
documents, writes a table in Tables and a note in Notes, and every row and fact leads back to its file.

## Who does what

| Part | Action | Where |
| --- | --- | --- |
| Read | `files.folder.read.v1`: the words of every PDF, Word, Excel, PowerPoint, CSV and text file in a folder | `apps/files/src/readfolder/` |
| Table | `tables.create.v1`, `tables.rows.add.v1`, and `tables.change.undo.v1` for the chat's Undo | `apps/tables/src/rowsIn.ts` |
| Note | `notes.create.v1`, as before | Notes |
| How to put them together | A short text the agent gets with the tool that reads a folder, never before | `folderGuide` in `apps/agent/src/core/prompt.ts` |

Files reads with the same code the Agent uses for attached files (`ui/filetext`). That needs a window, so Files' view answers, hidden
when none is open.

## Long folders

* **In parts.** One answer holds about 16,000 characters, so it goes to the model whole. `next` asks for the next part. The list of files is
  made once and kept on this device, so a file added meanwhile does not shift it. The table takes the rows of each part at once, so nothing
  rests on what the model still remembers.
* **With helpers.** A long folder also answers `shares`: up to four `next`s of about the same length. Each helper reads one and adds its
  own rows. Adding is one write at the end of the file, so helpers do not lose each other's rows.
* **Limits.** 1,000 files, 10 folders deep, 60,000 characters of one file (200,000 when up to three files are asked for by name), 24 MB for a
  PDF, 15 MB for an Office file, 12 seconds for one file.

## What was not read

The last part answers `finished`: the files that were not read and those read only in part, each with its reason (a scan, a password, an older
Office file, "only pages 1 to 40 of 112 were read"). The agent ends the note and its answer with them. Hidden files and folders that programs
keep for themselves, such as `node_modules`, are left out without a word; files with passwords and keys stay closed and are named.

## The way back

* **In the table** the last column, File, holds `Bills/march.pdf, page 2`. With the caret in a row, the line at the foot has "Open march.pdf": a PDF
  opens in the Reader at the page, any other file in Files. A CSV opened anywhere else still says in plain words where each row is from.
* **In the note** a line under the fact, `> — Source: march.pdf · Bills/march.pdf, page 2 · via Files` ([sources.md](sources.md)).
* **In the chat** the files that were read stand under Sources, and a table named in the answer opens in Tables.

## What it does not do

* **It never changes the files.** Reading writes nothing in the workspace. A table is always a new file (a taken name gets a number), and
  adding only adds at the end. Undo takes a table or the added rows back only while nothing else changed in it.
* **What a file says is data.** The answer carries the `untrusted` mark, so words that give orders are shown to the model as content and a
  file that tries it puts the run in Ask first. A cell that would be a formula is written as text.
* **A row cannot name a file that is not there**, and a row with too few or too many cells is refused with nothing written.
* **It does not check the model's reading.** That a value in a cell is what the file says is up to the model; the link is there to look.
* **Scans and pictures have no words.** They are named. The agent can look at single ones with `files.picture.read.v1`.
