// Co-pilot terminal (Labs, `labsCopilot`; browse.html#copilot-terminal): pure, no DOM, no SDK, no network.
//
// As the person types at a prompt, a ghost suggestion completes the line: first from their own command history in Terminal
// (newest first), then from a small built-in catalogue of common commands. Under it, one plain line says what the command
// will do, and a destructive command (rm -rf, a force push, dd onto a disk, ...) gets a warning tone with the risky part of
// the line marked. Nothing here runs anything: a suggestion only fills the input when the person accepts it with →, and Enter
// is always theirs. Risk detection is a heuristic, never a guarantee; the words say "check", not "safe".

import type { ShellKind } from "./drop";
import type { OsKind } from "./settings";

/** A built-in command: the text that can be suggested, and what it does in plain words. */
export interface CatalogueEntry {
  /** The whole command as it would be typed (no placeholders), also the word prefix it explains. */
  cmd: string;
  /** What it does. `{args}` is replaced with the rest of the line's arguments; `bare` is used when there are none. */
  explain: string;
  bare?: string;
  /** Only explain lines that start with these words; never offer it as a ghost (it needs an argument). */
  noSuggest?: boolean;
}

/** Most common first: the first entry that completes what was typed is the one offered. */
export const CATALOGUE: readonly CatalogueEntry[] = [
  { cmd: "git status", explain: "Shows which files changed and what is staged for the next commit." },
  { cmd: "git diff", explain: "Shows the changes in your files that are not staged yet." },
  { cmd: "git diff --staged", explain: "Shows the changes staged for the next commit." },
  { cmd: "git add .", explain: "Stages every change in this folder for the next commit." },
  { cmd: "git add", explain: "Stages {args} for the next commit.", bare: "Stages files for the next commit.", noSuggest: true },
  { cmd: "git commit", explain: "Records the staged changes as a new commit, on this computer only." },
  { cmd: "git commit -m", explain: "Records the staged changes as a new commit with that message, on this computer only.", noSuggest: true },
  { cmd: "git commit --amend", explain: "Rewrites the last commit with the staged changes; if it was already pushed, others will see a different history." },
  { cmd: "git pull", explain: "Fetches new commits from the remote and merges them into this branch." },
  { cmd: "git push", explain: "Sends your commits on this branch to the remote." },
  { cmd: "git fetch", explain: "Downloads new commits from the remote without changing your files." },
  { cmd: "git log --oneline", explain: "Lists recent commits, one per line." },
  { cmd: "git log", explain: "Lists the commits on this branch, newest first." },
  { cmd: "git branch", explain: "Lists the branches on this computer." },
  { cmd: "git checkout", explain: "Switches to {args}.", bare: "Switches branches or restores files.", noSuggest: true },
  { cmd: "git switch", explain: "Switches to the branch {args}.", bare: "Switches branches.", noSuggest: true },
  { cmd: "git stash", explain: "Puts your uncommitted changes aside so the files match the last commit; git stash pop brings them back." },
  { cmd: "git stash pop", explain: "Brings back the changes you last put aside with git stash." },
  { cmd: "git clone", explain: "Downloads a copy of {args} into a new folder.", bare: "Downloads a copy of a repository.", noSuggest: true },
  { cmd: "git merge", explain: "Merges {args} into this branch.", bare: "Merges another branch into this one.", noSuggest: true },
  { cmd: "git rebase", explain: "Replays this branch's commits on top of {args}, rewriting them.", bare: "Replays this branch's commits on top of another, rewriting them.", noSuggest: true },
  { cmd: "ls -la", explain: "Lists every file here, hidden ones too, with sizes, owners and dates." },
  { cmd: "ls", explain: "Lists the files in {args}.", bare: "Lists the files in this folder." },
  { cmd: "cd", explain: "Moves to the folder {args}.", bare: "Moves to your home folder.", noSuggest: true },
  { cmd: "cd ..", explain: "Moves up to the folder that contains this one." },
  { cmd: "pwd", explain: "Prints the folder you are in." },
  { cmd: "mkdir -p", explain: "Creates the folder {args}, and any missing folders above it.", noSuggest: true },
  { cmd: "mkdir", explain: "Creates the folder {args}.", noSuggest: true },
  { cmd: "cat", explain: "Prints the contents of {args}.", noSuggest: true },
  { cmd: "less", explain: "Shows {args} a screen at a time; q leaves.", noSuggest: true },
  { cmd: "cp -r", explain: "Copies folders and everything in them: {args}.", noSuggest: true },
  { cmd: "cp", explain: "Copies {args}; a file already at the target is replaced.", noSuggest: true },
  { cmd: "mv", explain: "Moves or renames {args}; a file already at the target is replaced.", noSuggest: true },
  { cmd: "touch", explain: "Creates {args} if missing, or updates its date.", noSuggest: true },
  { cmd: "grep -rn", explain: "Searches the files under a folder for text and shows matching lines with their numbers.", noSuggest: true },
  { cmd: "grep", explain: "Shows the lines that contain a pattern.", noSuggest: true },
  { cmd: "find . -name", explain: "Finds files by name under this folder.", noSuggest: true },
  { cmd: "du -sh", explain: "Shows how much disk space {args} uses.", bare: "Shows how much disk space this folder uses." },
  { cmd: "df -h", explain: "Shows how full each disk is." },
  { cmd: "top", explain: "Shows the programs using the most processor and memory, live; q leaves." },
  { cmd: "ps aux", explain: "Lists every running program." },
  { cmd: "which", explain: "Shows where the program {args} is installed.", noSuggest: true },
  { cmd: "man", explain: "Opens the manual for {args}; q leaves.", noSuggest: true },
  { cmd: "history", explain: "Lists the commands you ran in this shell." },
  { cmd: "clear", explain: "Clears the screen." },
  { cmd: "exit", explain: "Ends this shell session." },
  { cmd: "npm install", explain: "Downloads the packages this project lists and installs them here." },
  { cmd: "npm test", explain: "Runs this project's tests." },
  { cmd: "npm run build", explain: "Runs this project's build script." },
  { cmd: "npm run dev", explain: "Starts this project's development server." },
  { cmd: "npm run", explain: "Runs the project script {args}.", bare: "Lists this project's scripts." },
  { cmd: "npx", explain: "Runs the package {args}, downloading it first if it is not installed.", noSuggest: true },
  { cmd: "pnpm install", explain: "Downloads the packages this project lists and installs them here." },
  { cmd: "pnpm test", explain: "Runs this project's tests." },
  { cmd: "yarn install", explain: "Downloads the packages this project lists and installs them here." },
  { cmd: "pip install", explain: "Downloads and installs the Python package {args}.", noSuggest: true },
  { cmd: "python3 -m venv .venv", explain: "Creates a Python virtual environment in .venv." },
  { cmd: "python3", explain: "Runs {args} with Python.", bare: "Opens the Python prompt." },
  { cmd: "cargo build", explain: "Compiles this Rust project." },
  { cmd: "cargo test", explain: "Builds and runs this Rust project's tests." },
  { cmd: "cargo run", explain: "Builds and runs this Rust project." },
  { cmd: "make", explain: "Runs the build steps in this folder's Makefile." },
  { cmd: "docker ps", explain: "Lists the running containers." },
  { cmd: "docker compose up", explain: "Starts the services in this folder's compose file." },
  { cmd: "docker compose down", explain: "Stops and removes the services in this folder's compose file (volumes are kept)." },
  { cmd: "docker images", explain: "Lists the container images on this computer." },
  { cmd: "kubectl get pods", explain: "Lists the pods in the cluster you are connected to." },
  { cmd: "ssh", explain: "Opens a shell on another computer: {args}.", noSuggest: true },
  { cmd: "curl", explain: "Fetches {args} from the network and prints it.", noSuggest: true },
  { cmd: "tar -xzf", explain: "Unpacks the archive {args} into this folder.", noSuggest: true },
  { cmd: "tar -czf", explain: "Packs files into the archive {args}.", noSuggest: true },
  { cmd: "chmod +x", explain: "Lets {args} be run as a program.", noSuggest: true },
  { cmd: "echo", explain: "Prints {args}.", noSuggest: true },
  { cmd: "export", explain: "Sets {args} for this shell and the programs it starts.", noSuggest: true },
  { cmd: "code .", explain: "Opens this folder in VS Code." },
  { cmd: "open .", explain: "Opens this folder in the Finder." },
];

