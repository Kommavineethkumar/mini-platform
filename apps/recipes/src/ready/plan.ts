// Ready-made recipes for one Board task and one Schedule event: chores that need no AI model. Data only; core.ts lists them with
// the other built-in ones.
//
// What Schedule, Board and Notes offer by themselves is left to them: the page a meeting's own notes go on ("Take notes"), its
// to-dos on the Board ("Add to-dos to Board"), a time set aside for a task ("Plan time") and a plain copy of one ("Duplicate").
// These do what takes more than one app, and stand well beside an event a routine waits for (../events.ts).
import type { Recipe } from "../core";

const NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule", FOCUS = "dev.mini.focus", BOARD = "dev.mini.teamboard";
const TASK = { name: "task", label: "Task", type: "task" as const, required: true };
const EVENT = { name: "event", label: "Event", type: "event" as const, required: true };
const readTask = { label: "Read the task", action: "teamboard.task.get.v1", input: { id: "{{task}}" } };
const readEvent = { label: "Read the event", action: "schedule.event.get.v1", input: { id: "{{event}}" } };
/** Where "Get ready for a meeting" writes, a day at a time. Also what it leaves out of the notes it finds. */
const READY_NOTE = "Get ready: {{steps.0.output.title}}";

type Plan = Omit<Recipe, "prompt" | "actions" | "mode" | "builtin"> & Partial<Pick<Recipe, "mode">>;
const plan = (r: Plan): Recipe => ({ ...r, prompt: "", actions: [...new Set(r.steps.map((s) => s.action))], mode: r.mode ?? "ask", builtin: true });

export const PLAN: Recipe[] = [
  plan({
    id: "task-note",
    title: "Start a note for a task",
    description: "Makes a note with what the task says and its steps as a checklist, ready to work in.",
    icon: "note",
    category: "team",
    inputs: [TASK],
    steps: [
      readTask,
      { label: "Put the note together", action: "recipes.text.join.v1", input: { parts: [
        { heading: "What it is about", text: "{{steps.0.output.about}}" },
        { heading: "To do", text: "{{steps.0.output.checklist}}" },
        { heading: "Notes", text: "Started on {{date}}." },
      ] } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "{{steps.0.output.title}}\n\n{{steps.1.output.text}}" } },
    ],
    apps: [BOARD, NOTES],
  }),
  plan({
    id: "task-focus",
    title: "Focus on a task and log it",
    description: "Starts the Focus timer for the task and adds a line to your “Daily log” note.",
    icon: "clock",
    category: "team",
    inputs: [TASK, { name: "minutes", label: "Minutes", type: "choice", options: ["15", "25", "50", "90"], default: "25", required: true }],
    steps: [
      readTask,
      { label: "Start the timer", action: "focus.session.start.v1", input: { title: "{{steps.0.output.title}}", minutes: "{{minutes}}", linkedTaskId: "{{task}}" } },
      { label: "Add it to your daily log", action: "notes.append.v1", input: { title: "Daily log", heading: "{{date}}", text: "- {{time}} Focus, {{minutes}} minutes: {{steps.0.output.title}}" } },
    ],
    apps: [BOARD, FOCUS, NOTES],
  }),
  plan({
    id: "task-next-week",
    title: "Do a task again next week",
    description: "Adds the same task to the Board with a date one week later and every step unticked. It asks you first.",
    icon: "refresh",
    category: "team",
    inputs: [TASK],
    steps: [
      readTask,
      // The Board may be a team's, so nothing is added to it without a yes: a run that can't ask leaves the step out and says so.
      { label: "Add it to the Board", action: "teamboard.task.create.v1", ask: true, input: { title: "{{steps.0.output.title}}", notes: "{{steps.0.output.notesAgain}}", due: "{{steps.0.output.nextWeek}}", assignee: "{{steps.0.output.person}}", labels: "{{steps.0.output.labels}}" } },
    ],
    apps: [BOARD],
    mode: "full",
  }),
  plan({
    id: "meeting-ready",
    title: "Get ready for a meeting",
    description: "Puts when it is, who is coming, your notes that mention it and what is still open about it on one page.",
    icon: "cal",
    category: "notes",
    inputs: [EVENT],
    steps: [
      readEvent,
      { label: "Find notes that mention it", action: "notes.search.v1", input: { query: "{{steps.0.output.title}}", limit: 20 }, onFail: "carry" },
      { label: "Find what is still open", action: "notes.todos.open.v1", input: { query: "{{steps.0.output.title}}", limit: 50 }, onFail: "carry" },
      { label: "Put the page together", action: "recipes.text.join.v1", input: { parts: [
        { text: "{{steps.0.output.text}}" },
        { heading: "Notes that mention it", items: "{{steps.1.output.notes}}", line: "- [[{{item.title}}]]", where: { field: "title", is: "not", value: READY_NOTE } },
        { heading: "Still open", items: "{{steps.2.output.todos}}", line: "- {{item.said}} (in {{item.noteTitle}})", where: { field: "noteTitle", is: "not", value: READY_NOTE } },
      ], level: 3 } },
      { label: "Write the page", action: "notes.append.v1", input: { title: READY_NOTE, heading: "{{steps.0.output.date}}", at: "top", replace: true, text: "{{steps.3.output.text}}" } },
    ],
    apps: [SCHEDULE, NOTES],
  }),
  plan({
    id: "meeting-follow-up",
    title: "Write a message after a meeting",
    description: "Starts a thank-you message in a note, with the to-dos from the meeting’s own notes, for you to finish and send.",
    icon: "mail",
    category: "notes",
    inputs: [EVENT],
    steps: [
      readEvent,
      { label: "Find the meeting’s notes", action: "notes.meeting.find.v1", input: { key: "{{steps.0.output.noteKey}}" } },
      { label: "Find its to-dos", action: "notes.todos.open.v1", input: { noteId: "{{steps.1.output.note.noteId}}", limit: 50 }, when: { value: "{{steps.1.output.note.noteId}}", is: "some" } },
      { label: "List what comes next", action: "recipes.text.join.v1", input: { parts: [{ items: "{{steps.2.output.todos}}", line: "- {{item.text}}" }], empty: "- " } },
      { label: "Write the message", action: "notes.create.v1", input: { text: "Message after {{steps.0.output.title}}\n\nHello {{steps.0.output.who}},\n\nThank you for the meeting on {{steps.0.output.date}}.\n\nWhat we agreed:\n- \n\nWhat comes next:\n{{steps.3.output.text}}\n\nPlease tell me if I left anything out." } },
    ],
    apps: [SCHEDULE, NOTES],
  }),
  plan({
    id: "meeting-reminder",
    title: "Remind me ahead of an event",
    description: "Shows you a reminder hours or days before it starts, in time to prepare. Mini has to be open for it.",
    icon: "bell",
    category: "other",
    inputs: [EVENT, { name: "before", label: "How long before", type: "choice", options: ["1 hour", "2 hours", "1 day", "2 days", "1 week"], default: "1 day", required: true }],
    steps: [
      { ...readEvent, input: { id: "{{event}}", before: "{{before}}" } },
      { label: "Set the reminder", action: "platform.reminder.set.v1", input: { text: "{{steps.0.output.title}}: {{steps.0.output.when}}", at: "{{steps.0.output.remindAt}}" }, when: { value: "{{steps.0.output.remindAt}}", is: "some" } },
    ],
    apps: [SCHEDULE],
  }),
];
