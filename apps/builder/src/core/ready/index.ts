// The ready-made apps as Start, the list of all of them (ui/ReadyShelf.tsx) and Mini's launcher show them: a name, what is in each, and
// the asks that fit it next. Small, because Start loads it with its first frame; the apps themselves (work.ts, home.ts, people.ts,
// trade.ts, upkeep.ts, compose.ts) are read when one is used or pictured.
import type { AppHeader } from "../app/format";
import { HOME_STARTERS, WORK_STARTERS } from "../examples";
import type { ReadyPage } from "./made";
import { TEAMS } from "./teams";
import { TOOLS } from "./tools";

export const READY_GROUPS = ["Work", "Team", "Customers and sales", "Home", "Learning"] as const;
export type ReadyGroup = (typeof READY_GROUPS)[number];

export interface ReadyApp {
  id: string;
  name: string;
  /** Where it stands in the list of all of them. */
  group: ReadyGroup;
  /** Other words a person may look for it with. */
  find: string;
  /** A symbol of the kit or of the app symbols (core/appIcon.ts). */
  icon: string;
  /** What is in it, a few words each. */
  has: readonly string[];
  /** The words for the box, for a version of the person's own. */
  text: string;
  /** Asks offered once the app is open: each adds something it does not have yet. */
  next: readonly string[];
}

const brief = (label: string) => [...WORK_STARTERS, ...HOME_STARTERS].find((s) => s.label === label)?.text ?? "";

/** The six on the cards of Start, by the picture on the card. */
export const READY_CARDS = {
  tracker: "tracker", desk: "desk", leave: "leave", follow: "follow", customers: "customers", decisions: "decisions",
} as const;

