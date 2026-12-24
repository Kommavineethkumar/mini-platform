// The ready-made apps as Start shows them: a name, what is in each, and the asks that fit it next. Small, because Start loads it with
// its first frame; the apps themselves (work.ts, home.ts, compose.ts) are read when one is used.
import type { AppHeader } from "../app/format";
import { WORK_STARTERS } from "../examples";

export interface ReadyApp {
  id: string;
  name: string;
  /** A symbol of the kit or of the app symbols (core/appIcon.ts). */
  icon: string;
  /** What is in it, a few words each. */
  has: readonly string[];
  /** The words for the box, for a version of the person's own. */
  text: string;
  /** Asks offered once the app is open: each adds something it does not have yet. */
  next: readonly string[];
}

const brief = (label: string) => WORK_STARTERS.find((s) => s.label === label)?.text ?? "";

/** The six on the cards of Start, by the picture on the card. */
export const READY_CARDS = {
  tracker: "tracker", desk: "desk", leave: "leave", follow: "follow", customers: "customers", decisions: "decisions",
} as const;

export const READY: readonly ReadyApp[] = [
  { id: "tracker", name: "Project tracker", icon: "kanban", text: brief("Project tracker"),
    has: ["A board by status, and a list with search", "A page for each project with its tasks", "A widget and reminders for what is due"],
    next: ["Add a budget to each project and show what is left", "Show who has the most open tasks", "Let me save the tasks as a file"] },
  { id: "desk", name: "Request desk", icon: "support", text: brief("Request desk"),
    has: ["Open requests, the most urgent first", "A list for one person, and one for what is finished", "Notes on each request, and reminders"],
    next: ["Add a chart of finished requests per week", "Let me attach a photo to a request", "Add a kind to each request, like Computer or Building"] },
  { id: "leave", name: "Team leave", icon: "cal", text: brief("Team leave"),
    has: ["Who is away this week, and a month calendar", "The days each person has left", "A widget with who is away next"],
    next: ["Add public holidays that do not count as days off", "Warn me when two people are away on the same day", "Allow half days"] },
  { id: "follow", name: "Meeting follow-ups", icon: "check", text: brief("Meeting follow-ups"),
    has: ["Everything still open, late ones first", "A page for each meeting with its notes", "A reminder on the day something is due"],
    next: ["Let me copy a meeting's follow-ups as text", "Add a type to each meeting", "Show how many follow-ups each person has"] },
  { id: "customers", name: "Customer list", icon: "users", text: brief("Customer list"),
    has: ["A list with search, and a board by stage", "Dated notes on a page for each customer", "Who to contact this week, with reminders"],
    next: ["Add the value of each customer and a total by stage", "Bring in customers from a file", "Add birthdays"] },
  { id: "decisions", name: "Decision log", icon: "book", text: brief("Decision log"),
    has: ["Every decision with its reason, newest first", "Search every word, and filter by topic", "A reminder to look at a decision again"],
    next: ["Let me print a decision", "Link a decision to the one it replaces", "Add who agreed and who did not"] },
  { id: "equipment", name: "Equipment log", icon: "box", text: "An equipment log that shows who has what and when it is due back. Keep each item with its kind, label and notes, and every loan with who has it and its dates. Show what is out now with late ones first, let me tick something when it is back, and give each item a page with everyone who had it. Remind me when something is due back.",
    has: ["What is out now, late ones first", "A page for each item with who had it", "A reminder when something is due back"],
    next: ["Add a photo to each item", "Show how often each item is borrowed", "Print a label for each item"] },
  { id: "hiring", name: "Hiring tracker", icon: "hire", text: "A hiring tracker for the people who apply to work with us. Keep each candidate with their role, stage, score and next step, and dated notes. Give me a board by stage, a list I can search and filter by role, and a page for each candidate. Show the next steps of this week and remind me on the day.",
    has: ["A board by stage", "Notes and a score for each candidate", "The next steps of this week, with reminders"],
    next: ["Let me keep a CV with each candidate", "Add the questions I ask everyone", "Show how many people applied for each role"] },
  { id: "content", name: "Content calendar", icon: "announce", text: "A content calendar for what we publish. Keep each post with its channel, date, status, owner and text. Show the month on a calendar, a board from idea to published, and a list I can search and filter by channel. Remind me on the day a post goes out.",
    has: ["The month on a calendar", "A board from idea to published", "A reminder on the day a post goes out"],
    next: ["Count the posts in each channel this month", "Add a picture to each post", "Write a first draft of a post with AI"] },
  { id: "shopping", name: "Shopping list", icon: "cart", text: "A shopping list I can sort by aisle and tick off as I go",
    has: ["Type a thing, and it finds its aisle", "Tick things off as you go", "A widget with what is left to buy"],
    next: ["Keep a list of what I buy every week", "Add a price to each thing and a total", "Let me have a list for each shop"] },
  { id: "budget", name: "Monthly budget", icon: "wallet", text: "A monthly budget that adds up what I spend in each category",
    has: ["Spent and left this month, by category", "Every expense, with search", "A widget with what is left"],
    next: ["Add income, so I can see what I save", "Add costs that come back every month", "Compare this month with the last one"] },
  { id: "reading", name: "Reading log", icon: "book", text: "A reading log with books I want to read, am reading and have finished",
    has: ["Shelves to drag books between", "Stars and thoughts for each book", "How many you finished each month"],
    next: ["Add a goal for the year", "Add the number of pages", "Keep quotes from each book"] },
];

export const readyById = (id: string | undefined): ReadyApp | undefined => READY.find((r) => r.id === id);

/** What the first step of the chat says for an app that was opened ready-made. It is how such an app is known again later. */
export const readyAsk = (name: string): string => `Use the ready-made ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
export const READY_SAY = "Your app is ready. It shows a few examples, which go when you add something of your own.";
/** The ready-made app a history started from, if it did. */
export const readyFrom = (turns: readonly { ask: string }[]): ReadyApp | undefined => READY.find((r) => readyAsk(r.name) === turns[0]?.ask);

/** One ready-made app, written out: its page, its header and the plan kept with it. */
export async function makeReady(id: string): Promise<{ html: string; header: AppHeader; plan: string }> {
  const [{ composeApp, planOf }, { WORK }, { HOME }] = await Promise.all([import("./compose"), import("./work"), import("./home")]);
  const spec = [...WORK, ...HOME].find((s) => s.id === id);
  if (!spec) throw new Error("This ready-made app is not here any more.");
  return { ...composeApp(spec), plan: planOf(spec) };
}