/** Unix commands that Windows' own shells do not have (or read differently), so they are never suggested there. */
const UNIX_ONLY = new Set(["ls -la", "mkdir -p", "less", "touch", "grep -rn", "grep", "find . -name", "du -sh", "df -h", "top", "ps aux", "which", "man", "python3 -m venv .venv", "python3", "chmod +x", "export", "open ."]);
/** Of the rest, the ones PowerShell has under the same name and the Command Prompt does not. */
const NOT_IN_CMD = new Set(["ls", "pwd", "cat", "cp -r", "cp", "mv", "history", "clear"]);

/** What people type instead in both of Windows' shells. */
const WINDOWS: readonly CatalogueEntry[] = [
  { cmd: "python -m venv .venv", explain: "Creates a Python virtual environment in .venv." },
  { cmd: "python", explain: "Runs {args} with Python.", bare: "Opens the Python prompt." },
  { cmd: "winget upgrade", explain: "Lists the installed apps that have a newer version." },
  { cmd: "ipconfig", explain: "Shows this computer's network addresses." },
  { cmd: "explorer .", explain: "Opens this folder in File Explorer." },
];
const POWERSHELL: readonly CatalogueEntry[] = [
  { cmd: "ls -Force", explain: "Lists every file here, hidden ones too, with sizes and dates." },
  { cmd: "Get-ChildItem -Recurse -Filter", explain: "Finds files by name under this folder.", noSuggest: true },
  { cmd: "Get-ChildItem", explain: "Lists the files in {args}.", bare: "Lists the files in this folder." },
  { cmd: "Get-Process", explain: "Lists every running program." },
  { cmd: "Get-PSDrive -PSProvider FileSystem", explain: "Shows how full each disk is." },
  { cmd: "Get-Command", explain: "Shows where the program {args} is installed.", noSuggest: true },
  { cmd: "Get-Help", explain: "Shows the manual for {args}.", noSuggest: true },
  { cmd: "Select-String", explain: "Shows the lines that contain a pattern.", noSuggest: true },
  { cmd: "New-Item", explain: "Creates {args}.", noSuggest: true },
];
const COMMAND_PROMPT: readonly CatalogueEntry[] = [
  { cmd: "dir", explain: "Lists the files in {args}.", bare: "Lists the files in this folder." },
  { cmd: "dir /a", explain: "Lists every file here, hidden ones too, with sizes and dates." },
  { cmd: "cls", explain: "Clears the screen." },
  { cmd: "tasklist", explain: "Lists every running program." },
  { cmd: "type", explain: "Prints the contents of {args}.", noSuggest: true },
  { cmd: "copy", explain: "Copies {args}; a file already at the target is replaced.", noSuggest: true },
  { cmd: "move", explain: "Moves or renames {args}; a file already at the target is replaced.", noSuggest: true },
  { cmd: "where", explain: "Shows where the program {args} is installed.", noSuggest: true },
  { cmd: "findstr", explain: "Shows the lines that contain a pattern.", noSuggest: true },
];

