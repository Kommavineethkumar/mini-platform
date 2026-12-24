# Live board: the Agent thinks on a Canvas board while it works

Date: 2026-12-11
Status: approved design (behaviour). Architecture section is filled in from the code survey before implementation starts.

Changed 2026-12-23: a task is drawn on the board of the chat it runs in, which is private to its owner, and a shared board is a choice (DECISIONS D82). The drawing can hold the whole picture of the work as cards (`doc.board`, `ui/boardkit`).

## 1. What it is

While the Agent works on a task, the left pane shows the Agent and the right pane shows a Canvas board that the Agent draws on. The board is a working surface the Agent thinks on, and a status display second. The Agent sits on the board as a participant, with its own cursor and colour. Anyone on the board can edit it. The Agent sees those edits, weighs them the way a sensible teammate would, and either follows them or says on the board why it is not following them.

## 2. Which tasks get a board

- Since 2026-12-24 the person decides, with a **Chat | Canvas** switch on each chat. A chat starts on Chat, where no board is started or opened, and stays on the side it was left. The lines below describe the Automatic setting, which is no longer the default ("Only when I ask" is).
- The Agent decides. A task with several steps, or one whose direction might change, gets a board and the right pane opens with it. A quick one-step task gets none.
- A task that starts without a board can gain one partway through if it turns out bigger than it looked.
- The person can always override: Canvas on any running task starts the drawing, and Chat stops it while the work continues.
- A setting holds the default: Live board: Automatic / Always / Only when I ask.

## 3. Which board

- If the person points at a board, the Agent uses it.
- Otherwise the Agent picks an existing board that clearly belongs to the task, or creates a new one in the task's workspace or project.
- When the Agent picks a board itself, it says which one and why in the task pane, with a one-click "Use a new board instead".
- Each task draws inside its own labelled frame. Only edits inside that frame, or wired into it, steer that task.
- Related tasks can share a board. Over time the board becomes a knowledge base: each task has its frame, and frames, findings and ideas are connected across tasks.
  - A new task that relates to an earlier one is placed beside it and linked to the step, finding or idea it follows from.
  - A finished task's frame stays as a record and can be linked to by later tasks.
  - The Agent may read other frames on the board as background for its own task. It only draws in its own frame, plus the links that join its frame to others.

## 4. What the Agent draws

The style is not fixed per task. It changes whenever the work needs it:

- a full plan laid out up front when the job is well understood,
- growing step by step when the Agent is exploring,
- one step expanded into detail (files touched, commands run, findings) when that step gets complicated, and collapsed again afterwards.

Every step shows one of: not started, in progress, done, holding, waiting for the owner, skipped.

Everything on the board shows who it came from: the Agent, or a named person.

## 5. The Agent's own ideas

The Agent adds its own thinking as it goes, the way a person scribbles in the margin of their own plan.

| Idea | What the Agent does |
| --- | --- |
| Small, inside the task (skip a step, reorder two steps) | Acts on it and marks the flow "Changed because…" |
| Bigger: changes the scope, costs real extra time, or can't be undone | Posts an idea note beside the flow and keeps to the current plan until someone wires the note into the flow or replies to it |
| Not part of this task | Parks it under "Noticed along the way" and leaves it alone |

## 6. Other people's edits

Who made the edit does not decide the outcome. The Agent assesses each edit on its merits: is this actually the right thing to do? The test is not whether the edit helps finish the task.

| Assessment | What the Agent does |
| --- | --- |
| Sound | Redraws the flow to include it and carries on in the new direction |
| Unsound | Stays on its path, restores the flow, and pins a note to the edited shape saying what is wrong and why it is not going that way |
| Sound, but outside the task or hard to undo | Marks it "Waiting for the owner" and leaves the decision to the person who started the task, because the Agent is working with that person's access |
| An edit to a finished step | Treats it as "redo this differently" and assesses it the same way, including declining if undoing costs more than it gains |

The Agent restores the flow in the open, as another participant would: its cursor moves, the shape goes back, and the note stays. It never silently reverts.

## 7. When the Agent notices and acts on edits

There is no fixed reaction time. Edits reach the Agent as they happen; when it acts on each one is its own judgement, as it would be for a person in the middle of something.

- The Agent keeps working while it considers an edit. It never stops everything because the board changed.
- It decides how soon to deal with an edit from what the edit touches and where the work is heading:
  - an edit to the step it is on, or to a step it is about to start, is looked at straight away;
  - an edit to a step further off can wait until the Agent reaches a natural pause;
  - an edit that would make the current work pointless is looked at straight away, even mid-step.
- An edit the Agent has seen but not yet considered is marked "Seen" on the board, so the person knows it was not missed.
- One hard rule sits under the judgement: a step that can't be undone (deleting data, sending a message, merging, deploying) does not start while an edit that touches it is unconsidered. That step is marked "Holding: checking a change". Other work carries on.
- If the assessment ends in "Waiting for the owner", that step and everything that depends on it waits; independent work carries on.
- An edit that arrives after a step that can't be undone has already started cannot stop it. The Agent says so in a note on the board.

## 8. When the task finishes

