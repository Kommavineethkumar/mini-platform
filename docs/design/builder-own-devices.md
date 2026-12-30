# A made app on a person's other computers

Someone who uses an app made in Builder on two computers finds the same records, saved views, templates and layout on both. Records they share
with their workspace came along already (`builder-team-data.md`); this is for the ones that only they can see.

## What a person gets

- Beside "Only you can see these records" stands **Use on my other computers**. It says what goes along, that a copy goes to the
  workspace and that only they can see it there. Nothing leaves the computer before they press it.
- On the next computer they open the app and everything is there. Where that computer has records of its own, the app asks:
  **Add this computer**, and both have all of them, or **Not now**.
- From then on a change on one is on the other a moment later, while both are open or when the other opens.
- **My computers** stops it for this computer, or everywhere. Stopping everywhere deletes the copy. What a computer has stays on it.
- Someone who already opened a team's shared records in the app is not asked again on the next computer. It opens with those, unless
  that computer has records of their own.

## When both computers changed something

| What happened | What they find |
| --- | --- |
| Two fields of one record | Both changes, without a question |
| The same field | The other computer's value, and a question with both. What this one had is kept until they choose |
| Removed on one, changed on the other | The changed record stays, and the app says so |
| Two saved views, or two templates | Both |
| The same saved view, or the same setting | The other computer's, and a question |
| Both gave a new record the same number (INV-0042) | The later one gets the next number, without a question |

Offline, the app goes on as before and says that the changes wait. They go when the connection is back.

## What stays on each computer

- Pictures and files. The record says that a file is not on this computer. The question and **My computers** say so for an app that has them.
- What the widget shows, reminders, and the mark that example records were shown once.
- The app's chat and versions in Builder, and the app itself while it is only on the computer it was made on: publish it or show it to
  the team to have it on another.
- A record larger than about 63 KB, or a table's list of own views or templates that is. **My computers** says how many there are. An app with more than 2,000 records in one table cannot turn it on.

## How it works

- The app's own storage stays what the page reads and writes. `sdk/js/src/ownDevices.ts` compares it with a copy in rooms of the Portal,
  and with what both agreed on last (`own/v1/…` in the app's storage). So it can tell a change here from one there and from both.
- What comes in is written only over the exact value it was compared with, so what the page saves in the same moment is never lost.
- The rooms are of the kind `person` (`PORTAL_API.md`): the path names no person, the Portal takes the one who asks. Rooms are
  `own.<key>.t-<table>` for the records and `own.<key>.set` for views, templates, layout and the mark that it is on. `<key>` is the app's own, as for shared records.
- It runs inside the app's page, so it goes on while the app is open. A computer whose app is closed catches up when it opens.
- It needs a Portal and a Mini that know these rooms. With an older one the app offers nothing and works as before. An app gets the
  offer when it is built or updated with a Builder that has it.
- In a personal workspace, which is on one computer only, there is nothing to offer.