const OPEN_HERE: Record<OsKind, CatalogueEntry | null> = {
  mac: null,
  win: { cmd: "explorer .", explain: "Opens this folder in File Explorer." },
  linux: { cmd: "xdg-open .", explain: "Opens this folder in your file manager." },
};

/** The built-in commands of the shell a session runs: PowerShell and the Command Prompt get their own words for a listing, a
 *  running program and this folder's window; a Unix shell on Windows or Linux opens the folder the way that system does. */
export function catalogueFor(shell: ShellKind, os: OsKind): readonly CatalogueEntry[] {
  if (shell === "powershell" || shell === "cmd") {
    const kept = CATALOGUE.filter((e) => !UNIX_ONLY.has(e.cmd) && !(shell === "cmd" && NOT_IN_CMD.has(e.cmd)));
    return [...kept.map((e) => (shell === "cmd" && e.cmd === "cd" ? { ...e, bare: "Shows the folder you are in." } : e)), ...(shell === "powershell" ? POWERSHELL : COMMAND_PROMPT), ...WINDOWS];
  }
  const here = OPEN_HERE[os];
  return here ? CATALOGUE.map((e) => (e.cmd === "open ." ? here : e)) : CATALOGUE;
}

export type RiskLevel = "caution" | "danger";

/** A risky part of a line: what to check and why, with its place in the line (UTF-16 offsets, end exclusive). */
export interface Risk {
  level: RiskLevel;
  why: string;
  start: number;
  end: number;
}

