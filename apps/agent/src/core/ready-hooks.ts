// The ready-made hooks: checks a person turns on with a switch (ui/Hooks.tsx, "Automatic checks") instead of writing JSON.
// Each is a builtin of the one hook system (hook-config.ts), so a switch only adds `{ kind: "builtin", name }` to the same
// `hooks` setting, and `.mini/hooks.json` can name them too. They are compiled here, run nothing on the computer, read only
// the call they are given, and can only tighten it: ask first, stop it, or send the agent back to look at its work once.
//
// What a command does is read from its words (core/customs-reach.ts). A script or program that deletes or sends by itself
// does not say so in its words, so these checks do not see that; the sheet says so.
import { commandParts, programOf, type CommandPart } from "./customs-reach";
import { looksSecret } from "./memory/safety";
import type { HookEvent, HookOutput, RiskClass, Run, Step } from "./types";
import { unresolvedLabels } from "./unresolved";

/** What a builtin may keep between its own calls in one run. */
export type HookMemory = Map<string, unknown>;
export type ReadyHandler = (payload: Record<string, unknown>, memory: HookMemory) => HookOutput;

export interface ReadyHook {
  /** Its builtin name and hook id; stored in settings, so never renamed. */
  name: string;
  event: HookEvent;
  title: string;
  /** What the person gets, in one short sentence. */
  sub: string;
  /** Search words (⌘K). */
  words: string;
  run: ReadyHandler;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const base = (p: string) => p.replace(/\\/g, "/").split("/").pop()!.toLowerCase().replace(/\.(exe|cmd|bat)$/, "");

// ---------------------------------------------------------------- reading a command

export interface Command { program: string; args: string[]; words: string[]; /** The program whose output is piped into this one. */ from?: string }

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "cmd", "powershell", "pwsh"]);
const ADMIN = new Set(["sudo", "doas", "pkexec", "runas"]);
const MAX_DEPTH = 4;

function commandsOfParts(parts: readonly CommandPart[], depth: number): Command[] {
  const out: Command[] = [];
  let from: string | undefined;
  for (const part of parts) {
    const found = programOf(part.words);
    if (!found) { from = undefined; continue; }
    const program = base(found.program);
    out.push({ program, args: found.args, words: part.words, ...(from ? { from } : {}) });
    from = part.piped ? program : undefined;
    if (depth >= MAX_DEPTH) continue;
    // A shell given its command as text, and a program that runs another one on what it is fed.
    const flag = SHELLS.has(program) ? found.args.findIndex((a) => /^(-[a-z]*c|\/c|-command)$/i.test(a)) : -1;
    if (flag >= 0 && found.args[flag + 1]) out.push(...commandsIn(found.args.slice(flag + 1, program === "cmd" ? undefined : flag + 2).join(" "), depth + 1));
    else if (program === "eval") out.push(...commandsIn(found.args.join(" "), depth + 1));
    else if (program === "xargs") {
      const at = found.args.findIndex((a, i) => !a.startsWith("-") && !/^-[IndPLs]$/.test(found.args[i - 1] ?? ""));
      if (at >= 0) out.push(...commandsOfParts([{ words: found.args.slice(at), piped: false }], depth + 1));
    } else if (program === "find") {
      const at = found.args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
      if (at >= 0) out.push(...commandsOfParts([{ words: found.args.slice(at + 1), piped: false }], depth + 1));
    }
  }
  return out;
}

/** Every simple command in a typed line, with the ones inside `$( )`, `sh -c "…"`, `xargs` and `find -exec`. */
export function commandsIn(line: string, depth = 0): Command[] {
  const { parts, substituted } = commandParts(line);
  return [...commandsOfParts(parts, depth), ...substituted.flatMap((s) => commandsOfParts(s, depth + 1))];
}

/** The commands a call would run, or undefined when it is not a call that runs one. */
export function commandsOf(action: string, input: unknown): Command[] | undefined {
  if (!isRecord(input)) return undefined;
  const command = input.command ?? input.cmd ?? (action.startsWith("terminal.") ? input.data : undefined);
  const list = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (list(command) && command.length) return commandsOfParts([{ words: command, piped: false }], 0);
  if (typeof command !== "string" || !command.trim()) return undefined;
  // A program with its arguments apart: they are words already, never a line to split.
  if (list(input.args) && input.args.length) return commandsOfParts([{ words: [command.trim(), ...input.args], piped: false }], 0);
  return commandsIn(command);
}

