import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./retro.html?raw";

const plan = `APP: Look back - A board for a team to look back at a project and agree what to do next.
FOR: Teams, clubs and families who talk together about how something went, at one screen, after a project, a month or an event.
VIEWS:
- Board: one session with its three columns of notes, and what was agreed.
- Actions: everything agreed in any session, late ones first, and what is done.
- Sessions: every session by date, to open again.
STYLE: ${STYLES.retro}
FEATURES:
- Three columns for notes, What went well, What was hard and What we try next, whose names can be changed
- Each note has the initials of who wrote it and its votes, which can be taken back
- Drag a note to another column, or use its Move button
- Show the notes as written or with the most votes first
- Turn a note into an action with who does it and by when, and tick it off
- Sessions by date, with a line on the board when older actions are still open
- Copy the summary of a session as text
RULES:
- A new note goes at the end of its column with the name under Writing now. With Most votes first, notes with the same votes stay as written.
- An action is late from the day after its date. Late ones come first, then those of the next seven days, later ones, and those without a day.
- A new session starts without notes and takes the names of the columns from the last one.
- The summary lists the notes of each column by votes, then what was agreed.
STATES:
- Board: opens with one example session, marked as one, which goes when the person starts their own. Without any: Nothing to look back at yet.
- Actions: No actions yet. What you agree in a session is listed here until it is done.
- Sessions: No sessions yet. Each time you look back is kept here by its date.
MINI: sessions, with their notes and actions, are in localStorage "app:sessions" and the open one in "app:current". The widget (what is agreed and still open) is saved in tellMini(), only from the person's own sessions. Every change goes through change(), which can take it back.
DONE WHEN:
1. Start a session called Spring fair, write as Mira Olsen, and add a note under What was hard: it shows with MO.
2. Vote for it twice, move it to What we try next with Move, and turn it into an action for Jonas by tomorrow: it is under What we agreed and in Actions.
3. Tick it off: Actions says everything you agreed is done. Copy the summary: it has the note with 2 votes and the action as done. Close and open the app: all is still there.`;

export default {
  id: "retro", name: "Look back", icon: "chat", html, plan,
  description: "A board for a team to look back at a project and agree what to do next.",
} satisfies ReadyPage;