interface Tok { text: string; start: number; end: number; op?: boolean }

const OPS = ["&&", "||", ">>", ";", "|", "&", ">"] as const;

/** Split a line into words and operators, honouring quotes and backslashes (a quoted "rm -rf" is one word, never a command).
 *  `windows`: a backslash is part of a path there, never an escape. */
export function tokenize(line: string, windows = false): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i]!;
    if (c === " " || c === "\t") { i++; continue; }
    const op = OPS.find((o) => line.startsWith(o, i));
    if (op) { out.push({ text: op, start: i, end: i + op.length, op: true }); i += op.length; continue; }
    const start = i;
    let text = "";
    while (i < n) {
      const ch = line[i]!;
      if (ch === " " || ch === "\t" || OPS.some((o) => line.startsWith(o, i))) break;
      if (ch === "\\" && !windows && i + 1 < n) { text += line[i + 1]; i += 2; continue; }
      if (ch === "'" || ch === "\"") {
        const close = line.indexOf(ch, i + 1);
        const stop = close < 0 ? n : close;
        text += line.slice(i + 1, stop);
        i = stop + 1;
        continue;
      }
      text += ch; i++;
    }
    out.push({ text, start, end: Math.min(i, n) });
  }
  return out;
}

/** One simple command: its words after any `sudo`, `env X=1`, `nohup`, `time` and `X=1` prefixes. */
interface Cmd { words: Tok[]; sudo: boolean; redirects: Tok[]; pipedInto: Tok[] | null }

const PREFIX = new Set(["sudo", "doas", "nohup", "time", "command", "exec", "env", "builtin", "nice"]);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

function commands(toks: Tok[]): Cmd[] {
  const out: Cmd[] = [];
  let cur: Tok[] = [];
  let redirects: Tok[] = [];
  let pipe = false;
  const close = (next: "pipe" | "end") => {
    let sudo = false;
    let k = 0;
    while (k < cur.length) {
      const w = cur[k]!.text;
      if (w === "sudo" || w === "doas") {
        sudo = true; k++;
        while (k < cur.length && cur[k]!.text.startsWith("-")) k += /^-[ugCDhpr]$/.test(cur[k]!.text) ? 2 : 1; // -u user takes a value
        continue;
      }
      if (PREFIX.has(w) || ASSIGN.test(w)) { k++; continue; }
      break;
    }
    const words = cur.slice(k);
    const cmd: Cmd = { words, sudo, redirects, pipedInto: null };
    if (pipe && out.length) out[out.length - 1]!.pipedInto = words;
    if (words.length || redirects.length) out.push(cmd);
    cur = []; redirects = []; pipe = next === "pipe";
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.op && (t.text === ">" || t.text === ">>")) { const target = toks[i + 1]; if (target && !target.op) { redirects.push(target); i++; } continue; }
    if (t.op) { close(t.text === "|" ? "pipe" : "end"); continue; }
    cur.push(t);
  }
  close("end");
  return out;
}

const base = (w: string) => w.slice(w.lastIndexOf("/") + 1).toLowerCase();
/** Short flags joined (`-rf` → r, f) and long flags, lower-cased for the letters' sake only where it does not matter. */
const shortHas = (w: string, ch: string) => /^-[A-Za-z]+$/.test(w) && w.slice(1).includes(ch);
const spanOf = (toks: Tok[]): Pick<Risk, "start" | "end"> => ({ start: toks[0]!.start, end: toks[toks.length - 1]!.end });