const firstWord = (c: Command) => c.args.find((a) => !a.startsWith("-"))?.toLowerCase();
/** `git -C dir push` → its own words from the subcommand on. */
function gitWords(c: Command): string[] {
  const at = c.args.findIndex((a, i) => !a.startsWith("-") && !/^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(c.args[i - 1] ?? ""));
  return at < 0 ? [] : c.args.slice(at);
}
/** A short flag (alone or in a group, `-rf`) or a long one. */
const has = (args: readonly string[], short: string, ...long: string[]) =>
  args.some((a) => (short && /^-[A-Za-z]+$/.test(a) && [...short].some((f) => a.slice(1).includes(f))) || long.some((l) => a === l || a.startsWith(`${l}=`)));

const REMOVERS = new Set(["rm", "rmdir", "unlink", "shred", "srm", "del", "erase", "rd", "remove-item", "ri", "mkfs", "format", "wipefs", "trash"]);
const DATABASES = new Set(["psql", "mysql", "mariadb", "sqlite3", "mongosh", "redis-cli"]);

/** Whether a command deletes, or throws away work that cannot be brought back. */
export function deletes(c: Command): boolean {
  const { program, args } = c;
  if (REMOVERS.has(program) || program.startsWith("mkfs.")) return true;
  if (program === "find") return args.includes("-delete");
  if (program === "rsync") return args.some((a) => a.startsWith("--delete") || a === "--remove-source-files");
  if (program === "dd") return args.some((a) => a.startsWith("of="));
  if (program === "truncate") return true;
  if (program === "diskutil") return args.some((a) => /^(erase|partition|zero|secureerase)/i.test(a));
  if (program === "docker" || program === "podman") return args.some((a) => /^(rm|rmi|prune)$/.test(a)) || (args[0] === "compose" && args.includes("down") && has(args, "v", "--volumes"));
  if (DATABASES.has(program)) return /\b(drop\s+(table|database|schema|index|view)|truncate\s+table|delete\s+from|flushall|flushdb|dropdatabase)\b/i.test(args.join(" "));
  if (program === "git") {
    const [sub, ...rest] = gitWords(c);
    if (sub === "clean") return !has(rest, "n", "--dry-run");
    if (sub === "reset") return rest.includes("--hard");
    if (sub === "checkout") return has(rest, "f", "--force") || rest.includes("--") || rest.includes(".");
    if (sub === "restore") return !rest.includes("--staged") || rest.includes("--worktree");
    if (sub === "branch" || sub === "tag") return has(rest, "dD", "--delete");
    if (sub === "stash") return rest[0] === "drop" || rest[0] === "clear";
    if (sub === "worktree") return rest[0] === "remove";
    if (sub === "push") return has(rest, "fd", "--force", "--force-with-lease", "--delete", "--mirror") || rest.some((a) => /^[+:]\S/.test(a));
    return sub === "rm" || sub === "filter-branch" || sub === "filter-repo";
  }
  return false;
}

export const MAILERS = new Set(["mail", "mailx", "sendmail", "mutt", "msmtp", "swaks"]);
export const DOWNLOADERS = new Set(["curl", "wget", "http", "https", "xh"]);
/** Programs that talk to another computer. */
const NETWORK = new Set([...MAILERS, ...DOWNLOADERS, "ssh", "scp", "sftp", "rsync", "nc", "ncat", "telnet", "ftp", "gh", "aws", "gcloud"]);

/** Whether a command sends, publishes or uploads something. */
export function sends(c: Command): boolean {
  const { program, args } = c;
  if (MAILERS.has(program)) return true;
  if (program === "scp" || program === "sftp" || program === "rsync") return args.some((a) => !a.startsWith("-") && /^[^/\\]{2,}:/.test(a) );
  if (program === "curl") {
    const method = args.find((_, i) => /^(-X|--request)$/.test(args[i - 1] ?? "")) ?? args.find((a) => /^(-X[A-Z]|--request=)/.test(a))?.replace(/^(-X|--request=)/, "");
    if (method) return !/^(GET|HEAD|OPTIONS)$/i.test(method);
    return args.some((a) => /^(-d|-F|-T|--data(-\w+)?|--form(-string)?|--upload-file|--json)(=|$)/.test(a) || /^-[dFT]./.test(a)) && !has(args, "G", "--get");
  }
  if (program === "wget") return args.some((a) => /^--(post|body)-(data|file)/.test(a) || /^--method=(?!get|head)/i.test(a));
  if (program === "http" || program === "https" || program === "xh") return args.some((a) => /^(POST|PUT|PATCH|DELETE)$/.test(a));
  if (program === "git") return (gitWords(c)[0] === "push" || gitWords(c)[0] === "send-email") && !gitWords(c).includes("--dry-run");
  if (program === "aws") return args.some((a) => /^(?:send-[\w-]*|publish)$/.test(a));
  if (program === "npm" || program === "pnpm" || program === "yarn" || program === "bun" || program === "cargo" || program === "vsce" || program === "poetry") return args.includes("publish") && !args.includes("--dry-run");
  if (program === "twine") return firstWord(c) === "upload";
  if (program === "docker" || program === "podman") return args.includes("push");
  if (program === "gh" && args[0] === "api") {
    const method = args.find((_, i) => /^(-X|--method)$/.test(args[i - 1] ?? ""));
    return method ? !/^get$/i.test(method) : args.some((a) => /^(?:-[fF]|--(?:raw-)?field|--input)(?:=|$)/.test(a));
  }
  if (program === "gh") return /^(pr|issue|release|gist|repo)$/.test(args[0] ?? "") && /^(create|comment|merge|close|reopen|edit|review|upload|delete)$/.test(args[1] ?? "") ;
  return false;
}

