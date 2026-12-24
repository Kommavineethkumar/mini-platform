# Reader: Team highlights (Labs)

Two people read the same PDF. Each sees what the other highlighted, and can answer. The file never leaves either computer.

Switch: `labsTeamMarks`, off by default. Code: `apps/reader/src/team/`. Team workspaces and projects only, and PDFs only: that is what
the Reader reads, and a PDF page is the same shape on every computer, so a place on it can be a fraction of the page.

## What a person does

* **Share highlights with Studio…** in More. A question says what teammates will see (title, highlighted words, notes, name) and that the
  file is not sent, and offers *Only new ones from now on* (chosen first) or *The n I have now, too*.
* A teammate with the same file who shares too sees them at once. One who does not gets one line, "Asha shared 4 highlights in this
  document", with **Show**. Looking sends nothing about the person who looks.
* Teammates' passages have a dashed line under them and the person's shape at the right end of the first line, in the person's colour.
  One's own have no line and a dot on the left. In the Study panel the cards stand together; **Everyone / Mine** filters both places.
* **Reply**, **Keep a copy** (it becomes one's own, marked "Kept from Asha", and is never shared on), **Stop sharing…** (asks first).

A highlight is an excerpt of [Study](reader-study.md): one list of passages, not two. With this switch on in a team, Study's tools work
even if its own switch is off.

## Is it the same file?

By its SHA-256, worked out on the device. The path and the file's name are never compared, and the path is never sent. (The title that is
sent is the file's name when the PDF has none of its own; the question shows it.) A share also carries the file's size: a
Reader reads its own file whole only when somebody shares one of exactly that size, or when the person presses Share. The comparison
happens on the device, over what the space already holds, so nobody learns that a teammate looked. A file that is edited is another
file: share again, and end the old one from *n other documents you share highlights in…*. Files over 100 MB are left out.

## What is stored

One space for each workspace or project, `team-highlights`, opened without presence. One entry for each thing:

| Entry | Holds |
| --- | --- |
| `share:<person>:<sha256>` | title, name, size |
| `mark:<person>:<id>` | file, page, words (500 characters at most), boxes, note |
| `reply:<person>:<id>` | the entry it answers, text (280), name |

Anyone in the team can write any entry, so an entry counts only if the writer the Portal recorded is the person its id names, and a
highlight only while its author's share is there. Everything else is passed over. Each Reader writes only its own person's entries, and
rewrites one that somebody else changed. Viewers and guests read.

New things stop at 1800 entries or 3.4 MB (the Portal's limits are 2000 and 4 MB), and the person is told in the panel.

## Keeping the two in step

This device keeps, for each shared file, since when it shares and which highlights it has sent. After a change it reads the study from
storage, compares it with the space, and sends the difference. It takes away only what it sent itself, so highlights shared from
another computer stay. A share that was ended on another computer ends here too. A write the Portal refuses is not repeated until
something changes or the person presses **Try again**.

## Not here

The reading view shows no marks, as for one's own excerpts. Nothing counts replies that came while the Reader was closed. Teammates'
highlights are not part of a review of excerpts, nor of the map in Canvas.
