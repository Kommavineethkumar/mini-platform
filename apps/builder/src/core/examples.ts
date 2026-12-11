// The hub's three example sentences (portal.html, BLD-03 and "From sentence to app"). Kept apart so the describe bar, which loads with
// Builder's first frame, can show them without pulling in the sentence-to-app module.

/** The examples under a describe box: a short label for the chip and the sentence it puts in the box. */
export const EXAMPLES: readonly { label: string; text: string }[] = [
  { label: "Timer", text: "A focus timer that logs my sessions and tells me when one ends" },
  { label: "Snippets", text: "A snippet shelf my team can copy from" },
  { label: "Standup bot", text: "A standup bot that asks everyone at 09:30 and posts one summary" },
];
