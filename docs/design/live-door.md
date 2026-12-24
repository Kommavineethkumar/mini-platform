# Live sessions at the top of Mini

Labs: **Live sessions at the top of Mini** (Creative setting `labsLiveDoor`, off by default). Code: `apps/creative/src/liveDoor.ts`
(what the entry says, pure) and `apps/creative/src/LiveDoorBand.tsx` (keeps it in Mini's top band through `mini.activities`).

## What a person sees

Creative is open in a pane they have put aside, or in a window behind another. A session in their workspace goes live. At
the top of Mini, one quiet entry appears: **Retro is live**, *Brainstorm · set up by Ana*, a countdown to when it ends, and
**Join**. Pressing Join brings Creative forward, straight into Retro.

- **One door, not many.** Three sessions on at once are one entry, "3 sessions are live", with the first two as named doors
  ("Join Retro", "Back to Design crit") and up to four rows when it is opened. The band never fills up with Creative.
- **Back to where you were.** If they were in a session and looked away, it comes first, as **Back to Retro** with Go back.
- **Waves.** Sessions that go live close together arrive as one change (600 ms, never more than 1.2 s from the first), the
  way Doorway lets people step in a beat apart rather than flicker in.
- **Ghosts.** When a session's time is up, the entry says "Retro has ended" for six seconds before it goes, as Doorway keeps
  someone who left. A session someone removes early just goes. One that runs over inside those seconds is a return.
- **New, then calm.** A session that went live in the last two minutes sits forward in the band; after that the entry steps
  back (priority low) and waits.
- **Closed stays closed.** If they close the entry, it stays away until another session goes live.
- **Never twice.** While Creative is in view, its own list and session already say all of this, so the entry steps aside at
  once, with no "ended" words.

Nobody else sees the entry, and nothing is written to any room.

## Where it went past the reference

The "Apps made together" prototype shows live sessions inside the app. This takes the same moment out to Mini itself, so a
session you would have missed while working elsewhere is one press away, and it carries Doorway's manners (waves, ghosts,
returns) to the door of the room rather than only to the people inside it.

## Limits

- It works while Creative is open somewhere (a parked pane or a background window). If Creative is closed, Mini drops its
  activities and the entry goes with it.
- Starting a new session from the top band needs Creative to declare an action anyone (including the agent) could call, so
  it is not part of this lab yet.
