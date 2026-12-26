// The commands of a note, in order, as steps to work through: what is in its shell code blocks, and list items that say "Run `npm test`".
// Terminal shows them ("Work through a note") and Notes offers that on a note that has some, so both read it by the same rules. Pure
// and self-contained: text in, a list out, nothing is ever run here. Import it as "@mini/kit/src/noteSteps" from a lazy module, so an
// app that does not use it does not carry it (it is not in index.ts).
//
// A note is somebody's writing, so when in doubt a line is not a command: a person can still copy it, but a step that is a sentence or a
// program's output would be put at a prompt.

export interface NoteStep {
  /** Exactly what goes to the prompt, on several lines when they belong together. The marks of a prompt ("$ ") are off. */
  command: string;
  /** The note's own words for it: the comment above it, else the text or heading above its block. "" when there are none. */
  words: string;
  /** The code block or list item it stands in, counted from 0. */
  blockIndex: number;
  /** Names of the parts to fill in first, each once: `{{version}}`, `<server name>`. */
  fill: string[];
  /** Why it is only shown: it has characters that can't be seen, or it is too long for a prompt (and is cut here). */
  cannot?: "unseen" | "long";
}

export const STEPS_MAX = 60;
export const STEP_COMMAND_MAX = 2000;
const WORDS_MAX = 300;

// ---- what a block is

type Dialect = "sh" | "ps" | "cmd";
const SHELLS: Readonly<Record<string, Dialect>> = {
  sh: "sh", bash: "sh", zsh: "sh", fish: "sh", shell: "sh", ksh: "sh", console: "sh", terminal: "sh", shellsession: "sh", "shell-session": "sh", "sh-session": "sh", "bash-session": "sh",
  powershell: "ps", pwsh: "ps", ps1: "ps", cmd: "cmd", bat: "cmd", batch: "cmd",
};
/** A copy of a screen: a prompt is what tells a command from what it printed. */
const SCREENS = new Set(["console", "terminal", "shellsession", "shell-session", "sh-session", "bash-session"]);

