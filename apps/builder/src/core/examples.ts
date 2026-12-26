// The hub's three example sentences (portal.html, BLD-03 and "From sentence to app"). Kept apart so the describe bar, which loads with
// Builder's first frame, can show them without pulling in the sentence-to-app module.

/** The examples under a describe box: a short label for the chip and the sentence it puts in the box. */
export const EXAMPLES: readonly { label: string; text: string }[] = [
  { label: "Timer", text: "A focus timer that logs my sessions and tells me when one ends" },
  { label: "Snippets", text: "A snippet shelf my team can copy from" },
  { label: "Standup bot", text: "A standup bot that asks everyone at 09:30 and posts one summary" },
];

/**
 * The starters on Builder's Start screen: tools for work, each a brief for the box that is full enough for an app with several
 * screens (what it keeps, its screens, search and filter, editing, and a widget or a reminder where one helps). `gives` is the
 * card's one line of what you get. Every one works for one person alone. An app's records can be shared with a workspace
 * (docs/design/builder-team-data.md), so a starter may be for a team, but never needs others to be of use. Kept apart from EXAMPLES, which the describe bar and From sentence to
 * app share with the hub. `picture` names the drawing of that app on its card (ui/StarterPictures.tsx).
 */
export type StarterPictureName = "tracker" | "desk" | "leave" | "follow" | "customers" | "decisions";
export const WORK_STARTERS: readonly { label: string; icon: string; picture: StarterPictureName; gives: string; text: string }[] = [
  { label: "Project tracker", icon: "kanban", picture: "tracker", gives: "Projects and what is due",
    text: "A project tracker for the work I look after. Keep each project with its owner, status, due date and notes, and a list of tasks inside it. Give me a board by status, a list I can search and filter by owner, and a page for each project where I can edit everything. Show how many tasks are due this week in a widget." },
  { label: "Request desk", icon: "list", picture: "desk", gives: "Requests and who has them",
    text: "A request desk my team can use together. Keep each request with who asked, what they need, how urgent it is, who is on it, its status and a due date. Show open requests with the most urgent first, a view of mine, search and filters by person or status, and open one to edit it and add notes. Keep finished requests on their own page, and remind me when one is due." },
  { label: "Team leave", icon: "cal", picture: "leave", gives: "Who is away and when",
    text: "A team leave calendar we keep up to date together. Keep each person with their days for the year, and each time off with its dates and whether it is agreed. Show who is away this week, a month calendar, and a page for each person with the days they have left. Let me filter by person and edit or remove a booking, and show who is away today in a widget." },
  { label: "Meeting follow-ups", icon: "check", picture: "follow", gives: "Who does what by when",
    text: "A place for meeting follow-ups. Keep each meeting with its date, people and notes, and what was agreed with who does it and by when. Show everything still open across all meetings with late ones first, and a page for each meeting. Let me search the notes, edit a follow-up and tick it off, and remind me on the day one is due." },
  { label: "Customer list", icon: "users", picture: "customers", gives: "Contacts and next steps",
    text: "A customer list for the people I work with. Keep each customer with their company, contact details, stage and the date to contact them next. Give me a list I can search and filter by stage, a page for each customer with dated notes I can add to and edit, and a view of who to contact this week. Remind me on the day of each contact." },
  { label: "Decision log", icon: "book", picture: "decisions", gives: "Decisions and reasons",
    text: "A decision log for my work. Keep each decision with its date, topic, reason, the options I looked at, who decided and its status. Show the newest first, let me search every word and filter by topic or status, and open one to read or edit it. Let me set a date to look at a decision again, show the ones that are due, and remind me on that day." },
];

