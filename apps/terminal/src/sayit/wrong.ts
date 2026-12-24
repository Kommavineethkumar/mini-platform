// Labs: What went wrong. Plain words for the common ways a command fails, worked out on this computer from the command, its exit
// code and the end of its output. Pure: no DOM, no SDK, no network.
//
// Output is written by programs, so nothing in it is trusted: a name taken from it goes into a suggested command only when it is a
// plain word (`word`), and every suggestion is put at the prompt by a press, never run. No answer is better than a wrong one: each
// rule wants the program's own words, not a word that merely occurs.
import type { OsKind } from "../settings";
import type { ShellFamily } from "./find";
import { commandLine } from "./line";

export interface Failure {
  /** Null when the shell did not say, or it was left out as private. */
  command: string | null;
  exit: number;
  /** What it printed: at least the last lines, oldest first. */
  output: readonly string[];
  os: OsKind;
  shell: ShellFamily;
  /** Lines the person ran before, newest first. */
  history?: readonly string[];
  /** Words on screen before it (names in a listing): what a mistyped name may have meant. */
  seen?: readonly string[];
}
export interface Try { text: string; command?: string }
export interface Answer { id: string; happened: string; why: string; tries: Try[] }

// ------------------------------------------------------------------ words

/** A name from output that is safe to use inside a command: no quoting needed, and it cannot be read as an option. */
const word = (s: string | undefined): string | null => (s && s.length <= 200 && /^[\w@.~/][\w@.+/~-]*$/.test(s) && !/^~[^/]/.test(s) ? s : null);
const quoted = (s: string) => `“${s.length > 80 ? `${s.slice(0, 79)}…` : s}”`;

/** Edits between two words, a swap of neighbours counting as one; stops counting past `max`. */
export function distance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min((last[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (last[j - 1] ?? 0) + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, (before[j - 2] ?? 0) + 1);
      row.push(d);
    }
    before = last; last = row;
  }
  return Math.min(last[b.length] ?? 0, max + 1);
}

/** The words closest to `to`, nearest first: one slip in a short word, two in a longer one. */
export function closest(to: string, among: Iterable<string>, limit = 3): string[] {
  const t = to.toLowerCase(), allowed = t.length <= 2 ? 0 : t.length <= 4 ? 1 : 2, out = new Map<string, number>();
  for (const w of among) {
    if (w === to || out.has(w)) continue;
    const d = distance(t, w.toLowerCase(), allowed);
    if (d <= allowed) out.set(w, d);
  }
  return [...out].sort((a, b) => a[1] - b[1]).slice(0, limit).map(([w]) => w);
}

// ------------------------------------------------------------------ what is known about programs

/** Names people mistype. */
const PROGRAMS = "git ls cd cat cp mv rm mkdir rmdir touch grep find less more tail head sort uniq wc cut sed awk chmod chown sudo ssh scp rsync curl wget tar zip unzip gzip top htop ps kill df du man which whoami uname echo export env history clear exit nano vim nvim emacs code open python python3 pip pip3 node npm npx pnpm yarn bun deno ruby gem bundle rails go cargo rustc rustup java javac mvn gradle docker kubectl helm terraform make cmake gcc clang brew apt apt-get dnf yum pacman systemctl journalctl psql mysql sqlite3 redis-cli aws gcloud az gh jq rg fd fzf tmux screen ping dig netstat lsof ss watch xargs diff patch date".split(" ");

