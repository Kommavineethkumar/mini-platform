import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./meeting.html?raw";

const plan = `APP: Meeting timer - Keeps a meeting to its agenda, with a clock for each item and a summary at the end.
FOR: Whoever leads a meeting and wants everyone to see what is on now, how long is left and when it will be over.
VIEWS:
- Meeting: the item that is on with a large clock, the time left in all, when it ends, what it has cost, and the agenda
- Agendas: saved agendas to use again, change, copy or remove, and a new one
- Past meetings: every finished meeting, with planned and actual time for each item
STYLE: ${STYLES.meeting}
FEATURES:
- Press Start -> the first item counts down; its card loses its colour as the time goes
- Next, back, or a press on any item of the agenda moves there; pause and carry on
- An item that takes longer counts up, says so in words, and the time the meeting ends moves with it
- Finish -> a summary of planned and actual time for each item, ready to copy as text
- Give an agenda a number of people and a rate for an hour to see what the meeting costs
- Remove an agenda or a past meeting, or stop a meeting without keeping it, and undo it
RULES:
- Time left in all = what is left of this item (never below 0) + the planned minutes of the items after it
- Ends at = now + time left in all. Later or earlier than planned = that time against the start + all planned minutes
- Cost = people x rate for an hour x hours that ran; a pause costs nothing
- Under half a minute more or less than planned is on time
- The time is worked out from the clock of the device, so it is right after the page has slept. When the app was closed, or the computer slept, for more than half an hour, the meeting is paused where it was last seen
STATES:
- Meeting: with no agenda, a button to write one
- Agendas: with none, a button that brings back the three from the start
- Past meetings: a line that says what is kept here, and a button to the timer
- Copying not allowed: the summary shows in a box to select
MINI: agendas, meetings, chosen, currency, view and run are kept with save(). The widget (the last five meetings, with how far over or under each was) is saved with save("widget") from finished meetings only, in keepMeetings().
DONE WHEN:
1. Start "Weekly catch-up": the clock counts down from 5:00 and the meeting ends 40 minutes from now
2. Stay 2 minutes too long on the first item: the clock says +2:00, Over time, and the end is 2 min later than planned
3. Finish the meeting: the summary shows 5:00 planned and 7:00 taken for the first item, and the copied text says the same
4. Remove a past meeting and press Undo: it is back; close the app and open it again: it is still there`;

export default {
  id: "meeting",
  name: "Meeting timer",
  description: "Keeps a meeting to its agenda, with a clock for each item and a summary at the end",
  icon: "clock",
  html,
  plan,
} satisfies ReadyPage;
