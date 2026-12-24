// Review and commit (Labs, `labsCommit`): a check of the project's own (a git hook) stopped a commit. Which check it was, which
// files it changed on the way, whether something changed since, the words for all that, and the hand-off to the Agent. Pure: job.ts
// looks at the disk, StoppedBox.tsx shows it. The places the output names come from the Editor's one reader (../pasted).
import { mayHoldSecret } from "../comments/policy";
import { MAX_ASK_CHARS } from "../ask";
import { maySecret } from "../gitchanges/secrets";
import { basename } from "../paths";

export interface Stopped {
  /** The one that reads the files, or the one that reads the message. */
  by: "files" | "message";
  /** What the person tried to commit. */
  files: string[];
  message: string;
  /** Files whose text on disk moved while the check ran. */
  changed: string[];
  /** Something on disk moved since. */
  since: boolean;
}

/** How a file reads now; "" when it is not there. */
export type Marks = ReadonlyMap<string, string>;
/** The files that read otherwise in `now`, and those that are only there. */
export const movedBetween = (was: Marks, now: Marks): string[] => [...now].filter(([path, mark]) => was.get(path) !== mark).map(([path]) => path);

/** Words a check of the message uses about itself, for a repository whose folder does not tell which check it was. */
const OF_MESSAGE = /commit-msg|commitlint|commit message|conventional commit|\[(?:type|subject|scope|header|body|footer)-[a-z-]+\]/i;
/** `wrote`: git wrote the message down for this commit, which it does once the check of the files has passed; null when that is not known. */
export const stoppedBy = (wrote: boolean | null, output: string): Stopped["by"] => ((wrote ?? OF_MESSAGE.test(output)) ? "message" : "files");

/** The rules a message broke, in commitlint's way of saying it; empty for a check with words of its own. */
export function rulesIn(output: string): string[] {
  return output.split("\n").flatMap((l) => {
    const m = /^\s*[✖✗×]\s+(.+?)(?:\s+\[[\w-]+\])?$/u.exec(l);
    return m?.[1] && !/^found \d+ problems?/i.test(m[1]) ? [m[1]] : [];
  });
}

// ------------------------------------------------------------------ words

export const STOPPED_TEXT: Record<Stopped["by"], string> = {
  files: "A check that runs before each commit stopped this one, so nothing was committed.",
  message: "The check of the commit message stopped this one, so nothing was committed.",
};
const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** "2 places in src/cart.ts", "5 places in 3 files". */
export function placesWords(list: readonly { file: string }[]): string {
  const files = new Set(list.map((p) => p.file));
  return `${count(list.length, "place")} in ${files.size === 1 ? list[0]?.file : count(files.size, "file")}`;
}
/** Files in a sentence: "cart.ts", "cart.ts and money.ts", "cart.ts and 3 more". */
export function filesNamed(paths: readonly string[]): string {
  const names = paths.map((p) => basename(p));
  return names.length <= 2 ? names.join(" and ") : `${names[0]} and ${(names.length - 1).toLocaleString("en-US")} more`;
}
/** What the check changed itself. `out`: how many of them are not ticked. */
export function changedWords(changed: readonly string[], out: number): string {
  const one = changed.length === 1, head = `${filesNamed(changed)} changed while the check ran.`;
  if (!out) return `${head} ${one ? "It is ticked, so its new text goes" : "They are ticked, so their new text goes"} into the commit. Try the commit again.`;
  return `${head} ${out === 1 ? (one ? "It needs" : "One of them still needs") : out === changed.length ? "They need" : `${out} of them still need`} to go into the commit too.`;
}
export const SINCE_WORDS = "Files changed since. Try the commit again.";

// ------------------------------------------------------------------ Ask the Agent

const LEFT_OUT = "(A line that may hold a password or a key was left out.)";
/** Filled in, not sent: what the check said, the names of the files and the message. Never a file that may hold passwords or keys, nor a line that may. */
export function stoppedAsk(output: string, stopped: Pick<Stopped, "files" | "message"> | undefined) {
  const names = (stopped?.files ?? []).filter((f) => !maySecret(f)), hidden = (stopped?.files.length ?? 0) - names.length;
  const safe = (text: string) => text.split("\n").map((l) => (mayHoldSecret(l) ? LEFT_OUT : l)).join("\n").slice(0, MAX_ASK_CHARS);
  const about = stopped && [
    "Files in the commit:", ...names, ...(hidden ? [`and ${count(hidden, "file")} not named here`] : []), "",
    "Commit message:", safe(stopped.message),
  ].join("\n");
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: `A check stopped me from ${stopped ? "committing" : "sending my commits"}. Fix what it says is wrong, with the smallest changes to the files it names, and say what was wrong. Leave the ${stopped ? "commit" : "sending"} to me.`,
      attachments: [{ kind: "terminal", title: "What the check said", text: safe(output) }, ...(about ? [{ kind: "file", title: "The commit it stopped", text: about }] : [])],
    },
  };
}
