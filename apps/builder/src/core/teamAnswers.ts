// What the team thinks of an app that is shown to them, in words: who says it looks good and who wants changes, for the version that
// they looked at. An answer never carries over to a newer version by itself: it is said which version it was given for.
import type { TeamAnswer } from "./teamApps";

/** "Ben", "Ben and Chen", "Ben, Chen and 2 more". */
export function people(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  const shown = names.length > 3 ? names.slice(0, 2) : names.slice(0, -1);
  return `${shown.join(", ")} and ${names.length > 3 ? `${names.length - 2} more` : names[names.length - 1]}`;
}

/** The answers on one version: a line for each kind that there is, those who want changes first. */
export function answerLines(answers: readonly TeamAnswer[], version: string): { good: boolean; text: string }[] {
  const now = answers.filter((a) => a.version === version);
  return [false, true].flatMap((good) => {
    const who = now.filter((a) => a.good === good), names = [...who.filter((a) => a.mine), ...who.filter((a) => !a.mine)].map((a) => a.by);
    if (!names.length) return [];
    const one = names.length === 1 && names[0] !== "You";
    return [{ good, text: good ? `${people(names)} ${one ? "says" : "say"} it looks good.` : `${people(names)} ${one ? "wants" : "want"} changes.` }];
  });
}

/** Who answered for a version before this one and has not since: "Ben said version 2 looks good." At most the newest two. `number` is what
 *  this version is called: after Undo, an earlier one can have had the same number. */
export function olderAnswers(answers: readonly TeamAnswer[], version: string, number?: number): string[] {
  const which = (a: TeamAnswer) => `${a.number === number ? "an earlier " : ""}version ${a.number}`;
  return answers.filter((a) => a.version !== version).sort((a, b) => b.at - a.at).slice(0, 2)
    .map((a) => (a.good ? `${a.by} said ${which(a)} looks good.` : `${a.by} wanted changes in ${which(a)}.`));
}

/** The one line for the person about to publish or share a version, or undefined when nobody has said anything about it. */
export function beforePublish(answers: readonly TeamAnswer[], version: string): string | undefined {
  const [first] = answerLines(answers.filter((a) => !a.mine), version);
  return first && (first.good ? first.text : first.text.replace(/\.$/, " in this version."));
}
