// "What the Agent can do": the short list of things worth asking the Agent for, in the words a person would use. The Agent's empty
// chat, its "More ideas" list, Mini's Home and the Dashboard all draw from it, so an idea has one name everywhere, and a new
// ability becomes findable by adding one line here (docs/design/agent-ideas.md).
//
// Pure: no DOM, no host. An idea is words and the apps they need. Nothing here is sent anywhere: pressing one is the person asking.

export interface AgentIdea {
  id: string;
  /** The thing to get done, as a plain verb. It is the button. */
  title: string;
  /** What the person gets, in one short sentence. */
  sub: string;
  /** What is asked. One that ends in a space is for the person to finish, so it waits in the message box. */
  prompt: string;
  /** Kit icon name. */
  icon: string;
  group: AgentIdeaGroup;
  /** The apps it works through; every one of them, or with `any` one of them. Empty: it needs none. */
  apps: readonly string[];
  any?: true;
  /** In a word, for "Trips, receipts, dinners and more" over ideas that need an app first. */
  topic?: string;
  /** The person adds a photo or a PDF to it, so it waits in the message box too. */
  file?: true;
}
export type AgentIdeaGroup = "day" | "home" | "money" | "learn" | "tidy" | "make";

export const AGENT_IDEA_GROUPS: readonly { id: AgentIdeaGroup; title: string }[] = [
  { id: "day", title: "Your day" },
  { id: "home", title: "At home" },
  { id: "money", title: "Money" },
  { id: "learn", title: "Read and learn" },
  { id: "tidy", title: "Write, find and tidy" },
  { id: "make", title: "Sketch and build" },
];

const app = (...names: string[]) => names.map((n) => `dev.mini.${n}`);

