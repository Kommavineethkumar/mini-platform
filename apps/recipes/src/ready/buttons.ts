// Ready-made buttons (the Buttons tab): each joins two or more apps, asks for what only the person knows, and uses what one step
// made in the next. Adding one keeps it as the person's own recipe, to change as they like. They need no AI model, send nothing
// out, and everything they write can be taken back with Undo. Data only.
import type { ButtonTone } from "../button";
import { asButton } from "../button";
import type { Recipe } from "../core";
import { ready } from "./tidy";

const NOTES = "dev.mini.notes", FOCUS = "dev.mini.focus", SCHEDULE = "dev.mini.schedule", COUNTDOWNS = "dev.mini.countdowns", SPENDING = "dev.mini.spending", BROWSER = "dev.mini.browser", HABITS = "dev.mini.habits";

const own = (r: Parameters<typeof ready>[0], tone: ButtonTone): Recipe => {
  const { builtin: _, ...rest } = ready(r);
  return asButton(rest, tone, 0);
};

export const READY_BUTTONS: readonly Recipe[] = [
  own({
    id: "button-deep-work", title: "Start deep work", icon: "clock", category: "other",
    description: "Starts a focus timer for one thing and writes in your daily log when you began.",
    inputs: [
      { name: "task", label: "What will you work on?", type: "text", required: true, placeholder: "The quarterly report" },
      { name: "minutes", label: "Minutes", type: "choice", options: ["25", "50", "90"], default: "50", required: true },
    ],
    steps: [
      { label: "Start the timer", action: "focus.session.start.v1", input: { title: "{{task}}", minutes: "{{minutes}}" } },
      { label: "Write it in your daily log", action: "notes.append.v1", input: { title: "Daily log", heading: "{{date}}", text: "- {{time}} Focus, {{steps.0.output.session.durationMin}} minutes: {{steps.0.output.session.title}}" } },
    ],
    apps: [FOCUS, NOTES],
  }, "violet"),
  own({
    id: "button-plan-it", title: "Plan it", icon: "cal", category: "other",
    description: "Puts something on your Schedule and a to-do to get ready for it in your notes.",
    inputs: [
      { name: "what", label: "What is it?", type: "text", required: true, placeholder: "Call with the bank" },
      { name: "day", label: "Which day?", type: "day", required: true },
      { name: "time", label: "Starts at", type: "choice", options: ["09:00", "10:00", "11:00", "12:00", "14:00", "15:00", "16:00", "17:00", "18:00"], default: "10:00", required: true },
    ],
    steps: [
      { label: "Put it on your Schedule", action: "schedule.event.create.v1", input: { title: "{{what}}", date: "{{day}}", time: "{{time}}" } },
      { label: "Add a to-do to get ready", action: "notes.todo.add.v1", input: { text: "Get ready for {{steps.0.output.title}} {{day}}" } },
    ],
    apps: [SCHEDULE, NOTES],
  }, "blue"),
  own({
    id: "button-spent", title: "I spent something", icon: "bag", category: "other",
    description: "Adds it to Spending and keeps a line of it in a note, with the category Spending chose.",
    inputs: [{ name: "spent", label: "How much, and on what?", type: "text", required: true, placeholder: "12.50 lunch" }],
    steps: [
      { label: "Add it to Spending", action: "spending.add.v1", input: { text: "{{spent}}" } },
      { label: "Keep a line in your notes", action: "notes.append.v1", input: { title: "Spending diary", heading: "{{date}}", text: "- {{steps.0.output.entry.what}}: {{steps.0.output.entry.amount}} {{steps.0.output.entry.currency}} ({{steps.0.output.entry.category}})" } },
    ],
    apps: [SPENDING, NOTES],
  }, "green"),
  own({
    id: "button-read-later", title: "Read it later", icon: "bookmark", category: "browser",
    description: "Bookmarks a page and adds it to your reading list as a to-do.",
    inputs: [
      { name: "page", label: "Page address", type: "url", required: true },
      { name: "why", label: "What is it about?", type: "text", required: true, placeholder: "How bees find their way" },
    ],
    steps: [
      { label: "Bookmark the page", action: "browser.bookmark.add.v1", input: { url: "{{page}}", title: "{{why}}" } },
      { label: "Add it to your reading list", action: "notes.append.v1", input: { title: "Reading list", text: "- [ ] [{{why}}]({{page}})" } },
    ],
    apps: [BROWSER, NOTES],
  }, "teal"),
  own({
    id: "button-big-day", title: "Count down to a day", icon: "star", category: "other",
    description: "Starts a countdown, puts the day on your Schedule and notes how long there is to go.",
    inputs: [
      { name: "what", label: "What is coming up?", type: "text", required: true, placeholder: "Our trip to Lisbon" },
      { name: "day", label: "Which day?", type: "day", required: true },
    ],
    steps: [
      { label: "Start the countdown", action: "countdowns.add.v1", input: { name: "{{what}}", date: "{{day}}" } },
      { label: "Put the day on your Schedule", action: "schedule.event.create.v1", input: { title: "{{what}}", date: "{{day}}" } },
      { label: "Write it in your notes", action: "notes.append.v1", input: { title: "Coming up", text: "- {{steps.0.output.countdown.text}}" } },
    ],
    apps: [COUNTDOWNS, SCHEDULE, NOTES],
  }, "pink"),
  own({
    id: "button-wrap-up", title: "Wrap up my day", icon: "moon", category: "other",
    description: "Writes the habits you did and the to-dos still open in your daily log, with a line of your own.",
    inputs: [{ name: "line", label: "How did today go?", type: "text", required: true, placeholder: "Got the report out" }],
    steps: [
      { label: "Look at today’s habits", action: "habits.today.v1", input: {} },
      { label: "List the ones you did", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.habits}}", where: { field: "today.state", is: "equals", value: "done" }, line: "  - {{item.name}}", empty: "  - None today" } },
      { label: "Look for to-dos still open", action: "notes.todos.open.v1", input: { limit: 10 } },
      { label: "Write it in your daily log", action: "notes.append.v1", input: { title: "Daily log", heading: "{{date}}", text: "- {{time}} {{line}}\n- Habits done:\n{{steps.1.output.text}}\n- To-dos still open: {{steps.2.output.count}}" } },
    ],
    apps: [HABITS, NOTES],
  }, "amber"),
];