const FENCE = /^(\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)?)(`{3,}|~{3,})\s*([^`]*)$/;
const ITEM = /^\s*(?:[-*+]|(\d{1,9}[.)]))\s+(\[[ xX]\](?:\s+|$))?(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/;

/** What stands before a command on a copied screen: "$ ", "me@host:~/shop$ ", "(venv) $ ", "PS C:\> ", "C:\work>". */
const PROMPT = /^\s*(?:\([\w.-]+\)\s*)?(?:\[?[\w.-]+@[\w.-]+(?:[: ][^\s$#%>]*)?\]?\s?)?([$%#>❯])\s+(?=\S)/;
const WINDOWS_PROMPT = /^\s*(?:PS(?:\s[^>]*)?|[A-Za-z]:\\[^>]*)>\s*(?=\S)/;

// ---- what a command looks like

const TOOLS = new Set(`
  adb alembic ansible ansible-playbook apk apt apt-get aws az base64 basename bash bat brew bun bundle bundler bunx bzip2 cargo cat cd chmod chown cmake
  code codesign composer conda corepack cp createdb crontab curl cut date dd deno df diff dig dirname django-admin docker docker-compose dotnet dpkg dropdb du
  echo env export fd ffmpeg find firebase fish flutter flyctl fly gcc gcloud gem gh git go gpg gradle grep gunzip gzip head helm heroku hostname htop java javac
  journalctl jq just kill killall kubectl less ln ls lsof make man mkdir mongosh mv mvn mysql mysqldump nano nc netlify nginx ninja node nohup npm npx nvim nvm open openssl
  pacman passwd perl pg_dump pg_restore php ping pip pip3 pipx pkill plutil pm2 pnpm podman poetry printf prisma ps psql pwd pyenv pytest python python3 rails rake
  rbenv redis-cli rg rm rmdir rsync ruby rustc rustup scp screen security sed seq serverless service set sftp sh shasum sha256sum sleep snap sort source spctl sqlite3 ssh
  ssh-add ssh-copy-id ssh-keygen stripe sudo supabase svn swift systemctl tail tar tee terraform test tmux touch tr tree tsc turbo ufw uname uniq unset
  unzip uv uvx vercel vi vim virtualenv vite vitest watch wc wget which whoami winget wrangler xargs xattr xcode-select xcodebuild xcrun yarn yum zip zsh
  choco scoop dir copy del move ren type cls setx icacls sc netsh taskkill
`.trim().split(/\s+/));
/** Tools that are everyday words too: "make sure it works", "open the page". */
const PLAIN_WORDS = new Set(["bat", "cat", "code", "copy", "cut", "date", "dig", "env", "export", "find", "fish", "fly", "go", "head", "just", "kill", "less", "make", "man", "move", "node", "open", "ping", "screen", "security", "service", "set", "sleep", "snap", "sort", "source", "tail", "test", "touch", "tree", "type", "watch", "which", "swift", "echo"]);
const PROSE = /(?:^|\s)(?:a|an|the|to|your|you|we|it|its|is|are|be|this|that|these|and|or|if|of|with|for|sure|in|on|at|all|again|until|when|then|should|every|each|any)(?=[\s,.!?:;]|$)/i;
const CMDLET = /^(?:Get|Set|New|Remove|Add|Start|Stop|Restart|Install|Uninstall|Import|Export|Invoke|Test|Copy|Move|Rename|Write|Read|Select|Where|ForEach|Out|Enable|Disable|Update|Clear|Expand|Compress|Convert\w*)-[A-Z]\w+$/;

const quoted = (s: string): string => s.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");

/** Is this plainly something to type in a shell, and not words, a file or a name? */
export function looksLikeCommand(command: string): boolean {
  let s = command.trim();
  if (!s || /^[#|<>&;]/.test(s)) return false;
  for (let lead = /^(?:[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|[^\s'"]*)\s+|(?:sudo|time|nohup|command|exec|doas)\s+(?:-[A-Za-z]+\s+)*)/.exec(s); lead; lead = /^(?:[A-Za-z_]\w*=\S*\s+|(?:sudo|time|nohup|command|exec|doas)\s+(?:-[A-Za-z]+\s+)*)/.exec(s)) s = s.slice(lead[0].length);
  const first = /^\S+/.exec(s)?.[0] ?? "";
  if (/^(?:\.{1,2}|~)[\\/][\w.@+-]/.test(first) || /^\/(?:usr|bin|sbin|opt|etc|home|Applications|Library)\/\S*\w$/.test(first)) return !/[,!?]$/.test(s);
  if (/^(?:if|for|while|until|case)\s/.test(s)) return /(?:;|\n)\s*(?:then|do)\b|\sin\s*$|\sin\s*\n/.test(s);
  if (CMDLET.test(first)) return true;
  if (!TOOLS.has(first)) return false;
  if (!PLAIN_WORDS.has(first)) return !/^\S+[,:]?\s+(?:is|are|was|will|can|should)\s/.test(s);
  const rest = quoted(s.slice(first.length));
  return /\s--?[A-Za-z]|[/=$*~]|\s\.(?:\s|$)|\w\.\w/.test(rest) || (!PROSE.test(rest) && !/[,.!?:]$/.test(rest));
}

// ---- lines that belong together

interface Scan { /** The shell would ask for more. */ open: boolean; /** Without its comments. */ text: string; comment: string }

const OPENS = new Set(["if", "for", "while", "until", "case", "select"]);
const CLOSES = new Set(["fi", "done", "esac"]);
/** After these the next word is a command again. */
const AGAIN = new Set(["then", "do", "else", "elif", "!", "time", "{"]);

/** Read what is there so far as a POSIX shell does, only as far as "is it finished?" needs it. */
function scanSh(source: string): Scan {
  let out = "", word = "", comment = "", quote = "", blocks = 0, first = true, dangling = false;
  const parens: string[] = [], docs: { end: string; tabs: boolean }[] = [];
  const endWord = () => {
    if (!word) return;
    if (first && OPENS.has(word)) blocks++;
    else if (first && CLOSES.has(word)) blocks--;
    else if (word === "{") blocks++;
    else if (first && word === "}") blocks--;
    first = AGAIN.has(word);
    word = ""; dangling = false;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i] ?? "", next = source[i + 1] ?? "";
    if (quote) {
      if (c === "\\" && quote !== "'") { out += c + next; i++; continue; }
      if (c === quote) quote = "";
      out += c;
      continue;
    }
    if (c === "\\") {
      // At the very end it waits for the next line; before a line break the two lines are one.
      if (!next) { endWord(); return { open: true, text: out + c, comment }; }
      if (next !== "\n") word += next;
      out += c + next; i++;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { quote = c; word += c; out += c; continue; }
    if (c === "#" && !word && /(?:^|[\s;&|(])$/.test(out)) {
      const end = source.indexOf("\n", i), to = end < 0 ? source.length : end;
      comment = comment || source.slice(i, to).replace(/^#+\s*/, "").trim();
      out = out.replace(/[ \t]+$/, "");
      i = to - 1;
      continue;
    }
    const doc = c === "<" && next === "<" && source[i + 2] !== "<" ? /^<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/.exec(source.slice(i, i + 100)) : null;
    if (doc) { endWord(); docs.push({ end: doc[3] ?? "", tabs: !!doc[1] }); out += doc[0]; i += doc[0].length - 1; first = false; continue; }
    if (c === "<" && next === "<") { out += source.slice(i, i + 3); i += 2; continue; }
    if (c === "\n") {
      const waits: boolean = dangling;
      endWord();
      out += c;
      if (docs.length) {
        const lines = source.slice(i + 1).split("\n");
        let at = 0;
        for (const d of docs.splice(0)) {
          while (at < lines.length && (d.tabs ? (lines[at] ?? "").replace(/^\t+/, "") : lines[at]) !== d.end) at++;
          if (at++ >= lines.length) return { open: true, text: out + lines.join("\n"), comment };
        }
        const body = lines.slice(0, at).join("\n");
        out += body; i += body.length;
        if (at < lines.length) { out += "\n"; i++; }
      }
      first = true; dangling = waits;
      continue;
    }
    if (c === "(" || c === ")") {
      if (c === "(") { parens.push(c); word = ""; first = true; dangling = false; }
      else { endWord(); parens.pop(); first = false; word = ")"; }
      out += c;
      continue;
    }
    if (/\s/.test(c)) { if (word === ")") word = ""; endWord(); out += c; continue; }
    if (c === ";" || c === "|" || c === "&") {
      if (word === ")") word = "";
      endWord();
      const redirect = c === "&" && (/[<>]$/.test(out) || next === ">");
      dangling = !redirect && (c === "|" || (c === "&" && source[i - 1] === "&"));
      if (!redirect) first = true;
      out += c;
      continue;
    }
    if (word === ")") word = "";
    word += c; out += c;
  }
  const bare = /\(\)\s*$/.test(out);
  endWord();
  return { open: !!quote || parens.length > 0 || blocks > 0 || docs.length > 0 || dangling || bare, text: out, comment };
}

/** PowerShell and cmd: a backtick or ^ at the end goes on, and so does an open bracket or quote. */
function scanWindows(source: string, d: "ps" | "cmd"): Scan {
  let out = "", quote = "", depth = 0, comment = "";
  for (let i = 0; i < source.length; i++) {
    const c = source[i] ?? "";
    if (quote) { if (c === quote) quote = ""; else if (c === "\n" && d === "cmd") quote = ""; out += c; continue; }
    if (c === '"' || (c === "'" && d === "ps")) quote = c;
    else if (c === "(" || c === "{") depth++;
    else if (c === ")" || c === "}") depth--;
    else if (c === "#" && d === "ps" && /(?:^|\s)$/.test(out)) {
      const end = source.indexOf("\n", i), to = end < 0 ? source.length : end;
      comment = comment || source.slice(i, to).replace(/^#+\s*/, "").trim();
      out = out.trimEnd(); i = to - 1;
      continue;
    }
    out += c;
  }
  return { open: !!quote || depth > 0 || (d === "ps" ? /(?:`|\|)\s*$/ : /\^$/).test(out), text: out, comment };
}
const scan = (source: string, d: Dialect): Scan => (d === "sh" ? scanSh(source) : scanWindows(source, d));

// ---- from lines to commands

interface Found { command: string; words: string }

/** A whole line of comment, as its words; null when it is not one. */
function commentOf(line: string, d: Dialect): string | null {
  const m = (d === "cmd" ? /^\s*(?:@?rem\b|::)\s*(.*)$/i : /^\s*#+(?!!)\s*(.*)$/).exec(line);
  return m ? (m[1] ?? "").trim() : null;
}

/** Every line is a command, but for the ones that belong together. `# Words` above one are its words. */
function commandsOf(lines: readonly string[], d: Dialect): Found[] {
  const out: Found[] = [];
  let words: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) continue;
    const said = commentOf(line, d);
    if (said !== null) {
      if (commentOf(lines[i - 1] ?? "", d) === null) words = []; // a new comment, not the next line of one
      if (/\w/.test(said)) words.push(said);
      continue;
    }
    let to = i, read = scan(line, d);
    while (read.open && to + 1 < lines.length) read = scan(lines.slice(i, ++to + 1).join("\n"), d);
    // Still open at the end of the block (a lone apostrophe, say): the shell would wait too, but the lines after it are steps of their own.
    if (read.open && to > i) { to = i; read = { ...scan(line, d), text: line }; }
    const command = read.text.replace(/^\n+|\s+$/g, "").replace(to === i ? /^\s+/ : /^[ \t]+/, "");
    if (command) out.push({ command, words: words.join(" ") || read.comment });
    words = [];
    i = to;
  }
  return out;
}

const unprompted = (line: string, marks: string): string | null => {
  const win = WINDOWS_PROMPT.exec(line);
  if (win) return line.slice(win[0].length);
  const m = PROMPT.exec(line);
  // Where the shell says who and where ("root@web:~# "), its mark is a prompt whatever it is.
  return m && (marks.includes(m[1] ?? "") || m[0].includes("@")) ? line.slice(m[0].length) : null;
};

/** A copied screen: what follows a prompt is a command (with the lines after it that finish it), the rest is what it printed. */
function screenCommands(lines: readonly string[], d: Dialect, marks: string): Found[] {
  const out: Found[] = [];
  let words = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", typed = unprompted(line, marks);
    if (typed === null) {
      const said = commentOf(line, d);
      if (said !== null) words = said; else if (line.trim()) words = "";
      continue;
    }
    if (commentOf(typed, d) !== null) { words = commentOf(typed, d) ?? ""; continue; }
    let whole = typed, to = i, read = scan(whole, d);
    while (read.open && to + 1 < lines.length && unprompted(lines[to + 1] ?? "", marks.replace(">", "")) === null) {
      // "> " is how a shell asks for the rest.
      whole += `\n${(lines[++to] ?? "").replace(/^\s*>\s?/, "")}`;
      read = scan(whole, d);
    }
    if (read.open && to > i) { to = i; read = { ...scan(typed, d), text: typed }; }
    const command = read.text.trim();
    if (command) out.push({ command, words: words || read.comment });
    words = "";
    i = to;
  }
  return out;
}

function blockCommands(lines: readonly string[], info: string): Found[] {
  const lang = /^[{.\s]*([\w-]*)/.exec(info)?.[1]?.toLowerCase() ?? "";
  const d = lang ? SHELLS[lang] : "sh";
  if (!d || /^\s*#!/.test(lines.find((l) => l.trim()) ?? "")) return []; // a script file is written down, not worked through
  const screen = SCREENS.has(lang);
  if (lines.some((l) => WINDOWS_PROMPT.test(l) || PROMPT.exec(l)?.[1] === "$")) return screenCommands(lines, d, "$%❯"); // "> " is what npm prints there
  if (screen) {
    const all = screenCommands(lines, d, "%❯>#");
    if (all.length) return all;
  }
  const all = commandsOf(lines, d);
  return (lang && !screen) || all.every((c) => looksLikeCommand(c.command)) ? all : [];
}

// ---- words

const CODE = /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;
/** What a code span holds: one space at each end belongs to the marks. */
const inCode = (s: string): string => (/^ .* $/.test(s) && s.trim() ? s.slice(1, -1) : s);

/** A line of the note without its marks, to be read above a command. */
function plain(s: string): string {
  const t = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b ?? a)
    .replace(CODE, (_, _t, c: string) => inCode(c)).replace(/(\*\*|__|~~)(.+?)\1/g, "$2").replace(/(?<![\w*])[*_]([^*_]+)[*_](?![\w*])/g, "$1")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, " ").replace(/\s+/g, " ").trim().replace(/\s*:$/, "");
  return t.length > WORDS_MAX ? `${t.slice(0, WORDS_MAX - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : t;
}
const unnumbered = (s: string): string => s.replace(/^\d{1,3}[.)]\s+(?=\S)/, "");

/** A numbered or to-do item that is one command: the code alone, or words that end in it. */
function itemCommand(text: string): Found | null {
  const codes = [...text.matchAll(CODE)], only = codes[0];
  if (!only || codes.length > 1) return null;
  const command = inCode(only[2] ?? "").trim(), before = text.slice(0, only.index).trim(), after = text.slice(only.index + only[0].length).trim();
  if (!command || !/^[.;]?$/.test(after)) return null;
  // Alone it is a command unless it names a file or a function; after words it has to look like one.
  if (before ? !looksLikeCommand(command) : (/^[\w-]+(?:\.[\w-]+)*\.[A-Za-z]\w{0,4}$/.test(command) || /\(\)$/.test(command))) return null;
  return { command, words: before };
}

// ---- parts to fill in

/** `{{version}}`, as Terminal's snippets write it, and `<server name>`, as people do. `<in.txt`, `<names >out` and `<a>b` read from a file. */
const BLANK = /\{\{\s*([A-Za-z_][\w-]{0,31})\s*\}\}|(?<![<\d$&)>])<([A-Za-z][\w-]*(?: [\w-]+){0,4})>(?![\w<>(&])/g;
export type StepValues = Readonly<Record<string, string>>;

function eachBlank(command: string): { at: number; end: number; name: string }[] {
  return [...command.matchAll(BLANK)].map((m) => ({ at: m.index, end: m.index + m[0].length, name: m[1] ?? m[2] ?? "" }));
}
export const blanksIn = (command: string): string[] => [...new Set(eachBlank(command).map((b) => b.name))];

/** The command in pieces, for a preview: a part with no value yet comes back as its name, marked. */
export function stepParts(command: string, values: StepValues): { text: string; empty: boolean }[] {
  const out: { text: string; empty: boolean }[] = [];
  let from = 0;
  for (const b of eachBlank(command)) {
    if (b.at > from) out.push({ text: command.slice(from, b.at), empty: false });
    const value = Object.hasOwn(values, b.name) ? values[b.name] : "";
    out.push(value ? { text: value, empty: false } : { text: b.name, empty: true });
    from = b.end;
  }
  if (from < command.length) out.push({ text: command.slice(from), empty: false });
  return out;
}
/** Values go in as typed: the person reads the whole line at the prompt before Enter. */
export const fillStep = (command: string, values: StepValues): string => stepParts(command, values).map((p) => (p.empty ? "" : p.text)).join("");

// ---- the note

/** Characters that can't be seen or that turn text around; the joiner inside an emoji is part of what is seen. */
const UNSEEN = /[\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]|(?![\t\n])\p{Cc}/u;
const JOINED = /(\p{Extended_Pictographic}[\ufe0f\u{1f3fb}-\u{1f3ff}]*)\u200d/gu;

function stepOf(f: Found, blockIndex: number): NoteStep {
  // A space that does not break lines looks like any other, and no shell takes it for one. A tab on one line asks the shell to complete.
  let command = f.command.replace(/\u00a0/g, " ");
  if (!command.includes("\n")) command = command.replace(/\t+/g, " ");
  const cannot = UNSEEN.test(command.replace(JOINED, "$1")) ? "unseen" as const : command.length > STEP_COMMAND_MAX ? "long" as const : undefined;
  return { command: command.slice(0, STEP_COMMAND_MAX), words: plain(f.words), blockIndex, fill: cannot ? [] : blanksIn(command), ...(cannot ? { cannot } : {}) };
}

export function stepsOf(note: string, max = STEPS_MAX): NoteStep[] {
  const lines = note.split(/\r\n?|\n/), out: NoteStep[] = [];
  /** What the note says just above here, until a command has used it. */
  let above = "", para = false, block = 0;
  const add = (found: readonly Found[]) => {
    if (!found.length) return;
    found.forEach((f, i) => { out.push(stepOf(i || f.words ? f : { ...f, words: above }, block)); });
    block++;
    above = "";
  };
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const line = lines[i] ?? "", fence = FENCE.exec(line);
    if (fence) {
      const [, lead = "", mark = "", info = ""] = fence;
      const end = new RegExp(`^\\s*\\${mark[0]}{${mark.length},}\\s*$`), body: string[] = [];
      while (++i < lines.length && !end.test(lines[i] ?? "")) body.push(lines[i] ?? "");
      const room = Math.max(0, lead.length);
      add(blockCommands(body.map((l) => l.slice(Math.min(room, /^\s*/.exec(l)?.[0].length ?? 0))), info));
      above = ""; para = false;
      continue;
    }
    if (!line.trim()) { para = false; continue; }
    if (RULE.test(line)) { above = ""; para = false; continue; }
    const heading = HEADING.exec(line), item = heading ? null : ITEM.exec(line);
    if (item && (item[1] || item[2])) {
      const found = itemCommand(item[3] ?? "");
      if (found) { above = ""; add([found]); para = false; continue; }
    }
    const said = unnumbered(heading ? heading[1] ?? "" : item ? item[3] ?? "" : line.trim());
    above = para && !heading && !item ? `${above} ${said}` : said;
    para = !heading;
  }
  return out.slice(0, max);
}

/** Has this note a command to work through? Cheap for the many notes that have none. */
export const hasSteps = (note: string): boolean => /`|~~~/.test(note) && stepsOf(note, 1).length > 0;
