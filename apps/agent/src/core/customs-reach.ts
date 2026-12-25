// Customs (labs, moonshots.html#customs), round forty-nine: Terminal commands that reach a file without naming it.
//
// Round forty-seven kept a run in a Room (or the hallway) from typing a command that names a workspace file a run wrote in
// another Room, and said what it left open: "commands that reach a file without naming it (`grep -r`, `find`, a script)".
// `grep -r renewal .` from Client Birch prints Client Atlas's pricing line by line, and never names the file. That is the
// hub's "a terminal `cat`" risk by another door.
//
// Two walls, on the same record of files (`customs:files`, round thirty-eight):
// - Before the call: a command that reads files' contents by searching or copying folders (a recursive grep, rg, ag, ack,
//   git grep, git show and diff, git log with patches, an archive or a recursive copy), or that takes file names from other
//   output and reads them (xargs, find's -exec or -delete, a listing in `$( )` or backticks, a listing piped into a loop or a
//   shell), is not typed when the folders it reaches hold a file written in another Room. A folder it names reaches files
//   under it; no folder, `.`, a folder outside the workspace or one Mini cannot place reaches every file.
// - After the call: lines of terminal output that name such a file (by its path, or its name as a word) are left out, so a
//   listing (`ls`, `find`, `git status`, `rg --files`) does not show what another Room wrote. The run is told how many files
//   stayed in which Room, never which.
//
// This only narrows what a run reads; nothing here widens it. With no Room (the lab off) nothing changes, and files the run's
// own Room wrote, files the person writes and hallway writes stay shared. Still open: a script or program that opens files
// itself (`node build.js`, `make`, `npm test`) can print what it reads with no name on the line.
import type { CustomsStop } from "./memory/customs";
import { UNKNOWN_FILES_ROOM, cleanFilePath, fileItemId, type FileRoom, type FileRooms, type FilesHere } from "./customs-files";

/** Where a command reaches: some folders or files, or everything (its folder is not known or not given). */
export type Reach = "all" | string[];

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** One simple command of a typed line: its words (quotes dropped), and whether its output is piped into the next. */
export interface CommandPart {
  words: string[];
  piped: boolean;
}

/**
 * A typed line as simple commands: split on `;`, `&&`, `||`, `&`, `|` and new lines outside quotes, with each `$( )` or
 * backtick body taken out as a command of its own (its place left as one word, `$SUB`), so a listing inside one is seen.
 */
