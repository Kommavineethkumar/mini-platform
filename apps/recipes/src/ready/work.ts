// Ready-made recipes for the web, the calendar, the Board and code: chores that need no AI model. Data only; core.ts lists them
// with the other built-in ones.
//
// Each reads what an app has to say, then writes one note, or opens pages. A last step runs only `when` there is something, so
// a quiet week leaves no empty note. A step that may find its app missing or closed to it says `onFail: "carry"`, and
// `recipes.text.join.v1` leaves its part of the note out.
import type { Recipe } from "../core";

const BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes", SCHEDULE = "dev.mini.schedule", FOCUS = "dev.mini.focus", BOARD = "dev.mini.teamboard", MINI = "dev.mini.platform";
const DAYS_BACK = { name: "days", label: "Days to look back", type: "choice" as const, options: ["1", "7", "14", "30"], default: "7", required: true };
/** How many pages one run opens: more at once would bury the tabs that are open already. */
const PAGES = 15;

export const WORK: Recipe[] = [
  {
    id: "weekly-wrap-up",
    title: "My week in one note",
    description: "The meetings you had, your focus time, the to-dos you ticked and your finished Board tasks, in one note.",
    icon: "cal",
    category: "notes",
    inputs: [],
    prompt: "",
    steps: [
      { label: "Look at your meetings", action: "schedule.events.list.v1", input: { from: "{{weekAgo}}", to: "{{today}}", limit: 100 }, onFail: "carry" },
      { label: "Add up your focus time", action: "focus.session.digest.v1", input: { days: 7 }, onFail: "carry" },
      { label: "Find the to-dos you ticked", action: "notes.todos.ticked.v1", input: { since: "{{weekAgoMs}}" }, onFail: "carry" },
      { label: "Look at your Board", action: "teamboard.report.v1", input: { days: 7, assignee: "me" }, onFail: "carry" },
      {
        label: "Put the week together", action: "recipes.text.join.v1", input: { parts: [
          // Only what is over by now, and none that Schedule knows you were not part of.
          { heading: "Meetings", items: "{{steps.0.output.events}}", line: "- {{item.start}}: {{item.title}}", dateFields: ["start"], where: [{ field: "end", is: "before", value: "{{now}}" }, { field: "start", is: "after", value: "{{weekAgoMs}}" }, { field: "yours", is: "not", value: "false" }] },
          { heading: "Focus time", text: "{{steps.1.output.text}}", count: "{{steps.1.output.totals.completed}}" },
          { heading: "To-dos done", items: "{{steps.2.output.todos}}", line: "- {{item.text}} (in {{item.note}})" },
          { heading: "Board tasks done", items: "{{steps.3.output.done}}", line: "- {{item.title}}" },
        ] },
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "My week, up to {{date}}\n\n{{steps.4.output.text}}" }, when: { value: "{{steps.4.output.count}}", is: "some" } },
    ],
    apps: [SCHEDULE, FOCUS, BOARD, NOTES],
    actions: ["schedule.events.list.v1", "focus.session.digest.v1", "notes.todos.ticked.v1", "teamboard.report.v1", "recipes.text.join.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [5], at: "17:00" },
  },
  {
    id: "day-sheet",
    title: "Today on one page",
    description: "Today's meetings, the to-dos due by today and your Board tasks that are late or due soon, in one note.",
    icon: "note",
    category: "notes",
    inputs: [],
    prompt: "",
    steps: [
      { label: "Look at today's meetings", action: "schedule.events.list.v1", input: { from: "{{today}}", to: "{{today}}" }, onFail: "carry" },
      { label: "Find the to-dos that are due", action: "notes.todos.dated.v1", input: { from: "{{monthAgo}}", to: "{{today}}", today: "{{today}}" }, onFail: "carry" },
      { label: "Look at your Board", action: "teamboard.report.v1", input: { days: 1, assignee: "me" }, onFail: "carry" },
      {
        label: "Put the day together", action: "recipes.text.join.v1", input: { parts: [
          { heading: "Meetings", items: "{{steps.0.output.events}}", line: "- {{item.start}}: {{item.title}}", dateFields: ["start"], where: { field: "yours", is: "not", value: "false" } },
          { heading: "To-dos due", items: "{{steps.1.output.todos}}", line: "- {{item.due}}: {{item.text}} (in {{item.note}})", dateFields: ["due"] },
          { heading: "Late on the Board", items: "{{steps.2.output.overdue}}", line: "- {{item.title}}, was due {{item.due}}", dateFields: ["due"] },
          { heading: "Due on the Board today or tomorrow", items: "{{steps.2.output.soon}}", line: "- {{item.title}}, due {{item.due}}", dateFields: ["due"] },
        ] },
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "{{weekday}} {{date}}\n\n{{steps.3.output.text}}" }, when: { value: "{{steps.3.output.count}}", is: "some" } },
    ],
    apps: [SCHEDULE, BOARD, NOTES],
    actions: ["schedule.events.list.v1", "notes.todos.dated.v1", "teamboard.report.v1", "recipes.text.join.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "weekdays", at: "08:00" },
  },
  {
    id: "open-my-pages",
    title: "Open my usual pages",
    description: `Opens the web pages you list, each in its own tab. Up to ${PAGES} at a time. Keep Browser open for it.`,
    icon: "globe",
    category: "browser",
    inputs: [{ name: "pages", label: "Web pages", type: "text", multiline: true, required: true, placeholder: "One address on each line, like example.com" }],
    prompt: "",
    steps: [
      { label: "Read your list", action: "recipes.text.lines.v1", input: { text: "{{pages}}", kind: "web address", limit: PAGES } },
      { label: "Open the pages", action: "browser.open.v1", input: { url: "{{item}}" }, each: "{{steps.0.output.items}}", onFail: "carry" },
      { label: "Say what was left out", action: "platform.notify.v1", input: { text: "{{steps.0.output.note}}" }, when: { value: "{{steps.0.output.note}}", is: "some" } },
    ],
    apps: [BROWSER],
    actions: ["recipes.text.lines.v1", "browser.open.v1", "platform.notify.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "weekdays", at: "09:00" },
  },
  {
    id: "tabs-to-note",
    title: "Save my open tabs in a note",
    description: "Every open tab as a link in one note, so you can close them. Private tabs are never included.",
    icon: "bookmark",
    category: "browser",
    inputs: [],
    prompt: "",
    steps: [
      { label: "List your open tabs", action: "browser.tabs.export.v1", input: {} },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Open tabs, {{date}} at {{time}}\n\n{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.count}}", is: "some" } },
    ],
    apps: [BROWSER, NOTES],
    actions: ["browser.tabs.export.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
  },
  {
    id: "week-of-bookmarks",
    title: "This week's bookmarks as a reading list",
    description: "The pages you bookmarked in the last 7 days, as links in one note.",
    icon: "bookmark",
    category: "browser",
    inputs: [],
    prompt: "",
    steps: [
      { label: "Find this week's bookmarks", action: "browser.bookmarks.list.v1", input: { sinceMs: "{{weekAgoMs}}" } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Reading list, {{date}}\n\n{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.count}}", is: "some" } },
    ],
    apps: [BROWSER, NOTES],
    actions: ["browser.bookmarks.list.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [5], at: "17:00" },
  },
  {
    id: "pages-i-read",
    title: "Pages I read this week",
    description: "The pages you visited in the last 7 days, by day, as links in one note. Mini asks you before it reads your history.",
    icon: "reader",
    category: "browser",
    inputs: [],
    prompt: "",
    steps: [
      { label: "Look through your history", action: "browser.history.search.v1", input: { since: "{{weekAgoMs}}", limit: 200 } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Pages I read, up to {{date}}\n\n{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.text}}", is: "some" } },
    ],
    apps: [BROWSER, NOTES],
    actions: ["browser.history.search.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    // No schedule is offered: the question about your history needs you there.
  },
  {
    id: "focus-and-log",
    title: "Start a focus block and log it",
    description: "Starts the Focus timer and adds a line to your “Daily log” note, so you can see later what you worked on.",
    icon: "clock",
    category: "notes",
    inputs: [
      { name: "what", label: "What will you work on?", type: "text", required: true, placeholder: "Write the report" },
      { name: "minutes", label: "Minutes", type: "choice", options: ["15", "25", "50", "90"], default: "25", required: true },
    ],
    prompt: "",
    steps: [
      { label: "Start the timer", action: "focus.session.start.v1", input: { title: "{{what}}", minutes: "{{minutes}}" } },
      { label: "Add it to your daily log", action: "notes.append.v1", input: { title: "Daily log", heading: "{{date}}", text: "- {{time}} Focus, {{minutes}} minutes: {{what}}" } },
    ],
    apps: [FOCUS, NOTES],
    actions: ["focus.session.start.v1", "notes.append.v1"],
    mode: "ask",
    builtin: true,
  },
  {
    id: "board-update",
    title: "Write a Board update",
    description: "What was finished, what is late, what is due soon and what is not moving on the Board, as a note to share.",
    icon: "kanban",
    category: "team",
    inputs: [DAYS_BACK],
    prompt: "",
    steps: [
      { label: "Look at the Board", action: "teamboard.report.v1", input: { days: "{{days}}" } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Board update, {{date}}\n\n{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.count}}", is: "some" } },
    ],
    apps: [BOARD, NOTES],
    actions: ["teamboard.report.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [5], at: "16:00" },
  },
  {
    id: "what-i-committed",
    title: "What I committed",
    description: "The commits in this workspace's Git project, day by day in one note, ready for a standup or a time sheet.",
    icon: "code",
    category: "developer",
    inputs: [
      { name: "author", label: "Your name in Git", type: "text", placeholder: "Leave empty for everyone’s commits" },
      DAYS_BACK,
    ],
    prompt: "",
    steps: [
      { label: "Look through the commits", action: "platform.git.log.v1", input: { days: "{{days}}", author: "{{author}}" } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Commits, up to {{date}}\n\n{{steps.0.output.text}}" }, when: { value: "{{steps.0.output.count}}", is: "some" } },
    ],
    apps: [MINI, NOTES],
    actions: ["platform.git.log.v1", "notes.create.v1"],
    mode: "ask",
    builtin: true,
    suggested: { kind: "days", days: [5], at: "17:00" },
  },
];
