# Page checks

Do something on a page once, and Mini can do it again and say whether it still works. No model is used. Browser setting
`labsPageChecks`, off by default, with a row in Settings › Labs.

## How it works

- **Recording** (`apps/browser/src/pagecheck/record.ts`). The page has no way to call Mini, so the script (`page/agent.js`) keeps
  what happened in the page's `sessionStorage` and the Browser asks for it on a short timer. A click that leaves for another page
  of the same site is read there; one that leaves for another site can be lost, and an "Open" step stands in for it. A note stays
  in the page until the Browser says it has it, so an answer lost to a page that moves on loses no step.
- **Ending**. Stop, throwing it away, closing the tab and turning the switch off all take the script, its listeners and what waits in
  `sessionStorage` off the page. A page that is left stops listening at once, also when the browser keeps it for Back. When nobody
  asks for five minutes (the Browser was closed), the script ends by itself.
- **Steps** (`core/steps.ts`, `core/locate.ts`). Each element is kept with several ways to find it: test id, role and name, label,
  placeholder, id, text, path. Ids that look generated are left out.
- **Running** (`core/replay.ts`, `run.ts`). A step waits until its element is there, visible, enabled and still. Clicks and keys go
  through the engine's own input. When only a lower way finds exactly one element, the run goes on, says so, and offers to update
  the check; nothing changes without a press.
- **Results**. The last 20 runs of a check as small facts, and one picture: the last failure. It stays on this device.

- **Calls**. With [Calls this page makes](page-calls.md) on, a result names the calls that failed, and a check can say that none may.
- **Getting ready**. The bar says Recording only once the page has answered with the bar in place; until then it says to wait.

## What is never kept

Passwords, card fields, one-time codes and fields that look secret become "Your password goes here". On a run the person types it
(or takes it from the Vault where the Browser can fill), and Mini does not read it. A row of one-letter boxes and a
short number field called "Code" count as a one-time code; a typed card number counts as one whatever the field is called.
Query values that look like tokens are dropped, and an address that lets someone in (`/reset/…`, `/magic-link/…`) is not kept.
Titles, headings and messages that hold a code are left out. In console errors, what is named a token or a password is left out.
In a picture those fields and frames of other sites are covered; when the page can't say where they are, no picture is kept. The same
when the page moved while it was photographed. A value given for one run is named in the results, never printed.
Private tabs and agents' tabs can't be recorded.

## A failure as a task

- **Add a task…** under a failed result (`ui/TaskViews.tsx`, `task.ts`) opens a dialog with the title, the person's own words, the
  picture and the report as it will be sent. "Add task" puts the picture in Files (its Pictures folder), then sends the `create.task`
  intent, as "Mark up a page" does. Notes stay under Board's 10,000 characters: steps are left out in the middle, in words, never
  the failing step or the page's errors (`core/task.ts`).
- **Remembered** under `browser.pageChecks.task.<check id>`: the title, when, where it failed (`failedAt`, the run's own sentence) and,
  when Board took it, its id. While it is, the result shows "Task: …" in place of the button. "Add another task…" is in More only when
  the check fails at another place; the newest task is then the one remembered. It goes and comes back with the check, and is never in
  a copy or a file.
- **When it passes again** the result offers "Say so on the task", which adds one comment through `teamboard.task.comment.v1`. Nothing is
  posted without that press. After it, or after the offer is put away, the task is let go. A task another app took has no id: it is let go
  when the check passes.
- A task that waits for the person's answer in Requests is not remembered, since the Browser is not told what they answer.

## Who may ask

| Action | What it does |
| --- | --- |
| `browser.checks.list.v1` | Names, starting sites, named values and last results. Answered without an open Browser |
| `browser.checks.run.v1` | Runs one, needs an open Browser |
| `browser.checks.record.v1` | Starts recording, needs an open Browser |

The person, and Mini's own apps when no agent run is behind the call. Agents, outside assistants, tasks and other makers' apps are
refused for all three: the list too, since the names, sites and default values are something they could not read before.

## Limits

Nothing inside frames or closed shadow roots is recorded (the step list says so). Choosing files, pages that open in another tab,
and menus that only open on hover are not replayed.