/** More ideas on Start: everyday apps for home, then three more for work, each a full brief for the box. */
export const HOME_STARTERS: readonly { label: string; text: string }[] = [
  { label: "Chore chart", text: "A chore chart that shares out jobs for the week and shows who has done theirs" },
  { label: "Shopping list", text: "A shopping list I can sort by aisle and tick off as I go" },
  { label: "Monthly budget", text: "A monthly budget that adds up what I spend in each category" },
  { label: "Reading log", text: "A reading log with books I want to read, am reading and have finished" },
  { label: "Recipe box", text: "A recipe box where I can save recipes and search them by ingredient" },
  { label: "Workout timer", text: "An interval timer for workouts with work and rest rounds and a sound at each change" },
  { label: "Equipment log", text: "An equipment log that shows who has what and when it is due back. Keep each item with its kind, label and notes, and every loan with who has it and its dates. Show what is out now with late ones first, let me tick something when it is back, and give each item a page with everyone who had it. Remind me when something is due back." },
  { label: "Hiring tracker", text: "A hiring tracker for the people who apply to work with us. Keep each candidate with their role, stage, score and next step, and dated notes. Give me a board by stage, a list I can search and filter by role, and a page for each candidate. Show the next steps of this week and remind me on the day." },
  { label: "Content calendar", text: "A content calendar for what we publish. Keep each post with its channel, date, status, owner and text. Show the month on a calendar, a board from idea to published, and a list I can search and filter by channel. Remind me on the day a post goes out." },
  { label: "Agent setup", text: "An Agent setup for checking a release, with Canvas stages, live controls, a Board Kit look, and its own screen to start and steer the Agent" },
];

/**
 * Surprise me on Start: more small apps to try, beyond the starters, so a person short of an idea gets a fresh one each press.
 * Full sentences for the box, like the starters; nothing is sent until the person sends it.
 */
export const SURPRISES: readonly string[] = [
  "A plant watering tracker that reminds me which plants need water today",
  "A gift idea list for friends and family, with birthdays coming up first",
  "A packing list for trips that remembers what I always forget",
  "A mood journal with one tap a day and a monthly calendar of colours",
  "A meeting cost counter that ticks up while a meeting runs",
  "A board game score keeper for up to six players with a running total",
  "A water intake tracker with a daily goal and a gentle progress ring",
  "A movie night picker that chooses from our watchlist at random",
  "A flashcard deck for learning words in another language, with a daily review",
  "A tip and bill splitter for a group dinner",
  "A countdown to the days that matter to me, like holidays and birthdays",
  "A pomodoro timer with a log of what I worked on in each session",
  "An interview tracker with a page for each candidate, my notes and a score for each thing I look for",
  "A checklist for new starters, with each person's first week and what is still left to do",
  "A risk list for a project, sorted by how likely and how serious each one is, with what I plan to do about it",
  "A log of my wins at work, by month and topic, that I can search when it is time to write a review",
  "A stock count for office supplies that shows what is running low and what to order",
];

/** A surprise idea that is not the one already in the box; `random` is in [0, 1). */
export function surprise(current: string, random: number = Math.random()): string {
  const pool = SURPRISES.filter((s) => s !== current.trim());
  return pool[Math.min(pool.length - 1, Math.floor(random * pool.length))];
}

/** Follow-up asks offered under a finished turn. They only fill the chat box; nothing is sent until the person sends it. */
export const FOLLOW_UPS: readonly string[] = [
  "Add a search box",
  "Add a short summary at the top",
  "Let me edit something after I add it",
  "Let me save the list as a file",
];

/**
 * What in an app's file (the words on it, its script) shows that it already does one of the follow-ups. Loose on purpose: a
 * suggestion for what is there makes Builder look as if it never saw the app, and one too few is hardly missed.
 */
const THERE: Readonly<Record<string, (text: string, script: string) => boolean>> = {
  "Add a short summary at the top": (text) => /\b(?:summary|overview|dashboard|report|totals?)\b/i.test(text),
  "Let me edit something after I add it": (text, script) => /\bedit\b/i.test(text) || /["'`>]\s*Edit\b|\bshowModal\(\)[\s\S]*\.update\(|\.update\([\s\S]*\bshowModal\(\)/.test(script),
  "Let me save the list as a file": (_text, script) => /\.download\s*=|\bdownload\s*[:=]|setAttribute\(\s*["']download/.test(script),
};
/** Whether the app already does this follow-up. False for any other ask, and for one nothing in a file can show. */
export const alreadyThere = (ask: string, text: string, script: string): boolean => THERE[ask]?.(text, script) ?? false;

/** An ask as it compares with another: case, spacing and the full stop at the end do not count. */
const sameAsk = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[.!?\s]+$/, "").trim();

/** The follow-ups still worth offering: one the person has already asked for in this thread (in its words) is left out. */
export function freshFollowUps(suggestions: readonly string[], asked: readonly string[]): string[] {
  const done = new Set(asked.map(sameAsk));
  return suggestions.filter((s) => !done.has(sameAsk(s)));
}
