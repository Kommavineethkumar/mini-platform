// Review and commit (Labs, `labsCommit`): what git or Mini refused, in plain words with what to do next. Pure. What a commit
// hook printed is shown as it is, since it is written for the person; everything else of git's stays behind "What git said".

export interface Trouble {
  kind: "access" | "undeclared" | "no-repo" | "outside" | "no-git" | "elsewhere" | "identity" | "hook" | "ahead" | "sign-in" | "offline" | "no-remote" | "split" | "local" | "busy" | "slow" | "nothing" | "other";
  text: string;
  /** Commands to run in Terminal, one per line. */
  commands?: string[];
  /** Printed by the person's own hook, to be read. */
  output?: string;
  /** What git said, for who wants it. */
  details?: string;
}

/** The host keeps this much of what git printed. */
const HOST_KEEPS = 4000;

const clean = (text: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: colours a hook printed for a terminal
  text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r(?!\n)/g, "\n").replace(/\r\n/g, "\n").replace(/(\w+:\/\/)[^/\s@]+@/g, "$1").trim();

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
const messageOf = (e: unknown): string => String((e as { message?: unknown } | null)?.message ?? e ?? "");
const printed = (e: unknown): string => {
  const d = (e as { detail?: { stderr?: unknown } } | null)?.detail?.stderr;
  return typeof d === "string" ? d : "";
};
const detailOf = (e: unknown): Record<string, unknown> => { const d = (e as { detail?: unknown } | null)?.detail; return d && typeof d === "object" ? (d as Record<string, unknown>) : {}; };
/** The host's own word for a refusal (`GitErrorReason`). */
export const reasonOf = (e: unknown): string => String(detailOf(e).reason ?? "");
const exitOf = (e: unknown): unknown => (e as { detail?: { code?: unknown } } | null)?.detail?.code;

/** Why git cannot be asked at all; null when the failure is of one thing asked, not of all of it. */
export function shutOut(e: unknown): Trouble | null {
  const code = codeOf(e), msg = messageOf(e), reason = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason;
  if (code === "capability_not_granted") return { kind: "access", text: "The Editor is not allowed to use git in this folder. You can allow it on the Editor's page in the Library." };
  if (code === "capability_not_declared") return { kind: "undeclared", text: "This copy of the Editor can't use git yet. Update the Editor in the Library, and allow git when it asks." };
  if (code === "denied_by_rule") return { kind: "access", text: "A rule in Mini stops the Editor from using git here. You can change it under Rules in Settings." };
  if (code === "unsupported_role") return { kind: "elsewhere", text: "git works only where Mini runs on a computer." };
  if (reason === "not_a_repository" || /not (?:inside )?a git repository/i.test(msg)) return { kind: "no-repo", text: "This folder is not a git repository, so there is nothing to commit to. To start one, run git init in Terminal." };
  if (code === "not_found" && /git is not installed/i.test(msg)) return { kind: "no-git", text: "git is not installed on this computer." };
  if (code === "forbidden" && /repository reaches outside/i.test(msg)) return { kind: "outside", text: "This folder is part of a bigger repository. Open the repository's own folder as your workspace to review and commit here." };
  return null;
}

function common(e: unknown, said: string): Trouble | null {
  const shut = shutOut(e);
  if (shut) return shut;
  if (codeOf(e) === "network_error" || codeOf(e) === "not_ready") return { kind: "offline", text: "Can't reach Mini right now. Is it still running?" };
  if (/index\.lock|Another git process/i.test(said)) return { kind: "busy", text: "Another git command is using this repository. Try again when it has finished. If none is running, one was stopped half way: delete the file .git/index.lock and try again.", details: said };
  return null;
}