interface Install { brew?: string; apt?: string; winget?: string; other?: string }
/** Where a program usually comes from. A name alone means it is called the same everywhere. */
const INSTALLS: Readonly<Record<string, Install>> = {
  rg: { brew: "ripgrep", apt: "ripgrep", winget: "BurntSushi.ripgrep.MSVC" }, fd: { brew: "fd", apt: "fd-find", winget: "sharkdp.fd" }, bat: { brew: "bat", apt: "bat", winget: "sharkdp.bat" },
  jq: { brew: "jq", apt: "jq", winget: "jqlang.jq" }, fzf: { brew: "fzf", apt: "fzf", winget: "junegunn.fzf" }, htop: { brew: "htop", apt: "htop" }, tree: { brew: "tree", apt: "tree" }, wget: { brew: "wget", apt: "wget", winget: "JernejSimoncic.Wget" },
  curl: { brew: "curl", apt: "curl" }, git: { brew: "git", apt: "git", winget: "Git.Git" }, gh: { brew: "gh", apt: "gh", winget: "GitHub.cli" }, tmux: { brew: "tmux", apt: "tmux" }, vim: { brew: "vim", apt: "vim", winget: "vim.vim" }, nvim: { brew: "neovim", apt: "neovim", winget: "Neovim.Neovim" },
  make: { apt: "build-essential", other: "xcode-select --install" }, gcc: { apt: "build-essential", other: "xcode-select --install" }, cmake: { brew: "cmake", apt: "cmake", winget: "Kitware.CMake" },
  node: { brew: "node", apt: "nodejs", winget: "OpenJS.NodeJS.LTS" }, npm: { brew: "node", apt: "npm", winget: "OpenJS.NodeJS.LTS" }, npx: { brew: "node", apt: "npm", winget: "OpenJS.NodeJS.LTS" },
  python3: { brew: "python", apt: "python3", winget: "Python.Python.3.13" }, pip3: { brew: "python", apt: "python3-pip" }, pip: { brew: "python", apt: "python3-pip" }, pipx: { brew: "pipx", apt: "pipx" }, uv: { brew: "uv", winget: "astral-sh.uv" },
  go: { brew: "go", apt: "golang-go", winget: "GoLang.Go" }, java: { brew: "openjdk", apt: "default-jre" }, javac: { brew: "openjdk", apt: "default-jdk" }, ruby: { brew: "ruby", apt: "ruby" }, cargo: { brew: "rust", apt: "cargo", winget: "Rustlang.Rustup" }, rustc: { brew: "rust", apt: "rustc", winget: "Rustlang.Rustup" },
  ffmpeg: { brew: "ffmpeg", apt: "ffmpeg", winget: "Gyan.FFmpeg" }, convert: { brew: "imagemagick", apt: "imagemagick" }, pandoc: { brew: "pandoc", apt: "pandoc", winget: "JohnMacFarlane.Pandoc" }, kubectl: { brew: "kubernetes-cli", winget: "Kubernetes.kubectl" }, terraform: { brew: "terraform", winget: "Hashicorp.Terraform" },
  psql: { brew: "libpq", apt: "postgresql-client" }, sqlite3: { brew: "sqlite", apt: "sqlite3", winget: "SQLite.SQLite" }, "redis-cli": { brew: "redis", apt: "redis-tools" }, zip: { apt: "zip" }, unzip: { apt: "unzip" }, dig: { brew: "bind", apt: "dnsutils" }, netstat: { apt: "net-tools" }, ifconfig: { apt: "net-tools" }, lsof: { apt: "lsof" }, watch: { brew: "watch", apt: "procps" },
};
/** Programs that come with npm rather than with the system. */
const NPM_PROGRAMS: Readonly<Record<string, string>> = { pnpm: "pnpm", yarn: "yarn", tsc: "typescript", eslint: "eslint", prettier: "prettier", vite: "vite", vercel: "vercel", netlify: "netlify-cli", nodemon: "nodemon", "ts-node": "ts-node", tsx: "tsx" };

function installs(name: string, os: OsKind): Try | null {
  if (Object.hasOwn(NPM_PROGRAMS, name)) return { text: `${name} is installed with npm:`, command: `npm install -g ${NPM_PROGRAMS[name]}` };
  const i = Object.hasOwn(INSTALLS, name) ? INSTALLS[name] : undefined;
  if (!i) return null;
  if (os === "mac") return i.other ? { text: `${name} comes with Apple's command line tools:`, command: i.other } : i.brew ? { text: "To install it with Homebrew:", command: `brew install ${i.brew}` } : null;
  if (os === "win") return i.winget ? { text: "To install it with winget:", command: `winget install ${i.winget}` } : null;
  return i.apt ? { text: "To install it on Ubuntu or Debian (other systems use another command):", command: `sudo apt install ${i.apt}` } : null;
}

/** Python modules whose package has another name. */
const PY_PACKAGES: Readonly<Record<string, string>> = { cv2: "opencv-python", PIL: "Pillow", yaml: "PyYAML", sklearn: "scikit-learn", bs4: "beautifulsoup4", dotenv: "python-dotenv", dateutil: "python-dateutil", serial: "pyserial", Crypto: "pycryptodome", jwt: "PyJWT", magic: "python-magic", git: "GitPython" };

// ------------------------------------------------------------------ the rules

interface Ctx extends Failure {
  /** The last lines as one text. */
  text: string;
  /** The command's words, without `sudo` and settings in front. */
  argv: string[];
  name: string;
  history: readonly string[];
  seen: readonly string[];
}
type Said = Omit<Answer, "id">;
interface Rule { id: string; when: RegExp | ((c: Ctx) => boolean); say(c: Ctx, m: RegExpExecArray): Said | null }

