// The hub's three example sentences (portal.html, BLD-03 and "From sentence to app"). Kept apart so the describe bar, which loads with
// Builder's first frame, can show them without pulling in the sentence-to-app module.

/** The examples under a describe box: a short label for the chip and the sentence it puts in the box. */
export const EXAMPLES: readonly { label: string; text: string }[] = [
  { label: "Timer", text: "A focus timer that logs my sessions and tells me when one ends" },
  { label: "Snippets", text: "A snippet shelf my team can copy from" },
  { label: "Standup bot", text: "A standup bot that asks everyone at 09:30 and posts one summary" },
];

/**
 * The starters on Builder's Start screen: everyday small apps a person might want, each a full sentence for the box. Kept apart
 * from EXAMPLES, which the describe bar and From sentence to app share with the hub.
 */
export const STARTERS: readonly { label: string; text: string }[] = [
  { label: "Chore chart", text: "A chore chart that shares out jobs for the week and shows who has done theirs" },
  { label: "Shopping list", text: "A shopping list I can sort by aisle and tick off as I go" },
  { label: "Monthly budget", text: "A monthly budget that adds up what I spend in each category" },
  { label: "Reading log", text: "A reading log with books I want to read, am reading and have finished" },
  { label: "Recipe box", text: "A recipe box where I can save recipes and search them by ingredient" },
  { label: "Workout timer", text: "An interval timer for workouts with work and rest rounds and a sound at each change" },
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
];

/** A surprise idea that is not the one already in the box; `random` is in [0, 1). */
export function surprise(current: string, random: number = Math.random()): string {
  const pool = SURPRISES.filter((s) => s !== current.trim());
  return pool[Math.min(pool.length - 1, Math.floor(random * pool.length))]!;
}

/** Follow-up asks offered under a finished turn. They only fill the chat box; nothing is sent until the person sends it. */
export const FOLLOW_UPS: readonly string[] = [
  "Make it look friendlier",
  "Add a search box",
  "Make the buttons bigger",
  "Add a short summary at the top",
];

/** An ask as it compares with another: case, spacing and the full stop at the end do not count. */
const sameAsk = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[.!?\s]+$/, "").trim();

/** The follow-ups still worth offering: one the person has already asked for in this thread (in its words) is left out. */
export function freshFollowUps(suggestions: readonly string[], asked: readonly string[]): string[] {
  const done = new Set(asked.map(sameAsk));
  return suggestions.filter((s) => !done.has(sameAsk(s)));
}