- The Agent marks the flow complete, leaves its notes in place and leaves the board.
- The board stays editable like any other board. Edits no longer steer anything.
- "Continue from this board" starts a follow-up task that reads the board as it now stands, including what people added since. The follow-up gets its own frame, linked to the one it continues.
- Idea notes that were never picked up stay visible as open suggestions.

## 9. Out of scope for the first version

- The Agent editing other tasks' frames.
- More than one Agent working inside the same frame at once.
- Voice or chat steering through the board (the existing task pane covers this).

## 10. Architecture

### 10.1 What the code survey found

- Canvas has one team board per workspace or project: the collab room `canvas` (`apps/canvas/src/collab.ts`, `CANVAS_ROOM`). There is no list of boards. Personal copies are `canvas.copy.<id>` rooms and are not shared.
- A collab room belongs to one app. The Agent cannot write Canvas's room, and Canvas's headless worker cannot reach a team room. The only writer available is a Canvas view that is open.
- Shapes carry no author. Each collab entry carries `by` and `at` for its last write, and a per-field sequence number.
- Canvas already turns a graph into laid-out shapes in one undoable change (`graphBoard.ts`, `graph/layout.ts`) and already records board history (`history.ts`).
- The Agent already has a plan (`PlanArtifact`, `PlanStep`, `plan_step_update`), a checklist (`todo`, `todo_update`), steering (`core/control.ts`, `agent.run.steer.v1`), a risk class per tool call (`core/permissions.ts`, `classifyActionRisk`) and a way to open another app in a pane (`ui/common.tsx`, `openView`).
- Steering aborts the model's reply in flight. That is wrong for board edits, which must not stop the work, so board edits get their own inbox.

### 10.2 Consequences for sections 2 and 3

- "The board" in the first version is the board of the workspace or project the task belongs to. Each task gets its own frame on it. This is the shared, connected board of section 3.
- "Point at a board" means choosing which workspace's or project's board to use.
- "Use a new board instead" needs Canvas to support more than one team board per workspace. That is phase 5 and is built only if the collab layer allows extra team rooms for one app; otherwise it is reported as not possible yet, and not faked with a personal copy.
- The board is drawn by the Canvas pane on the device where the task runs. If that pane is closed, drawing stops and the work continues; reopening the pane catches the board up. This matches "Close board".

### 10.3 The contract between the two apps

All payloads are plain JSON. The Agent owns the desired state; Canvas owns the shapes.

**`LiveBoardDoc`** (the Agent's desired state for one task's frame):

```ts
type StepStatus = "todo" | "doing" | "done" | "holding" | "waiting_owner" | "skipped";
interface LiveBoardDoc {
  v: 1;
  task: string;                 // run id; the frame's stable key
  title: string;
  owner?: string;               // display name of the person who started the task
  status: "active" | "complete";
  steps: Array<{
    id: string; text: string; status: StepStatus;
    after?: string[];           // step ids this one follows; omitted = follows the previous step
    detail?: string[];          // lines shown when expanded
    expanded?: boolean;
    changed?: string;           // "Changed because…" mark
    adopt?: string;             // ShapeId of a person's shape this step takes over ("follow")
  }>;
  ideas?: Array<{ id: string; text: string; from?: string }>;
  noticed?: Array<{ id: string; text: string }>;
  notes?: Array<{ id: string; on: string; text: string; kind: "declined" | "late" | "info" }>; // on = step id or edit id
  links?: Array<{ from: string; toTask: string; toStep?: string; label?: string }>;
  focus?: string;               // step id where the Agent's cursor sits
}
```

**Canvas actions** (declared in the Canvas manifest, `handler: ui`):

- `canvas.liveboard.apply.v1`, side effect `local`.
  Input `{ doc: LiveBoardDoc, resolve?: Array<{ edit: string, verdict: "seen" | "follow" | "decline" | "owner", note?: string }>, board?: { ws?: string, prj?: string } }`.
  Output `{ applied: boolean, frame?: string, link?: string }`.
  Canvas reconciles the frame for `doc.task` to match `doc`: it creates, updates and removes only the shapes it wrote for that task, lays out new steps, and never touches shapes people made unless a step `adopt`s one. `resolve` settles edits: `seen` shows the "Seen" mark; `follow` clears the mark; `decline` puts the Agent's shapes back, unwires a person's added shape from the flow (the shape stays) and pins `note` to it; `owner` shows "Waiting for the owner".
- `canvas.liveboard.read.v1`, side effect `none`.
  Input `{ task?: string, board?: { ws?: string, prj?: string } }`. Output `{ frames: Array<{ task: string, title: string, status: string, outline: string }> }`. The outline is the frame's flow as indented text, including people's shapes, each line marked with who made it. Used for background reading and "Continue from this board".

**Agent action** (declared in the Agent manifest):

- `agent.run.board.v1`. Input `{ task: string, link?: string, edits: Array<{ id: string, by: { id: string, name: string }, at: number, kind: "add" | "change" | "remove" | "connect" | "disconnect", step?: string, shape?: string, before?: string, after?: string, near?: string[] }> }`. Output `{ seen: string[] }`. Delivered once per edit `id`. Text in `before` and `after` is other people's writing and is handled as untrusted data, as board bots already do.