/** Why a commit did not happen. */
export function commitTrouble(e: unknown): Trouble {
  const said = clean(printed(e) || messageOf(e)), known = common(e, said);
  if (known) return known;
  if (/tell me who you are|identity unknown|empty ident|auto-detect email|no (?:email|name) was given/i.test(said)) {
    return { kind: "identity", text: "git does not know your name and email yet, and every commit carries them. Run these two in Terminal with your own, then commit again.", commands: ['git config --global user.name "Your name"', 'git config --global user.email "you@example.com"'] };
  }
  if (codeOf(e) === "timeout") return { kind: "slow", text: "The commit took more than half a minute and was stopped, most likely by a slow check that runs before it. Nothing was committed. Run git commit in Terminal, where it can take its time." };
  if (reasonOf(e) === "head_moved") return { kind: "other", text: "There is a newer commit by now, so nothing was committed. Look at the changes again." };
  if (reasonOf(e) === "nothing_to_commit" || /nothing (?:added )?to commit|no changes added/i.test(said)) return { kind: "nothing", text: "These files read as they did at the last commit, so there was nothing to commit." };
  if (/gpg failed|failed to sign|signing failed/i.test(said)) return { kind: "other", text: "git is set up to sign commits and could not sign this one. Nothing was committed. Check your signing key, or commit in Terminal.", details: said };
  // git starts its own refusals with "fatal:" or "error:". A hook that stops a commit leaves only what it printed itself.
  const gits = /^(?:git: )?(?:fatal|error): /m.test(said) && !/hook/i.test(said);
  if (!gits && exitOf(e) === 1) {
    const own = clean(printed(e)), cut = printed(e).length >= HOST_KEEPS;
    return own ? { kind: "hook", text: `A check that runs before each commit stopped this one, so nothing was committed. ${cut ? "The start of what it said:" : "It said:"}`, output: own }
      : { kind: "hook", text: "git made no commit and gave no reason. A check that runs before each commit may have stopped it." };
  }
  return { kind: "other", text: "git did not make the commit.", details: said };
}

const n = (count: unknown, word: string): string => { const k = Number(count) || 0; return `${k.toLocaleString("en-US")} ${word}${k === 1 ? "" : "s"}`; };

/** Both sides have commits the other does not. `far`: the branch it follows, as git calls it. */
export const splitTrouble = (ahead: number, behind: number, far: string): Trouble => ({
  kind: "split", commands: ["git pull --rebase --autostash"], // with changes that are not committed git would refuse without the last word
  text: `The history has split: you made ${n(ahead, "commit")} here while ${n(behind, "other commit")} arrived on ${far}. Both are kept, but one has to go after the other first. This puts yours after theirs. Run it in Terminal, then send.`,
});

