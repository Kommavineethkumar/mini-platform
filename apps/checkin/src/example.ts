// A worked check-in to read before the first one is written: it stands in the empty boxes as their hint, so it is never part of the
// draft and can't be posted. Pure.
export type DraftField = "done" | "next" | "blockers";

export const HINTS: Record<DraftField, string> = {
  done: "What you finished since your last check-in",
  next: "What you will work on next",
  blockers: "Anything in your way, or leave it empty",
};

export const EXAMPLE: Record<DraftField, string> = {
  done: "Sent the budget draft to the finance team\nFixed the sign-up form, so it works on phones",
  next: "Put in the finance team's comments and send the final budget by Thursday\nStart on the help page for new customers",
  blockers: "Waiting for last year's figures from the finance team",
};

/** Who reads a check-in posted here, when that is only the person. */
export const ONLY_YOU = "Only you can see what you post here. It is kept on this computer.";
/** The same in a team's workspace with no project open, where a person expects the team to read it. */
export const ONLY_YOU_HERE = "Only you can see what you post here. Open a project to post where your team sees it.";
