# Give a to-do to a teammate

Labs, off by default: Notes' own setting `labsTodoWho`. In a team's shared note, typing @ in an open to-do offers the team; the one who is picked is told once, in their inbox. Preview shows a small face by the name, and a quiet line over the note says "2 to-dos here are yours", with a way to each.

## What is stored

Nothing beside the note. `- [ ] Send the deck @Priya` is the whole record, so an older Notes, another app and an exported file read the same line. Changing the name in the text changes whose it is; taking it out gives the to-do back.

A name is a teammate's when it is their whole name after "@", or a first name that only one of them has (`apps/notes/src/who/model.ts` `namedIn`). A name that fits two people is nobody's. Code and web addresses name nobody. The team is Board's list and the people who have these notes open.

## Telling the person

One message through the same path as a mention in a comment (`apps/notes/src/notices/`): "Asha mentioned you in a to-do in the note “Launch plan”". Its link (`<note id>#w.<mark>`) opens the note at the to-do, also with the switch off; the mark is a hash of the words without names.

* It is sent by the Mini of the person who typed the name, once they have left the line (or rested for ten seconds) and the team has the note with that line in it. A note that could not be saved tells nobody.
* The message's id is made from the note, the person and the words of the to-do, so the same to-do is told to the same person once, also after a restart or from a second window.
* Nobody is told of a to-do they gave themselves, of lines that were pasted, dropped, undone or moved, or of a line that named them already.
* What waits to be sent is kept on the device for up to a week, and let go when its line is gone.
* A refused message says who was not told, with "Try again".

## Limits

* Without Board, only the people who have the notes open can be picked, shown or counted.
* Two teammates of one name cannot be told apart by it, so neither is offered.
* The text box shows the name as text. The face is in Preview and Split.
* Someone who does not have the switch on is told all the same, and the link leads to the to-do.
* Ticking a to-do tells nobody.
