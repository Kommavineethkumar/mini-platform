# Comments on the text of a shared note

Labs, off by default: Notes' own setting `labsNoteComments`. In a team workspace or project, a person chooses words in a shared note and leaves a comment on them. Teammates see the words softly marked and the comments in a panel, "Comments on the text", where they reply, name each other with "@", resolve and reopen, and edit or delete their own words. They can also suggest other words for the ones they chose, which a teammate accepts into the note or declines. The talk about a whole note stays where it is (`mini.shared`, [collaboration-framework](collaboration-framework.md)). The Editor has the same for lines of a file ([editor-line-comments](editor-line-comments.md)).

## What is stored, and where

The comments are kept in a room of their own, `note-comments`, in the same team scope as the notes. The room `notes` takes only notes, and every version of Notes lists each entry in it, so nothing else goes there. The text of a note, its merging and older versions of Notes know nothing of comments. A personal note and a personal copy have none.

| Entry | What it is |
| --- | --- |
| `t.<id>` | A comment: the note's id, the words it is about, what was said, whom it names, who wrote it and when. A suggested change is one that also holds the new wording (`suggest`) |
| `r.<id>.<reply>` | A reply |
| `s.<id>` | Whether it is resolved, by whom and when, and for a suggestion how (`how`: accepted, declined, or accepting while the words are on their way) |

Words that their writer changed say when (`edited`), whom they name now and did not before (`added`), and keep the time they were first written in `at`. An older Notes reads past both: it shows the new words without "edited", and orders the entry by when it was changed.

A person only ever writes entries in their own name, and one whose last writer (stamped by the portal) is somebody else is not shown. When the first comment is deleted while there are replies, its words go and the replies stay. The room opens when the switch is on and a shared note is open, and closes with either.

## Which words

A comment keeps the words (up to 1,000 characters of the note's Markdown), up to 48 characters before and after them, and where they began (`comments/anchor.ts`, pure). The place is worked out from the text and that alone, so everybody sees the same:

1. The same words. Among several, the ones with the same neighbours, then the nearest to where they were.
2. Edited words: what stands between the same neighbours, or between the passage's own first and last letters, when at least half of it is left. The panel says that the words were edited.
3. Neither: the comment is listed under "On text that was removed", with the words it was about. It goes back to them if they return.

A comment on the wrong words is worse than one on none. A short word that turns up by chance, or one of two equal passages after the other was deleted, does not count as found.

## Suggested changes

"Suggest a change" stands beside "Comment" by the chosen words, in the format bar, and as a choice over the box in the panel. The new wording (up to 2,000 characters, `comments/suggest.ts`) starts as the words chosen; none at all suggests taking them out. The card shows the words that go struck through and the ones that come underlined, word by word, with Accept and Decline.

* **Accept** puts the wording into the text box as typing does, so Undo, saving and laying two people's edits together are what they always are. It works on the text as it is at that moment, and only where the words stand word for word in one place that is clear (`exactly`, stricter than the marks). Otherwise a line says why, and the suggestion stays open. Words taken out leave no second space, empty line or empty item.
* **Once.** The decision is written first, on the state as this Mini last saw it, and the room takes one of two written at the same moment (`comments/decide.ts`). Whoever is second is told who was first, and changes nothing. Then the words go in, and then the state says "accepted". When they cannot go in after all, it is opened again. When Mini closes in between, the card says that the words are not in the note, and Reopen is there.
* **Decline** closes it. What is typed in the reply box goes with either. Whoever decides stays with the open ones; under Resolved the closed card says Accepted or Declined. A declined one can be opened again; an accepted one only when the old words are back, as after Undo.
* Deciding needs a connection. A viewer reads suggestions and is offered neither.
* An older Notes shows a suggestion as the comment "Suggested a change", or its reason, without the new wording. It can be answered and resolved there; one resolved without a decision is only "Resolved".

## The marks

A text box cannot mark its own words. The marks lie on a copy of the text behind it, as those of "Find in this note" do (`find/marks.ts`). The box is never touched, so its caret and Undo stay as they are. The copy follows one frame after each letter (in notes over 100,000 characters, at a pause), and the places are worked out at a pause. In Preview each line of the passage is looked up as Preview shows it, and left unmarked when it cannot be told from another. Words with a suggested change have a dashed line under them and another wash than a comment's.

## Telling the person who is named

Naming a teammate also reaches them when Notes is closed (`apps/notes/src/notices/`, shared with [Ask people to read this](note-reads.md)):

* Once the team's room has the comment, its writer's Mini posts one short message: the words it is about, the start of the comment with a true mention, and a link. A comment written offline tells nobody until it is sent, and one the room refuses tells nobody.
* It goes to an open channel for that note, titled `comments on the note “Launch plan”`. The inbox shows a channel's title as it is, so the row reads "Asha mentioned you in comments on the note “Launch plan”". It is not the note's own discussion (`comments:dev.mini.notes:<note id>`): there the start of a comment would stand among the talk about the whole note, and count as unread in it.
* The link's item key is `<note id>#t.<comment id>`. Notes opens the note and shows that comment. When the comment is gone, or "Comments on the text" is off, it opens the note and says so.
* The message's id is made from the comment's, so a retry, a second window or a restart never tells anyone twice. Naming yourself, resolving, reopening and deleting tell nobody, and editing tells only who is named now and was not before.
* What is still to be told is kept on the writer's device (`notices/due.ts`, only the entry's name) until the message is on its way. When Notes was closed in between, it is sent the next time a shared note is opened there, if the comment is still there and it is a day old at most.
* Whoever suggested a change is told the same way when somebody else accepts or declines it, once for each decision.
* When the message cannot be sent, the comment stays and a line over the note says who was not told, with "Try again".

## Limits

* The inbox opens the message in Portal's Messages, and the link in it opens the comment: two presses. The shell only opens an app directly for an item's own discussion and for a Canvas.
* A person is told by the Mini of whoever wrote the comment. When Notes was closed before the message left and is not opened there again within a day, nobody is told; the comment still counts under "for you".
* A note that is renamed gets a new channel. Notes with the same title share one. An older Notes that opens the link says the note is gone.
* "@" offers people who are in the notes now, who wrote comments here, and the team as Board lists it when Board is installed.
* Comments are started in Write or Split. In Preview the shortcut works when the chosen words stand in the text only once.
* Only open comments are edited. The new wording of a suggestion is not: delete it and suggest again, so nobody accepts other words than the ones they read.
* A change accepted in Preview goes in as a ticked box does there: with no text box on screen, Undo does not reach it.
* One team keeps up to 2,000 entries. Comments on a note go when the note is deleted for good: at once where it cannot be brought back, with **Delete for good** in "Recently deleted", and at the next deletion once its 30 days are over. When the room is nearly used up, comments resolved over a month ago and those of deleted notes can be cleared.