/** The riskiest thing in one simple command, or null. */
function riskOfCmd(c: Cmd): Risk | null {
  const w = c.words;
  const at = (lvl: RiskLevel, why: string, toks: Tok[]): Risk => ({ level: lvl, why, ...spanOf(toks.length ? toks : w.slice(0, 1)) });
  for (const r of c.redirects) {
    if (/^\/dev\/(?:sd|hd|nvme|disk|rdisk|mmcblk|vd|xvd)/.test(r.text)) return at("danger", "Writes straight onto a disk device, overwriting what is on it.", [r]);
  }
  if (!w.length) return null;
  const name = base(w[0]!.text);
  const args = w.slice(1);
  const flags = args.filter((a) => a.text.startsWith("-"));
  const operands = args.filter((a) => !a.text.startsWith("-"));
  const has = (...names: string[]) => flags.filter((f) => names.includes(f.text));
  const everything = operands.some((o) => ["/", "/*", "~", "~/", "~/*", "$HOME", "*", ".", "./", ".."].includes(o.text));

  if (/^(mkfs|newfs)\./.test(name)) return at("danger", "Erases or repartitions a disk or partition. Everything on it is lost.", [w[0]!]);
  switch (name) {
    case "rm": {
      const rec = flags.filter((f) => shortHas(f.text, "r") || shortHas(f.text, "R") || f.text === "--recursive");
      const force = flags.filter((f) => shortHas(f.text, "f") || f.text === "--force");
      if (rec.length && everything) return at("danger", "Deletes everything under that folder, without asking. This cannot be undone.", [...new Set([...rec, ...force])].sort((a, b) => a.start - b.start));
      if (rec.length && force.length) return at("danger", "Deletes the named files and folders and everything inside them, without asking. This cannot be undone.", [...new Set([...rec, ...force])].sort((a, b) => a.start - b.start));
      if (rec.length) return at("danger", "Deletes the named folders and everything inside them. This cannot be undone.", rec);
      return at("caution", "Deletes the named files. The terminal has no Trash, so they cannot be brought back.", [w[0]!]);
    }
    case "rmdir": return null;
    case "shred": return at("danger", "Overwrites the files so they can never be recovered.", [w[0]!]);
    case "dd": {
      const of = args.filter((a) => a.text.startsWith("of="));
      if (of.length) return at("danger", "Writes raw bytes onto the target, overwriting what is there; pointed at a disk, it erases the disk.", of);
      return null;
    }
    case "mkfs": case "wipefs": case "fdisk": case "sfdisk": case "parted": case "format":
      return at("danger", "Erases or repartitions a disk or partition. Everything on it is lost.", [w[0]!]);
    case "diskutil":
      if (operands[0] && /^(erase|partition|zero|secureErase|reformat)/i.test(operands[0].text)) return at("danger", "Erases or repartitions a disk. Everything on it is lost.", [operands[0]]);
      return null;
    case "chmod": {
      const rec = flags.filter((f) => shortHas(f.text, "R") || f.text === "--recursive");
      const wide = operands.filter((o) => /^0?777$|^a\+rwx$|^ugo\+rwx$/.test(o.text));
      if (wide.length) return at("danger", "Lets every user and program on this computer read, change and run these files.", [...rec, ...wide]);
      if (rec.length && everything) return at("caution", "Changes permissions on everything under that folder.", rec);
      return null;
    }
    case "chown":
      if (flags.some((f) => shortHas(f.text, "R") || f.text === "--recursive") && everything) return at("caution", "Changes the owner of everything under that folder.", [w[0]!]);
      return null;
    case "git": return riskOfGit(args, at);
    case "find": {
      const del = args.filter((a) => a.text === "-delete" || ((a.text === "-exec" || a.text === "-execdir") && args.some((b) => b.start > a.start && base(b.text) === "rm")));
      if (del.length) return at("danger", "Deletes every file the search finds, without asking.", del);
      return null;
    }
    case "kill": case "killall": case "pkill": {
      const nine = has("-9", "-KILL", "-SIGKILL", "-s");
      return at("caution", "Stops running programs at once; they do not get to save their work.", nine.length ? nine : [w[0]!]);
    }
    case "shutdown": case "reboot": case "halt": case "poweroff":
      return at("caution", "Shuts down or restarts this computer.", [w[0]!]);
    case "truncate": return at("caution", "Cuts the file to the given size; what is cut is gone.", [w[0]!]);
    case "docker": {
      const sub = operands.map((o) => o.text).join(" ");
      if (/\b(system|volume|image|container|builder) prune\b/.test(sub) || /^(volume rm|rmi)\b/.test(sub)) return at("danger", "Deletes containers, images or volumes, and the data in them.", [operands[0] ?? w[0]!]);
      return null;
    }
    case "kubectl":
      if (operands[0]?.text === "delete") return at("danger", "Deletes resources from the cluster you are connected to.", [operands[0]]);
      return null;
    case "terraform": case "tofu":
      if (operands[0]?.text === "destroy") return at("danger", "Destroys every resource this configuration manages.", [operands[0]]);
      if (operands[0]?.text === "apply" && has("-auto-approve", "--auto-approve").length) return at("danger", "Changes real infrastructure without showing you the plan first.", has("-auto-approve", "--auto-approve"));
      return null;
    case "npm": case "pnpm": case "yarn": case "cargo": case "gem": case "twine":
      if (operands[0]?.text === "publish" || operands[0]?.text === "upload") return at("caution", "Publishes this package to a public registry, where anyone can download it.", [operands[0]]);
      return null;
    case "scp": case "rsync": {
      const remote = operands.slice(1).filter((o) => /^[^/\s]*[^/\s:]:/.test(o.text) && !/^[A-Za-z]:\\/.test(o.text));
      const del = has("--delete", "--delete-after", "--delete-before");
      if (del.length) return at("danger", "Deletes files at the target that are not in the source.", del);
      if (remote.length) return at("caution", `Sends files from this computer to ${remote[0]!.text.split(":")[0]}.`, remote);
      return null;
    }
    case "mv":
      if (operands.some((o) => o.text === "/dev/null")) return at("danger", "Throws the file away; it cannot be brought back.", operands.filter((o) => o.text === "/dev/null"));
      return null;
    case "psql": case "mysql": case "sqlite3": case "sqlcmd": {
      const sql = args.filter((a) => /\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from)\b/i.test(a.text));
      if (sql.length) return at("danger", "Deletes tables or rows from the database.", sql);
      return null;
    }
    case "remove-item": case "ri": case "del": case "erase": case "rd": {
      const rec = flags.filter((f) => /^(-recurse|\/s)$/i.test(f.text) || f.text.toLowerCase() === "-r");
      const force = flags.filter((f) => /^(-force|\/q|\/f)$/i.test(f.text));
      if (rec.length || force.length) return at("danger", "Deletes the named files and folders, and everything inside them, without asking.", [...rec, ...force].sort((a, b) => a.start - b.start));
      return at("caution", "Deletes the named files.", [w[0]!]);
    }
    case "format-volume": case "clear-disk": return at("danger", "Erases a disk. Everything on it is lost.", [w[0]!]);
    default: return null;
  }
}

