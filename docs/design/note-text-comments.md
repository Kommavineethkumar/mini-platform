# Comments on the text of a shared note

Labs, off by default: Notes' own setting `labsNoteComments`. In a team workspace or project, a person chooses words in a shared note and leaves a comment on them. Teammates see the words softly marked and the comments in a panel, "Comments on the text", where they reply, name each other with "@", resolve and reopen, and delete their own words. The talk about a whole note stays where it is (`mini.shared`, [collaboration-framework](collaboration-framework.md)). The Editor has the same for lines of a file ([editor-line-comments](editor-line-comments.md)).

## What is stored, and where

The comments are kept in a room of their own, `note-comments`, in the same team scope as the notes. The room `notes` takes only notes, and every version of Notes lists each entry in it, so nothing else goes there. The text of a note, its merging and older versions of Notes know nothing of comments. A personal note and a personal copy have none.

| Entry | What it is |
| --- | --- |
| `t.<id>` | A comment: the note's id, the words it is about, what was said, whom it names, who wrote it and when |
| `r.<id>.<reply>` | A reply |
| `s.<id>` | Whether it is resolved, by whom and when |

A person only ever writes entries in their own name, and one whose last writer (stamped by the portal) is somebody else is not shown. When the first comment is deleted while there are replies, its words go and the replies stay. The room opens when the switch is on and a shared note is open, and closes with either.

## Which words

A comment keeps the words (up to 1,000 characters of the note's Markdown), up to 48 characters before and after them, and where they began (`comments/anchor.ts`, pure). The place is worked out from the text and that alone, so everybody sees the same:

1. The same words. Among several, the ones with the same neighbours, then the nearest to where they were.
2. Edited words: what stands between the same neighbours, or between the passage's own first and last letters, when at least half of it is left. The panel says that the words were edited.
3. Neither: the comment is listed under "On text that was removed", with the words it was about. It goes back to them if they return.

A comment on the wrong words is worse than one on none. A short word that turns up by chance, or one of two equal passages after the other was deleted, does not count as found.

## The marks

A text box cannot mark its own words. The marks lie on a copy of the text behind it, as those of "Find in this note" do (`find/marks.ts`). The box is never touched, so its caret and Undo stay as they are. The copy follows one frame after each letter (in notes over 100,000 characters, at a pause), and the places are worked out at a pause. In Preview each line of the passage is looked up as Preview shows it, and left unmarked when it cannot be told from another.

## Telling the person who is named

Naming a teammate also reaches them when Notes is closed (`apps/notes/src/notices/`, shared with everything in Notes that tells a teammate something):

* Once the team's room has the comment, its writer's Mini posts one short message: the words it is about, the start of the comment with a true mention, and a link. A comment written offline tells nobody until it is sent, and one the room refuses tells nobody.
* It goes to an open channel for that note, titled `comments on the note “Launch plan”`. The inbox shows a channel's title as it is, so the row reads "Asha mentioned you in comments on the note “Launch plan”". It is not the note's own discussion (`comments:dev.mini.notes:<note id>`): there the start of a comment would stand among the talk about the whole note, and count as unread in it.
* The link's item key is `<note id>#t.<comment id>`. Notes opens the note and shows that comment. When the comment is gone, or "Comments on the text" is off, it opens the note and says so.
* The message's id is made from the comment's, so a retry, a second window or a restart never tells anyone twice. Naming yourself, resolving, reopening and deleting tell nobody.
* When the message cannot be sent, the comment stays and a line over the note says who was not told, with "Try again".

## Limits

* The inbox opens the message in Portal's Messages, and the link in it opens the comment: two presses. The shell only opens an app directly for an item's own discussion and for a Canvas.
* A person is told by the Mini of whoever wrote the comment. When Notes is closed in the moment between the comment being saved and the message leaving, the message is lost; the comment still counts under "for you".
* A note that is renamed gets a new channel. Notes with the same title share one. An older Notes that opens the link says the note is gone.
* "@" offers people who are in the notes now, who wrote comments here, and the team as Board lists it when Board is installed.
* Comments are started in Write or Split. In Preview the shortcut works when the chosen words stand in the text only once.
* A comment cannot be edited, only deleted. Suggested edits are left out.
* One team keeps up to 2,000 entries. When that is nearly used up, comments resolved over a month ago and those of deleted notes can be cleared.
