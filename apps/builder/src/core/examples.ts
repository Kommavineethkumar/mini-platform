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