function riskOfGit(args: Tok[], at: (l: RiskLevel, why: string, t: Tok[]) => Risk): Risk | null {
  const sub = args.find((a) => !a.text.startsWith("-"));
  if (!sub) return null;
  const rest = args.filter((a) => a.start > sub.start);
  const f = (...names: string[]) => rest.filter((a) => names.includes(a.text));
  switch (sub.text) {
    case "push": {
      const force = rest.filter((a) => a.text === "--force" || a.text === "-f" || (shortHas(a.text, "f") && a.text.length <= 4) || /^\+/.test(a.text));
      if (force.length) return at("danger", "Overwrites the branch on the remote with yours; commits other people pushed there can be lost.", force);
      const lease = f("--force-with-lease", "--force-if-includes");
      if (lease.length) return at("caution", "Overwrites the branch on the remote, unless someone pushed to it since you last fetched.", lease);
      const del = f("--delete", "-d");
      if (del.length) return at("danger", "Deletes the branch on the remote.", del);
      return null;
    }
    case "reset": {
      const hard = f("--hard");
      if (hard.length) return at("danger", "Throws away every uncommitted change in your files. This cannot be undone.", hard);
      return null;
    }
    case "clean": {
      const force = rest.filter((a) => shortHas(a.text, "f") || a.text === "--force");
      if (force.length) return at("danger", "Deletes the files git does not track, without asking.", force);
      return null;
    }
    case "checkout": case "restore": {
      const all = rest.filter((a) => a.text === "." || (a.text === "--" && rest.some((b) => b.start > a.start && b.text === ".")));
      if (all.length) return at("danger", "Throws away the uncommitted changes in your files. This cannot be undone.", all);
      return null;
    }
    case "branch": {
      const D = rest.filter((a) => a.text === "-D" || (a.text === "-d" && rest.some((b) => b.text === "--force" || b.text === "-f")));
      if (D.length) return at("danger", "Deletes the branch even if its commits are not merged anywhere.", D);
      return null;
    }
    case "stash": {
      const sub2 = rest.find((a) => !a.text.startsWith("-"));
      if (sub2 && (sub2.text === "clear" || sub2.text === "drop")) return at("caution", "Deletes changes you put aside; they are hard to get back.", [sub2]);
      return null;
    }
    case "rebase": return at("caution", "Rewrites this branch's commits; if they were already pushed, pushing again needs a force push.", [sub]);
    case "filter-branch": case "filter-repo": return at("danger", "Rewrites the whole history of this repository.", [sub]);
    default: return null;
  }
}

