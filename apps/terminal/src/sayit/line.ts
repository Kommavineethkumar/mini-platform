// Labs: Say what you want done. What may be put at a prompt, and when. Pure: no DOM, no SDK.
//
// A command that came from a model, or from the words of a program's output, is only text until it has passed `commandLine`: one
// line, no control characters, nothing that cannot be seen, and not a sentence. Even then it is only ever put at the prompt, after
// a press, and the person presses Enter.

import { HIDDEN, isControl } from "@mini/kit/src/askModel";

export { plainText } from "@mini/kit/src/askModel";

/** Longer than this is a script, not a command to read before running it. */
export const COMMAND_MAX = 1000;

export type Line = { ok: true; line: string } | { ok: false; why: string };

const refuse = (why: string): Line => ({ ok: false, why });

/** How an answer in prose starts. A command with one of these names (`This`, `Sorry`) does not exist. */
const PROSE = /^(?:you|to|the|this|that|these|here|here's|sorry|i|i'm|i'd|it|it's|there|please|unfortunately|use|using|run|running|try|simply|just|first|command|answer|sure|certainly|no|not|none|n\/a|unknown|cannot|can't|as|if)$/i;

/** One command on one line that shows all it holds, or why it is not that, in words for the person. */
export function commandLine(raw: unknown): Line {
  if (typeof raw !== "string") return refuse("The answer has no command in it.");
  // A prompt sign or one pair of backticks around it is how commands are written about, not part of them.
  const line = raw.trim().replace(/^`([^`\r\n]+)`$/, "$1").replace(/^\$ (?=\S)/, "").replace(/\t/g, " ").trim();
  if (!line.replace(/[`\s]/g, "")) return refuse("The answer has no command in it.");
  if (/[\r\n]/.test(line)) return refuse("The answer has more than one line, and a terminal could run those at once.");
  for (const ch of line) if (isControl(ch.codePointAt(0) ?? 0)) return refuse("The answer has control characters in it, which could do more than it shows.");
  if (HIDDEN.test(line)) return refuse("The answer has characters in it that cannot be seen, so what it shows may not be what it does.");
  if (line.length > COMMAND_MAX) return refuse("The answer is too long to check by reading.");
  if (line.startsWith("#")) return refuse("The answer is a remark, not a command.");
  const words = line.split(/\s+/), first = (words[0] ?? "").replace(/[,:;.!?]+$/, "");
  const prose = PROSE.test(first) && words.length > 1;
  const sentence = words.length > 3 && /^[A-Z][a-z]+$/.test(first) && /[a-z][.!?]$/.test(line) && !/\s-/.test(line);
  return prose || sentence ? refuse("The answer is a sentence, not a command.") : { ok: true, line };
}

// ------------------------------------------------------------------ the prompt

/** What the pane is doing, as live.ts reads it, and what the host says about it. */
export interface PromptNow {
  accepting: boolean;
  fullscreen: boolean;
  running: boolean;
  /** The cursor is on a question such as "Password:". */
  secret: boolean;
  /** A coding agent runs in the pane. */
  agent: boolean;
  /** The program in front is a connection to another computer. */
  remote: boolean;
  /** Something is typed at the prompt already. */
  typed: boolean;
}

/** Why nothing can be put at the prompt now, in words, or null when it can. */
export function promptBusy(p: PromptNow): string | null {
  if (!p.accepting) return "This shell has ended or is not connected, so nothing can be put at its prompt.";
  if (p.agent) return "A coding agent is running in this pane, so nothing can be put at a prompt here.";
  if (p.fullscreen) return "A full-screen program is using this terminal. Close it first.";
  if (p.secret) return "The terminal is asking for a password. Answer that first.";
  // Over ssh the shell here is busy with ssh itself, and the prompt is the other computer's.
  if (p.running && !p.remote) return "A program is running in this terminal. Wait for it, or stop it first.";
  if (p.typed) return "Something is typed at the prompt already. Clear it first, so the two are not run as one.";
  return null;
}

/** What a prompt ends with: `$`, `#`, `%`, `>` and the arrows themes use. */
const PROMPT_END = /[$#%>❯➜»›λ▶]\s*$/;

/**
 * Is something typed at the prompt? `followed` is what the keys sent add up to, null after an edit they cannot tell (an arrow,
 * Tab). Keys given to a pager stay in it, so the screen has the last word: `before` and `after` are the cursor's row around it.
 */
export function somethingTyped(followed: string | null, before: string, after: string): boolean {
  if (followed === "") return false;
  if (followed !== null) return before.trimEnd().endsWith(followed.trimEnd()) && followed.trim() !== "";
  return !PROMPT_END.test(before) || after.slice(0, 2).trim() !== "";
}

const REMOTE = /^(?:ssh|mosh|mosh-client|autossh|telnet|plink)(?:\.exe)?$/i;
/** Is the pane talking to another computer? From the program in front, or the command that runs when the host cannot tell. */
export function isRemote(fg: string | undefined, runningCommand: string | null): boolean {
  if (fg) return REMOTE.test(fg.replace(/^.*[\\/]/, ""));
  const first = (runningCommand ?? "").trim().split(/\s+/)[0] ?? "";
  return REMOTE.test(first.replace(/^.*[\\/]/, ""));
}
