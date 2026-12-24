// Switch branches from the Editor (Labs, `labsBranches`): what git would not do, in a plain sentence with the way on. Pure.
// The reasons are the host's (sdk/types/git.ts `GitErrorReason`); what has none keeps git's own words behind "What git said".
import type { GitErrorReason } from "@mini/types";
import { commitTrouble, plainTrouble, shutOut, type Trouble } from "../commit/trouble";
import { commits } from "./model";

export type Doing = "switch" | "new" | "get" | "look" | "send" | "bring" | "aside" | "back" | "drop" | "delete";
/** One way on, as a button. `aside`: save, put the changes aside, then do it. */
export type Way =
  | { do: "aside"; words: string }
  | { do: "get" | "send" | "bringTheirs" | "settle" | "changes"; words: string }
  | { do: "sendTo"; words: string; to: string }
  | { do: "new"; words: string };
/** A refusal the person can do something about. */
export interface Stop {
  text: string;
  files?: string[];
  /** All of them, when there are more than are named. */
  count?: number;
  ways: Way[];
  commands?: string[];
  output?: string;
  details?: string;
}

const ASIDE: Partial<Record<Doing, string>> = {
  switch: "Put my changes aside, then switch", new: "Put my changes aside, then switch", get: "Put my changes aside, then get them", bring: "Put my changes aside, then bring it in",
};
const OPENING: Partial<Record<Doing, (branch: string) => string>> = {
  switch: (b) => `${b} has other versions of files you changed and did not commit.`,
  new: (b) => `${b} has other versions of files you changed and did not commit.`,
  get: () => "The new commits change files you changed too and did not commit.",
  bring: (b) => `${b} changes files you changed too and did not commit.`,
  back: () => "Files that are to come back have other changes now. Commit those, or put them aside too, then try again.",
};