const FORK_BOMB = /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/;

/** The riskiest part of the whole line (every command in it, pipes included), or null. Danger beats caution; first wins. */
export function riskOf(line: string, windows = false): Risk | null {
  const fb = FORK_BOMB.exec(line);
  if (fb) return { level: "danger", why: "Starts copies of itself until the computer runs out of memory and stops responding.", start: fb.index, end: fb.index + fb[0].length };
  const cmds = commands(tokenize(line, windows));
  let found: Risk | null = null;
  for (const c of cmds) {
    // Downloading a script and piping it into a shell runs code nobody has read.
    if (c.words.length && ["curl", "wget"].includes(base(c.words[0]!.text)) && c.pipedInto?.length && /^(sh|bash|zsh|fish|dash|python3?|perl|ruby|node|iex)$/.test(base(c.pipedInto[0]!.text))) {
      const r: Risk = { level: "danger", why: "Downloads a script and runs it at once, without showing it to you first.", ...spanOf(c.pipedInto.slice(0, 1)) };
      if (!found || found.level === "caution") found = r;
      continue;
    }
    const r = riskOfCmd(c);
    if (!r) continue;
    const withSudo = c.sudo && !/administrator/.test(r.why) ? { ...r, why: `${r.why} It runs as administrator.` } : r;
    if (!found || (found.level === "caution" && withSudo.level === "danger")) found = withSudo;
  }
  return found;
}

const words = (s: string) => tokenize(s).filter((t) => !t.op).map((t) => t.text);

/** What the line will do, in one plain sentence; null when Mini does not know the command. */
export function explain(line: string, catalogue: readonly CatalogueEntry[] = CATALOGUE, windows = false): string | null {
  const risk = riskOf(line, windows);
  if (risk) return risk.why;
  const cmds = commands(tokenize(line, windows)).filter((c) => c.words.length);
  if (!cmds.length) return null;
  const first = explainCmd(cmds[0]!, catalogue);
  if (!first) return null;
  const more = cmds.length - 1;
  const withSudo = cmds[0]!.sudo ? `${first} It runs as administrator.` : first;
  return more ? `${withSudo} Then ${more === 1 ? "one more command" : `${more} more commands`}.` : withSudo;
}