export function commandParts(data: string, inside = 0): { parts: CommandPart[]; substituted: CommandPart[][] } {
  const substituted: CommandPart[][] = [];
  const parts: CommandPart[] = [];
  let word = "";
  let words: string[] = [];
  let quote: '"' | "'" | undefined;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endPart = (piped: boolean) => {
    endWord();
    if (words.length) parts.push({ words, piped });
    else if (piped && parts.length) parts[parts.length - 1] = { ...parts[parts.length - 1], piped: true };
    words = [];
  };
  for (let i = 0; i < data.length; i++) {
    const ch = data.charAt(i);
    if (quote === "'") {
      if (ch === "'") quote = undefined;
      else word += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < data.length) {
      word += data.charAt(++i);
      inWord = true;
      continue;
    }
    // A substitution, in or out of double quotes: its body is a command line of its own.
    if ((ch === "$" && data.charAt(i + 1) === "(" && data.charAt(i + 2) !== "(") || ch === "`") {
      let depth = 0;
      let j = ch === "`" ? i + 1 : i + 2;
      const start = j;
      for (; j < data.length; j++) {
        const c = data.charAt(j);
        if (ch === "`") {
          if (c === "`") break;
        } else if (c === "(") depth++;
        else if (c === ")") {
          if (depth === 0) break;
          depth--;
        }
      }
      const body = data.slice(start, j);
      // Deeper than anybody writes: what is left is read flat, so that it is neither lost nor endless.
      const inner = inside < 20 ? commandParts(body, inside + 1) : commandParts(body.replace(/\$\(|[`()]/g, "\n"), 0);
      substituted.push(inner.parts, ...inner.substituted);
      // An unclosed one is the rest of the line: still read, so nothing slips past.
      word += "$SUB";
      inWord = true;
      i = j;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = undefined;
      else word += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
      continue;
    }
    if (ch === "|") {
      const two = data.charAt(i + 1);
      if (two === "|") {
        i++;
        endPart(false);
      } else {
        if (two === "&") i++;
        endPart(true);
      }
      continue;
    }
    if (ch === ";" || ch === "&" || ch === "\n" || ch === "\r") {
      if (ch === "&" && data.charAt(i + 1) === "&") i++;
      // `2>&1` and `&>` are redirections, not a new command.
      if (ch === "&" && (/[<>]$/.test(word) || data.charAt(i + 1) === ">")) {
        word += ch;
        inWord = true;
        continue;
      }
      endPart(false);
      continue;
    }
    if (ch === " " || ch === "\t") {
      endWord();
      continue;
    }
    word += ch;
    inWord = true;
  }
  endPart(false);
  return { parts, substituted };
}

const WRAPPERS = new Set(["sudo", "doas", "command", "builtin", "exec", "time", "nice", "nohup", "env", "stdbuf", "ionice", "chronic", "unbuffer", "caffeinate"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "source", ".", "eval"]);

/** The program a simple command runs (its name, lower case) and the words after it, with redirections and wrappers taken off. */
export function programOf(words: readonly string[]): { program: string; args: string[] } | undefined {
  const w: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const x = words[i];
    // A redirection: `>out`, `2>&1`, `<in`, or `>` with its target as the next word.
    if (/^\d*(>>?|<<?<?|&>>?)/.test(x)) {
      if (/^\d*(>>?|<<?<?|&>>?)&?$/.test(x)) i++;
      continue;
    }
    w.push(x);
  }
  let i = 0;
  while (i < w.length) {
    const x = w[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(x)) {
      i++;
      continue;
    }
    const name = baseName(x).toLowerCase();
    if (WRAPPERS.has(name)) {
      i++;
      // A wrapper's own flags and settings (`env -i A=1`, `nice -n 5`, `sudo -u me`), then the program.
      const takesValue = name === "sudo" || name === "doas" ? /^-[A-Za-z]*[ugCDhprtU]$/ : name === "env" ? /^-[A-Za-z]*[uCS]$/ : name === "nice" || name === "ionice" ? /^-[A-Za-z]*[nc]$/ : /^\b$/;
      while (i < w.length && (/^-/.test(w[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]) || /^\d+$/.test(w[i]))) {
        if (takesValue.test(w[i])) i++;
        i++;
      }
      continue;
    }
    if (name === "timeout") {
      i++;
      while (i < w.length && /^-/.test(w[i])) i++;
      i++; // the duration
      continue;
    }
    return { program: name, args: w.slice(i + 1) };
  }
  return undefined;
}

interface Flags {
  /** Short flag letters that take a value (`-e PATTERN`, `-g GLOB`). */
  short: string;
  /** Long flags that take a value when written without `=`. */
  long: readonly string[];
}

/**
 * The words that are not flags or flag values. `undefined` when a long flag Mini does not know might have taken the next word
 * (so the folders cannot be told apart): the caller then reaches everything.
 */
function positionals(args: readonly string[], flags: Flags, boolLong: readonly string[] = []): { pos: string[]; seen: Set<string> } | undefined {
  const pos: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const name = a.slice(2).split("=")[0];
      seen.add(`--${name}`);
      if (a.includes("=")) continue;
      if (flags.long.includes(name)) i++;
      else if (!boolLong.includes(name) && i + 1 < args.length && !args[i + 1].startsWith("-")) return undefined;
      continue;
    }
    if (a.startsWith("-") && a.length > 1 && !/^-\d+$/.test(a)) {
      const letters = a.slice(1);
      for (let k = 0; k < letters.length; k++) {
        const l = letters.charAt(k);
        seen.add(`-${l}`);
        if (flags.short.includes(l)) {
          // The value is the rest of the cluster, or the next word.
          if (k === letters.length - 1) i++;
          break;
        }
      }
      continue;
    }
    pos.push(a);
  }
  return { pos, seen };
}

const GREP: Flags = { short: "efmABCdDX", long: ["regexp", "file", "max-count", "after-context", "before-context", "context", "directories", "devices", "include", "exclude", "exclude-dir", "exclude-from", "label", "binary-files", "color", "colour", "group-separator"] };
const GREP_BOOL = ["recursive", "dereference-recursive", "ignore-case", "no-ignore-case", "line-number", "with-filename", "no-filename", "files-with-matches", "files-without-match", "count", "only-matching", "quiet", "silent", "invert-match", "word-regexp", "line-regexp", "fixed-strings", "basic-regexp", "extended-regexp", "perl-regexp", "byte-offset", "null", "null-data", "text", "initial-tab", "no-messages", "help", "version"];
const RG: Flags = { short: "efgtTmABCjMErdD", long: ["regexp", "file", "glob", "iglob", "type", "type-not", "type-add", "type-clear", "max-count", "after-context", "before-context", "context", "threads", "max-columns", "encoding", "replace", "max-depth", "maxdepth", "max-filesize", "pre", "pre-glob", "sort", "sortr", "colors", "color", "path-separator", "engine", "ignore-file", "field-context-separator", "field-match-separator", "context-separator", "dfa-size-limit", "regex-size-limit", "ignore-dir", "file-search-regex", "depth", "width", "pager", "hyperlink-format", "max-columns-preview"] };
const RG_BOOL = ["files", "files-with-matches", "files-without-match", "count", "count-matches", "hidden", "no-ignore", "ignore-case", "smart-case", "case-sensitive", "fixed-strings", "word-regexp", "line-number", "no-line-number", "with-filename", "no-filename", "heading", "no-heading", "vimgrep", "json", "multiline", "pcre2", "follow", "text", "unrestricted", "invert-match", "only-matching", "quiet", "search-zip", "literal", "stats", "trim", "column", "null", "help", "version", "debug", "passthru"];

/** Does a grep-like search print only file names or counts (`-l`, `--files`), so the line wall on its output covers it? */
const namesOnly = (seen: Set<string>) => ["-l", "-L", "-c", "--files", "--files-with-matches", "--files-without-match", "--count", "--count-matches"].some((f) => seen.has(f));

/** The folders a grep-like search reaches: the words after its pattern (none when `-e` or `-f` gave it). None is everything. */
function searchRoots(args: readonly string[], flags: Flags, boolLong: readonly string[]): { reach: Reach; seen: Set<string> } {
  const p = positionals(args, flags, boolLong);
  if (!p) return { reach: "all", seen: new Set() };
  const patternGiven = ["-e", "-f", "--regexp", "--file"].some((f) => p.seen.has(f));
  const roots = patternGiven ? p.pos : p.pos.slice(1);
  return { reach: roots.length ? roots : "all", seen: p.seen };
}

/** Programs that print file names, read by a loop or a shell they are piped into. */
const LISTERS = new Set(["ls", "find", "fd", "fdfind", "tree", "du", "locate", "plocate", "mlocate", "dir", "exa", "eza", "lsd", "rg", "grep", "egrep", "git"]);
/** What reads names from a pipe and opens them. */
const NAME_READERS = new Set(["while", "read", "xargs", "parallel", "cpio", "pax", "tar", "zip", "rsync", ...SHELLS]);

/**
 * Where a simple command reads the contents of files it does not name: the folders it reaches, or everything. `undefined`
 * when it does not (it names its files, prints names only, or is not a reader Mini knows).
 */
export function contentReach(part: CommandPart, fedNames = false): Reach | undefined {
  const prog = programOf(part.words);
  if (!prog) return undefined;
  const { program, args } = prog;
  // Names fed from a listing on the left of a pipe, opened here.
  if (fedNames && NAME_READERS.has(program)) return "all";
  // Names from other output, opened one by one.
  if (program === "xargs" || program === "parallel") return "all";
  if (program === "grep" || program === "egrep" || program === "fgrep" || program === "rgrep") {
    const { reach, seen } = searchRoots(args, GREP, GREP_BOOL);
    const recursive = program === "rgrep" || seen.has("-r") || seen.has("-R") || seen.has("--recursive") || seen.has("--dereference-recursive") || args.some((a) => /^(-d|--directories=?)recurse$/.test(a)) || args.some((a, i) => a === "-d" && args[i + 1] === "recurse");
    if (!recursive || namesOnly(seen)) return undefined;
    return reach;
  }
  if (program === "rg" || program === "ag" || program === "ack" || program === "ack-grep" || program === "pt" || program === "ugrep" || program === "ug" || program === "sift") {
    const { reach, seen } = searchRoots(args, RG, RG_BOOL);
    if (namesOnly(seen)) return undefined;
    return reach;
  }
  if (program === "find") {
    // Its folders come before the first test; -exec and friends open what it finds, -delete removes it.
    if (!args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)$/.test(a))) return undefined;
    const roots: string[] = [];
    for (const a of args) {
      if (/^[-(!]/.test(a)) break;
      roots.push(a);
    }
    return roots.length ? roots : "all";
  }
  if (program === "fd" || program === "fdfind") {
    if (!args.some((a) => /^(-x|-X|--exec|--exec-batch)$/.test(a))) return undefined;
    const p = positionals(args.slice(0, args.findIndex((a) => /^(-x|-X|--exec|--exec-batch)$/.test(a))), { short: "eEtdcjS", long: ["extension", "exclude", "type", "max-depth", "min-depth", "exact-depth", "color", "threads", "size", "changed-within", "changed-before", "owner", "base-directory", "search-path", "ignore-file", "max-results"] });
    const roots = p?.pos.slice(1) ?? [];
    return p && roots.length ? roots : "all";
  }
  if (program === "git") {
    // Git's own options first: `-C <dir>` moves it somewhere Mini cannot place.
    let i = 0;
    while (i < args.length && args[i].startsWith("-")) {
      if (args[i] === "-C") return "all";
      if (args[i] === "-c" || args[i] === "--git-dir" || args[i] === "--work-tree" || args[i] === "--namespace") i++;
      i++;
    }
    const sub = (args[i] ?? "").toLowerCase();
    const rest = args.slice(i + 1);
    const dashed = rest.indexOf("--");
    const paths = dashed >= 0 ? rest.slice(dashed + 1) : [];
    if (sub === "grep") {
      const { reach, seen } = searchRoots(rest, GREP, GREP_BOOL);
      if (namesOnly(seen) || seen.has("--name-only")) return undefined;
      return reach;
    }
    // Revisions and paths can't be told apart without `--`, so only paths after it narrow the reach.
    const scoped = (): Reach => (paths.length ? paths : "all");
    if (sub === "show" || sub === "diff" || sub === "difftool" || sub === "format-patch" || sub === "archive" || sub === "cat-file" || sub === "bundle") {
      if ((sub === "diff" || sub === "show") && rest.some((a) => /^--(name-only|name-status|stat|shortstat|numstat|summary|dirstat)$/.test(a)) && !rest.some((a) => /^(-p|-u|--patch|--patch-with-stat)$/.test(a))) return undefined;
      return scoped();
    }
    if (sub === "log" || sub === "whatchanged") return rest.some((a) => /^(-p|-u|--patch|--patch-with-stat|--patch-with-raw|-L.*)$/.test(a)) ? scoped() : undefined;
    if (sub === "stash") return rest[0] === "show" && rest.some((a) => /^(-p|-u|--patch)$/.test(a)) ? "all" : undefined;
    return undefined;
  }
  if (program === "tar" || program === "bsdtar") {
    // Making an archive: `--create` (or append, update), or c, r or u in the first cluster (`czf`, `-cvf`).
    const first = args.find((a) => !a.startsWith("--")) ?? "";
    const create = args.some((a) => a === "--create" || a === "--append" || a === "--update") || (/^-?[A-Za-z]+$/.test(first) && /[cru]/.test(first.replace(/^-/, "")));
    if (!create) return undefined;
    if (args.some((a) => a === "-C" || a.startsWith("--directory") || a === "-T" || a.startsWith("--files-from"))) return "all";
    const roots = args.filter((a) => !a.startsWith("-") && a !== first);
    return roots.length ? roots : "all";
  }
  if (program === "zip" || program === "7z" || program === "7za" || program === "jar") {
    if (program === "zip" && !args.some((a) => /^-[A-Za-z]*r/.test(a) || a === "--recurse-paths" || a === "-@")) return undefined;
    if (args.includes("-@")) return "all";
    const roots = args.filter((a) => !a.startsWith("-"));
    return roots.length ? roots : "all";
  }
  if (program === "cp" || program === "scp" || program === "ditto" || program === "rsync" || program === "rclone") {
    const recursive = program === "rsync" || program === "rclone" || program === "ditto" || args.some((a) => /^-[A-Za-z]*[rRa]/.test(a) || a === "--recursive" || a === "--archive");
    if (!recursive) return undefined;
    if (args.some((a) => a.startsWith("--files-from") || a.startsWith("--include-from"))) return "all";
    // What it reads: every folder but the last, which is where the copy goes.
    const named = args.filter((a) => !a.startsWith("-"));
    const roots = named.length > 1 ? named.slice(0, -1) : named;
    return roots.length ? roots : "all";
  }
  if (program === "cpio" || program === "pax") return "all";
  return undefined;
}

/** Does this simple command print file names (so a loop or shell it is piped into, or a substitution, opens them)? */
function listsNames(part: CommandPart): boolean {
  const prog = programOf(part.words);
  if (!prog) return false;
  if (prog.program === "git") return prog.args.some((a) => /^(ls-files|ls-tree|status|diff|grep|show)$/.test(a));
  if (prog.program === "rg" || prog.program === "grep" || prog.program === "egrep") return prog.args.some((a) => /^(-[A-Za-z]*[lL][A-Za-z]*|--files|--files-with-matches|--files-without-match)$/.test(a));
  return LISTERS.has(prog.program);
}

/**
 * Does `root`, a folder or file a command names, reach `path`? `.`, a folder above the workspace, a home or variable folder, a
 * pattern and an absolute path (the workspace's own place is not known here) reach everything; a relative folder reaches the
 * files under it, wherever it sits in the workspace (the shell's folder is not known either).
 */
export function rootReaches(root: string, path: string): boolean {
  if (/^[~$]/.test(root) || /[*?[{]/.test(root)) return true;
  const clean = cleanFilePath(root);
  if (!clean || /^(\/|[a-z]:\/)/i.test(clean)) return true;
  const r = clean.toLowerCase();
  const p = path.toLowerCase().replace(/^\//, "");
  return p === r || p.startsWith(`${r}/`) || p.includes(`/${r}/`) || p.endsWith(`/${r}`);
}

/** Workspace files written in another Room than `here` (in this workspace, or one not known). */
function walledFiles(files: FileRooms, here: FilesHere): FileRoom[] {
  return [...files.values()].filter((r) => r.room !== here.room.id && (!r.workspace || !here.workspace || r.workspace === here.workspace));
}

/**
 * The workspace file, written in another Room than `here`, that a typed command would read without naming it: by searching,
 * archiving or copying a folder that holds it, or by opening names taken from other output. `undefined` when it reaches none.
 */
export function reachedWalledFile(files: FileRooms, data: string, here: FilesHere): FileRoom | undefined {
  const walled = walledFiles(files, here);
  if (!walled.length) return undefined;
  const { parts, substituted } = commandParts(data);
  // Only a substitution that lists names or reads files counts; `$(pwd)` or `$(date)` do not.
  const subsList = substituted.some((sub) => sub.some((p) => listsNames(p) || !!contentReach(p)));
  const reaches: Reach[] = [];
  const read = (list: CommandPart[]) => {
    for (let i = 0; i < list.length; i++) {
      const fed = i > 0 && list[i - 1].piped && listsNames(list[i - 1]);
      const r = contentReach(list[i], fed);
      if (r) reaches.push(r);
      // A word built from such a substitution (`cat $(find .)`, `for f in $(ls)`) opens those names.
      if (subsList && list[i].words.some((w) => w.includes("$SUB"))) {
        const prog = programOf(list[i].words);
        if (prog && !["echo", "printf", "cd", "pushd", "export", "test", "["].includes(prog.program)) reaches.push("all");
      }
    }
  };
  for (const sub of substituted) read(sub);
  read(parts);
  for (const reach of reaches) {
    if (reach === "all") return walled[0];
    for (const f of walled) if (reach.some((root) => rootReaches(root, f.path))) return f;
  }
  return undefined;
}

/** What the run reads when a typed command would read a folder that holds a file written in another Room. */
export function reachedFileCustomsNote(stop: Pick<CustomsStop, "room" | "roomName">): string {
  if (stop.room === UNKNOWN_FILES_ROOM) return "Mini could not tell which room the workspace files were written in, so the command was not typed.";
  const where = stop.roomName ? `another room (${stop.roomName})` : "another room";
  return `This command would read files it does not name, in folders that hold a workspace file written in ${where}, which stays there, so it was not typed. Name the files this task needs instead. Do not try to reach that file another way; suggest the person ask in that room.`;
}

const NAME_CHAR = /[A-Za-z0-9_.-]/;

/** Does `line` name `path`: its whole path, or its name as a word of its own? Without regard to case. */
export function lineNames(line: string, path: string): boolean {
  const l = line.toLowerCase();
  const p = path.toLowerCase().replace(/^\//, "");
  if (l.includes(p)) return true;
  const name = baseName(p);
  if (!name) return false;
  for (let at = l.indexOf(name); at >= 0; at = l.indexOf(name, at + 1)) {
    const before = at > 0 ? l.charAt(at - 1) : "";
    const after = l.charAt(at + name.length);
    if ((!before || !NAME_CHAR.test(before)) && (!after || !NAME_CHAR.test(after))) return true;
  }
  return false;
}

/** What `wallOutputLines` held back: the output, and one stop per Room whose files it named. */
export interface LinesKept {
  output: unknown;
  stops: CustomsStop[];
}

/**
 * After the Terminal returns output (`terminal.output.*`): every line that names a workspace file written in another Room than
 * `here` is left out, and one stop per Room counts the files. With `files` undefined (the record could not be read) the text is
 * held back whole. With no Room, or nothing named, the output is unchanged.
 */
export function wallOutputLines(files: FileRooms | undefined, actionId: string, output: unknown, here: FilesHere | undefined): LinesKept {
  if (!here || !/^terminal\.output\.v\d+$/.test(actionId) || !plain(output) || typeof output.text !== "string") return { output, stops: [] };
  if (!files) {
    return { output: { ...output, text: "", customs: "Mini could not tell which room the workspace files were written in, so this output was held back." }, stops: [{ room: UNKNOWN_FILES_ROOM, itemId: "file", kind: "files", count: 1 }] };
  }
  const walled = walledFiles(files, here);
  if (!walled.length) return { output, stops: [] };
  const named = new Map<string, FileRoom>();
  const kept = output.text.split("\n").filter((line) => {
    const hit = walled.filter((f) => lineNames(line, f.path));
    for (const f of hit) named.set(f.path.toLowerCase(), f);
    return !hit.length;
  });
  if (!named.size) return { output, stops: [] };
  const byRoom = new Map<string, { roomName?: string; path: string; count: number }>();
  for (const f of named.values()) {
    const k = byRoom.get(f.room);
    if (k) k.count++;
    else byRoom.set(f.room, { ...(f.roomName ? { roomName: f.roomName } : {}), path: f.path, count: 1 });
  }
  const stops: CustomsStop[] = [...byRoom.entries()].map(([room, k]) => ({ room, ...(k.roomName ? { roomName: k.roomName } : {}), itemId: fileItemId(k.path), kind: "files", count: Math.min(k.count, 9999) }));
  return { output: { ...output, text: kept.join("\n") }, stops };
}
