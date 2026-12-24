# Getting ready for a meeting, and what comes of it

Schedule and the Agent. Code: `apps/schedule/src/meetingBrief.ts`, `meetingSteps.ts`, `MeetingStepsDialog.tsx`, `useAgentOn.ts`;
`apps/agent/src/core/meetingOffer.ts`, `ui/MeetingOffer.tsx`; the routine is `meeting-brief` in `apps/recipes/src/ready/starts.ts`.

## What a person can do

- An event with other people on it has **Prepare me**. The Agent opens beside it and says who is coming, what was written last time, what is
  still open with them and what to bring up. Only the person sees it.
- After it ended, and when it has notes, the button is **Find next steps**. The chat then shows a card, and **Look them over** opens a list in
  Schedule: tasks for Board, events for Schedule, people for People. They tick, change and press **Add**.
- The same can be asked in any chat: "prepare me for my next meeting", "what came of the review?".
- **Have a short brief before each meeting** in Recipes does it by itself, as a note. It is off until they turn it on.

## What holds

- **Both actions only read.** `schedule.meeting.brief.v1` and `schedule.meeting.steps.v1` have `sideEffect: none`. What adds something is the
  press on Add in Schedule, so no mode of the Agent, Full included, adds a meeting's next steps by itself.
- **People go by id.** The brief gives each person's id. A typed name counts as somebody only when one person has all of it. Otherwise the
  brief says who it could be, and the list says "Choose…" and can't be added until they do.
- **Only what is the person's own starts ticked.** A task for somebody else, one already on the Board and one whose words are not in the notes
  start without a tick, and the last says so. Under the list stands who will see it.
- **Nobody on the event hears of it.** Nothing is sent. A person goes to People as a filled-in form that they save.
- **Only me events stay closed** to the Agent unless the person lets Chat read them, or lets recipes for a routine. The title of one is never
  written into a task on the team's Board.
- What could not be read (Notes or Board missing or failing) is said in `missing`, and never read as "nothing there".