/** The ideas, by group and, in each, what most people want first. */
export const AGENT_IDEAS: readonly AgentIdea[] = [
  { id: "plan-day", title: "Plan my day", sub: "What you want to do, set around your events.", icon: "sun", topic: "calendar", group: "day",
    prompt: "Plan my day around what is on my calendar", apps: app("schedule") },
  { id: "coming-up", title: "See what is coming up", sub: "Events, bills, birthdays and tasks of the next seven days.", icon: "cal", group: "day",
    prompt: "What is coming up in the next seven days?", apps: app("schedule", "teamboard", "bills", "trips", "chores", "keepintouch"), any: true },
  { id: "next-meeting", title: "Get ready for my next meeting", sub: "Who is coming, what was said last time and what to bring up.", icon: "users", group: "day",
    prompt: "Prepare me for my next meeting", apps: app("schedule") },
  { id: "triage-tasks", title: "Sort my tasks", sub: "What to do first, and why.", icon: "check", group: "day",
    prompt: "Review open tasks and suggest priorities", apps: app("teamboard") },
  { id: "review-week", title: "Look back on my week", sub: "What you finished, what is still open, and words for your review.", icon: "chart", group: "day",
    prompt: "Help me look back on my week in Capital: what I finished, what is still open and what to change", apps: app("capital") },
  { id: "weekly-chore", title: "Put my week in one note every Friday", sub: "It runs by itself each week, until you stop it.", icon: "sync", group: "day",
    prompt: "Every Friday, put my week in one note", apps: app("recipes", "notes") },

  { id: "set-up-trip", title: "Set up a trip", sub: "The days, a packing list and your calendar, from one sentence.", icon: "map", topic: "trips", group: "home",
    prompt: "Set up a trip to ", apps: app("trips") },
  { id: "plan-dinners", title: "Plan this week's dinners", sub: "Dinners for the evenings you are free, and one shopping list.", icon: "book", topic: "dinners", group: "home",
    prompt: "Plan dinners from my cookbook for the evenings I am free this week, and put what they need on the shopping list", apps: app("cookbook") },
  { id: "next-birthday", title: "Be ready for the next birthday", sub: "Whose it is, and an idea for a gift.", icon: "users", topic: "birthdays", group: "home",
    prompt: "Whose birthday is next? Suggest a gift from what I know about them", apps: app("keepintouch") },
  { id: "journal-line", title: "Write in my journal", sub: "A line about today, kept with your other days in Notes.", icon: "edit", group: "home",
    prompt: "Write in my journal: ", apps: app("notes") },

  { id: "sort-receipt", title: "Sort a receipt", sub: "Add a photo or a PDF. You check one card before anything is saved.", icon: "image", topic: "receipts", group: "money",
    prompt: "Sort this receipt into the right apps.", apps: app("spending", "bills", "belongings"), any: true, file: true },
  { id: "left-to-spend", title: "See what I can still spend", sub: "Your budget, less what you spent and the bills still to come.", icon: "chart", topic: "spending", group: "money",
    prompt: "How much can I still spend this month, with the bills still to come?", apps: app("spending") },
  { id: "spending-changes", title: "See what changed in my spending", sub: "The last months beside the ones before, and anything unusual.", icon: "chart", group: "money",
    prompt: "How did my spending change over the last six months, and is anything unusual?", apps: app("spending") },
  { id: "check-bills", title: "Check my subscriptions", sub: "What renews next, and what it all costs in a year.", icon: "bell", topic: "bills", group: "money",
    prompt: "Which bills and subscriptions come next, and what do they cost me in a year?", apps: app("bills") },

  { id: "summarize-notes", title: "Sum up my notes", sub: "The main points of what you wrote down.", icon: "note", group: "learn",
    prompt: "Summarise what's in my notes", apps: app("notes") },
  { id: "summarize-page", title: "Sum up this web page", sub: "The page open in the Browser, in a few lines.", icon: "globe", group: "learn",
    prompt: "Summarise the page I'm viewing in Browser", apps: app("browser") },
  { id: "page-data", title: "Keep an eye on numbers from a website", sub: "Rates, prices or a list, ready to ask about later with the page closed.", icon: "globe", group: "learn",
    prompt: "Save the table on the page I'm viewing in Browser, so you can read it again later", apps: app("browser") },
  { id: "show-note", title: "Hear or show a note", sub: "Read aloud to you, or as slides for others.", icon: "note", group: "learn",
    prompt: "Read me my note about ", apps: app("notes") },
  { id: "make-cards", title: "Make flashcards from a note", sub: "Short questions to learn from. You check them first.", icon: "copy", topic: "flashcards", group: "learn",
    prompt: "Make flashcards from my note about ", apps: app("flashcards", "notes") },

  { id: "quick-note", title: "Make a note", sub: "Say it, and it is written down.", icon: "edit", group: "tidy",
    prompt: "Make a note: ", apps: app("notes") },
  { id: "find-saved", title: "Find something I saved", sub: "Looks through your notes, files and other apps at once.", icon: "search", group: "tidy",
    prompt: "Find ", apps: app("notes", "files"), any: true },
  { id: "tidy-folder", title: "Tidy a folder", sub: "You see where each file would go before anything moves.", icon: "folder", group: "tidy",
    prompt: "Show me how you would tidy my folder ", apps: app("files") },
  { id: "draft-plan", title: "Make a plan", sub: "The steps, one after the other, for anything you name.", icon: "list", group: "tidy",
    prompt: "Draft a step-by-step plan for ", apps: [] },
  { id: "make-app", title: "Make an app of my own", sub: "A stock list, a rota or a tracker, yours to try and change in Builder.", icon: "plus", group: "tidy",
    prompt: "Make me an app for ", apps: app("builder") },
  { id: "house-rule", title: "Say how I like things done", sub: "A rule it keeps to from then on, like no meetings before ten.", icon: "flag", group: "tidy",
    prompt: "From now on, ", apps: [] },

  { id: "session-to-board", title: "Put a session on a board", sub: "Sum up a Creative session and add its takeaways to Canvas.", icon: "lay1", group: "make",
    prompt: "Synthesise my Creative session and add its main points to my Canvas board for ", apps: app("creative", "canvas") },
  { id: "session-to-app", title: "Turn a session into an app", sub: "Take a Creative session and draft a matching app in Builder.", icon: "puzzle", group: "make",
    prompt: "Read my Creative session and draft a Builder app from its decisions for ", apps: app("creative", "builder") },
  { id: "board-to-setup", title: "Turn a board into an Agent setup", sub: "Read a Canvas workflow and create an Agent setup in Builder.", icon: "sliders", group: "make",
    prompt: "Read my Canvas board and create an Agent setup in Builder for ", apps: app("canvas", "builder") },
];