/** The ones that keep a list of things, each written from a spec (spec.ts). */
const LISTS: readonly ReadyApp[] = [
  { id: "tracker", name: "Project tracker", group: "Work", find: "projects tasks to do plan status kanban deadline", icon: "kanban", text: brief("Project tracker"),
    has: ["A board by status, and a list with search", "A page for each project with its tasks", "A widget and reminders for what is due"],
    next: ["Add a budget to each project and show what is left", "Show who has the most open tasks", "Show the tasks of all projects on a calendar"] },
  { id: "desk", name: "Request desk", group: "Team", find: "requests tickets help it support maintenance office", icon: "support", text: brief("Request desk"),
    has: ["Open requests, the most urgent first", "Photos and notes on each request, and reminders", "Requests that come back every week or month"],
    next: ["Add a chart of finished requests per week", "Show how long each request took", "Add a kind to each request, like Computer or Building"] },
  { id: "leave", name: "Team leave", group: "Team", find: "holidays vacation days off absence sick away calendar", icon: "cal", text: brief("Team leave"),
    has: ["Who is away this week, and a month calendar", "The days each person has left, half days and public holidays too", "What is left of the year before, brought over"],
    next: ["Say on which days each person works", "Warn me when two people are away on the same day", "Give each time off a kind, like sick or holiday"] },
  { id: "follow", name: "Meeting follow-ups", group: "Team", find: "actions minutes notes agreed to do", icon: "check", text: brief("Meeting follow-ups"),
    has: ["Everything still open, late ones first", "A page for each meeting with its notes and papers", "Follow-ups that come back, and a reminder on the day"],
    next: ["Let me copy a meeting's follow-ups as text", "Add a type to each meeting", "Show how many follow-ups each person has"] },
  { id: "customers", name: "Customer list", group: "Customers and sales", find: "clients contacts sales leads crm people", icon: "users", text: brief("Customer list"),
    has: ["A list with search, and a board by stage", "Dated notes and papers on a page for each customer", "Who to contact this week, with reminders"],
    next: ["Add the value of each customer and a total by stage", "Show the customers I have not spoken to for a month", "Add birthdays"] },
  { id: "accounts", name: "Customer accounts", group: "Customers and sales", find: "success renewals renew health churn risk clients account managers meetings follow-ups cs", icon: "growth",
    text: "For a team that looks after its customers. Keep each account with who looks after it, its health (good, watch, at risk) and why, who to call, what they buy with the day it renews and its worth a year, meetings with what was said, and follow-ups with who and by when. Show accounts at risk first, what renews next, late follow-ups first, and who nobody spoke to for 30 days.",
    has: ["Accounts at risk first, with why and when you last spoke", "Meetings with what was agreed, who does it and by when", "What renews next and its worth, back by itself a year later"],
    next: ["Add a score for how happy each customer is, with a chart", "Show the renewals of each month and their worth", "Add the steps every new customer goes through"] },
  { id: "decisions", name: "Decision log", group: "Work", find: "choices reasons why record", icon: "book", text: brief("Decision log"),
    has: ["Every decision with its reason and papers, newest first", "Search every word, and filter by topic", "A reminder to look at a decision again"],
    next: ["Let me print a decision", "Link a decision to the one it replaces", "Add who agreed and who did not"] },
  { id: "equipment", name: "Equipment log", group: "Work", find: "borrow lend loans tools keys library returned", icon: "box", text: brief("Equipment log"),
    has: ["What is out now, late ones first", "A page for each item with photos and who had it", "A reminder when something is due back"],
    next: ["Show what each item cost and what it all is worth", "Show how often each item is borrowed", "Print a label for each item"] },
  { id: "hiring", name: "Hiring tracker", group: "Team", find: "candidates recruiting applicants interviews cv", icon: "hire", text: brief("Hiring tracker"),
    has: ["A board by stage", "A CV, notes and a score for each candidate", "The next steps of this week, with reminders"],
    next: ["Add when each interview is, and with whom", "Add the questions I ask everyone", "Show how many people applied for each role"] },
  { id: "content", name: "Content calendar", group: "Work", find: "posts social media marketing publish newsletter blog", icon: "announce", text: brief("Content calendar"),
    has: ["The month on a calendar", "A board from idea to published, with pictures", "Posts that come back every week, and reminders"],
    next: ["Count the posts in each channel this month", "Show who has the most posts to write", "Write a first draft of a post with AI"] },
  { id: "shopping", name: "Shopping list", group: "Home", find: "groceries supermarket buy food", icon: "cart", text: brief("Shopping list"),
    has: ["Type a thing, and it finds its aisle", "What you buy every week comes back by itself", "A widget with what is left to buy"],
    next: ["Show what I buy most often", "Add a price to each thing and a total", "Let me have a list for each shop"] },
  { id: "budget", name: "Monthly budget", group: "Home", find: "money expenses spending costs categories", icon: "wallet", text: brief("Monthly budget"),
    has: ["Spent and left this month, by category", "Costs that come back every month, and what is still to pay", "A widget with what is left"],
    next: ["Add income, so I can see what I save", "Split a cost with someone I live with", "Compare this month with the last one"] },
  { id: "reading", name: "Reading log", group: "Learning", find: "books library shelf stars", icon: "book", text: brief("Reading log"),
    has: ["Shelves to drag books between", "Stars and thoughts for each book", "How many you finished each month"],
    next: ["Add a goal for the year", "Add the number of pages", "Keep quotes from each book"] },
  { id: "jobsearch", name: "Job search", group: "Work", find: "applications career vacancy interview offer cv apply", icon: "deal",
    text: "A tracker for my job search. Keep each job with its company, stage, the day I applied, the next step with a date, a link to the advert and what I know about it, and dated notes. Give me a board by stage, a list of next steps with late ones first, and a list I can search and filter. Remind me on the day of each next step.",
    has: ["A board from interested to offer", "The next step for each job, with reminders", "A page for each job with its advert, your letter and dated notes"],
    next: ["Add who I spoke to at each company", "Add the pay of each job and let me sort by it", "Show how many jobs I applied for each week"] },
  { id: "goals", name: "Goals", group: "Work", find: "okr objectives key results quarter targets progress kpi", icon: "target",
    text: "Goals for each quarter with their key results. Keep each goal with its quarter, who looks after it and why it matters, and key results with a target and where they stand now. Show this quarter's goals with how far each one is, let me update a key result quickly, and keep dated notes and earlier quarters.",
    has: ["This quarter's goals, with how far each one is", "Key results with a target, and dated notes", "Earlier quarters to look back at"],
    next: ["Remind me every Monday to update the key results", "Show a chart of how far each goal was each week", "Let one key result count more than another"] },
  { id: "visits", name: "Site visits", group: "Work", find: "inspection checks photos building safety maintenance property audit facilities faults repairs", icon: "camera",
    text: "A log of visits to the places I look after. Keep each place with its address, contact and how often to check it, each visit with its date, result, what I saw and photos, and what has to be fixed with who, by when and photos. Let me plan a visit, and sign off or send back what somebody fixed. Show what is still to fix with late ones first, when each place needs its next visit, and remind me.",
    has: ["Each visit with its result and photos", "What is still to fix, and what waits to be signed off", "When each place needs its next visit"],
    next: ["Add a list of things to check on every visit", "Let me print a visit with its photos", "Add who the visit was with, and let them sign"] },
  { id: "contracts", name: "Suppliers and contracts", group: "Work", find: "vendors renewal cancel notice subscriptions agreement expiry", icon: "bank",
    text: "A list of our suppliers and contracts. Keep each supplier with who to call, and each contract with its cost a year, the day it renews, the days of notice and the signed papers. Work out the last day to cancel, show what to decide in the next 90 days, let me choose keep or cancel, and remind me a week before that day.",
    has: ["The last day to cancel each contract, worked out", "What to decide in the next 90 days, with reminders", "A page for each supplier with who to call"],
    next: ["Show what we pay each month", "Tell me two weeks before the last day to cancel", "Add who in the team looks after each supplier"] },
  { id: "rota", name: "Shift rota", group: "Team", find: "volunteers schedule roster staff hours shifts cover", icon: "clock",
    text: "A shift rota for my team. Keep each person with their phone and when they can work, and each shift with its start, hours and who has it. Show the next 7 days day by day, a month calendar, the shifts nobody has yet, and the hours each person has. Do not let one person have two shifts at the same time.",
    has: ["The next 7 days, copied to next week with one press", "Shifts that still need somebody", "The hours each person has"],
    next: ["Swap a shift between two people", "Add a break to each shift that does not count as hours", "Print the rota for the wall"] },
  { id: "feedback", name: "Bugs and feedback", group: "Team", find: "issues ideas feature requests suggestions complaints votes reports", icon: "chat",
    text: "A list of what people tell us is broken or missing. Keep each report with its kind, the part it is about, who said it, details, photos, a status and how many people asked. Show what most people asked for first with a button for one more, a board by status, dated notes, and search and filters by kind and part.",
    has: ["What most people asked for, first", "One press when somebody else asks too", "A board by status, photos and notes"],
    next: ["Add how much work each one is", "Show how many came in each week", "Write a kind answer to the person with AI"] },
  { id: "stock", name: "Shop stock", group: "Customers and sales", find: "inventory list store warehouse supplies products running low order count", icon: "shop",
    text: "A stock list for my shop. Keep each item with its kind, how many there are, the number that counts as low, its price, where it is and who to order it from. Let me add or take one with a press, show what is running low by who to order from, what the stock is worth by kind, and search and filter it.",
    has: ["Every item with photos, and + and − beside its number", "What is running low, by who to order from", "What your stock is worth, by kind"],
    next: ["Keep a history of what came in and went out", "Show what each supplier's items are worth", "Print labels with the name and price"] },
  { id: "orders", name: "Orders and deliveries", group: "Customers and sales", find: "sales shipping parcels customers paid send dispatch catering", icon: "truck",
    text: "A tracker for orders and deliveries. Keep each order with its customer, address, delivery day, status and whether it is paid, and the items in it with amounts and prices that add up to a total. Give me a board by status, what goes out today and next, and a list I can search and filter. Remind me on the day.",
    has: ["A board from new to delivered", "Standing orders that come back every week", "What goes out today, and what is not paid"],
    next: ["Print a note to put in the box", "Show what I sold most this month", "Pick the customer from a list I keep"] },
  { id: "hours", name: "Client hours", group: "Customers and sales", find: "timesheet time tracking invoice freelance rate billing work log", icon: "timer",
    text: "A log of the hours I work for clients. Keep each client with an hourly rate and notes, and each piece of work with its client, date, hours and whether it is invoiced. Work out what there is to invoice in all and for each client, let me tick work off when it is invoiced or all of a client's at once, and search and filter it.",
    has: ["What to invoice, in all and by client", "Your work with its hours, ticked off when invoiced", "A page for each client with their rate"],
    next: ["Add a timer that fills in the hours", "Print the work of one client for an invoice", "Add costs to invoice, like travel"] },
  { id: "guests", name: "Guest list", group: "Home", find: "wedding party event invitations rsvp replies tables seating dinner birthday", icon: "ticket",
    text: "A guest list for an event. Keep each guest or family with how many they are, whether they are coming, what they eat, their table and how to reach them, and each table with its seats. Count how many are coming, show who has not answered, who has no table and what to tell the kitchen, and the seats left at each table.",
    has: ["Who is coming, and who still has to answer", "Tables with the seats left", "What everyone eats, for the kitchen"],
    next: ["Add the presents, and who has been thanked", "Print name cards for the tables", "Add costs for each guest"] },
  { id: "members", name: "Members and fees", group: "Team", find: "club society choir band sports school parents membership subscription dues paid treasurer contact list", icon: "card",
    text: "A list of the members of our group. Keep each member with their group, whether they are a member, trying it out or have left, phone, email, parent or carer, the day they joined, a fee of their own if it is not the usual one, and notes, and each term with its first day and fee. Let me tick off who has paid for a term, and show who still has to pay, how many have paid for each term and what came in.",
    has: ["Everybody, with how to reach them", "Who still has to pay for the term, ticked off as they do", "How many have paid for each term, and what came in"],
    next: ["Add birthdays, and remind me a day before", "Add who may be called in an emergency", "Print the list of one group"] },
  { id: "plants", name: "Plant care", group: "Home", find: "garden water watering flowers balcony houseplants", icon: "plant",
    text: "A plant care app. Keep each plant with where it stands, how many days it can wait for water, when it was last watered, its light, what it likes and photos, and dated notes. Show which plants need water now and in the next 3 days, let me tick one when it is watered, and remind me on the day.",
    has: ["Which plants need water today", "What each one likes, with photos and notes", "A reminder on the day"],
    next: ["Add when to feed each plant", "Water less often in winter", "Show the photos of a plant over time"] },
  { id: "lessons", name: "Lesson planner", group: "Learning", find: "teacher students classes tutor music school homework course", icon: "school",
    text: "A lesson planner for my students. Keep each student with what they learn, their level, contact and goal, and each lesson with its day, time, topic, what to practise and how it went. Show the lessons coming up day by day, a month calendar, what was taught, and a page for each student. Remind me of the lessons of the day.",
    has: ["Lessons coming up, also ones that come back every week", "What each student worked on and practises", "A page for each student with their goal"],
    next: ["Show how many lessons I taught each month", "Count the lessons a student has paid for", "Add a group of students to one lesson"] },
];

