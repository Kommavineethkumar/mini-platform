# Editor: Edit together (Labs)

A person with a text file open invites the team into it, and everyone types in the same text at once. The file stays on that
person's disk. The others work in a live copy: nothing is saved in their folder unless they ask for a copy.

Switch: `labsTogether`, off by default. Code: `apps/editor/src/together/`. Team workspaces and projects only; in a personal workspace
nothing of it is drawn and nothing is opened.

## What a person sees

| When | The one whose file it is | A teammate |
|---|---|---|
| Before | **Edit together…** in More, for a saved text file of up to 256 KB. Never for a file that holds keys (the rule Comments on a line has) | nothing |
| Starting | A question: who can open it, that they get the name and all of the text as it changes until it is stopped, and that only the owner saves. It lists the teammates' files that can be joined too. A line that looks like a password is warned about, with its number. **Start** | The row in More becomes **Join Asha in cart.js**, the empty Editor shows the same with a **Join** button, and Mini's "Here now" leads there |
| During | A bar above the text: who is in it (a press goes to where they are) and **Stop** | The text in a tab of its own, marked with a people icon, and the bar with **Save a copy…** and **Leave** |
| Typing | Each person's caret in their colour, with shape and name while they type or on hover, and what they selected washed | the same |
| Offline | "You are offline. What you type is kept here and goes out when you are back online." | the same |
| Closed before it went out | (the file has its own drafts) | On opening the text again: "You wrote something here before, and it did not reach your team. Your words are kept." **Copy my words**. If the text is over by then, the same is said on the next visit, with **Copy my words** and **Let them go** |
| May only look | (a viewer cannot start one) | "You can read along." The text cannot be changed |
| Owner gone | On the next visit: "You were editing cart.js with your team when it was closed", **Go on** or **Stop** | "Asha is away, so typing is paused." The text stays, Save a copy works, and it goes on by itself when Asha is back |
| After | The bar goes. The file is as it is in the owner's Editor | "Asha stopped editing together. This is the text as it was." **Save a copy…** and **Close** |

A teammate with an older Mini, or with the switch off, sees nothing in the Editor. Mini's link to the text says that it cannot be opened there.

Undo takes back only one's own typing. Saving, checkpoints, autosave, spaces at line ends and a file changed on disk work for the owner as
always: each is one more edit to the others. Closing the file, or turning the switch off, stops it for everyone, and a short
message says so. Leaving never touches the text of the others. A joined CSV is shown as text, not as a table. One's own file, open in
another window or on another computer, cannot be joined: it is on the disk already, and two owners would both save it.

## How it works

Two kinds of shared space (`mini.collab`): `together` for the workspace or project, with one entry for each file being edited (its name
and whose it is), and `together.<id>` for each text, opened only by those in it.

### One order for all changes

A text has versions 0, 1, 2 and so on. Step *n* takes version *n* to *n + 1*. It is a CodeMirror `ChangeSet` against version *n*.

* Steps live in a **ring of 400 places**: step *n* is written to place *n mod 400*, over step *n − 400*, with the exact revision of what is
  there (`room.writeNow`: one attempt, no queue, no merge). So only one person can write step *n*. The others read it, move their own
  unsent typing over it, and try step *n + 1*.
* A ring, and not one new entry for each step that is later removed: a removed entry counts as absent, so a computer that slept through it
  could write an old number again. A place in the ring always has a newer revision, so such a write is refused.
* A step is applied in one way only: by reading its place. A lost answer needs nothing special. The next try is refused, and what is found
  there is one's own step, known by the writer's id and a counter.
* Places are made 50 at a time, a little ahead of the text. An entry must exist before it can be written exactly.
* Typing is sent 200 ms after its first key, all in one step, and one step at a time. A step holds 20 KB; a larger paste goes in several.

`copy.ts` has the rebasing, `engine.ts` the order, sending and snapshots. Neither knows the SDK, a view or a clock of its own.

### Snapshots

The space also holds the whole text at some version, in one of two sets of parts, and `head`, which says which set and version count.
After 160 steps (or 500 KB of them) the person who wrote the last one writes a new snapshot: a claim on `head`, the parts into the set not in
use, then `head` again. Each write is exact, a part is never overwritten by an older one, and a claim nobody finishes is taken over after 8
seconds. A step is never written over one that the last snapshot still needs. Large steps before the snapshot are emptied.

Who joins reads the snapshot and the steps after it. Who comes back after so long that their next step is gone does the same, and their
unsent typing is moved over the difference. `head` says for each writer the last step it includes, so nothing arrives twice. Where the
lines they typed in were changed meanwhile, their words are not guessed into place: they are kept aside, with **Copy my words** in the bar.

### People

A caret is sent as a place in a version, with who is typing. It is moved over the steps since and over one's own unsent typing. Someone
without a caret is not listed as here. Names appear and go without animation.

Presence is only sent while a window is visible. So the owner's Editor also signs its entry in the list every 25 seconds while it is out
of sight, and a sign counts for 75 seconds. Six seconds without presence or a sign (26 after one's own connection came back) pauses the
others.

### Words that did not go out

What a person typed in a teammate's text and nobody else has yet is noted on their own device (`keep.ts`, in the app's storage for that
workspace or project): at once while it cannot go out, within a second or two when a step gets no answer, and as the window closes.
The note has the words, who writes them and the number of the step on its way, so that what did arrive is not offered back. It goes
when the words have gone out, when they are copied, or when the person closes the text and lets them go; after 90 days at the latest.

While letters are being composed (Japanese, Chinese, Korean and others) nothing is put into the text; it follows when the word is done.

## Privacy and trust

* Nothing is sent before **Start**. Then: the file's name (not its folder), its text and every change, carets, and who is there. Stopping
  empties the space.
* Teammates can copy what they see, and the question says that they get all of the text. Mini may keep what it received in its own storage
  on their computers until the space is emptied; it is not a file in their folder.
* Everything read is checked (`model.ts`): shape, size, that a step fits its version, and that no line has a line break in it. A step that
  does not fit is skipped, by everybody alike, so the copies stay the same. Names are drawn as text.
* The team's portal lets anyone who can write change any entry. A teammate who means harm can spoil the shared text; the owner sees it in
  their Editor, can undo it by hand or from a checkpoint, and nothing is on disk before they save (or their autosave does).

## Limits

256 KB to start, 400,000 characters while it lasts: typing or pasting over that is left out, with a message. One text for each tab, any number of people the space allows. Typing goes to the
others in about half a second. Table, Outline and Preview show the live text, but carets show in Edit only.
