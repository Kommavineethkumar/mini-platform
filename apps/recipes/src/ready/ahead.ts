// Ready-made recipes for the days to come: one note to plan from, with no AI model. Data only; core.ts lists them with the other
// built-in ones. As in work.ts, an app that is missing leaves its part of the note out. The note is written all the same: it has
// a place to say what matters.
import type { Recipe } from "../core";

const NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule", BOARD = "dev.mini.teamboard";
const MEETINGS = { heading: "Meetings", items: "{{steps.0.output.events}}", line: "- {{item.start}}: {{item.title}}", sortBy: "start", dateFields: ["start"], where: { field: "yours", is: "not", value: "false" } };
const TODOS = { heading: "To-dos due", items: "{{steps.1.output.todos}}", line: "- {{item.due}}: {{item.text}} (in {{item.note}})", sortBy: "due", dateFields: ["due"] };

export const AHEAD: Recipe[] = [
  {
    id: "plan-tomorrow",
    title: "Plan tomorrow",
    description: "Tomorrow's meetings, the to-dos due by then and your late Board tasks, in one note to plan from.",
    icon: "cal",
    category: "notes",
    inputs: [{ name: "first", label: "The one thing to finish", type: "text", placeholder: "Send the invoice" }],
    prompt: "",
    steps: [
      { label: "Look at tomorrow's meetings", action: "schedule.events.list.v1", input: { from: "{{tomorrow}}", to: "{{tomorrow}}" }, onFail: "carry" },
      { label: "Find the to-dos due by then", action: "notes.todos.dated.v1", input: { from: "{{monthAgo}}", to: "{{tomorrow}}", today: "{{today}}" }, onFail: "carry" },
      { label: "Look at your Board", action: "teamboard.report.v1", input: { days: 1, assignee: "me" }, onFail: "carry" },
      {
        label: "Put the plan together", action: "recipes.text.join.v1", input: { parts: [
          MEETINGS, TODOS,
          { heading: "Late on the Board", items: "{{steps.2.output.overdue}}", line: "- {{item.title}}, was due {{item.due}}", dateFields: ["due"] },
          { heading: "Due on the Board by tomorrow", items: "{{steps.2.output.soon}}", line: "- {{item.title}}, due {{item.due}}", dateFields: ["due"] },
        ], empty: "No meetings, to-dos or Board tasks found for tomorrow." },
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Plan for {{tomorrowDate}}\n\n## The one thing to finish\n\n- [ ] {{first}}\n\n{{steps.3.output.text}}\n\n## Can wait\n\n- [ ] " } },
    ],
    apps: [SCHEDULE, BOARD, NOTES],
    actions: ["schedule.events.list.v1", "notes.todos.dated.v1", "teamboard.report.v1", "recipes.text.join.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "daily", at: "17:30" },
  },
  {
    id: "week-ahead",
    title: "My week ahead",
    description: "The next seven days in one note: your meetings and the to-dos in your notes that are due.",
    icon: "cal",
    category: "notes",
    inputs: [],
    prompt: "",
    steps: [
      { label: "Look at the week's meetings", action: "schedule.events.list.v1", input: { from: "{{today}}", to: "{{weekAhead}}", limit: 100 }, onFail: "carry" },
      { label: "Find the to-dos that are due", action: "notes.todos.dated.v1", input: { from: "{{monthAgo}}", to: "{{weekAhead}}", today: "{{today}}" }, onFail: "carry" },
      { label: "Put the week together", action: "recipes.text.join.v1", input: { parts: [MEETINGS, TODOS], empty: "No meetings or to-dos found for these seven days." } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Week from {{date}}\n\n## This week I want to\n\n- [ ] \n\n{{steps.2.output.text}}" } },
    ],
    apps: [SCHEDULE, NOTES],
    actions: ["schedule.events.list.v1", "notes.todos.dated.v1", "recipes.text.join.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [1], at: "08:30" },
  },
];
