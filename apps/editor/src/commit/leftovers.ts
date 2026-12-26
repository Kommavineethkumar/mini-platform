// A last look before a commit (Review and commit, Labs `labsCommit`): what the ADDED lines hold that people usually do not mean to
// commit. Pure: added lines in, a short list out. It is a guess and it says so; rather one too few than one too many, or nobody
// reads it. A finding never holds the value of a key or a password, only what it looks like and where it is.
import { keyRow, knownKeys, type Range, secretRanges } from "@mini/kit/src/secretCover";
import { secretName } from "@mini/kit/src/secretPath";
import { findConflicts, markerOf } from "../conflicts/find";
import { type Lang, langOf } from "../langs/names";
import { basename } from "../paths";
import { ANY_LINE, addedIn } from "../seevalue/lines";
import { textHash } from "../undo";
import { CODE, COMMENT, hasComments, onlyPart, partsOf } from "./codeParts";

export interface AddedLine { line: number; text: string }
/** One file of the commit. */
export interface Added {
  path: string;
  /** git has never kept it. */
  fresh: boolean;
  lines: readonly AddedLine[];
  /** The lines that went, as they were: what only moved, or was there before, is not new. */
  gone: readonly string[];
  /** The whole file as it is on disk, when it was read. */
  text?: string;
  /** In bytes, when it was asked. */
  size?: number;
  /** Came with a merge (or a picked commit) that is being finished: written and committed by somebody before. */
  brought?: boolean;
}

export type Rule = "debug" | "alone" | "note" | "conflict" | "file" | "large" | "secret";
export interface Finding {
  /** The same thing on the same line's text, wherever that line moves to. */
  id: string;
  rule: Rule;
  /** As one of a sentence ("a console.log"), and as several ("console.logs"). */
  one: string;
  many: string;
  /** For its row. */
  words: string;
  path: string;
  /** Absent for something about the whole file. */
  line?: number;
  /** The files to leave out, for something about whole files. */
  files?: string[];
  secret?: "password" | "key";
}

/** From this on a file is very large. */
export const LARGE_BYTES = 5 * 1024 * 1024;
/** A file that has this many of them besides the new ones uses them on purpose. */
const HABIT = 3;
/** What is read of a line: a longer one was written by a program. */
const MOST_OF_LINE = 4_000;
/** Longer than this it is not looked at for debug lines and notes. */
const WRITTEN = 1_000;

const TESTS = /(?:^|\/)(?:tests?|__tests__|__mocks__|specs?|e2e|fixtures?|testdata|cypress|playwright)\/|[._-](?:test|tests|spec|e2e|browser|cy)\.[^/]+$|(?:^|\/)(?:test_[^/]+|[^/]+_test|conftest)\.[a-z]+$/i;
const COMMANDS = /(?:^|\/)(?:scripts?|bin|tools?|cli|examples?|samples?|demos?|labs?|bench(?:marks?)?|tasks|hack|ci|\.github)\/|(?:^|\/)(?:cli|log|logger|logging|manage|setup|gulpfile|gruntfile)\.[a-z]+$|\.config\.[a-z]+$/i;