const INSTALL_WORDS: Readonly<Record<string, RegExp>> = {
  npm: /^(i|install|add|ci|update|up|upgrade)$/, pnpm: /^(i|install|add|update|up|dlx)$/, yarn: /^(install|add|up|upgrade|dlx|global)$/, bun: /^(i|install|add|update|x)$/,
  pip: /^install$/, pip3: /^install$/, pipx: /^(install|run|upgrade)$/, uv: /^(add|sync|pip|tool)$/, poetry: /^(add|install|update)$/, conda: /^(install|create|update)$/,
  gem: /^install$/, bundle: /^(install|update|add)$/, cargo: /^(install|add)$/, go: /^(install|get)$/, composer: /^(install|require|update|global)$/,
  brew: /^(install|upgrade|reinstall|tap|bundle)$/, port: /^(install|upgrade)$/, apt: /^(install|upgrade|full-upgrade)$/, "apt-get": /^(install|upgrade|dist-upgrade)$/,
  dnf: /^(install|upgrade|update)$/, yum: /^(install|update)$/, zypper: /^(install|in|update|up)$/, apk: /^(add|upgrade)$/, snap: /^(install|refresh)$/, flatpak: /^(install|update)$/,
  choco: /^(install|upgrade)$/, winget: /^(install|upgrade)$/, scoop: /^(install|update)$/,
};
const RUNS_A_DOWNLOAD = new Set(["npx", "bunx", "pnpx", "uvx", "installer", "msiexec"]);

/** Whether a command installs something, runs something straight from the internet, or runs as administrator. */
export function installs(c: Command): boolean {
  const { program, args, words } = c;
  if (words.slice(0, words.length - args.length).some((w) => ADMIN.has(base(w))) || ADMIN.has(program)) return true;
  if (RUNS_A_DOWNLOAD.has(program)) return !args.includes("--no-install") && !args.includes("--no");
  if (SHELLS.has(program) || /^(python3?|node|ruby|perl)$/.test(program)) {
    if (c.from && DOWNLOADERS.has(c.from)) return true;
    if (program.startsWith("python")) { const m = args.indexOf("-m"); return m >= 0 && /^pip3?$/.test(args[m + 1] ?? "") && args.includes("install"); }
    return false;
  }
  if (program === "yarn" && !args.some((a) => !a.startsWith("-"))) return !has(args, "v", "--version", "--help");
  if (program === "dpkg" || program === "rpm") return has(args, "iU", "--install", "--upgrade");
  if (program === "pacman") return args.some((a) => /^-S(?!s|i|l)/.test(a)) || args.includes("-U");
  if (program === "code") return args.some((a) => a.startsWith("--install-extension"));
  if (!Object.hasOwn(INSTALL_WORDS, program)) return false;
  const word = firstWord(c);
  return !!word && INSTALL_WORDS[program].test(word);
}

// ---------------------------------------------------------------- private files