/** Files with edits that are only in the Editor, which `branch` has another version of. */
export const unsavedStop = (doing: Doing, branch: string, files: string[]): Stop => ({
  text: `${files.length === 1 ? "One open file has edits" : `${files.length} open files have edits`} that are not saved, and ${branch} has another version.`,
  files, ways: [{ do: "aside", words: doing === "bring" ? "Save, put aside, then bring it in" : "Save, put aside, then switch" }],
});

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** `at`: the branch it was about, the one that is open, and whether changes can be put aside for it. */
export function stopOf(e: unknown, doing: Doing, at: { branch: string; open: string | null }): Stop {
  const x = e as { code?: string; message?: string; detail?: { reason?: GitErrorReason; files?: unknown; count?: unknown; path?: unknown; ahead?: unknown; behind?: unknown; remotes?: unknown; stderr?: unknown; remote?: unknown } } | null;
  const d = x?.detail ?? {}, open = at.open ?? "this branch", num = (v: unknown) => (typeof v === "number" ? v : 0);
  const said = typeof d.stderr === "string" && d.stderr.trim() ? { details: d.stderr.trim() } : {};
  const plain = (text: string, ways: Way[] = [], more: Partial<Stop> = {}): Stop => ({ text, ways, ...more });
  switch (d.reason) {
    case "would_overwrite": {
      const words = ASIDE[doing], files = strings(d.files);
      return plain(OPENING[doing]?.(at.branch) ?? "That would write over files you changed.", words ? [{ do: "aside", words }] : [], { files, count: Math.max(files.length, num(d.count)) });
    }
    case "in_progress": return plain("Something is half done here: two versions are being put together. Finish that first, or stop it.", [{ do: "settle", words: "Show me" }]);
    case "unresolved": return plain("Some files still have two versions in them. Settle those first.", [{ do: "settle", words: "Show me" }], { files: strings(d.files), count: num(d.count) });
    case "branch_exists": return plain(`There already is a branch named ${at.branch}. Choose it in the list, or type another name.`);
    case "no_such_branch": return plain(`${at.branch} is not there any more. The list has been looked at again.`);
    case "in_other_worktree": return plain(`${at.branch} is already open in another folder${typeof d.path === "string" ? `: ${d.path}` : ""}. A branch can be open in one folder at a time.`);
    case "commits_not_on_branch": return plain(`${commits(Math.max(1, num(d.count)))} made here ${num(d.count) > 1 ? "are" : "is"} on no branch, and would be lost. Start a branch here first to keep ${num(d.count) > 1 ? "them" : "it"}.`, [{ do: "new", words: "Start a branch here" }]);
    case "no_commits": return plain("Nothing is committed here yet. Make a first commit, then try again.");
    case "detached": return plain("No branch is open here. Start one, or switch to one, then try again.", [{ do: "new", words: "Start a branch here" }]);
    case "no_upstream": return plain(`${open} is not on the server yet, so there is nothing to get.`, [{ do: "send", words: `Send ${open}` }]);
    case "upstream_gone": return plain(`${open} was deleted on the server. Your copy here is whole, with all of its commits.`);
    case "diverged": return plain(`You and the server both have new commits on ${open}: ${num(d.ahead)} here, ${num(d.behind)} there. They have to be put together.`, [{ do: "bringTheirs", words: "Bring theirs into mine" }]);
    case "behind": return plain(`The server has commits on ${at.branch} that you don't have yet. Get them first, then send yours.`, [{ do: "get", words: "Get the newest" }]);
    case "no_remote": return plain("This repository has no server yet. Add one in Terminal, with the address of an empty repository:", [], { commands: ["git remote add origin <address>"] });
    case "no_such_remote": return plain("The server this branch goes to is not in this repository any more.");
    case "which_remote": return plain("This repository has several servers. Where should it go?", strings(d.remotes).slice(0, 4).map((to) => ({ do: "sendTo", words: `Send to ${to}`, to })));
    case "refused_by_remote": return plain(`The server did not take ${at.branch}. A rule there may protect it. Your commits are safe here.`, [], said);
    case "sign_in_needed": return plain("The server did not let you in: you may need to sign in, or you may not have access. Run this once in Terminal, then try again.", [], { commands: [doing === "send" ? "git push" : "git fetch"], ...said });
    case "unknown_host_key": return plain("This computer has not talked to that server before. Run this once in Terminal and check who answers, then try again.", [], { commands: ["git fetch"], ...said });
    case "offline": return plain("The server can't be reached. Nothing was changed here. Try again when you are online.", [], said);
    case "repository_not_found": return plain("There is no such repository on the server, or your sign-in may not see it.", [], said);
    case "remote_outside": return plain("The server of this repository is a folder the Editor may not use.");
    case "remote_address": return plain("The address of this repository's server is of a kind Mini does not use. Use git in Terminal for it.");
    case "no_such_stash": return plain("Those changes are not put aside any more. The list has been looked at again.");
    case "branch_open": return plain(`${at.branch} is open, so it can't be deleted. Switch to another branch first.`);
    case "not_merged": return plain(`${at.branch} has ${num(d.count) ? commits(num(d.count)) : "commits"} that no other branch has, so it was not deleted.`);
    case "unrelated": return plain(`${at.branch} and ${open} have no commit in common, so they can't be put together here.`);
    default:
  }
  const shut = shutOut(e);
  if (shut) return from(shut);
  if (x?.code === "timeout") return plain(doing === "send" || doing === "get" || doing === "look" ? "The server took too long, so this was stopped. Nothing here was lost." : "git took too long and was stopped.", [], said);
  // Bringing a branch in makes a commit, so a name that is missing or a check that says no comes up as it does for a commit.
  if (doing === "bring") return from(commitTrouble(e));
  const WHAT: Record<Doing, string> = {
    switch: `Could not switch to ${at.branch}.`, new: `Could not start ${at.branch}.`, get: "Could not get the newest commits.", look: "Could not look at the server.", send: `Could not send ${at.branch}.`, bring: "",
    aside: "Your changes could not be put aside. They are as they were.", back: "Your changes could not be brought back. They are still put aside.", drop: "They could not be thrown away.", delete: `Could not delete ${at.branch}.`,
  };
  return from(plainTrouble(e, WHAT[doing]));
}
const from = (t: Trouble): Stop => ({ text: t.text, ways: [], ...(t.commands ? { commands: t.commands } : {}), ...(t.output ? { output: t.output } : {}), ...(t.details ? { details: t.details } : {}) });