interface Debug { what: RegExp; one(hit: string): string; many(hit: string): string; /** Also in tests and scripts: it stops the program, so nobody means to keep it. */ always?: true }
const stops = (one: string, many: string): Pick<Debug, "one" | "many" | "always"> => ({ one: () => one, many: () => many, always: true });
const prints = (one: (hit: string) => string): Pick<Debug, "one" | "many"> => ({ one: (h) => `a ${one(h)}`, many: (h) => `${one(h)}s` });
const JS: Debug[] = [
  { what: /(?<![\w$.])console\s*\.\s*(?:log|debug|dir|table|trace)\s*\(/, ...prints((h) => h.replace(/[\s(]/g, "")) },
  { what: /(?<![\w$.])debugger\s*(?:;|$)/, ...stops("a debugger line", "debugger lines") },
];
const DEBUGS: Partial<Record<Exclude<Lang, null>, Debug[]>> = {
  javascript: JS, jsx: JS, typescript: JS, tsx: JS, vue: JS, svelte: JS,
  python: [
    { what: /(?<![\w.])print\s*\(/, ...prints(() => "print") },
    { what: /(?<![\w.])breakpoint\s*\(|(?<![\w.])i?pdb\s*\.\s*set_trace\s*\(|^\s*(?:import|from)\s+i?pdb\b/, ...stops("a breakpoint", "breakpoints") },
  ],
  rust: [{ what: /(?<![\w])dbg!\s*\(/, ...prints(() => "dbg!") }],
  ruby: [{ what: /(?<![\w.])binding\s*\.\s*(?:pry|irb)\b|^\s*byebug\s*$/, ...stops("a breakpoint", "breakpoints") }],
};
const ALONE_JS = /(?<![\w$.])(?:it|test|describe|context|suite|bench)\s*\.\s*(?:\w+\s*\.\s*)?only\b|(?<![\w$.])(?:fit|fdescribe)\s*\(/;
const ALONE_RUBY = /^\s*(?:fit|fdescribe|fcontext|fspecify)\b/;
const NOTE = /(?<![\w-])(TODO|FIXME|XXX)(?![\w-])/;
/** In text that is no program a note is only taken for one when it is written as one. */
const NOTE_IN_TEXT = /(?<![\w-])(TODO|FIXME|XXX)(?=\s*[:(])/;
/** Said in the code to be meant. */
const MEANT = /(?:eslint-disable|biome-ignore|oxlint-disable|noqa).*(?:no-console|noConsole|T20[13]|noqa\s*$)/;
const MEANT_FILE = /\/\*\s*(?:eslint-disable(?!-)|oxlint-disable(?!-)|biome-ignore-all)[^*]*(?:no-console|noConsole)/;

/** A quick no: nothing in the line could be one of the things below, so its file need not be read. */
const MAYBE = /console\s*\.|debugger|print\s*\(|breakpoint|pdb|dbg!|\bbinding\b|byebug|\bonly\b|\bfit\b|\bfdescribe\b|\bfcontext\b|\bfspecify\b|TODO|FIXME|XXX|^<{7}|\bmini:[a-z0-9]{4}\b/;
/** Rust keeps the tests of a file at its end, where a password is made up. */
const RUST_TESTS = "#[cfg(test)]";
/** Whether the whole file is needed to tell. */
export const wantsText = (a: Added): boolean => { const rust = a.path.endsWith(".rs"); return a.lines.some((l) => l.text.length <= WRITTEN && (MAYBE.test(l.text) || (rust && NAMED_SECRET.test(l.text)))); };

// ------------------------------------------------------------------ keys and passwords

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
/** Values that show where one goes, or are made up for a page of help. */
const MADE_UP = /example|placeholder|change[-_]?(?:me|this|it)|replace[-_]?(?:me|with|this)|your[-_]|dummy|fake|sample|redacted|hidden|insert|todo|foobar|lorem|x{4}|\*{3}|\.{3}|1234567|7654321|abcdefg|0{7}/i;
const NAMED_SECRET = /pass|pwd|secret|token|credential|api[-_]?key|access[-_]?key|private[-_]?key|account[-_]?key|encryption[-_]?key|signing[-_]?key|master[-_]?key|authorization|bearer|:\/\//i;
/** Languages whose values stand without quotes. */
const PLAIN_VALUES = new Set<Lang>(["ini", "yaml", "toml", "shell", "dockerfile", "makefile", "hcl", "nginx"]);
const HERE = /^@(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]*example\.)/i;
const OF_WORDS = /^(?:[a-z]+|[A-Z][a-z]*|[A-Z]+|v?\d{1,4})\d{0,2}$/;

const digits = (s: string): number => s.replace(/\D/g, "").length;
/** Letters and digits as a machine makes them, not words with a number behind. */
function random(v: string, most: number): boolean {
  const words = v.split(/[-_./:]+/).filter(Boolean);
  return v.length >= most && digits(v) >= 2 && /[A-Za-z]/.test(v) && new Set(v).size >= 8 && !(words.length > 1 && words.every((w) => OF_WORDS.test(w)));
}
function likePassword(v: string): boolean {
  return v.length >= 6 && new Set(v).size >= 4 && (/\d/.test(v) ? /\D/.test(v) || v.length >= 8 : /[a-z]/.test(v) && /[A-Z]/.test(v) && /[^\w\s.\-/:]/.test(v));
}

/** Whether a string that began on this line is still open there. */
function inQuotes(line: string, at: number): boolean {
  let open = "";
  for (let i = 0; i < at; i++) { const c = line[i] as string; if (c === "\\") i++; else if (open ? c === open : c === '"' || c === "'" || c === "`") open = open ? "" : c; }
  return open !== "";
}

/** What an added line gives away, or null. The value itself goes no further than this. */
export function secretIn(full: string, next: string | undefined, where: { lang: Lang; test?: boolean }): "password" | "key" | "private" | null {
  const line = full.slice(0, MOST_OF_LINE), begin = KEY_BEGIN.exec(line);
  if (begin) {
    const rest = line.slice(begin.index + begin[0].length).replace(/^(?:\\n|["'`+\s])+/, "");
    if (/^[A-Za-z0-9+/]{20,}/.test(rest) || (!/[A-Za-z0-9]/.test(rest) && next !== undefined && keyRow(next) && /[A-Za-z0-9+/]{20,}/.test(next))) return "private";
  }
  const known = knownKeys(line), value = (r: Range) => line.slice(...r);
  if (known.some((r) => { const v = value(r); return !MADE_UP.test(v) && random(v.replace(/^[a-z]{2,6}[-_]/, ""), 14) && !(where.test && v.startsWith("eyJ")); })) return "key";
  // In a test a password is made up. The keys above are not: they only fit one service.
  if (where.test || !NAMED_SECRET.test(line)) return null;
  const { lang } = where;
  for (const r of secretRanges(line)) {
    if (known.some((k) => k[0] < r[1] && r[0] < k[1])) continue;
    const v = value(r).replace(/[,;]+$/, ""), before = line.slice(Math.max(0, r[0] - 60), r[0]), name = /[\w.-]*["'`]?\s*(?:=>|:=|=|:|\s)\s*["'`]?$/.exec(before)?.[0] ?? before, inUrl = /:\/\/[^\s/:@]*:$/.test(before);
    if (!inUrl && (!NAMED_SECRET.test(before) || /public/i.test(name))) continue;
    // In a program a value without quotes is a name or a call.
    const quoted = inUrl || inQuotes(line, r[0]);
    if (!quoted && !PLAIN_VALUES.has(lang)) { if (lang === null || lang === "markdown" ? !random(v, 20) : true) continue; }
    if (/\s/.test(v) || MADE_UP.test(v) || /^(?:\$|%|https?:|\.{0,2}\/|~\/|#)|\$\{|\{\{|\$\(|<\w|\(\)$|^process\.|^env\./.test(v)) continue;
    if (inUrl && HERE.test(line.slice(r[1]))) continue;
    if (inUrl || /pass|pwd/i.test(name)) { if (likePassword(v)) return "password"; } else if (random(v, 12)) return "key";
  }
  return null;
}

// ------------------------------------------------------------------ whole files

/** An example that is meant to be kept (`.env.example`). */
const EXAMPLE = /(?:^|[._-])(?:example|sample|template|tmpl|dist|defaults?|schema)(?:[._-]|$)/i;
const KEPT_OUT = new Set(["node_modules", "bower_components", "__pycache__", ".next", ".nuxt", ".svelte-kit", ".parcel-cache", ".turbo", ".venv", "venv", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".gradle", ".terraform", ".nyc_output", "dist"]);
const BUILT = new Set(["build", "out", "target", "bin", "obj", "debug", "release"]);
const BUILT_FILE = /\.(?:map|class|o|obj|so|dll|dylib|exe|a|lib|pdb|jar|war|wasm|rlib|rmeta|d)$|\.min\.(?:js|css)$|[.-][0-9a-f]{8,}\.(?:js|css|mjs)$/i;
const JUNK = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini|npm-debug\.log.*|yarn-error\.log|\.eslintcache|.*\.(?:pyc|pyo|swp|swo|log|tsbuildinfo))$/i;

/** Why a new file usually stays out of git: the folder it is in, or its own name; null for one that belongs there. */
export function keptOut(path: string): { folder: string } | { secret: boolean } | null {
  const parts = path.split("/"), leaf = parts.pop() ?? "";
  for (const [i, p] of parts.entries()) if (KEPT_OUT.has(p) || (p === "coverage" && !i) || (BUILT.has(p.toLowerCase()) && BUILT_FILE.test(leaf))) return { folder: parts.slice(0, i + 1).join("/") };
  if (JUNK.test(leaf)) return { secret: false };
  // A certificate and its key end the same way (.pem, .key), and .npmrc is often shared: those go by what is in them.
  return secretName(leaf) && !EXAMPLE.test(leaf) && !/\.(?:pem|key)$|^\.npmrc$|^\.envrc$/i.test(leaf) ? { secret: true } : null;
}

const sizeWords = (n: number): string => `${Math.round(n / 1024 / 1024).toLocaleString("en-US")} MB`;

// ------------------------------------------------------------------ the look

/** What to look at in these files, in their order. */
export function leftovers(files: readonly Added[]): Finding[] {
  const out: Finding[] = [], moved = new Set(files.flatMap((f) => f.gone.map((l) => l.trim()))), folders = new Map<string, string[]>(), seen = new Map<string, number>();
  const add = (f: Omit<Finding, "id">, of: string) => {
    const key = `${f.rule}|${f.path}|${textHash(of)}`, n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    out.push({ id: `${key}|${n}`, ...f });
  };
  for (const a of files) {
    const why = a.fresh && !a.brought ? keptOut(a.path) : null;
    if (why && "folder" in why) { const list = folders.get(why.folder); if (list) list.push(a.path); else folders.set(why.folder, [a.path]); continue; } // what is in there is nobody's own
    inLines(a, moved, add);
    if (why && "secret" in why) add({ rule: "file", one: "a file that usually stays out of git", many: "files that usually stay out of git", words: why.secret ? "Usually stays out of git: it may hold passwords or keys" : "Usually stays out of git", path: a.path, files: [a.path] }, "");
    else if (a.fresh && !a.brought && (a.size ?? 0) > LARGE_BYTES) add({ rule: "large", one: "a very large file", many: "very large files", words: `Very large: ${sizeWords(a.size ?? 0)}. git keeps it for good`, path: a.path, files: [a.path] }, "");
  }
  for (const [folder, list] of folders) add({ rule: "file", one: `${basename(folder)}, which usually stays out of git`, many: "folders that usually stay out of git", words: `${list.length === 1 ? "1 file" : `${list.length.toLocaleString("en-US")} files`} in a folder that usually stays out of git`, path: folder, files: list }, "");
  return out;
}

function inLines(a: Added, moved: ReadonlySet<string>, add: (f: Omit<Finding, "id">, of: string) => void): void {
  if (!a.lines.length) return;
  const lang = langOf(a.path, a.text), test = TESTS.test(a.path);
  if (a.lines.some((l) => markerOf(l.text) === "<") && a.text !== undefined) conflictsIn(a.text, a, add);
  if (a.brought) return;
  const tested = lang === "rust" && a.text ? a.text.indexOf(RUST_TESTS) : -1, testsFrom = tested < 0 ? Number.POSITIVE_INFINITY : (a.text ?? "").slice(0, tested).split("\n").length;
  const at = new Map(a.lines.map((l) => [l.line, l.text]));
  for (const l of a.lines) {
    if (l.text.length < 6 || moved.has(l.text.trim())) continue;
    const is = secretIn(l.text, at.get(l.line + 1), { lang, test: test || l.line > testsFrom || EXAMPLE.test(basename(a.path)) });
    if (is) add({ rule: "secret", one: is === "password" ? "what looks like a password" : "what looks like a key", many: is === "password" ? "things that look like passwords" : "things that look like keys", words: is === "password" ? "Looks like a password" : is === "private" ? "Looks like a private key" : "Looks like a key", path: a.path, line: l.line, secret: is === "password" ? "password" : "key" }, l.text);
  }
  if (!wantsText(a)) return;

  // The lines Mini added to show a value (seevalue/): nobody means to commit one, also not in a test or a script.
  const shown = new Set(ANY_LINE.test(a.text ?? "") ? addedIn(a.text ?? "", lang).map((l) => l.line) : []);
  const shows = (l: AddedLine): boolean => shown.has(l.line) || (a.text === undefined && ANY_LINE.test(l.text) && addedIn(l.text, lang).length > 0);
  for (const l of a.lines) if (shows(l)) add({ rule: "debug", one: "a line that shows a value", many: "lines that show a value", words: "Shows a value when it runs", path: a.path, line: l.line }, l.text.trim());

  // Code, comment or string: told from the whole file, or from the line alone when the file could not be read or moved on.
  const whole = a.text?.split("\n"), starts: number[] = [];
  let parts: Uint8Array | undefined;
  if (whole && a.text !== undefined) { parts = partsOf(a.text, lang); let k = 0; for (const l of whole) { starts.push(k); k += l.length + 1; } }
  const split = (text: string, line?: number): { code: string; note: string } => {
    const from = line === undefined ? undefined : starts[line - 1];
    if (parts && a.text !== undefined && from !== undefined && whole?.[(line ?? 0) - 1]?.trimEnd() === text.trimEnd()) return { code: onlyPart(a.text, parts, from, from + text.length, CODE), note: onlyPart(a.text, parts, from, from + text.length, COMMENT) };
    const own = partsOf(text, lang);
    return { code: onlyPart(text, own, 0, text.length, CODE), note: onlyPart(text, own, 0, text.length, COMMENT) };
  };
  const maybe = a.lines.filter((l) => l.text.length <= WRITTEN && MAYBE.test(l.text) && !shows(l)).map((l) => ({ ...l, ...split(l.text, l.line) }));
  const before = a.gone.filter((t) => t.length <= WRITTEN && MAYBE.test(t)).map((t) => split(t));
  /** What is new of one kind: nothing when as many went as came, and not a line that only moved. */
  const fresh = (hit: (l: { code: string; note: string }) => boolean) => { const now = maybe.filter(hit); return now.length > before.filter(hit).length ? now.filter((l) => !moved.has(l.text.trim())) : []; };

  const script = test || COMMANDS.test(a.path) || !!a.text?.startsWith("#!") || (lang === "python" && /^if __name__\s*==/m.test(a.text ?? ""));
  for (const d of (lang && DEBUGS[lang]) || []) {
    if (script && !d.always) continue;
    const hits = fresh((l) => d.what.test(l.code)).filter((l) => !MEANT.test(l.text) && !MEANT.test(whole?.[l.line - 2] ?? ""));
    if (!hits.length || (!d.always && (MEANT_FILE.test(a.text ?? "") || uses(d.what, a.text, parts, whole, starts) - hits.length >= HABIT))) continue;
    for (const l of hits) { const hit = d.what.exec(l.code)?.[0] ?? ""; add({ rule: "debug", one: d.one(hit), many: d.many(hit), words: d.always ? d.one(hit).replace(/^a (.)/, (_, c: string) => c.toUpperCase()) : d.one(hit).slice(2), path: a.path, line: l.line }, l.text.trim()); }
  }
  const alone = lang && JS === DEBUGS[lang] && (test || /\.only\b|\bonly\b/.test(a.text ?? "")) ? ALONE_JS : lang === "ruby" && test ? ALONE_RUBY : null;
  if (alone) for (const l of fresh((x) => alone.test(x.code))) {
    if (!test && !/only/.test(l.code)) continue; // fit() is a plain name outside a test
    add({ rule: "alone", one: "a test that runs alone", many: "tests that run alone", words: "Only this test runs, the others are skipped", path: a.path, line: l.line }, l.text.trim());
  }
  const prose = !hasComments(lang), found = (l: { code: string; note: string }) => (prose ? NOTE_IN_TEXT.exec(l.code) : NOTE.exec(l.note));
  if (lang !== "json" && lang !== "diff") for (const l of fresh((x) => !!found(x))) {
    const m = found(l), word = m?.[1] ?? "TODO";
    // What the note says helps to know it again, unless the line gives something away.
    const said = secretRanges(l.text).length ? "" : l.text.slice((m?.index ?? 0) + word.length).replace(/^\s*(?:\([^)]*\))?\s*[:-]?\s*/, "").replace(/\s*(?:\*\/|-->|\*\/\})\s*$/, "").trim();
    add({ rule: "note", one: `${word === "XXX" ? "an" : "a"} ${word}`, many: `${word}s`, words: said ? `${word}: ${said.slice(0, 120)}` : word, path: a.path, line: l.line }, l.text.trim());
  }
}

/** How often a file uses it by now, in its code. */
function uses(what: RegExp, text: string | undefined, parts: Uint8Array | undefined, whole: readonly string[] | undefined, starts: readonly number[]): number {
  if (text === undefined || !parts || !whole) return 0;
  let n = 0;
  for (const [i, l] of whole.entries()) if (l.length <= WRITTEN && MAYBE.test(l)) { const from = starts[i] ?? 0; if (what.test(onlyPart(text, parts, from, from + l.length, CODE))) n++; }
  return n;
}

function conflictsIn(text: string, a: Added, add: (f: Omit<Finding, "id">, of: string) => void): void {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, "")), mine = new Set(a.lines.map((l) => l.line)), starts = new Map<number, number>();
  let k = 0;
  for (const [i, l] of lines.entries()) { starts.set(k, i + 1); k += l.length + 1; }
  for (const c of findConflicts({ iterLines: () => lines })) {
    const line = starts.get(c.from) ?? 1;
    if (c.ours === "SEARCH") continue; // a way to write down an edit, in the same signs
    if (mine.has(line)) add({ rule: "conflict", one: "a conflict that is not settled", many: "conflicts that are not settled", words: "Two versions of the same lines, not settled", path: a.path, line }, `${c.ours} ${c.theirs}`);
  }
}

// ------------------------------------------------------------------ words

/** In the sentence: what was left while working, then what stops others, then what should not leave this computer. */
const ORDER: readonly Rule[] = ["debug", "alone", "note", "conflict", "large", "file", "secret"];
const MOST_KINDS = 4;

/** "3 things to look at: a console.log, a TODO and what looks like a password" */
export function lineWords(list: readonly Finding[]): string {
  const kinds = new Map<string, Finding[]>();
  for (const f of [...list].sort((a, b) => ORDER.indexOf(a.rule) - ORDER.indexOf(b.rule))) { const k = f.rule === "file" && f.files?.length !== 1 ? f.one : f.many, l = kinds.get(k); if (l) l.push(f); else kinds.set(k, [f]); }
  // Too many kinds for one line: the ones at the end matter most.
  const all = [...kinds.values()], shown = all.length > MOST_KINDS ? all.slice(1 - MOST_KINDS) : all;
  const said = shown.map((l) => (l.length === 1 ? l[0]?.one : `${l.length.toLocaleString("en-US")} ${l[0]?.many}`) ?? ""), rest = list.length - shown.reduce((n, l) => n + l.length, 0);
  if (rest) said.unshift(`${rest.toLocaleString("en-US")} smaller ones`);
  return `${list.length.toLocaleString("en-US")} ${list.length === 1 ? "thing" : "things"} to look at: ${said.length > 1 ? `${said.slice(0, -1).join(", ")}${said.length > 2 ? "," : ""} and ${said.at(-1)}` : said[0]}`;
}

export const placeWords = (f: Finding): string => (f.line ? `${basename(f.path)}, line ${f.line.toLocaleString("en-US")}` : basename(f.path));

/** What Commit asks once. */
export function askWords(list: readonly Finding[]): string {
  const of = (k: Finding["secret"]) => list.filter((f) => f.secret === k).length, passwords = of("password"), keys = of("key");
  if (list.length === 1) return `This looks like a ${passwords ? "password" : "key"}. Commit it anyway?`;
  return `These look like ${passwords && keys ? "passwords and keys" : passwords ? "passwords" : "keys"}. Commit them anyway?`;
}
