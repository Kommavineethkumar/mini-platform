# From a folder of files to a note

A person says "go through my Bills folder and sum up who wants how much by when". The agent reads the documents and writes a note, and
every fact leads back to its file.

## Who does what

| Part | Action | Where |
| --- | --- | --- |
| Read | `files.folder.read.v1`: the words of every PDF, Word, PowerPoint and text file in a folder | `apps/files/src/readfolder/` |
| Note | `notes.create.v1` and `notes.append.v1`, as before | Notes |
| How to put them together | A short text the agent gets with the tool that reads a folder, never before | `folderGuide` in `apps/agent/src/core/prompt.ts` |

Files reads with the same code the Agent uses for attached files (`ui/filetext`). That needs a window, so Files' view answers, hidden
when none is open.

**Tables are named, not read or written.** What is in a CSV or Excel file is told only by Tables, and only when the person asks it, so a folder
reading leaves them out, whatever the file is called. An agent that writes a table waits for the person's word (both in `apps/tables/README.md`).

## Long folders

* **In parts.** One answer holds about 16,000 characters, so it goes to the model whole. `next` asks for the next part. The list of files is
  made once and kept on this device, so a file added meanwhile does not shift it. In a long folder the note takes the facts of each part at
  once, so nothing rests on what the model still remembers.
* **With helpers.** A long folder also answers `shares`: up to four `next`s of about the same length. Each helper reads one and reports its
  facts, and one agent writes the note.
* **Limits.** 1,000 files, 10 folders deep, 60,000 characters of one file (200,000 when up to three files are asked for by name), 24 MB for a
  PDF, 15 MB for an Office file, 12 seconds for one file.

## What was not read

The last part answers `finished`: the files that were not read and those read only in part, each with its reason (a scan, a password, an older
Office file, "only pages 1 to 40 of 112 were read"). The agent ends the note and its answer with them. Hidden files and folders that programs
keep for themselves, such as `node_modules`, are left out without a word; files with passwords and keys stay closed and are named.

## The way back

* **In the note** a line under the fact, `> — Source: march.pdf · Bills/march.pdf, page 2 · via Files` ([sources.md](sources.md)). A PDF opens in
  the Reader at the page, any other file in Files.
* **In the chat** the files that were read stand under Sources, and a table named in an answer opens in Tables, on the person's press.
* **In a table made with Files' "Make a table from these files" (Labs)** the line at the foot has "Open march.pdf" for the row the person is on:
  Tables reads the column called File (`apps/tables/src/sourceFile.ts`).

## What it does not do

* **It never changes the files.** Reading writes nothing in the workspace.
* **What a file says is data.** The answer carries the `untrusted` mark, so words that give orders are shown to the model as content, and a
  file that tries it puts the run in Ask first.
* **It does not check the model's reading.** Whether a fact is what the file says is up to the model; the link is there to look.
* **Scans and pictures have no words.** They are named. The agent can look at single ones with `files.picture.read.v1`.