/** What sending and getting have in common: reaching the other computer. `then`: what stays true and what to do. */
function farTrouble(e: unknown, said: string, place: string, then: { safe: string; command: string }): Trouble | null {
  const reason = reasonOf(e), details = said || undefined;
  switch (reason) {
    case "no_remote": return { kind: "no-remote", text: "This repository has no place to send commits to yet. Add one in Terminal with git remote add." };
    case "which_remote": return { kind: "no-remote", text: "This repository has several places to send to, and git has not been told which one is for this branch. Send it once from Terminal to choose, with the name of the place after -u.", commands: ["git push -u origin HEAD"] };
    case "remote_outside": return { kind: "no-remote", text: "The place this repository sends to is a folder outside your workspace, which the Editor may not use. Use Terminal for that.", commands: [then.command] };
    case "remote_address": return { kind: "no-remote", text: "The address this repository sends to is of a kind Mini does not use. Use Terminal for that.", commands: [then.command] };
    case "unknown_host_key": return { kind: "sign-in", text: `This computer has not connected to ${place} before. Do it once in Terminal, where you can check that it is the right one, then try again.`, commands: ["git fetch"], details };
    case "repository_not_found": return { kind: "sign-in", text: `There is no such repository on ${place}, or you may not see it with the sign-in git has. ${then.safe}`, details };
    case "detached": return { kind: "other", text: "You are on no branch, so there is nothing to send or get. Go to a branch first." };
  }
  if (codeOf(e) === "timeout") return { kind: "slow", text: `This took too long and was stopped. ${then.safe} Run it in Terminal, where it can take its time.`, commands: [then.command] };
  if (reason === "sign_in_needed" || /could not read (?:Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|Repository not found|\b40[13]\b|Host key verification/i.test(said)) {
    return { kind: "sign-in", text: `${place.charAt(0).toUpperCase()}${place.slice(1)} did not let you in: you may need to sign in, or you may not have access to this repository. Run this once in Terminal to sign in, then try again.`, commands: [then.command], details };
  }
  if (reason === "offline" || /could not resolve|connection|unable to access|network is unreachable|timed out/i.test(said)) return { kind: "offline", text: `Could not reach ${place}. ${then.safe}`, details };
  if (/no such remote|does not appear to be a git repository/i.test(said)) return { kind: "no-remote", text: "This repository has no place to send commits to yet. Add one in Terminal with git remote add." };
  return null;
}

/** Why the commits were not sent. `place`: "GitHub", or the name git has for where they go. */
export function sendTrouble(e: unknown, place = "GitHub"): Trouble {
  const said = clean(printed(e) || messageOf(e)), known = common(e, said);
  if (known) return known;
  // A check of the person's own that stops it prints its own words; git's reasons for a server that says no come with one of these.
  if (/pre-push|hook declined/i.test(said) && reasonOf(e) !== "refused_by_remote") return { kind: "hook", text: "A check that runs before sending stopped it. Your commits are safe here. It said:", output: said };
  if (reasonOf(e) === "behind" || /non-fast-forward|fetch first|\[rejected\]/i.test(said)) return { kind: "ahead", text: `Someone sent commits to this branch that you don't have yet, so nothing was sent. Get them first, then send yours.` };
  const far = farTrouble(e, said, place, { safe: "Your commits are safe here; send them when it works again.", command: "git push" });
  if (far) return far;
  if (reasonOf(e) === "refused_by_remote" || /remote rejected|protected branch/i.test(said)) return { kind: "other", text: `${place.charAt(0).toUpperCase()}${place.slice(1)} did not take these commits: this branch may be protected, or a rule there said no. Your commits are safe here.`, details: said };
  // A pre-push hook that stops a push prints its own words, and git only adds that the push failed.
  const own = said.split("\n").filter((l) => !/^(?:git: )?error: failed to push/.test(l)).join("\n").trim();
  if (exitOf(e) === 1 && own && !/^(?:fatal|error): /m.test(own)) return { kind: "hook", text: "A check that runs before sending stopped it. Your commits are safe here. It said:", output: own };
  return { kind: "other", text: "The commits were not sent. They are safe here.", details: said };
}

/** Why the newer commits were not brought in. Nothing here was changed then. */
export function getTrouble(e: unknown, place = "GitHub", far = "the server"): Trouble {
  const said = clean(printed(e) || messageOf(e)), known = common(e, said), d = detailOf(e);
  if (known) return known;
  switch (reasonOf(e)) {
    case "diverged": return splitTrouble(Number(d.ahead) || 0, Number(d.behind) || 0, String(d.upstream ?? far));
    case "would_overwrite": {
      const files = (Array.isArray(d.files) ? d.files : []).filter((f): f is string => typeof f === "string"), names = files.slice(0, 3).map((f) => f.split("/").pop() ?? f).join(", ");
      return { kind: "local", text: `The newer commits also change ${names || "files"}${files.length > 3 ? ` and ${files.length - 3} more` : ""}, which you changed too. Nothing was touched. Commit your changes to ${files.length === 1 ? "it" : "them"} first, or put them back.` };
    }
    case "in_progress": case "unresolved": return { kind: "local", text: "A merge or rebase is not finished here. Finish it first." };
    case "no_upstream": return { kind: "no-remote", text: "This branch does not follow one on another computer yet, so there is nothing to get. Send it once first." };
    case "upstream_gone": return { kind: "no-remote", text: `${String(d.upstream ?? far)} is not there any more. Someone may have merged and deleted it. Your commits are safe here.` };
  }
  return farTrouble(e, said, place, { safe: "Nothing here was changed.", command: "git pull --ff-only" }) ?? { kind: "other", text: "The newer commits were not brought in. Nothing here was changed.", details: said };
}

/** Why the last commit can't be changed or taken back, in one short sentence. Empty: this Mini or Editor can't do it at all, so it is not offered. */
export function fixTrouble(e: unknown): string {
  const d = detailOf(e);
  switch (reasonOf(e)) {
    case "already_sent": return `It is already on ${String(d.on ?? "the server")}, so others may have it.`;
    case "in_progress": case "unresolved": return "A merge or rebase is not finished.";
    case "merge_commit": return "It is a merge, which can only be taken back in Terminal.";
    case "head_moved": return "There is a newer commit by now.";
    case "detached": return "You are on no branch.";
  }
  return "";
}

/** Why a look at the changes, or something small, did not work. */
export function plainTrouble(e: unknown, what: string): Trouble {
  const said = clean(printed(e) || messageOf(e));
  return common(e, said) ?? (codeOf(e) === "timeout" ? { kind: "slow", text: `${what} git took too long to answer.` } : { kind: "other", text: what, details: said });
}
