import { problemWords } from "./problemWords";
import type { RepairProblem } from "./prompt";

/**
 * Why a change came to nothing, for the person. The parser's own findings (`format.*`, `edit.*`) are written for the model
 * ("The reply has no html document and no edits."), so they are said in everyday words here, and what the checks found in
 * problemWords.ts; anything else, like the model server's own message, already is.
 */
export function failedWords(problem: Pick<RepairProblem, "code" | "message"> | undefined, hasApp: boolean): string {
  const kept = hasApp ? " Your app is unchanged." : "";
  if (!problem) return `Nothing came back that could be used.${kept}`;
  if (problem.code === "format.truncated") return `The AI model's answer was cut off before the end.${kept}`;
  if (problem.code === "format.same") return "The AI model's answer changed nothing in your app. If it isn't as you want it yet, say in other words what should be different.";
  if (problem.code.startsWith("format.")) return `The AI model answered with something Builder can't use.${kept}`;
  if (problem.code.startsWith("edit.")) return `The AI model lost track of where to make the change.${kept}`;
  if (/^The app is too large/.test(problem.message)) return `This change needs more room than one app has. Ask for a smaller change, or take out something you no longer use.${kept}`;
  return /^(?:app|html|js|use|change|web|site|send|show)\./.test(problem.code) ? problemWords(problem) : problem.message;
}