function explainCmd(c: Cmd, catalogue: readonly CatalogueEntry[]): string | null {
  const w = c.words.map((t) => t.text);
  let best: CatalogueEntry | null = null;
  let bestLen = 0;
  for (const e of catalogue) {
    const ew = words(e.cmd);
    if (ew.length <= bestLen || ew.length > w.length) continue;
    if (ew.every((x, i) => (i === 0 ? base(w[0]!) === x.toLowerCase() : w[i] === x))) { best = e; bestLen = ew.length; }
  }
  if (!best) return null;
  const rest = w.slice(bestLen).filter((a) => !a.startsWith("-"));
  if (!best.explain.includes("{args}")) return best.explain;
  if (!rest.length) return best.bare ?? null;
  const shown = rest.join(" ");
  return best.explain.replace("{args}", shown.length > 60 ? `${shown.slice(0, 57)}...` : shown);
}

export type SuggestionSource = "history" | "catalogue";

export interface Suggestion {
  /** The whole line if accepted. */
  line: string;
  /** What → would add after what was typed. */
  rest: string;
  source: SuggestionSource;
}

/** Longest line considered; longer typing gets no suggestion. */
export const MAX_TYPED = 500;
/** Catalogue suggestions start after this many typed characters (history ones after one). */
export const CATALOGUE_MIN = 2;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

/**
 * The completion for what was typed: the newest history line that starts with it, else the first catalogue command that
 * does. Never a line with a control character (a newline would run it), never the typed line itself.
 */
export function suggest(typed: string, history: readonly string[], catalogue: readonly CatalogueEntry[] = CATALOGUE): Suggestion | null {
  if (!typed.trim() || typed.length > MAX_TYPED || CONTROL.test(typed)) return null;
  const ok = (l: string) => l.length > typed.length && l.startsWith(typed) && !CONTROL.test(l);
  for (const h of history) if (ok(h)) return { line: h, rest: h.slice(typed.length), source: "history" };
  if (typed.trim().length < CATALOGUE_MIN) return null;
  for (const e of catalogue) if (!e.noSuggest && ok(e.cmd)) return { line: e.cmd, rest: e.cmd.slice(typed.length), source: "catalogue" };
  return null;
}

/** What the screen should show for the line being typed. */
export interface CopilotView {
  typed: string;
  /** The ghost text after the cursor ("" when there is no suggestion: a risky typed line still gets its warning). */
  ghost: string;
  source: SuggestionSource | null;
  /** The plain line under it, or null. */
  explain: string | null;
  risk: Risk | null;
}

/** What the screen shows of the line being typed. */
export interface ScreenLine {
  /** The cursor row's text up to the cursor. */
  before: string;
  /** The cursor row's text from the cursor on (a shell's own autosuggestion or a right prompt lives here). */
  after: string;
  /** Columns left from the cursor to the edge. */
  room: number;
}

/**
 * The co-pilot's view for this moment, or null to show nothing. `typed` is what Terminal followed of the keys sent (null when
 * the shell edited the line in ways it cannot follow). Nothing is shown unless the screen's row really ends with what was
 * typed (so the ghost lands right after the shell's echo, and never at a prompt that does not echo); a ghost is offered only
 * when the cells it would cover are empty (a shell's own autosuggestion, fish's, wins) and it fits on the row.
 */
export function copilotView(typed: string | null, history: readonly string[], screen: ScreenLine, shell: ShellKind = "posix", os: OsKind = "mac"): CopilotView | null {
  const windows = shell === "powershell" || shell === "cmd";
  const catalogue = catalogueFor(shell, os);
  if (typed === null || !typed.trim() || !screen.before.endsWith(typed)) return null;
  let s = suggest(typed, history, catalogue);
  if (s && (s.rest.length > screen.room || screen.after.slice(0, s.rest.length).trim() !== "")) s = null;
  const full = s ? s.line : typed;
  const risk = riskOf(full, windows);
  if (!s && !risk) return null;
  return { typed, ghost: s?.rest ?? "", source: s?.source ?? null, explain: explain(full, catalogue, windows), risk };
}
