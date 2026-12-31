// Which parts of a line look like a secret, so they can be covered. Pure: no DOM, no SDK, no xterm
// (the Terminal's coverSecrets.ts reads the screen and draws the covers; the Editor covers what a bug report copies).
//
// history.ts `isSecretLine` answers yes or no for a whole typed line; here the place of the value is needed, and output holds more
// shapes than a command does. When in doubt a value is covered: one press shows it. It is a help, never a guarantee.

export type Range = readonly [from: number, to: number];

/** Keys and tokens that tell what they are by their first letters. What may be tried again from each start is bounded, so a hostile line cannot hang it. */
const KNOWN = new RegExp(`(?<![A-Za-z0-9_])(?:${[
  "gh[pousr]_[A-Za-z0-9]{20,}", "github_pat_[A-Za-z0-9_]{20,}", "gl(?:pat|dt|rt|cbt|ptt|ft|soat|agent|imt)-[A-Za-z0-9_-]{16,}",
  "(?:AKIA|ASIA)[A-Z0-9]{16}",
  "(?:sk|rk|whsec)[-_](?=[A-Za-z_-]{0,200}[0-9])[A-Za-z0-9_-]{16,}",
  "xox[a-z]-[A-Za-z0-9-]{10,}", "xapp-[A-Za-z0-9-]{10,}", String.raw`https://hooks\.slack\.com/services/[A-Za-z0-9/]{20,}`,
  "AIza[A-Za-z0-9_-]{30,}", String.raw`ya29\.[A-Za-z0-9_.-]{20,}`, "GOCSPX-[A-Za-z0-9_-]{16,}",
  "npm_[A-Za-z0-9]{30,}", "pypi-[A-Za-z0-9_-]{30,}", "hf_[A-Za-z0-9]{20,}", "do[opr]_v1_[a-f0-9]{32,}", "shp[a-z]{2}_[a-fA-F0-9]{24,}",
  String.raw`SG\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}`, "AGE-SECRET-KEY-1[A-Z0-9]{20,}",
  String.raw`eyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?`,
].join("|")})`, "g");

/** The keys and tokens in a line that say what they are by their first letters: the surest part of what is covered. */
export const knownKeys = (line: string): Range[] => [...line.matchAll(KNOWN)].map((m) => [m.index, m.index + m[0].length]);

const URL_PASSWORD = /:\/\/[^\s/:@]*:([^\s/@]+)@/g;
const HEADER = /(?<![\w-])(?:proxy-)?authorization["']?\s{0,3}[:=]\s{0,3}["']?(?:(?:bearer|basic|token|digest|negotiate|bot|apikey)\s+)?([^\s"'][^"'\r\n]*)/gi;
const BEARER = /(?<![\w-])bearer\s+([\w.~+/=-]{12,})/gi;
const COOKIE = /(?<![\w-])(?:set-)?cookie["']?\s{0,3}:\s{0,3}["']?([^\s"'=]{1,200}=[^"'\r\n]*)/gi;
const FLAG = /(?<![\w-])--?(?:[a-z0-9]+-){0,4}(?:password|passwd|pass|passphrase|token|secret|api-?key|access-?key|secret-?key|private-?key)(=|\s{1,3})(?=[^\s-]|(?<==)\S)/gi;
const NAME = /(?<![\w.-])([A-Za-z_][\w.-]{0,100})["'`]?\s{0,3}(=>|:=|=(?![=~])|:(?!:))\s{0,8}/g;

const STRONG = /(?:secret|password|passwd|passphrase|passcode|token|credentials?|apikey|secretkey|accesskey|privatekey)$/;
/** ACCESS_TOKEN_URL, token_type, PASSWORD_FILE: about a secret, and not one. */
const ABOUT = new Set(["type", "url", "uri", "endpoint", "count", "counts", "limit", "length", "size", "expires", "expiry", "expiration", "ttl", "file", "path", "dir", "name", "policy", "hint", "max", "min", "usage", "budget"]);
const KEY_OF = new Set(["api", "access", "secret", "private", "auth", "encryption", "encrypt", "signing", "sign", "master", "service", "license", "licence", "ssh", "account", "storage", "admin", "client", "deploy", "webhook", "session", "jwt", "hmac", "crypto"]);
const KEY_NOT = new Set(["public", "primary", "foreign", "sort", "partition", "cache", "pub"]);
/** Values that say a secret goes here, or what kind it is. */
const NOT_A_VALUE = /^(?:true|false|null|nil|none|undefined|string|str|number|boolean|bool|any|unknown|yes|no|include|inherit|required|optional|missing|invalid|\*+|\.{3}|…|<[^>]*>|\$\{\{?[^}]*\}\}?|\$[A-Z_][A-Z0-9_]*|%[A-Z_][A-Z0-9_]*%|\$\([^)]*\)?|(?:process\.env|os\.environ|import\.meta\.env|Deno\.env)\b.*)[,;)\]}]*$/;
const RANDOM = /^(?=\S*\d)(?=\S*[A-Za-z])\S{16,}$/;

