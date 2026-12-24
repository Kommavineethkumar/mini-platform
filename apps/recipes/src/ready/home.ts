// Ready-made recipes for the home and for life around it, from the everyday apps (Chores, Bills, Cookbook, ...). They need no AI
// model. Data only; core.ts lists them with the other built-in ones.
//
// They only read those apps and write one note: nothing is paid, sent, marked or ordered. Money and people stay as private as
// their app keeps them: phone numbers, addresses and booking codes are never asked for. The everyday apps are installed one by
// one, so a recipe that puts several together says `onFail: "carry"` on each and leaves out the part of one that is not here.
import type { Recipe, RecipeStep } from "../core";
import { IF_ANY, listNote, ready } from "./tidy";

const NOTES = "dev.mini.notes", BELONGINGS = "dev.mini.belongings", BILLS = "dev.mini.bills", CHORES = "dev.mini.chores", COOKBOOK = "dev.mini.cookbook", HABITS = "dev.mini.habits";
const KEEP_IN_TOUCH = "dev.mini.keepintouch", SCHEDULE = "dev.mini.schedule", SHARED = "dev.mini.sharedcosts", SPENDING = "dev.mini.spending", TRIPS = "dev.mini.trips";

const JOIN = "recipes.text.join.v1";
/** Its headings stand under the heading of the note they go in ("The latest list"). */
const UNDER = { level: 3 } as const;
/** Written only when a part before it, joined by step `n` (0-based), has something in it. */
const ifJoined = (n: number): Pick<RecipeStep, "when"> => ({ when: { value: `{{steps.${n}.output.count}}`, is: "some" } });
/** The same as `listNote`, from the text that step `n` put together. */
const joinedNote = (n: number, title: string, label: string): RecipeStep =>
  ({ label, action: "notes.append.v1", input: { title, heading: "The latest list", text: `Looked on {{date}}.\n\n{{steps.${n}.output.text}}`, replace: true }, ...ifJoined(n) });
const chores = (n: number, heading: string) => ({ heading, items: `{{steps.${n}.output.chores}}`, line: "- {{item.name}}, {{item.when}}" });