/**
 * Offered first where there is room for a few: those that need nothing in Mini yet, or a day that every person has. The web page is not
 * among them: it is offered where one is open.
 */
const FIRST: readonly string[] = ["plan-day", "sort-receipt", "set-up-trip", "plan-dinners", "left-to-spend", "quick-note", "weekly-chore", "draft-plan", "triage-tasks", "summarize-notes", "make-cards", "coming-up"];

export const agentIdea = (id: unknown): AgentIdea | undefined => AGENT_IDEAS.find((i) => i.id === id);

/** The app to add before an idea can be used, or undefined when it can be used now. */
export function ideaNeeds(idea: AgentIdea, installed: Iterable<string>): string | undefined {
  const have = new Set(installed), missing = idea.apps.filter((a) => !have.has(a));
  return idea.any ? (missing.length === idea.apps.length ? missing[0] : undefined) : missing[0];
}

const WANTED: readonly string[] = ["set-up-trip", "sort-receipt", "plan-dinners"];
/** The ideas in the order their folded list names them: the three most wanted, then as they are. */
export const mostWanted = (ideas: readonly AgentIdea[]): AgentIdea[] => [...WANTED.flatMap((id) => ideas.filter((i) => i.id === id)), ...ideas.filter((i) => !WANTED.includes(i.id))];

/** "Trips, receipts, dinners and more": what a folded list of ideas is about, its three most wanted first. */
export function ideaTopics(ideas: readonly AgentIdea[]): string {
  const topics = mostWanted(ideas).flatMap((i) => (i.topic ? [i.topic] : [])), shown = topics.slice(0, 3);
  if (!shown.length) return "";
  const words = topics.length > 3 ? `${shown.join(", ")} and more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : `${shown[0]}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** It waits in the message box for the person: a word to finish it, or a photo to add. */
export const ideaWaits = (idea: Pick<AgentIdea, "prompt" | "file">): boolean => !!idea.file || idea.prompt.endsWith(" ");

/** An idea's own words with nothing added: not something the person wrote, so another idea may take their place. */
export const ideaUntouched = (text: string): boolean => { const t = text.trim(); return !!t && AGENT_IDEAS.some((i) => i.prompt.trim() === t); };

/** How often an idea is used before a place with room for a few shows another in its stead. */
export const IDEA_KNOWN = 2;

/**
 * A few ideas that can be used now, for a place with little room. One the person has used `IDEA_KNOWN` times is known to them, so it
 * goes behind the others and the next one gets its turn.
 */
export function firstIdeas(installed: Iterable<string>, max: number, { used = {}, skip = [] }: { used?: Readonly<Record<string, number>>; skip?: readonly string[] } = {}): AgentIdea[] {
  const have = new Set(installed);
  const can = FIRST.flatMap((id) => { const i = agentIdea(id); return i && !skip.includes(id) && !ideaNeeds(i, have) ? [i] : []; });
  const known = (i: AgentIdea) => (used[i.id] ?? 0) >= IDEA_KNOWN;
  return [...can.filter((i) => !known(i)), ...can.filter(known)].slice(0, max);
}