/** Passwords these take without a name for them: `curl -u me:secret`, `mysql -psecret`, `sshpass -p secret`, `docker login -p secret`, and fish's `set -x TOKEN secret`. */
const OF_COMMAND: readonly [command: RegExp, value: RegExp][] = [
  [/\bcurl\b/, /(?<!\S)(?:-u|--user)[\s=]{1,3}["']?[^\s:"']{1,200}:([^\s"']+)/g],
  [/\b(?:mysql|mariadb)/, /(?<!\S)-p["']?([^\s"']+)/g],
  [/\bsshpass\b/, /\bsshpass\s{1,3}-p\s{0,3}["']?([^\s"']+)/g],
  [/\b(?:docker|podman|nerdctl|buildah|skopeo|helm|oc|az)\b.{0,200}\slogin\s/, /(?<!\S)-p[\s=]{0,3}["']?([^\s"']+)/g],
  [/\bredis-cli\b/, /(?<!\S)-a[\s=]{0,3}["']?([^\s"']+)/g],
  [/(?<!\S)setx?\s/i, /(?<!\S)(?:setx|set\s{1,3}(?=-))\s{0,3}(?:--?[a-z-]{1,20}\s{1,3}){0,4}\w{0,60}(?:token|passw(?:or)?d|passphrase|secret|credentials?|api_?key|access_?key|private_?key|secret_?key)\s{1,3}("[^"]+|'[^']+|[^\s"'=][^\s"']*)/gi],
];

type Says = "yes" | "if-random" | "no";
function says(name: string, equals: boolean): Says {
  const parts = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.-]+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  if (parts.length > 1 && ABOUT.has(last)) return "no";
  if (parts.some((p) => STRONG.test(p))) return "yes";
  if (parts.length > 1 && equals && (parts.includes("pwd") || parts.includes("pass"))) return "yes";
  if (!parts.includes("key") || parts.some((p) => KEY_NOT.has(p))) return "no";
  if (parts.some((p) => KEY_OF.has(p)) || (equals && name === name.toUpperCase())) return "yes";
  return "if-random";
}

/** Where the value that starts at `at` ends: its closing quote, the end of the line when it is all the line says, else the next space. */
function value(line: string, at: number, whole: boolean): Range | null {
  const quote = line[at];
  if (quote === '"' || quote === "'" || quote === "`") {
    let to = at + 1;
    while (to < line.length && line[to] !== quote) to += line[to] === "\\" ? 2 : 1;
    to = Math.min(to, line.length);
    return to > at + 1 ? [at + 1, to] : null;
  }
  let to = whole ? line.length : at;
  if (whole) while (to > at && /\s/.test(line[to - 1] ?? "")) to--;
  else while (to < line.length && !/[\s"'`]/.test(line[to] ?? "")) to++;
  return to > at ? [at, to] : null;
}

const LINE_START = /^\s*(?:\d+[:|\s]\s*)?(?:[-+]\s?)?(?:export\s+|setx?\s+|declare\s+-x\s+|\$env:|#\s*)?["'`]?$/i;

function named(line: string, out: Range[]): void {
  let done = 0; // inside a value that is covered already there is nothing to look for
  for (const m of line.matchAll(NAME)) {
    if (m.index < done) continue;
    const [all, name = "", sep = ""] = m;
    const is = says(name, sep.includes("="));
    if (is === "no") continue;
    const v = value(line, m.index + all.length, LINE_START.test(line.slice(Math.max(0, m.index - 40), m.index)));
    if (!v) continue;
    const text = line.slice(...v);
    if (!NOT_A_VALUE.test(text) && (is === "yes" || RANDOM.test(text))) { out.push(v); done = v[1]; }
  }
}

/** The parts of one line to cover, in order, not touching each other. */
export function secretRanges(line: string): Range[] {
  if (line.length < 6) return [];
  const out: Range[] = knownKeys(line);
  for (const re of [URL_PASSWORD, HEADER, BEARER, COOKIE]) {
    for (const m of line.matchAll(re)) {
      const inner = m[1] ?? "", from = m.index + m[0].lastIndexOf(inner), text = inner.replace(/\s+$/, "");
      if (text && !NOT_A_VALUE.test(text)) out.push([from, from + text.length]);
    }
  }
  for (const [command, re] of OF_COMMAND) {
    if (!command.test(line)) continue;
    for (const m of line.matchAll(re)) {
      const v = m[1] ?? "", to = m.index + m[0].length;
      if (!NOT_A_VALUE.test(v)) out.push([to - v.length, to]);
    }
  }
  for (const m of line.matchAll(FLAG)) {
    const v = value(line, m.index + m[0].length, false);
    if (v && !NOT_A_VALUE.test(line.slice(...v))) out.push(v);
  }
  named(line, out);
  return mergeRanges(out);
}

/** The same places in order, those that touch made one. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) out[out.length - 1] = [last[0], Math.max(last[1], r[1])]; else out.push(r);
  }
  return out;
}

/** Every key that starts on a line, up to its end or the line's. */
const KEYS_ON_LINE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(.*?)(?=-----END [A-Z0-9 ]*PRIVATE KEY|$)/g;
const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;

/** The ranges of a line that a value from the line above goes on in: the program broke it at the edge, so its first word is part of it. */
export function goingOn(line: string, ranges: readonly Range[]): Range[] {
  const to = /^[^\s"'`]+/.exec(line)?.[0].length ?? 0;
  if (!to) return [...ranges];
  return [[0, Math.max(to, ...ranges.filter((r) => r[0] <= to).map((r) => r[1]))], ...ranges.filter((r) => r[0] > to)];
}

/** What a private key is made of, also with line numbers, a diff's sign or quotes around it. */
const KEY_ROW = /^(?:\d{1,6}[\s|:│]\s*)?[-+>|"'`#\s]{0,4}[A-Za-z0-9+/]*={0,2}(?:\\n)?["'`,;+\\\s]{0,8}$/;
const KEY_HEAD = /^(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID): /;
export const keyRow = (line: string): boolean => { const s = line.trim(); return KEY_ROW.test(s) || KEY_HEAD.test(s); };

/**
 * Do these lines start within a private key whose first line cannot be read, as when `less` or an editor has scrolled past it?
 * Its last line says so; with neither in sight, several full lines of what keys are made of are taken for one.
 */
export function startsInKey(lines: readonly string[]): boolean {
  for (const [i, line] of lines.entries()) {
    if (KEY_END.test(line)) return i > 0;
    if (!keyRow(line)) break;
  }
  const three = lines.slice(0, 3).map((l) => l.trim().replace(/^\d{1,6}[\s|:│]\s*/, "")), all = three.join("");
  return three.length === 3 && three.every((l) => /^[A-Za-z0-9+/]{60,76}$/.test(l) && l.length === three[0]?.length) && /[A-Z]/.test(all) && /[a-z]/.test(all) && /\d/.test(all);
}

/** After this line, are we inside a private key? */
export function insideKey(line: string, before: boolean): boolean {
  const begin = line.search(KEY_BEGIN), end = line.search(KEY_END);
  return begin < 0 && end < 0 ? before : begin > end;
}

/** The same for lines that follow each other: a private key's own lines are covered too. `inside`: the first one is within a key. */
export function coverLines(lines: readonly string[], inside = false, one: (line: string) => Range[] = secretRanges): Range[][] {
  let key = inside;
  return lines.map((line) => {
    const was = key;
    key = insideKey(line, was);
    // Text that only names a key's first line (a search, a script) is not followed by one: what comes after it stays readable.
    if (was && key && !KEY_BEGIN.test(line) && !keyRow(line)) key = false;
    if (was && !key && !KEY_END.test(line)) return one(line);
    if (!was && !key && !KEY_BEGIN.test(line)) return one(line);
    const begin = KEY_BEGIN.exec(line), end = line.search(KEY_END);
    const from = begin && (end < 0 || begin.index < end) ? begin.index + begin[0].length : line.length - line.trimStart().length;
    const to = end >= 0 ? end : line.trimEnd().length;
    // What else is on the line is read too: a service account's JSON has more in it than its key, and may hold two.
    const more = begin ? [...line.matchAll(KEYS_ON_LINE)].map((m): Range => [m.index + m[0].length - (m[1] ?? "").trimStart().length, m.index + m[0].trimEnd().length]) : [];
    return mergeRanges([...(to > from ? [[from, to] as const] : []), ...more.filter((r) => r[1] > r[0]), ...one(line)]);
  });
}

/** The line with every covered character drawn as a block, for a list that shows output as text. */
export function masked(line: string, ranges: readonly Range[]): string {
  let out = "", at = 0;
  for (const [a, b] of ranges) { out += line.slice(at, a) + "█".repeat(b - a); at = b; }
  return at ? out + line.slice(at) : line;
}

/** The same for a command or a message shown outside the terminal's own lines: with the lines of a private key in it. */
export function maskedText(text: string): string {
  const lines = text.split("\n"), found = coverLines(lines, startsInKey(lines));
  return lines.map((l, i) => masked(l, found[i] ?? [])).join("\n");
}
