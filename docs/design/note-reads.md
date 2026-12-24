# Ask people to read this

Labs, off by default: Notes' own setting `labsNoteReads`. In a team workspace or project, a person asks teammates to read a shared note, by a day if they like. Whoever is asked sees a small mark on the note's row and, with the note open, one quiet line: "Priya asked you to read this by Friday", with "I've read it". Everyone who has the note open sees "3 of 5 have read it" in the status bar, which opens the list of names.

## What is stored, and where

A room of its own, `note-reads`, in the same team scope as the notes, for the reasons `note-comments` has one ([note-text-comments](note-text-comments.md)). A personal note and a personal copy have none. The room opens when the switch is on and a team's notes are on screen, because the list shows marks.

| Entry | What it is |
| --- | --- |
| `a.<note>.<asker>` | One person's request: the note's id, whom they ask and when each was asked, the day, who asks |
| `r.<note>.<reader>` | One person's answer: the note's id, when, and a sketch of the text they read |

Both parts of a name are hashes of the ids, so asking or answering twice is the same entry, and two people never write the same one. An entry whose last writer (stamped by the portal) is not the person it names is not counted: nobody can answer for somebody else.

* Asking again changes the asker's one entry. People asked before stay as they were; those picked now get a new time, and only they are told.
* Several people may ask about one note. Its list has everyone who was asked, once, and one answer is for all who asked.
* "Take it back" removes the request, and with it the marks and lines. Answers stay, so asking later does not start from nothing.

## The same text, or an earlier version

An answer keeps a sketch of the text: 128 small counts of its words, from which the words cannot be read back. Capitals, punctuation, spacing, Markdown marks, ticked boxes and the order of the words do not count. A word with a digit counts three times, "not" and its like five times. When more than 4 differ, the person shows as "Read an earlier version". A typo or two new words is still the same text; another time, price or sentence is not.

Nobody is reminded when that happens. The person finds "Read it again" beside their name in the list, and the asker can ask them again.

## Telling the person who is asked

One message, through the same path as a mention in a comment (`apps/notes/src/notices/`): "Asha mentioned you in a request to read the note “Launch plan”". Its link (`<note id>#read`) opens the note. A request made offline tells nobody until it is shared, a refused one tells nobody, and a failed message says who was not told, with "Try again".

## Limits

* Who is asked needs the switch on to answer, and to see the mark. The message reaches them either way; its link then opens the note and names the switch.
* Someone who can only view the notes cannot write an answer. They are told so in the line, with whom to tell, and can hide it (kept on their device). Notes cannot know beforehand who that is.
* The whole team can be picked only when Board is installed and lists it. Without it, the people who have the notes open or were part of a request before are offered.
* "I've read it" is a person's word. Notes does not watch how far anyone scrolled.
* Words that only change places count as the same text, and so may one small word that matters. "Not" is known in English only.
* One request names up to 100 people, and one team keeps up to 2,000 entries. Close to that, asking clears what belongs to deleted notes and month-old answers nobody asks for any more.