**Limits** (both manifests declare them; a call that breaks one is refused whole, and the Agent's writer swallows a refusal, so each sender keeps to them):

- Ids. `doc.task` (the run id, `run_<uuid>`), step, idea, noticed and note ids, `after`, `focus`, `links.from`, `toTask`, `toStep` and the `read` input `task` are 1 to 64 of `A-Z a-z 0-9 . _ :` and `-`. A model-chosen step id (`board_draw`) is checked against it, and so is a "Continue from" task id before it becomes a link. Edit ids (`agent.run.board.v1`, and `resolve.edit`) are 1 to 200 of the same characters; Canvas leaves out an edit whose id does not fit. `adopt` is at most 64 characters (a longer shape id is never adopted); `notes.on` and `resolve.edit` at most 256.
- Counts. `steps` 150 (the Agent keeps to 60), `after` 150, `detail` 50 (the Agent: 12), `ideas`, `noticed`, `notes`, `links` 50 each (the Agent: 20, 20, 40, 20), `resolve` 200. `edits` 200 per call: Canvas sends more edits in further calls. `near` 20, each 200 characters.
- Text. `title`, `owner`, `ideas.from`, `links.label` 200 characters; step `text`, `detail` lines, `changed` and the other texts 4000 (the Agent sends at most 300, notes 500); `before` and `after` 2000, cut by Canvas; `step` and `shape` 200.
- `owner` and `board` (`ws`, `prj`) are optional; `board` absent means the task's own workspace or project. `link` is optional.
- Verdicts. Canvas is sent `seen`, `follow`, `decline` or `owner`. `later` is the model's own answer to an edit (`board_respond`) and is never sent: the edit stays `seen` until it is settled.

**Bookkeeping room.** Canvas keeps a team room `canvas-liveboard` beside the board. It records, per task: the frame id, which shape belongs to which step id, the sequence number of the Agent's last write to each shape, pending edits and their marks, and the Agent's cursor position (`focus`). This gives three things without changing the shape model:

- who made what: a shape listed there was made by the Agent; anything else in the frame was made by the person in the entry's `by`;
- edit detection: a listed shape whose sequence number has moved, a listed shape that is gone, or an unlisted shape or connector in the frame, is a person's edit;
- the Agent's cursor and colour, shown to everyone on the board from the `focus` entry.

### 10.4 Inside the Agent

- `core/liveboard/` holds the doc for a run, built from the plan and checklist and changed by two new virtual tools:
  - `board_draw`: the model adds, expands, collapses, reorders or marks steps, posts ideas and "noticed" items, and links to other tasks' frames. This is how the style changes at any time.
  - `board_respond`: the model answers an edit with `follow`, `decline` (with the reason), `owner`, or `later`.
- Plan and checklist changes update the doc without the model having to redraw.
- The edit inbox is filled by `agent.run.board.v1`. Edits are shown to the model at the next tool boundary as an untrusted "board changes" block. The model's reply in flight is not aborted.
- Hold rule, in the tool gate: a call whose risk class is `destructive`, `send_publish` or `write_external` does not run while an edit is unanswered or answered `later`. The step is marked `holding`, the edits are shown to the model, and the call is retried after they are answered. `owner` verdicts ask the task's owner through the existing approval path.
- A run cannot finish with unanswered edits; they are shown and answered first.
- Whether a run gets a board: the setting (Automatic, Always, Only when I ask). In Automatic, a board starts when the run has a plan or a checklist of three or more steps, or when the model calls `board_draw`.

### 10.5 Inside the Agent's view

- The board opens beside the task with `openView(..., slot: "pane")`.
- The task pane shows which board is in use and why, the Chat | Canvas switch, and after the run "Continue from this board".
- The setting lives with the Agent's other settings. The feature sits behind a Labs switch until it has been through an end-to-end run.

## 11. Build phases

Each phase ends with type-check, lint and tests passing.

1. **Canvas side.** `canvas-liveboard` room, the two actions, reconciling a doc into a frame, who-made-what marks, the Agent's cursor, edit detection and delivery to `agent.run.board.v1`, restore and note on decline.
2. **Agent core.** The doc, `board_draw`, `board_respond`, the inbox action, showing edits without aborting, the hold rule, the finish rule, the setting.
3. **Agent view.** The pane, the controls, the "which board and why" line, "Continue from this board", the Labs switch.
4. **Together.** Contract docs, catalog hashes, a two-person end-to-end run.
5. **Separate boards**, if the collab layer allows it.

Phases 1 and 2 are built in parallel against the contract in 10.3.

## 12. How we will know it works

- Unit tests for edit triage (what is looked at now, what waits, what holds a step).
- Unit tests for the board writer (plan to shapes, status changes, frame per task, links between frames).
- A UI test of the Agent pane with a board beside it.
- A two-person end-to-end run: a person and a teammate edit the board during a real task; one edit is followed, one is declined with a note, one waits for the owner, and a step that can't be undone holds while an edit is checked.