export const READY: readonly ReadyApp[] = [...LISTS, ...TEAMS, ...TOOLS];

export const readyById = (id: string | undefined): ReadyApp | undefined => READY.find((r) => r.id === id);

/** What the first step of the chat says for an app that was opened ready-made. It is how such an app is known again later. */
export const readyAsk = (name: string): string => `Use the ready-made ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
export const READY_SAY = "Your app is ready. It shows a few examples, which go when you add something of your own.";
/** The same for one that starts with nothing in it, or that shows no examples. */
export const READY_SAY_EMPTY = "Your app is ready to use. Try it here, and change what you like.";
/** The ready-made app a history started from, if it did. */
export const readyFrom = (turns: readonly { ask: string }[]): ReadyApp | undefined => READY.find((r) => readyAsk(r.name) === turns[0]?.ask);

/** A name no app of the person's has yet: "Team leave", "Team leave 2". */
export function readyName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${name} ${n}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/** Words that say nothing about which app is meant: "an app for stock". */
const FILLER = new Set("a an the my our for to of and or with app apps list tracker log make made new create ready-made".split(" "));
/** The ready-made apps for what was typed, the best first: every word has to be in its name or its other words. Nothing typed: all. */
export const findReady = (query: string): readonly ReadyApp[] => findIn(READY, query);
/** The same among any list of them, the person's own starters (core/starters.ts) included. */
export function findIn<T extends Pick<ReadyApp, "name" | "find" | "has"> & { group: string }>(from: readonly T[], query: string): readonly T[] {
  const all = query.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  // "a list" means nothing here, so its words count only when there are no others.
  const said = all.filter((w) => !FILLER.has(w));
  const words = said.length ? said : all;
  if (!words.length) return from;
  const score = (r: T) => {
    const name = ` ${r.name.toLowerCase()}`, more = ` ${r.find} ${r.group.toLowerCase()} ${r.has.join(" ").toLowerCase()}`;
    let n = 0;
    for (const w of words) {
      // "customers" finds "customer list", and "stoc" what is still being typed.
      const stem = ` ${w.length > 3 ? w.replace(/s$/, "") : w}`;
      const at = name.includes(stem) ? 3 : ` ${r.find.toLowerCase()}`.includes(stem) ? 2 : more.includes(stem) ? 1 : 0;
      if (!at) return 0;
      n += at;
    }
    return n;
  };
  return from.map((r) => ({ r, n: score(r) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.r);
}

/** The page of a tool, a game or an app for a team. Each is a file of its own, so one that is used brings no other. */
const PAGES: Readonly<Record<string, () => Promise<{ default: ReadyPage }>>> = {
  meeting: () => import("./pages/meeting"), mood: () => import("./pages/mood"), price: () => import("./pages/price"), quiz: () => import("./pages/quiz"),
  retro: () => import("./pages/retro"), score: () => import("./pages/score"), wheel: () => import("./pages/wheel"), workout: () => import("./pages/workout"),
  till: () => import("./pages/till"), register: () => import("./pages/register"), sums: () => import("./pages/sums"),
  room: () => import("./pages/room"), kitchen: () => import("./pages/kitchen"), palette: () => import("./pages/palette"),
  invoice: () => import("./pages/invoice"), split: () => import("./pages/split"), habits: () => import("./pages/habits"),
  launch: () => import("./pages/launch"), starters: () => import("./pages/starters"), incident: () => import("./pages/incident"), runsheet: () => import("./pages/runsheet"),
  access: () => import("./pages/access"),
  purchases: () => import("./pages/purchases"),
  interviews: () => import("./pages/interviews"),
  signoffs: () => import("./pages/signoffs"),
  legal: () => import("./pages/legal"),
  campaigns: () => import("./pages/campaigns"),
  articles: () => import("./pages/articles"),
  courses: () => import("./pages/courses"),
  support: () => import("./pages/support"),
  helpers: () => import("./pages/helpers"),
  oncall: () => import("./pages/oncall"),
  frontdesk: () => import("./pages/frontdesk"),
  sitelog: () => import("./pages/sitelog"),
  homes: () => import("./pages/homes"),
  hotel: () => import("./pages/hotel"),
  garage: () => import("./pages/garage"),
  jobs: () => import("./pages/jobs"),
  clientwork: () => import("./pages/clientwork"),
  clienttrips: () => import("./pages/clienttrips"),
  notices: () => import("./pages/notices"),
  matches: () => import("./pages/matches"),
  rooms: () => import("./pages/rooms"),
  research: () => import("./pages/research"),
  roadmap: () => import("./pages/roadmap"),
  samples: () => import("./pages/samples"),
  machines: () => import("./pages/machines"),
  branches: () => import("./pages/branches"), daily: () => import("./pages/daily"), shifts: () => import("./pages/shifts"),
};
const pageOf = async (id: string): Promise<ReadyPage> => {
  const page = PAGES[id];
  if (!page) throw new Error("This ready-made app is not here any more.");
  return (await page()).default;
};

/** One ready-made app, written out: its page, its header and the plan kept with it. */
export async function makeReady(id: string): Promise<{ html: string; header: AppHeader; plan: string }> {
  if (PAGES[id]) {
    const [{ composePage }, page] = await Promise.all([import("./made"), pageOf(id)]);
    return { ...composePage(page), plan: page.plan };
  }
  const [{ composeApp, planOf }, { SPECS }] = await Promise.all([import("./compose"), import("./specs")]);
  const spec = SPECS.find((s) => s.id === id);
  if (!spec) throw new Error("This ready-made app is not here any more.");
  return { ...composeApp(spec), plan: planOf(spec) };
}