/** The command with one of its words changed, or null when that word is not in it. */
function changed(c: Ctx, from: string, to: string): string | null {
  if (!c.command || !word(to)) return null;
  const at = new RegExp(`(^|[\\s'"=/])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s'"/:])`).exec(c.command);
  if (!at) return null;
  const i = at.index + (at[1]?.length ?? 0);
  return c.command.slice(0, i) + to + c.command.slice(i + from.length);
}
const tries = (...t: (Try | null | false | "" | undefined)[]): Try[] => t.filter((x): x is Try => !!x);
const usesOf = (c: Ctx, first: RegExp): string[] => c.history.flatMap((h) => { const m = first.exec(h.trim()); return m?.[1] ? [m[1]] : []; });
const again = (c: Ctx): Try | null => (c.command ? { text: "Then run it again:", command: c.command } : null);

const portLook = (port: string, c: Ctx): string =>
  c.shell === "powershell" ? `Get-NetTCPConnection -LocalPort ${port} | Select-Object OwningProcess` : c.shell === "cmd" ? `netstat -ano | findstr :${port}` : c.os === "mac" ? `lsof -nP -iTCP:${port} -sTCP:LISTEN` : `ss -ltnp 'sport = :${port}'`;

const RULES: readonly Rule[] = [
  { id: "ssh-key", when: /Permission denied \(([\w,-]*publickey[\w,-]*)\)|git@[\w.-]+: Permission denied/i, say: () => ({
    happened: "The other computer did not accept your sign-in.", why: "It wanted an SSH key it knows, and did not get one.",
    tries: tries({ text: "See which keys are ready to be used:", command: "ssh-add -l" }, { text: "If the list is empty, add your key with ssh-add. If the key is new, add its public half to your account there first." }) }) },
  { id: "host-key", when: /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/, say: () => ({
    happened: "ssh stopped before signing in.", why: "The other computer's identity is not the one ssh remembers, or was never confirmed. That happens after it is set up again, and also when someone is in between.",
    tries: tries({ text: "Ask whoever runs that computer whether its key changed before you go on." }) }) },
  { id: "not-found", when: (c) => c.exit === 127 || /command not found|not recognized as (?:an internal|the name|a name)|Unknown command:|^\S*sh: (?:line )?\d+: \S+: not found\s*$/im.test(c.text), say: (c) => {
    const m = /(?:command not found: |Unknown command: ['"]?|The term ['"]|^['"])([^\s'":]+)/im.exec(c.text) ?? /(?:^|[\s:])([^\s:]+): (?:command )?not found/im.exec(c.text);
    const name = word(m?.[1] ?? c.name) ?? "";
    if (!name) return null;
    // A script of the project called it: the packages the project lists are what is missing.
    if (/^(?:npm|npx|pnpm|yarn|bun)$/.test(c.name) && name !== c.name) return {
      happened: `The script needs ${quoted(name)}, and it is not installed.`, why: "The project's packages were probably not installed yet, or this one is not in its package.json.",
      tries: tries({ text: "Install what the project lists:", command: `${c.name === "npx" ? "npm" : c.name} install` }, again(c)) };
    const mine = c.history.map((h) => h.trim().split(/\s+/)[0] ?? "").filter((w) => /^[\w.+-]+$/.test(w) && w !== name);
    // A name that is in use is not a slip of another one.
    const near = PROGRAMS.includes(name) || Object.hasOwn(INSTALLS, name) || Object.hasOwn(NPM_PROGRAMS, name) ? [] : closest(name, [...PROGRAMS, ...mine], 2);
    const fixed = near.flatMap((n) => { const line = name === c.name ? changed(c, name, n) : null; return line ? [{ text: `Did you mean ${n}?`, command: line }] : []; });
    const how = installs(name, c.os);
    return { happened: `There is no program called ${quoted(name)} that this shell can find.`,
      why: near.length ? `It looks like a slip for ${near.join(" or ")}.` : how ? "It is probably not installed on this computer." : "It is not installed, or it is in a folder the shell does not look in.",
      tries: tries(...fixed, how, !fixed.length && !how && { text: "Check the spelling. If you just installed it, open a new terminal so the shell looks again." }) };
  } },
  { id: "port", when: /EADDRINUSE|address already in use|port (?:is )?already (?:in use|allocated)|port \d+ is (?:already )?(?:in use|occupied|not available|allocated)|Only one usage of each socket address/i, say: (c) => {
    const port = /(?:EADDRINUSE[^\n]*?[:\s]|address already in use[^\n]*?[:\s]|port\s+|[\d\].]:)(\d{2,5})\b/i.exec(c.text)?.[1] ?? /:(\d{2,5})\b[^\n]*(?:already|in use)/i.exec(c.text)?.[1];
    const ok = port && Number(port) > 0 && Number(port) < 65536 ? port : null;
    return { happened: ok ? `Port ${ok} is taken, so this could not start.` : "The port it wanted is taken, so this could not start.", why: "Another program is already listening there. Often it is an earlier copy of the same one, in another tab.",
      tries: tries(ok && { text: "See which program has it:", command: portLook(ok, c) }, { text: "Stop that program, or start this one on another port." }) };
  } },
  { id: "disk-full", when: /No space left on device|ENOSPC|file watchers reached|There is not enough space on the disk|Disk quota exceeded/i, say: (c) => /file watchers|inotify/i.test(c.text)
    ? { happened: "The system will not watch any more files.", why: "Editors and development servers each watch many files, and Linux sets a limit for all of them together.", tries: tries({ text: "See the limit now:", command: "cat /proc/sys/fs/inotify/max_user_watches" }, { text: "Close other watchers, or raise the limit in your system's settings." }) }
    : { happened: "The disk is full, so it could not write.", why: "What it had written so far may be incomplete.",
      tries: tries({ text: "See how full each disk is:", command: c.shell === "powershell" ? "Get-PSDrive -PSProvider FileSystem" : c.shell === "cmd" ? "dir" : "df -h" }, c.shell === "unix" && { text: "See what is large in this folder:", command: "du -sh -- * | sort -h" }) } },
  { id: "git-no-repo", when: /not a git repository/i, say: () => ({
    happened: "This folder is not part of a git repository.", why: "git looks for a .git folder here and in the folders above, and found none.",
    tries: tries({ text: "Go to your project's folder with cd first." }, { text: "Or, to start a new repository in this folder:", command: "git init" }) }) },
  { id: "git-behind", when: /\(non-fast-forward\)|\(fetch first\)|tip of your current branch is behind|Updates were rejected because the remote contains work/i, say: (c) => ({
    happened: "The push was refused.", why: "The branch on the server has commits you do not have here. Pushing now would lose them.",
    tries: tries({ text: "Get those commits and put yours after them:", command: "git pull --rebase" }, c.command && /^git push\b/.test(c.command) && !/\s(?:-f|--force\S*)(?:\s|$)|\s\+/.test(c.command) ? again(c) : null) }) },
  { id: "git-upstream", when: /has no upstream branch/, say: (c) => {
    const b = word(/current branch (\S+) has no upstream/.exec(c.text)?.[1]);
    return { happened: "git does not know where to push this branch.", why: "The branch is new and has no partner on the server yet.", tries: tries(b ? { text: "Push it and remember the place:", command: `git push --set-upstream origin ${b}` } : { text: "Push it with git push --set-upstream origin and the branch's name." }) };
  } },
  { id: "git-conflict", when: /^CONFLICT \(|Automatic merge failed|fix conflicts and then|could not apply [0-9a-f]{7}/m, say: (c) => ({
    happened: "Two changes touch the same lines, and git cannot choose.", why: "The files are marked where they differ. Nothing is lost.",
    tries: tries({ text: "See which files need you:", command: "git status" }, /rebase|could not apply/i.test(`${c.command ?? ""}\n${c.text}`) ? { text: "Or go back to before you started:", command: "git rebase --abort" } : /^git (?:merge|pull)\b/.test(c.command ?? "") ? { text: "Or go back to before you started:", command: "git merge --abort" } : null) }) },
  { id: "git-overwrite", when: /local changes to the following files would be overwritten|untracked working tree files would be overwritten|cannot pull with rebase: You have unstaged changes/i, say: (c) => ({
    happened: "git stopped so that it does not write over your changes.", why: "You have changes that are not committed, in files this command would change.",
    tries: tries({ text: "Put your changes aside:", command: /untracked working tree/i.test(c.text) ? "git stash --include-untracked" : "git stash" }, again(c), { text: "And bring them back:", command: "git stash pop" }) }) },
  { id: "git-identity", when: /Please tell me who you are|empty ident name/, say: () => ({
    happened: "git needs your name and email before it can commit.", why: "They are written into every commit, and are not set on this computer.", tries: tries({ text: "Set them once with git config --global user.name and git config --global user.email, each followed by yours in quotes." }) }) },
  { id: "git-lock", when: /index\.lock'?: File exists/, say: () => ({
    happened: "git found a lock another git command left or holds.", why: "Another git command is running in this repository, or one was stopped halfway.",
    tries: tries({ text: "Wait for the other one, in an editor or another tab. If you are sure none is running, delete the index.lock file it names." }) }) },
  { id: "git-pathspec", when: /pathspec '([^']+)' did not match/, say: (c, m) => {
    const name = m[1] ?? "", used = usesOf(c, /^git (?:switch|checkout|merge|rebase|branch)\s+([\w./-]+)$/), near = closest(name, [...c.seen, ...used]);
    return { happened: `git knows no branch or file called ${quoted(name)}.`, why: near.length ? `The nearest name seen here is ${near.join(" or ")}.` : "It may be spelled differently, or exist only on the server.",
      tries: tries(...near.flatMap((n) => { const l = changed(c, name, n); return l ? [{ text: `With ${n}:`, command: l }] : []; }), { text: "List the branches, the server's too:", command: "git branch --all" }) };
  } },
  { id: "git-auth", when: /Authentication failed for|could not read Username for|Invalid username or (?:password|token)|Support for password authentication was removed/i, say: () => ({
    happened: "The server did not accept your sign-in.", why: "Most git servers want a token or an SSH key now, not the password of your account.",
    tries: tries({ text: "See which address this repository uses:", command: "git remote -v" }, { text: "Make a new token on the server's website, or use the repository's ssh address." }) }) },
  { id: "npm-script", when: /Missing script:? ['"]?([^\s'"]+)|ERR_PNPM_NO_SCRIPT[^\n]*?Missing script:? ?(\S+)|error Command "([^"]+)" not found|Script not found "([^"]+)"/i, say: (c, m) => {
    const name = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "", tool = /^(?:pnpm|yarn|bun)$/.test(c.name) ? c.name : "npm";
    const listed = [...c.output.join("\n").matchAll(/^\s*(?:npm run|pnpm run|yarn(?: run)?) ([\w:.-]+)/gm)].map((x) => x[1] ?? "");
    const near = [...new Set([...listed, ...closest(name, [...usesOf(c, /^(?:npm run|pnpm(?: run)?|yarn(?: run)?|bun run)\s+([\w:.-]+)/), "dev", "start", "build", "test", "lint", "format", "typecheck", "preview", "serve", "watch"])])].filter((n) => n && n !== name).slice(0, 3);
    return { happened: `This project has no script called ${quoted(name)}.`, why: near.length ? `Its package.json does not list that name. The closest is ${near.join(" or ")}.` : "Its package.json does not list that name, or you are in another folder than the project's.",
      tries: tries(...near.map((n) => ({ text: `Run ${n}:`, command: `${tool} run ${n}` })), { text: "See the scripts there are:", command: `${tool} run` }) };
  } },
  { id: "npm-no-project", when: /(?:ENOENT|no such file or directory|Could not read|No package\.json|NO_IMPORTER_MANIFEST_FOUND)[^\n]*package\.json/i, say: () => ({
    happened: "There is no package.json in this folder.", why: "npm runs inside a project, and this folder is not one.",
    tries: tries({ text: "Go to the project's folder with cd first." }, { text: "Or, to start a new project here:", command: "npm init" }) }) },
  { id: "npm-peer", when: /ERESOLVE/, say: () => ({
    happened: "npm could not find versions that go together.", why: "Two packages ask for different versions of the same one. The lines above name them.",
    tries: tries({ text: "Install a version of the package that fits, or a newer version of the other one." }, { text: "To install anyway, at the risk of something not working:", command: "npm install --legacy-peer-deps" }) }) },
  { id: "py-module", when: /(?:ModuleNotFoundError|ImportError): No module named '?([\w.]+)'?/, say: (c, m) => {
    const mod = (m[1] ?? "").split(".")[0] ?? "", pkg = word(Object.hasOwn(PY_PACKAGES, mod) ? PY_PACKAGES[mod] : mod.replace(/_/g, "-"));
    return { happened: `Python cannot find the module ${quoted(m[1] ?? "")}.`, why: "It is not installed for this Python, or your project's environment is not switched on in this terminal.",
      tries: tries(c.shell === "unix" && c.seen.some((w) => w === ".venv") && { text: "Switch your project's environment on:", command: "source .venv/bin/activate" }, pkg && { text: "If it is a package, install it (check the name first):", command: `${c.os === "win" ? "py" : "python3"} -m pip install ${pkg}` }, { text: "If it is a file of your own, run the command from the folder that holds it." }) };
  } },
  { id: "py-managed", when: /externally-managed-environment/, say: () => ({
    happened: "pip will not install into the system's own Python.", why: "The system uses it too, so projects get an environment of their own.",
    tries: tries({ text: "Make one in this folder:", command: "python3 -m venv .venv" }, { text: "Switch it on in this terminal:", command: "source .venv/bin/activate" }) }) },
  { id: "js-module", when: /Cannot find (?:module|package) '([^']+)'/, say: (_c, m) => {
    const name = m[1] ?? "", own = /^(?:\.|\/|[A-Za-z]:\\)/.test(name), pkg = /^(?:@[\w.-]+\/)?[\w.-]+/.exec(name)?.[0], ok = pkg && !own && !name.startsWith("node:") ? pkg : null;
    return { happened: own ? `The file ${quoted(name.replace(/^.*\/(?=[^/]+\/[^/]+$)/, "…/"))} is not there.` : `The package ${quoted(name)} is not installed in this project.`,
      why: own ? "The path is misspelled, or the file has not been built yet." : "The packages were not installed after the project was copied or changed, or this one was never added.",
      tries: own ? tries({ text: "Check the name and the folder you are in. If the project has a build step, run it first." }) : tries({ text: "Install what the project lists:", command: "npm install" }, ok && { text: "Or add this one (check the name first):", command: `npm install ${ok}` }) };
  } },
  { id: "node-memory", when: /JavaScript heap out of memory/, say: (c) => ({
    happened: "Node ran out of the memory it allows itself.", why: "The work was larger than its limit, or it keeps growing without end.",
    tries: tries(c.command && c.shell === "unix" && !/NODE_OPTIONS/.test(c.command) ? { text: "Run it with a higher limit:", command: `NODE_OPTIONS=--max-old-space-size=8192 ${c.command}` } : { text: "Raise the limit with NODE_OPTIONS=--max-old-space-size=8192." }) }) },
  { id: "docker-off", when: /Cannot connect to the Docker daemon|docker daemon is not running|error during connect.*docker/i, say: (c) => ({
    happened: "Docker is not running.", why: "The docker command only talks to Docker itself, which has to be started.",
    tries: tries(c.os === "mac" ? { text: "Start it:", command: "open -a Docker" } : c.os === "linux" ? { text: "Start it:", command: "sudo systemctl start docker" } : { text: "Start Docker Desktop, then try again." }) }) },
  { id: "needs-admin", when: /are you root\?|must be (?:run as|superuser|root)|requires? (?:root|superuser|administrator)|Could not open lock file .*Permission denied|\[Errno 13\][^\n]*\/usr\//i, say: (c) => ({
    happened: "It needs administrator rights.", why: "It changes something that belongs to the whole computer.", tries: tries(c.shell === "unix" && c.command && !/^\s*sudo\b/.test(c.command) ? { text: "If you trust the command, run it as administrator:", command: `sudo ${c.command}` } : { text: "Open a terminal as administrator and run it there." }) }) },
  { id: "denied", when: (c) => c.exit === 126 || /permission denied|EACCES|Access is denied|Operation not permitted/i.test(c.text), say: (c) => {
    const file = c.argv[0] ?? "", script = /^\.{0,2}\//.test(file) && (c.exit === 126 || c.text.includes(`${file}: Permission denied`)) ? word(file) : null;
    if (script) return { happened: `${quoted(file)} may not be run.`, why: "The file is there, but it is not marked as a program.", tries: tries({ text: "Mark it as one:", command: `chmod +x ${script}` }, again(c)) };
    const name = (/(?:open|unlink|mkdir|scandir|access) '([^'\n]+)'/i.exec(c.text) ?? /(?:^|: )([^\s:]+): (?:Permission denied|Operation not permitted)/im.exec(c.text))?.[1];
    return { happened: name ? `You may not read or change ${quoted(name)}.` : "You do not have the right to do this.", why: "The file or folder belongs to someone else, or its rights do not include you.",
      tries: tries(word(name) && c.shell === "unix" && { text: "See who owns it:", command: `ls -ld ${name}` }, { text: "If it should be yours, change its owner. Running everything as administrator hides the cause." }) };
  } },
  { id: "is-folder", when: /: Is a directory|EISDIR|omitting directory|-r not specified/i, say: (c) => ({
    happened: "It was given a folder where it wanted a file.", why: "Commands such as cp and rm leave folders alone unless you say so.", tries: tries(c.name === "cp" && c.command && !/\s-\w*[rRa]/.test(c.command) ? { text: "Copy the folder with all that is in it:", command: c.command.replace(/\bcp\b/, "cp -r") } : { text: "Name a file, or look up the command's option for folders." }) }) },
  { id: "not-empty", when: /Directory not empty|ENOTEMPTY/, say: () => ({ happened: "The folder still has files in it.", why: "rmdir and similar commands only take away empty folders.", tries: tries({ text: "See what is in it, hidden files too, with ls -la and its name." }) }) },
  { id: "no-match", when: /no matches found: (\S+)/, say: (c, m) => ({
    happened: `No file here fits ${quoted(m[1] ?? "")}.`, why: "zsh fills in *, ? and [ ] itself, and stops when nothing fits. A web address with ? in it does the same.",
    tries: tries(c.command && m[1] && c.command.includes(m[1]) && !m[1].includes("'") ? { text: "If those signs are meant for the program, put quotes around them:", command: c.command.replace(m[1], () => `'${m[1]}'`) } : { text: "Put single quotes around that part if it is meant for the program." }) }) },
  { id: "no-file", when: /No such file or directory|ENOENT|cannot find the (?:file|path) specified|Cannot find path|no such file or directory/i, say: (c) => {
    // A name in quotes says where it ends, so it is looked for first.
    const m = /(?:cannot (?:access|stat|open|remove|find|create \w+)|open|stat|scandir|can't open(?: file)?|Cannot find path) ['"‘]([^'"’\n]+)['"’]/i.exec(c.text)
      ?? /(?:^|: )([^\s:][^:\n]*): No such file or directory/im.exec(c.text) ?? /no such file or directory: (\S+)/i.exec(c.text);
    const full = (m?.[1] ?? "").trim(), typed = full.replace(/^\.\//, ""), last = typed.split(/[\\/]/).pop() ?? typed;
    const near = last ? closest(last, new Set(c.seen.flatMap((w) => [w, w.replace(/\/$/, "").split("/").pop() ?? w])), 2) : [];
    return { happened: full ? `There is no ${quoted(full)} here.` : "A file or folder it needs is not there.", why: near.length ? `The nearest name on screen is ${near.join(" or ")}.` : "The name is misspelled, or you are in another folder than you think.",
      tries: tries(...near.flatMap((n) => { const l = changed(c, last, n); return l ? [{ text: `With ${n}:`, command: l }] : []; }), { text: "See what is in this folder:", command: c.shell === "unix" ? "ls -la" : "dir" }) };
  } },
  { id: "no-host", when: /Could not resolve host:? ?([\w.-]*)|getaddrinfo (?:ENOTFOUND|EAI_AGAIN) ?([\w.-]*)|Name or service not known|Temporary failure in name resolution/i, say: (_c, m) => ({
    happened: m[1] || m[2] ? `The address ${quoted(m[1] || m[2] || "")} could not be found.` : "The address could not be found.", why: "The name is misspelled, or this computer is not online.", tries: tries({ text: "Check the spelling, and whether other sites open. A VPN can be the cause too." }) }) },
  { id: "refused", when: /Connection refused|ECONNREFUSED|actively refused it/i, say: (c) => {
    const at = /(?:ECONNREFUSED|connect to|to address)[^\n]*?((?:localhost|127\.0\.0\.1|\[?::1\]?)(?::| port )(\d{2,5}))/i.exec(c.text), port = at?.[2];
    return { happened: port ? `Nothing answered on port ${port} of this computer.` : "The other side refused the connection.", why: port ? "The server or database it wants to talk to is not running." : "Nothing is listening at that address, or a firewall is in between.",
      tries: tries(port && { text: "See whether something listens there:", command: portLook(port, c) }, { text: port ? "Start the server or database first, then try again." : "Check the address and the port." }) };
  } },
  { id: "timeout", when: /ETIMEDOUT|Connection timed out|Operation timed out|Connection reset by peer|ECONNRESET/i, say: () => ({ happened: "The other side did not answer in time.", why: "The network is slow or blocked, or the server is busy.", tries: tries({ text: "Try again in a moment. If it keeps happening, check your VPN or proxy." }) }) },
  { id: "certificate", when: /certificate (?:has expired|verify failed|signed by unknown authority)|SSL certificate problem|self[- ]signed certificate|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i, say: () => ({
    happened: "The server's certificate could not be trusted.", why: "It has expired, this computer's clock is wrong, or a company network is in between.", tries: tries({ text: "Check the date on this computer first. Turning the check off would hide someone reading along." }) }) },
  { id: "too-many-files", when: /Too many open files|EMFILE/, say: (c) => ({ happened: "It opened more files at once than the system allows.", why: "Each terminal has a limit, and it is low on some systems.", tries: tries(c.shell === "unix" && { text: "Raise the limit in this terminal, then run it again:", command: "ulimit -n 10240" }) }) },
  { id: "quote", when: /unexpected EOF while looking for matching|unmatched ["'`]|unterminated quoted string|parse error near/i, say: () => ({ happened: "The shell could not read the line.", why: "A quote or a bracket was opened and not closed, or there is one too many.", tries: tries({ text: "Check the quotes and brackets. An apostrophe in a word counts as a quote." }) }) },
  { id: "option", when: /(?:unrecognized|unknown|illegal|invalid|unexpected) (?:option|argument|flag|switch)(?:\s*(?:--|:))?\s*['"‘]?(-{0,2}[\w-]*)/i, say: (c, m) => {
    const name = word(c.name);
    return { happened: m[1] ? `${name ?? "The program"} does not know the option ${quoted(m[1])}.` : `${name ?? "The program"} does not know one of the options.`, why: "It is misspelled, or this version is another one than the one you read about. macOS and Linux often differ here.", tries: tries(name && { text: "See the options there are:", command: c.shell === "cmd" ? `${name} /?` : `${name} --help` }) };
  } },
  { id: "nothing-found", when: (c) => c.exit === 1 && /^(?:grep|egrep|fgrep|rg|ag|ack|pgrep|ugrep)$/.test(c.name) && !c.text.trim(), say: () => ({ happened: "Nothing matched.", why: "It ran as it should. A search ends this way when it finds nothing.", tries: tries({ text: "Try a shorter word, or -i to ignore capitals." }) }) },
  { id: "differs", when: (c) => c.exit === 1 && /^(?:diff|cmp|colordiff)$/.test(c.name), say: () => ({ happened: "The two are different.", why: "It ran as it should. It ends this way when it finds a difference.", tries: [] }) },
  { id: "killed", when: (c) => c.exit === 137 || /^(?:.*: )?Killed(?:: 9)?$/m.test(c.text), say: () => ({
    happened: "It was stopped from outside.", why: "Most often the computer or its container ran out of memory and the system ended the largest program. Someone can also have stopped it by hand.",
    tries: tries({ text: "Close other large programs and try again, give the container more memory, or work on less at once." }) }) },
  { id: "crashed", when: (c) => c.exit === 139 || c.exit === 134 || /Segmentation fault|Abort trap|\(core dumped\)/.test(c.text), say: () => ({ happened: "The program crashed.", why: "This is a mistake inside the program or something it was built with, not in how you called it.", tries: tries({ text: "Update it, or install it again. If it is yours, build it again from clean." }) }) },
  { id: "stopped", when: (c) => c.exit === 143 || c.exit === 129, say: () => ({ happened: "It was asked to stop.", why: "Another program, or closing its window, ended it.", tries: [] }) },
];

/** Only the last lines say why it failed. */
const LOOK_LINES = 200;
const LINE_MAX = 2000;
const PREFIX = /^(?:sudo|doas|time|nohup|env|command|exec|[A-Za-z_]\w*=\S*)$/;

/** Plain words for this failure, or null when it is not one of the common ones. */
export function whatWentWrong(f: Failure): Answer | null {
  const argv = (f.command ?? "").trim().split(/\s+/).filter(Boolean);
  while (argv.length && PREFIX.test(argv[0] ?? "")) argv.shift();
  const c: Ctx = { ...f, history: f.history ?? [], seen: f.seen ?? [], argv, name: (argv[0] ?? "").replace(/^.*[\\/]/, "").replace(/\.exe$/i, ""), text: f.output.slice(-LOOK_LINES).map((l) => l.slice(0, LINE_MAX)).join("\n") };
  for (const r of RULES) {
    const m = r.when instanceof RegExp ? r.when.exec(c.text) : r.when(c) ? ([""] as unknown as RegExpExecArray) : null;
    const said = m && r.say(c, m);
    // Whatever a rule built from a program's words is held to the same measure as a model's answer.
    if (said) return { id: r.id, ...said, tries: said.tries.map((t) => (t.command !== undefined && !commandLine(t.command).ok ? { text: t.text } : t)) };
  }
  return null;
}

/** Whether a finished command is worth the question: it failed, and nobody stopped it with Ctrl+C. */
export const worthAsking = (exit: number | null | undefined): exit is number => typeof exit === "number" && exit !== 0 && exit !== 130;

/** Words on a screen that can be names of files: what a mistyped one may have meant. */
export function namesIn(text: string, limit = 2000): string[] {
  const out = new Set<string>();
  for (const w of text.split(/[\s'"“”|<>,;()]+/)) {
    if (w.length > 1 && w.length < 120 && /^[\w@.~][\w@.+/~-]*$/.test(w)) out.add(w.replace(/[.:]$/, ""));
    if (out.size >= limit) break;
  }
  return [...out];
}
