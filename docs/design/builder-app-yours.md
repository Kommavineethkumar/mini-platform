# A made app opens with your own work first

Before this, somebody who opened an app their team shares saw everyone's records, and had to look for their own name in them. Now the
app opens with what is theirs: what waits for their answer, what is late, what is due in the next seven days, the rest, what they look
after and what they asked for. One press, **Everyone's**, shows the app as it was made, with its tabs, lists and saved views.

Code: `apps/builder/src/core/app/yours.ts`. Tests: `apps/builder/test/app-yours.test.ts`.

## When it is there

* Only while the app's records are shared. A person alone sees the app as before: everything is theirs.
* Only when a record names them. Until then there is no line and no switch.
* The app opens on it when something waits. What they only look after or asked for does not turn the page.
* It does not turn by itself later. When a teammate gives them something while they read, the count on **Yours** changes and the page stays.
* A tour of the app ([builder-tour.md](builder-tour.md)) shows the app itself, and this page comes up once the tour is over.
* In an app in English, or in a language Mini has words for ([builder-app-languages.md](builder-app-languages.md)): it speaks that
  language and knows its words for finished work. In any other language it stays away, since it could not tell what is done.
* **Open this app with everyone's first**, at the foot, turns that around for one app on one computer.

It asks for no permission, keeps nothing with the team, and lists only records the page already has.

## Whose a record is

Mini goes by what the app declares about its fields (`data-mini-tables`), not by the app's code. So it works in every made app, also one
made last month, as soon as that app is saved again.

* **Theirs:** a text, list or choice that is their name ("Priya" is Priya Nair while there is no other Priya), or a link to a person of that
  name. Not when the field says who did something to it (`approvedBy`, `updatedBy`, "who said so") or who follows it (`watchers`, `cc`).
* **Waiting for their answer:** a field like `approver` or "who says yes" on a record nobody has answered, the same field on what the
  record belongs to (a purchase waits for whoever says yes to its budget), or an approval of Mini's own that waits for them.
* **An answer that is a record of its own:** a question with a "who has to say yes" waits until a record called an answer, a reply or a decision
  is linked to it, or until what it is about is signed, stopped or finished (a yes to a draft of a contract). It is called after that.
* **Waiting to be checked:** a field like `checks` or `reviewer`, only while the status says it is their turn ("To check", "In review"). A
  status that never says so leaves the record with them all along.
* **Asked for:** `requestedBy`, `askedBy`, "who asks". Empty, it is whoever added the record.
* **Finished, so left out:** a status or a tick that says so ("Done", "Arrived", "Not now"). "Approved" is not the end where "Ordered"
  comes after it, and "Done" under another word a person gave it still is. Beside a status only a tick called "done" counts: an order that is paid can still be on its way.
* **The day:** a deadline comes before another day. When the day of the thing itself is past, as with a shift, it is over and not late.
  A record with no day of its own takes the one of what it belongs to: a helper has the day of the job.
* **You look after:** theirs, with nothing to finish and no day, like a system or a budget. These do not count as waiting.
  A tick that only says it is over ("left", "sold", "archived") is nothing to finish.

A made app needs to do nothing. Names and words it uses for its fields are what decides, and `labels` count too.

## How it fits into the app

* The line goes under the app's name and the line that says who sees the records. The app's own content is hidden while **Yours** is up;
  its name, main button, messages and open windows stay.
* A row opens the record as Mini's search does: where the app shows it (`mini.onOpen`), else in Mini's own window. When the app closes it
  again (`mini.viewing()`), the person is back on **Yours**, on the row they pressed.
* Pressing the app's own main button shows the app, unless it opened a window.
* An app with no place for the line, one that is a single heading, is left alone.
* It takes the app's colors and corners, the text size of the settings, and is not printed.

## Left for later

* The page in the languages a made app can have.
* **Mine** as a condition of a saved view. A saved view names a person, so the team cannot share one that means "whoever looks".