export const HOME: Recipe[] = [
  ready({
    id: "week-at-home",
    title: "My week at home",
    description: "What the next 7 days hold at home, in one note. Chores, bills, dinners, birthdays and things to return.",
    icon: "cal",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at your chores", action: "chores.list.v1", input: { filter: "soon" }, onFail: "carry" },
      { label: "Look at your bills", action: "bills.upcoming.v1", input: { days: 7 }, onFail: "carry" },
      { label: "Look at the dinners you planned", action: "cookbook.week.needs.v1", input: { days: 7 }, onFail: "carry" },
      { label: "Look for birthdays and other dates", action: "keepintouch.coming.v1", input: { days: 7 }, onFail: "carry" },
      { label: "Look for things to return", action: "belongings.coming.v1", input: {}, onFail: "carry" },
      {
        label: "Put the week together", action: JOIN, input: { parts: [
          chores(0, "Chores"),
          { heading: "Bills", text: "{{steps.1.output.text}}", count: "{{steps.1.output.count}}" },
          { heading: "Dinners", items: "{{steps.2.output.meals}}", line: "- {{item.name}}, {{item.when}}" },
          { heading: "Birthdays and dates", items: "{{steps.3.output.coming}}", line: "- {{item.text}}" },
          // A warranty is told of 60 days ahead, too early for a week: "Things to return or claim soon" has those.
          { heading: "To return or get back", items: "{{steps.4.output.coming}}", line: "- {{item.name}}: {{item.text}}", where: { field: "kind", is: "not", value: "warranty" } },
        ] },
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "My week at home, from {{date}}\n\n{{steps.5.output.text}}" }, ...ifJoined(5) },
    ],
    apps: [CHORES, BILLS, COOKBOOK, KEEP_IN_TOUCH, BELONGINGS, NOTES],
    suggested: { kind: "days", days: [0], at: "17:00" },
  }),
  ready({
    id: "bills-next-week",
    title: "Bills due in the next 7 days",
    description: "What is due and what it comes to, in one note. Also what to cancel in time. It pays nothing.",
    icon: "bell",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at your bills", action: "bills.upcoming.v1", input: { days: 7 } },
      listNote("Bills to pay", "Write them in one note"),
    ],
    apps: [BILLS, NOTES],
    suggested: { kind: "days", days: [1], at: "09:00" },
  }),
  ready({
    id: "shopping-for-week",
    title: "Shopping list for the dinners I planned",
    description: "All you need to buy, in one note with boxes to tick. Adds what is still on your shopping list in Cookbook.",
    icon: "list",
    category: "other",
    inputs: [{ name: "days", label: "Days to shop for", type: "choice", options: ["3", "5", "7", "14"], default: "7", required: true }],
    steps: [
      { label: "Add up what to buy", action: "cookbook.shopping.needed.v1", input: { days: "{{days}}" } },
      listNote("Shopping list", "Write it in one note"),
    ],
    apps: [COOKBOOK, NOTES],
    suggested: { kind: "days", days: [6], at: "09:00" },
  }),
  ready({
    id: "chores-this-week",
    title: "Chores for this week",
    description: "What is due now and before Monday, in one note.",
    icon: "check",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at your chores", action: "chores.list.v1", input: {} },
      {
        label: "Put this week’s in a list", action: JOIN, input: { parts: [
          { ...chores(0, "Due now"), where: { field: "status", is: "equals", value: "due" } },
          { ...chores(0, "Later this week"), where: [{ field: "status", is: "not", value: "due" }, { field: "status", is: "not", value: "paused" }, { field: "due", is: "before", value: "{{weekEndMs}}" }] },
        ], ...UNDER },
      },
      joinedNote(1, "Chores this week", "Write them in one note"),
    ],
    apps: [CHORES, NOTES],
    suggested: { kind: "days", days: [1], at: "08:00" },
  }),
  ready({
    id: "people-to-greet",
    title: "People to say hello to",
    description: "Who you haven’t talked to for a while, in one note. Also the birthdays of the next 30 days.",
    icon: "chat",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at who you keep in touch with", action: "keepintouch.coming.v1", input: { days: 30 } },
      {
        label: "Put them in a list", action: JOIN, input: { parts: [
          { heading: "Time to say hello", items: "{{steps.0.output.hello}}", line: "- {{item.name}}, {{item.lastText}}", where: { field: "lastText", is: "some" } },
          { heading: "Not talked to yet", items: "{{steps.0.output.hello}}", line: "- {{item.name}}", where: { field: "lastText", is: "none" } },
          { heading: "Birthdays and dates", items: "{{steps.0.output.coming}}", line: "- {{item.text}}" },
        ], ...UNDER },
      },
      joinedNote(1, "People to say hello to", "Write them in one note"),
    ],
    apps: [KEEP_IN_TOUCH, NOTES],
    suggested: { kind: "days", days: [6], at: "10:00" },
  }),
  ready({
    id: "return-or-claim",
    title: "Things to return or claim soon",
    description: "What to return or claim in time, in one note. Also warranties that end soon and what you lent.",
    icon: "tag",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at your belongings", action: "belongings.coming.v1", input: {} },
      { label: "Put them in a list", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.coming}}", line: "- {{item.name}}: {{item.text}}" } },
      joinedNote(1, "Things to return or claim", "Write them in one note"),
    ],
    apps: [BELONGINGS, NOTES],
    suggested: { kind: "days", days: [1], at: "09:00" },
  }),
  ready({
    id: "before-my-trip",
    title: "Get ready for my next trip",
    description: "What to pack, plan and pay before you go, in one note. Also what is on your schedule in those days.",
    icon: "map",
    category: "other",
    inputs: [],
    steps: [
      { label: "Find your next trip", action: "trips.next.v1", input: {} },
      { label: "Look at your schedule for those days", action: "schedule.events.list.v1", input: { from: "{{steps.0.output.trip.from}}", to: "{{steps.0.output.trip.to}}", limit: 100 }, when: { value: "{{steps.0.output.trip.from}}", is: "some" }, onFail: "carry" },
      { label: "Look for bills until you are back", action: "bills.upcoming.v1", input: { days: "{{steps.0.output.daysLeft}}" }, when: { value: "{{steps.0.output.daysLeft}}", is: "some" }, onFail: "carry" },
      { label: "Look at your chores", action: "chores.list.v1", input: { filter: "soon" }, ...IF_ANY, onFail: "carry" },
      {
        label: "Put it together", action: JOIN, input: { parts: [
          { heading: "Still to do", text: "{{steps.0.output.todo}}" },
          { heading: "Still to pack", text: "{{steps.0.output.packing}}" },
          { heading: "Plan", text: "{{steps.0.output.plan}}" },
          { heading: "On your schedule in those days", items: "{{steps.1.output.events}}", line: "- {{item.start}}: {{item.title}}", dateFields: ["start"], where: { field: "yours", is: "not", value: "false" } },
          { heading: "Bills until you are back", text: "{{steps.2.output.text}}", count: "{{steps.2.output.count}}" },
          chores(3, "Chores to think of"),
        ] }, ...IF_ANY,
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "{{steps.0.output.trip.name}}, get ready\n\n{{steps.0.output.text}}\n\n{{steps.4.output.text}}" }, ...IF_ANY },
    ],
    apps: [TRIPS, SCHEDULE, BILLS, CHORES, NOTES],
  }),
  ready({
    id: "money-this-month",
    title: "This month’s money on one page",
    description: "Spending, bills and who owes whom, in one note. It moves no money.",
    icon: "chart",
    category: "other",
    inputs: [],
    steps: [
      { label: "Add up what you spent", action: "spending.month.v1", input: { limit: 1 }, onFail: "carry" },
      { label: "Look at the bills still to come", action: "bills.list.v1", input: {}, onFail: "carry" },
      { label: "See who owes whom", action: "sharedcosts.owed.v1", input: {}, onFail: "carry" },
      {
        label: "Put the month together", action: JOIN, input: { parts: [
          { heading: "Spent", text: "{{steps.0.output.text}}", count: "{{steps.0.output.count}}" },
          { heading: "Bills", text: "{{steps.1.output.summary}}", count: "{{steps.1.output.toCome.count}}" },
          { heading: "Who owes whom", text: "{{steps.2.output.text}}", count: "{{steps.2.output.count}}" },
        ] },
      },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Money this month, up to {{date}}\n\n{{steps.3.output.text}}" }, ...ifJoined(3) },
    ],
    apps: [SPENDING, BILLS, SHARED, NOTES],
    suggested: { kind: "days", days: [6], at: "11:00" },
  }),
  ready({
    id: "habits-this-week",
    title: "How my habits went this week",
    description: "How often you did each one, in the note “My habits”. The newest week is on top.",
    icon: "refresh",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at your habits", action: "habits.list.v1", input: {} },
      { label: "Put them in a list", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.habits}}", where: { field: "status", is: "equals", value: "active" }, line: "- {{item.name}}: {{item.week.done}} of {{item.week.of}}" } },
      { label: "Add them to “My habits”", action: "notes.append.v1", input: { title: "My habits", heading: "Week up to {{date}}", at: "top", replace: true, text: "{{steps.1.output.text}}" }, ...ifJoined(1) },
    ],
    apps: [HABITS, NOTES],
    suggested: { kind: "days", days: [0], at: "19:00" },
  }),
];
