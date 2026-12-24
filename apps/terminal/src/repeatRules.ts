// Labs: Run again when you save. What may be repeated, and which changed files count as a save. Pure: no DOM, no SDK.
//
// A repeat runs with nobody watching, so it is for commands that check or build: one that deletes, publishes, reaches other
// computers, asks for the administrator or takes over the screen is never offered, whatever the person's own copy of it does.
import type { CmdEntry } from "./cmdLog";
import { riskOf } from "./copilot";
import type { OsKind } from "./settings";

const set = (words: string) => new Set(words.split(" "));
/** Acts as somebody else, or on another computer. */
const OUTSIDE = set("sudo doas su pkexec runas ssh scp sftp mosh telnet ftp rsync rclone kubectl helm terraform tofu pulumi ansible ansible-playbook aws gcloud az fly flyctl vercel netlify heroku wrangler firebase gh glab mail sendmail rm rmdir unlink del erase rd");
/** A coding agent: it does not run once and end. The names are those in agents.ts, as they are typed. */
const AGENT_NAMES = set("claude claude-code codex gemini gemini-cli opencode amp copilot cursor-agent aider goose droid pi auggie kiro kiro-cli grok");
/** Takes over the screen, or waits for the keyboard. */
const SCREENS = set("vi vim nvim nano pico emacs micro hx helix less more man top htop btop tmux screen zellij watch fzf lazygit tig ranger nnn mc k9s");
/** Said in a script's name ("deploy", "db:reset"), it changes something that is not here, or that does not come back. */
const VERBS = set("deploy deployment publish release push upload ship destroy purge wipe drop reset delete uninstall");
const GIT_READS = set("status diff log show grep blame ls-files describe rev-parse check-ignore");
const SCRIPT_EXT = /\.(?:sh|bash|zsh|ps1|cmd|bat|py|rb|mjs|cjs)$/i;

export const OUTSIDE_WORDS = "This command can change or delete things, so it is not run by itself. Run it when you need it";
const NOT_NOW = "Run a command that ends by itself first, then you can have it run again when files are saved";

/** The command only checks or builds here, as far as its words tell. */
export function mayRepeat(command: string, os?: OsKind): boolean {
  if (!command.trim() || /[\n\t]/.test(command) || /(?:^|[^&>])&\s*$/.test(command) || riskOf(command, os)) return false;
  for (const raw of command.split(/[\s;&|()`"'=]+/)) {
    if (!raw || raw.startsWith("-")) continue;
    const name = (raw.split(/[\\/]/).at(-1) ?? "").replace(SCRIPT_EXT, "").toLowerCase();
    if (OUTSIDE.has(name) || AGENT_NAMES.has(name) || SCREENS.has(name)) return false;
    // "push.test.ts" is a file; "deploy.sh" and "db:reset" say what they do.
    if (!name.includes(".") && name.split(/[:_-]/).some((w) => VERBS.has(w))) return false;
  }
  for (const m of command.matchAll(/\bgit\s+(?:-[cC]\s+\S+\s+|-\S+\s+)*([\w-]+)/g)) if (!GIT_READS.has(m[1] ?? "")) return false;
  // Sending something with a request is not a check.
  return !/\b(?:curl|wget|http|https|xh)\b.*\s(?:-X|-d|-F|-T|--data\S*|--form|--json|--request|--upload-file|--post-\S+|--method)\b/.test(command);
}

export interface RepeatNow {
  /** Where the session is now. */
  cwd: string;
  /** This entry used the whole screen, or a coding agent ran in it. */
  screen: boolean;
  agent: boolean;
  os?: OsKind;
}

/** Why the last command of a session is not offered; null when it is. */
export function whyNot(last: CmdEntry | null, now: RepeatNow): string | null {
  if (!last || last.running || last.exit === null || last.exit === 130 || last.exit === 143) return NOT_NOW;
  if (last.command === null) return "Terminal did not keep that command, so it cannot run it again";
  if (now.agent || now.screen) return "This program needs you at the keyboard, so it is not run by itself";
  if (/[\n\t]/.test(last.command)) return "It has several lines. Only a command of one line can run again when files are saved";
  if (!mayRepeat(last.command, now.os)) return OUTSIDE_WORDS;
  if (!last.cwd || last.cwd !== now.cwd) return "This terminal is in another folder now. Run the command here first";
  return null;
}

// ------------------------------------------------------------------ which files count

const OUTPUT_DIRS = set("node_modules dist build target out coverage __pycache__ vendor");
/** What tools and editors leave beside the files a person saves. */
const LEAVINGS = /~$|^4913$|\.(?:log|tmp|temp|swp|swx|swo|bak|tsbuildinfo|pyc|pyo|class|o)$/i;

/** One of these names is a file a person saves: not a hidden one, not what a tool writes for itself. */
export const countsAsSave = (names: readonly (string | undefined)[]): boolean =>
  names.some((n) => !!n && !n.startsWith(".") && !OUTPUT_DIRS.has(n) && !LEAVINGS.test(n));

/** Folders right below the command's own that are followed too, when they are there. */
export const NEAR_FOLDERS = ["src", "lib", "app", "test", "tests"] as const;

/** What a terminal answers its shell by itself (its kind, the cursor's place, a colour, that it has the keyboard). Nobody typed it. */
export const isAutomatic = (data: string): boolean =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the escape is what these answers start with
  /^(?:\x1b\[(?:[IO]|[?>=]?[\d;]*[cRnuy]|\?[\d;]*\$y)|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\))+$/.test(data);