const PRIVATE_FOLDERS = new Set([".ssh", ".gnupg", ".aws", ".kube", ".docker", ".password-store", ".credentials", "keychains"]);
const PRIVATE_NAMES = new Set([".netrc", ".npmrc", ".pypirc", ".pgpass", ".htpasswd", "credentials", "credentials.json", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"]);

/** Whether a path names a file or folder that usually holds passwords or keys. Example files (`.env.example`) do not. */
export function holdsSecrets(path: string): boolean {
  const parts = path.trim().replace(/\\/g, "/").split("/").filter(Boolean).map((p) => p.toLowerCase());
  const leaf = parts[parts.length - 1] ?? "";
  if (/\.pub$/.test(leaf)) return false;
  if (/^\.env(\.|$)/.test(leaf)) return !/\.(example|sample|template|dist|defaults)$/.test(leaf);
  return PRIVATE_NAMES.has(leaf) || /\.(pem|key|p12|pfx|kdbx|keystore|jks)$/.test(leaf) || parts.some((p) => PRIVATE_FOLDERS.has(p));
}

const PATH_KEYS = /^(path|paths|file|files|filepath|filepaths|filename|from|to|source|target|dir|directory|folder|cwd|src|dest|destination|root|uri)$/i;

/** The first private file a call names: in a field that takes a path, or as a word of its command. */
export function privateFileIn(action: string, input: unknown): string | undefined {
  const found = (v: unknown, depth: number): string | undefined => {
    if (typeof v === "string") return holdsSecrets(v) ? v : undefined;
    if (depth > 3) return undefined;
    if (Array.isArray(v)) { for (const x of v.slice(0, 500)) { const f = isRecord(x) ? fields(x, depth + 1) : found(x, depth + 1); if (f) return f; } return undefined; }
    return isRecord(v) ? fields(v, depth + 1) : undefined;
  };
  const fields = (o: Record<string, unknown>, depth: number): string | undefined => {
    for (const [k, v] of Object.entries(o)) if (PATH_KEYS.test(k)) { const f = found(v, depth); if (f) return f; }
    return undefined;
  };
  for (const c of commandsOf(action, input) ?? []) {
    for (const w of c.words) for (const piece of [w, w.replace(/^(\d*[<>]+|@)/, ""), w.slice(w.indexOf("=") + 1).replace(/^@/, "")]) if (piece && holdsSecrets(piece)) return piece;
  }
  return isRecord(input) ? fields(input, 0) : undefined;
}

// ---------------------------------------------------------------- what leaves

const MAX_TEXT = 200_000;
/** Every piece of text in a call's input, up to a bound. */
function textIn(input: unknown): string {
  const out: string[] = [];
  let left = MAX_TEXT;
  const walk = (v: unknown, depth: number) => {
    if (left <= 0 || depth > 8) return;
    if (typeof v === "string") { out.push(v.slice(0, left)); left -= v.length; }
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isRecord(v)) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(input, 0);
  return out.join("\n");
}

const actionOf = (p: Record<string, unknown>) => (typeof p.action === "string" ? p.action : "");
const riskOf = (p: Record<string, unknown>) => p.risk as RiskClass | undefined;
/** The agent's own notes, a word to its own helper, closing tabs and telling the person something: not what these checks are for. */
const OWN_BUSINESS = /^(agent\.(bot\.|send\.|report\.|todo)|browser\.tabs?\.|platform\.notify\.)/;

const PASS: HookOutput = {};
const askFirst = (reason: string): HookOutput => ({ decision: "ask", reason });

/**
 * The second look, told what Mini knows already: a change the app's answer showed is not read back again, and one that came
 * out other than asked is named. What is left for the agent is what only it can judge: is this what the person asked for?
 */
function checkWork(steps: readonly Step[]): string {
  const changes = steps.filter((s) => s.kind === "tool" && s.status === "ok" && !!s.risk && s.risk !== "read" && !s.simulated && !s.virtual);
  const off = changes.filter((s) => s.check || s.unsettled), unseen = changes.filter((s) => !s.shown && !s.check && !s.unsettled);
  const some = (list: readonly Step[]) => `${[...new Set(list.map((s) => s.title))].slice(0, 8).join("; ")}${list.length > 8 ? "; and others" : ""}`;
  return [
    "<check>",
    "Before you finish, look at the work once more. Read what the person asked for, and compare each part with what you did.",
    changes.some((s) => s.shown) && !unseen.length && !off.length ? "The apps' answers show that every change was saved: do not read them back."
      : `${unseen.length ? `Read back what no answer has shown yet: ${some(unseen)}.` : ""}${off.length ? ` Not as asked: ${unresolvedLabels(off).slice(0, 8).join("; ")}.` : ""}${changes.some((s) => s.shown) ? " The other changes were saved: do not read them back." : ""}`.trim(),
    "Put right anything that is missing or wrong. Then give your final answer again in full, short, and say plainly what you could not do or check.",
    "</check>",
  ].filter(Boolean).join("\n");
}

export const READY_HOOKS: readonly ReadyHook[] = [
  {
    name: "ask-before-deleting", event: "PreToolUse", title: "Ask before deleting", words: "delete remove erase destroy rm files undo",
    sub: "Mini asks you each time, even if you allowed it before.",
    run: (p) => {
      const commands = commandsOf(actionOf(p), p.input);
      if (commands) return commands.some(deletes) ? askFirst("This command deletes something, or throws away changes.") : PASS;
      return riskOf(p) === "destructive" && !OWN_BUSINESS.test(actionOf(p)) ? askFirst("This deletes something.") : PASS;
    },
  },
  {
    name: "ask-before-sending", event: "PreToolUse", title: "Ask before sending", words: "send message mail post publish share push upload",
    sub: "You see every message, post or upload before it goes.",
    run: (p) => {
      const commands = commandsOf(actionOf(p), p.input);
      if (commands) return commands.some(sends) ? askFirst("This command sends or publishes something.") : PASS;
      return riskOf(p) === "send_publish" && !OWN_BUSINESS.test(actionOf(p)) ? askFirst("Other people may see this.") : PASS;
    },
  },
  {
    name: "ask-before-installing", event: "PreToolUse", title: "Ask before installing", words: "install software package administrator sudo download",
    sub: "Mini asks before a command installs something or runs as administrator.",
    run: (p) => (commandsOf(actionOf(p), p.input)?.some(installs) ? askFirst("This command installs something, or runs as administrator.") : PASS),
  },
  {
    name: "protect-private-files", event: "PreToolUse", title: "Keep password files closed", words: "secret private env key ssh password protect files",
    sub: "Mini never opens or changes files that usually hold passwords or keys.",
    run: (p) => (privateFileIn(actionOf(p), p.input) ? { decision: "deny", reason: "This file usually holds passwords or keys, and you asked Mini to leave those alone." } : PASS),
  },
  {
    name: "check-for-secrets", event: "PreToolUse", title: "Look for passwords before sending", words: "secret leak password key card number token send",
    sub: "Mini asks you when text that leaves seems to hold a password or card number.",
    run: (p) => {
      const commands = commandsOf(actionOf(p), p.input);
      const leaves = commands ? commands.some((c) => NETWORK.has(c.program) || sends(c))
        : !OWN_BUSINESS.test(actionOf(p)) && (riskOf(p) === "send_publish" || riskOf(p) === "write_external");
      return leaves && looksSecret(textIn(p.input)) ? askFirst("It seems to hold a password, a key or a card number.") : PASS;
    },
  },
  {
    name: "check-the-work", event: "Stop", title: "Check the work before finishing", words: "verify review double check quality finish",
    sub: "After changing something, Mini checks it once more. Takes a little longer.",
    run: (p, memory) => {
      const run = p.run as Run | undefined;
      const changed = run?.steps?.some((s) => s.kind === "tool" && s.status === "ok" && !!s.risk && s.risk !== "read" && !s.simulated);
      if (!run || !changed || memory.get("asked")) return PASS;
      memory.set("asked", true);
      return { decision: "continue", reason: checkWork(run.steps) };
    },
  },
];

const BY_NAME = new Map(READY_HOOKS.map((h) => [h.name, h]));
export const readyHook = (name: string | undefined): ReadyHook | undefined => (name ? BY_NAME.get(name) : undefined);

// ---------------------------------------------------------------- the setting

type RawSpec = { id?: unknown; handler?: { kind?: unknown; name?: unknown } };
const isReady = (spec: RawSpec, name: string) => spec?.handler?.kind === "builtin" && spec.handler.name === name;

/**
 * The `hooks` setting with one ready-made check on or off. Everything else in it stays as the person wrote it. `current` has
 * been parsed already (`parseHookConfig`), so its shape is known; "" when nothing is left.
 */
export function withReadyHook(current: unknown, name: string, on: boolean): string {
  const hook = BY_NAME.get(name);
  if (!hook) throw new Error("Unknown check");
  const raw: unknown = typeof current === "string" ? (current.trim() ? JSON.parse(current) : undefined) : current;
  const had = isRecord(raw) ? raw : { version: 1 };
  const events: Record<string, RawSpec[]> = {};
  for (const [event, specs] of Object.entries(isRecord(had.events) ? had.events : {})) {
    const kept = (Array.isArray(specs) ? specs as RawSpec[] : []).filter((s) => !isReady(s, name));
    if (kept.length) events[event] = kept;
  }
  if (on) events[hook.event] = [...(events[hook.event] ?? []), { id: name, handler: { kind: "builtin", name } }];
  return Object.keys(events).length ? JSON.stringify({ ...had, events }) : "";
}
