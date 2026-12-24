// Settle conflicts, in words: what the two sides are called, and what the bar over the file says and offers at each step
// (Labs, `labsConflicts`). Pure.
import type { GitMergeState } from "@mini/types";
import { basename } from "../paths";
import { files, named } from "../branches/model";

/**
 * `who` begins the line over the side and names it on the buttons; `where` says it by branch. Whose a side is can only be said
 * where git was asked what is under way (`labsConflicts`): in a rebase the person's own lines are the ones "coming in".
 */
export interface SideName { who: "Yours" | "Theirs" | "On this side" | "Current" | "Coming in" | "Incoming"; where: string }
/** Told from the marks alone. */
export const neutral = (n: SideName): boolean => n.who !== "Yours" && n.who !== "Theirs";
export interface SideNames { first: SideName; second: SideName }

/** What git wrote at a mark, without what only git means by it: empty when it says nothing to a person. `branch`: the one they are on, when known. */
export function plainName(label: string, branch: string | null): string {
  // A renamed file: the side, then the name the file has there. No branch name holds a colon.
  const name = (/^[^\s:]+(?=:)/.exec(label)?.[0] ?? label).replace(/^refs\/(?:heads|remotes)\//, "");
  if (name === "HEAD") return branch ?? "";
  if (/^(?:ours|theirs|local|remote|current|incoming|updated upstream)$/i.test(name) || name.startsWith("parent of ")) return "";
  if (/^stashed changes$/i.test(name)) return "what you put aside";
  if (/^[0-9a-f]{40,64}$/.test(name)) return `commit ${name.slice(0, 7)}`;
  // A commit being applied: its message says more than its number.
  const said = /^[0-9a-f]{7,64}(?:\.\.\. (.+)| \((.+)\))$/.exec(name);
  return (said?.[1] ?? said?.[2] ?? name).slice(0, 60);
}
const about = (c: GitMergeState["incoming"]): string => (c ? (c.name ?? `“${c.subject.length > 48 ? `${c.subject.slice(0, 47).trimEnd()}…` : c.subject}”`) : "");

/**
 * Whose is what. git calls the side that is checked out "ours" always, which in a rebase is the other branch: there the
 * person's own commits are the second side. `labels` are what stands at the marks, for a conflict git knows nothing of.
 */
export function sideNames(st: GitMergeState | null, clash: boolean, labels: { first: string; second: string }, branch: string | null = null): SideNames {
  const here = st?.branch ? `on ${st.branch}` : "here";
  switch (st?.state) {
    case "merge": return { first: { who: "Yours", where: here }, second: { who: "Theirs", where: `from ${st.incoming?.name || plainName(labels.second, null) || about(st.incoming) || "the other branch"}` } };
    case "rebase": return { first: { who: "Theirs", where: `from ${about(st.onto) || "the other branch"}` }, second: { who: "Yours", where: `${st.branch ? `on ${st.branch}` : "from your commit"}${st.incoming ? `, in “${st.incoming.subject.length > 40 ? `${st.incoming.subject.slice(0, 39).trimEnd()}…` : st.incoming.subject}”` : ""}` } };
    case "cherryPick": return { first: { who: "Yours", where: here }, second: { who: "Theirs", where: `from the commit ${about(st.incoming)}`.trimEnd() } };
    case "revert": return { first: { who: "Yours", where: here }, second: { who: "Theirs", where: `as it was before ${about(st.incoming)}`.trimEnd() } };
    case "am": return { first: { who: "Yours", where: here }, second: { who: "Theirs", where: "from the patch" } };
    default:
  }
  // Changes brought back from aside: what is on the branch now, and what the person had put away.
  if (clash) return { first: { who: "Theirs", where: st?.branch ? `on ${st.branch} now` : "as committed" }, second: { who: "Yours", where: "put aside before" } };
  return {
    first: { who: labels.first ? "On this side" : "Current", where: plainName(labels.first, st?.branch ?? branch) },
    second: { who: labels.second ? "Coming in" : "Incoming", where: plainName(labels.second, null) },
  };
}
export const keepWord = (n: SideName): string => ({ Yours: "Keep yours", Theirs: "Keep theirs", "On this side": "Keep this", Current: "Keep this", "Coming in": "Keep incoming", Incoming: "Keep incoming" })[n.who];
export const UNSURE_NAME = "Two versions of these lines", UNSURE_WORDS = "There is more than one ======= line in here, so settle this one by hand.";

// ------------------------------------------------------------------ what is under way

/** "Bringing main into rota-fix", for the bar and its questions. */
export function underWay(st: GitMergeState): string {
  const on = st.branch ?? "this commit";
  switch (st.state) {
    case "merge": return `Bringing ${about(st.incoming) || "another branch"} into ${on}`;
    case "rebase": return `Putting ${on} on top of ${about(st.onto) || "another branch"}${st.step && st.steps && st.steps > 1 ? `, commit ${st.step} of ${st.steps}` : ""}`;
    case "cherryPick": return `Taking ${about(st.incoming) || "a commit"} over to ${on}`;
    case "revert": return `Undoing ${about(st.incoming) || "a commit"} on ${on}`;
    case "am": return `Putting a patch on ${on}`;
    default: return "";
  }
}
export const finishWord = (st: GitMergeState): string => {
  const more = st.state === "rebase" && !!st.step && !!st.steps && st.step < st.steps;
  return more ? "Go on with the next commit" : { merge: "Finish the merge", rebase: "Finish", cherryPick: "Take it over", revert: "Finish undoing it", am: "Finish" }[st.state ?? "merge"];
};
export const doneWord = (st: GitMergeState): string => {
  const on = st.branch ?? "this commit";
  return { merge: `${about(st.incoming) || "The other branch"} is in ${on} now.`, rebase: `${on} is on top of ${about(st.onto) || "the other branch"} now.`, cherryPick: `Took ${about(st.incoming) || "the commit"} over to ${on}.`, revert: `Undid ${about(st.incoming) || "the commit"} on ${on}.`, am: "Done." }[st.state ?? "merge"];
};
/** The question before going back, named by what is stopped. */
export function stopAsk(st: GitMergeState, settled: number): { title: string; body: string } {
  const what = { merge: `bringing ${about(st.incoming) || "the other branch"} in`, rebase: `putting ${st.branch ?? "this"} on top of ${about(st.onto) || "the other branch"}`, cherryPick: `taking ${about(st.incoming) || "the commit"} over`, revert: `undoing ${about(st.incoming) || "the commit"}`, am: "this" }[st.state ?? "merge"];
  return { title: `Stop ${what}?`, body: `Every file goes back to how it was before.${settled ? ` What you settled so far in ${files(settled)} is lost.` : " What you chose so far is lost."} Changes that have nothing to do with it stay.` };
}
export const skipAsk = (st: GitMergeState): { title: string; body: string; press: string } => ({
  title: `Leave out ${about(st.incoming) || "this commit"}?`, press: "Leave it out",
  body: st.state === "rebase" ? `${st.branch ?? "The branch"} goes on without this commit's change. The rest of its commits follow.` : "Its change is not taken over.",
});

// ------------------------------------------------------------------ the bar

export interface FileFacts {
  path: string;
  /** Shown as text in the Editor. */
  text: boolean;
  /** Conflicts in the text, how many of them are the same on both sides, and the first line that only looks like a mark. */
  left: number;
  same: number;
  stray: number | null;
  /** git knows it as a file to settle. */
  clash: boolean;
  /** One side has no such file. `null` until known. */
  gone: "first" | "second" | null;
  /** The person asked to see the marks. */
  raw: boolean;
}
export type Step =
  | { at: "choose"; words: string; same: number }
  | { at: "raw"; words: string }
  | { at: "settle"; words: string; stray: number | null }
  | { at: "either"; words: string; keep: string; drop: string }
  | { at: "binary"; words: string; commands: string }
  | { at: "next"; words: string; path: string }
  | { at: "finish"; words: string; press: string }
  | { at: "elsewhere"; words: string };

/** "2 conflicts to settle", in the status bar. */
export const toSettle = (n: number): string => `${conflictsWord(n)} to settle`;
const conflictsWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "conflict" : "conflicts"}`;
export { conflictsWord };

/** What the bar says and offers now; null when there is nothing to settle. `st` is `null` until it is known. */
export function stepOf(f: FileFacts | null, st: GitMergeState | null, clash: readonly string[], names: SideNames | null): Step | null {
  const name = f ? basename(f.path) : "";
  if (f?.raw && (f.left || f.clash)) return { at: "raw", words: `git's marks show in ${name}.` };
  if (f?.left) return { at: "choose", words: `${conflictsWord(f.left)} left in ${name}`, same: f.same };
  if (f?.clash) {
    if (f.gone && names) {
      const [lost, stays] = f.gone === "first" ? [names.first, names.second] : [names.second, names.first];
      const by = (n: SideName) => (n.who === "Yours" ? "You" : n.where.startsWith("from ") ? n.where.slice(5) : "The other side");
      return { at: "either", words: `${by(lost)} deleted ${name}, and ${by(stays) === "You" ? "you" : by(stays)} changed it.`, keep: "Keep the file", drop: "Delete it" };
    }
    if (!f.text) return { at: "binary", words: `${name} is not text, so one of the two versions has to be taken whole. Run one of these in Terminal, then mark it as settled.`, commands: `git checkout --ours -- "${f.path}"\ngit checkout --theirs -- "${f.path}"` };
    return { at: "settle", words: f.stray ? `Line ${f.stray.toLocaleString("en-US")} of ${name} still looks like one of git's marks.` : `Nothing is left to choose in ${name}.`, stray: f.stray };
  }
  if (st?.state === "am") return { at: "elsewhere", words: "git is putting patches on this branch. Finish that in Terminal." };
  if (clash.length) return { at: "next", words: `${clash.length === 1 ? `${named(clash)} is` : `${files(clash.length)} are`} left to settle.`, path: clash[0] as string };
  if (st?.state && st.canContinue) return { at: "finish", words: "Every file is settled.", press: finishWord(st) };
  return null;
}
