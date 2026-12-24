// Review and commit (Labs, `labsCommit`): what git or Mini refused, in plain words with what to do next. Pure. What a commit
// hook printed is shown as it is, since it is written for the person; everything else of git's stays behind "What git said".

export interface Trouble {
  kind: "access" | "undeclared" | "no-repo" | "outside" | "no-git" | "elsewhere" | "identity" | "hook" | "ahead" | "sign-in" | "offline" | "no-remote" | "busy" | "slow" | "nothing" | "other";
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
  if (/nothing (?:added )?to commit|no changes added/i.test(said)) return { kind: "nothing", text: "These files read as they did at your last commit, so there was nothing to commit." };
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

/** Why the commits were not sent. */
export function sendTrouble(e: unknown): Trouble {
  const said = clean(printed(e) || messageOf(e)), known = common(e, said);
  if (known) return known;
  if (codeOf(e) === "timeout") return { kind: "slow", text: "Sending took more than half a minute and was stopped. Your commits are safe here. Run git push in Terminal, where it can take its time.", commands: ["git push"] };
  if (/no such remote|does not appear to be a git repository/i.test(said)) return { kind: "no-remote", text: "This repository has no place to send commits to yet. Add one in Terminal with git remote add." };
  if (/requires a GitHub origin/i.test(said)) return { kind: "no-remote", text: "Mini can send commits only to GitHub for now. For another place, run git push in Terminal.", commands: ["git push"] };
  if (/pre-push|hook declined/i.test(said)) return { kind: "hook", text: "A check that runs before sending stopped it. Your commits are safe here. It said:", output: said };
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(said)) return { kind: "ahead", text: "Someone sent commits to this branch that you don't have yet. Get them first with git pull in Terminal, then send yours.", commands: ["git pull"] };
  if (/could not read (?:Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|Repository not found|\b40[13]\b|Host key verification/i.test(said)) {
    return { kind: "sign-in", text: "GitHub did not let you in: you may need to sign in, or you may not have access to this repository. Run git push once in Terminal to sign in, then send again.", commands: ["git push"], details: said };
  }
  if (/could not resolve|connection|unable to access|network is unreachable|timed out/i.test(said)) return { kind: "offline", text: "Could not reach GitHub. Your commits are safe here; send them when you are online again.", details: said };
  if (/remote rejected|protected branch/i.test(said)) return { kind: "other", text: "GitHub did not take these commits: this branch may be protected. Your commits are safe here.", details: said };
  // A pre-push hook that stops a push prints its own words, and git only adds that the push failed.
  const own = said.split("\n").filter((l) => !/^(?:git: )?error: failed to push/.test(l)).join("\n").trim();
  if (exitOf(e) === 1 && own && !/^(?:fatal|error): /m.test(own)) return { kind: "hook", text: "A check that runs before sending stopped it. Your commits are safe here. It said:", output: own };
  return { kind: "other", text: "The commits were not sent. They are safe here.", details: said };
}

/** Why a look at the changes, or something small, did not work. */
export function plainTrouble(e: unknown, what: string): Trouble {
  const said = clean(printed(e) || messageOf(e));
  return common(e, said) ?? (codeOf(e) === "timeout" ? { kind: "slow", text: `${what} git took too long to answer.` } : { kind: "other", text: what, details: said });
}
