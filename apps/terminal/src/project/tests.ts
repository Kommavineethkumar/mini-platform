// Labs: Your project's commands. Reads what a test run printed: how many passed and failed, and each failed test with its message
// and its line. Pure: no DOM, no SDK. It runs on this device and its result is kept in memory only.
//
// Which runner it was is told by the words only that runner ends with, never by the command: `npm test` can be any of them. Every
// reader answers null unless it finds those words, and a test whose file is not known is listed without a place rather than a wrong one.
import { fromRoot, stripAnsi, workFolder } from "../problems";
import { resolvePath } from "../shellint";

export type Runner = "node" | "vitest" | "jest" | "pytest" | "cargo" | "go" | "playwright" | "phpunit" | "rspec" | "bun" | "tap";

export interface FailedTest {
  /** The groups it is in and its own name, outermost first. */
  names: string[];
  /** One or two lines on what went wrong; "" when it did not say. */
  message: string;
  /** Absolute; null when it is not known. */
  file: string | null;
  /** As the output names it, for running it alone and for showing. */
  shown: string | null;
  line?: number;
  col?: number;
  /** Go names a file without its folder: where it may be, the likeliest first. */
  maybe?: string[];
  /** What this runner calls it when it is asked to run only this one: an id, a target, a package. */
  id?: string;
}

export interface TestRun {
  runner: Runner;
  /** Null when the runner did not count them (`go test` without -v). */
  passed: number | null;
  failed: number;
  skipped: number;
  tests: FailedTest[];
}

/** No more are listed; the count is still the runner's own. */
export const TESTS_MAX = 100;
const MESSAGE_MAX = 300;
const LINE_MAX = 4000;

// ------------------------------------------------------------------ shared

interface Place { shown: string; line: number; col?: number }
interface Ctx {
  lines: readonly string[];
  place(p: Place | null): Pick<FailedTest, "file" | "shown" | "line" | "col">;
}
type Reader = (c: Ctx) => Omit<TestRun, "runner"> & { runner?: Runner } | null;

const num = (s: string | undefined) => Number(s ?? 0) || 0;
const NOT_YOURS = /(?:^|\/)node_modules\/|^node:|^internal\/|\/site-packages\/|\/vendor\/|\/gems\/|\/usr\/|<anonymous>$/;
/** `at fn (file:///x/y.mjs:6:10)`, `at x/y.js:4:47`, `❯ x/y.test.js:3:47`. */
const FRAME = /^\s*(?:at |❯ )(?:.*[( ])?(?:file:\/\/)?((?:[A-Za-z]:)?[^\s():]+):(\d+):(\d+)\)?$/;
const frame = (l: string): Place | null => { const m = FRAME.exec(l); return m?.[1] && !NOT_YOURS.test(m[1]) ? { shown: m[1], line: num(m[2]), col: num(m[3]) } : null; };
const firstOf = <T>(lines: readonly string[], f: (l: string) => T | null): T | null => { for (const l of lines) { const x = f(l); if (x !== null) return x; } return null; };

const clip = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > MESSAGE_MAX ? `${t.slice(0, MESSAGE_MAX - 1)}…` : t; };
/** "AssertionError [ERR_ASSERTION]: x" says nothing more than "x"; "TypeError: x" does. */
const plain = (s: string) => s.trim().replace(/^(?:Error|Assertion(?:Failed)?Error(?: \[\w+\])?|AssertionError): (?=\S)/, "");

/** The first words of an error, with the two values when the lines after it name them. */
function says(lines: readonly string[]): string {
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return "";
  const first = plain(lines[at] ?? "");
  const value = (word: RegExp) => firstOf(lines.slice(at), (l) => word.exec(l.trim())?.[1] ?? null);
  const want = value(/^Expected(?: \w+)?:\s+(\S.*)$/), got = value(/^Received(?: \w+)?:\s+(\S.*)$/);
  if (want !== null && got !== null) return clip(`Expected ${want}, received ${got}`);
  // Node's assert: "Expected values to be strictly equal:", an empty line, "3 !== 4".
  if (first.endsWith(":")) { const next = lines.slice(at + 1).find((l) => l.trim()); if (next && !/^\s*at /.test(next)) return clip(`${first} ${next.trim()}`); }
  return clip(first);
}

/** Lines cut into blocks: each starts at a line `head` knows and ends before the next one or at `end`. */
function blocks<T>(lines: readonly string[], head: (l: string) => T | null, end?: (l: string) => boolean): { head: T; body: string[] }[] {
  const out: { head: T; body: string[] }[] = [];
  let open = false;
  for (const l of lines) {
    const h = head(l);
    if (h !== null) { out.push({ head: h, body: [] }); open = true; } else if (open && end?.(l)) open = false; else if (open) out[out.length - 1]?.body.push(l);
  }
  return out;
}
const count = (line: string, word: string) => num(new RegExp(`(\\d+) ${word}`).exec(line)?.[1]);

// ------------------------------------------------------------------ node --test

/** "ℹ pass 2" or, in TAP, "# pass 2"; more than one run in the output adds up. */
function nodeCounts(lines: readonly string[]): { passed: number; failed: number; skipped: number } | null {
  let seen = false;
  const n = { pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  for (const l of lines) {
    const m = /^(?:ℹ|#) (tests|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(l);
    if (m?.[1] === "tests") seen = true;
    else if (m?.[1]) n[m[1] as keyof typeof n] += num(m[2]);
  }
  return seen ? { passed: n.pass, failed: n.fail + n.cancelled, skipped: n.skipped + n.todo } : null;
}

const node: Reader = (c) => {
  const counts = nodeCounts(c.lines);
  if (!counts || !c.lines.some((l) => /^ℹ tests \d+$/.test(l))) return null;
  const from = c.lines.findIndex((l) => /^✖ failing tests:$/.test(l));
  const tests: FailedTest[] = [];
  let at: Place | null = null;
  const own = (l: string) => { const m = /^test at (?:file:\/\/)?(.+):(\d+):(\d+)$/.exec(l); if (m) at = { shown: m[1] ?? "", line: num(m[2]), col: num(m[3]) }; return m !== null; };
  const list = from < 0 ? [] : blocks(c.lines.slice(from + 1), (l) => { if (own(l)) return null; const m = /^✖ (.+?)(?: \([\d.]+ms\))?(?: # .*)?$/.exec(l); if (!m) return null; const h = { name: m[1] ?? "", at }; at = null; return h; }, (l) => /^test at /.test(l));
  for (const { head, body } of list) {
    if (/^\s*'?\d+ subtests? failed'?$/.test(body.find((l) => l.trim()) ?? "")) continue;
    const inFile = firstOf(body, frame), here = inFile ?? head.at;
    tests.push({ names: [head.name], message: says(body), ...c.place(here), ...(head.at ? { id: head.at.shown } : {}) });
  }
  return { ...counts, tests };
};

// ------------------------------------------------------------------ TAP

const tap: Reader = (c) => {
  if (!c.lines.some((l) => /^TAP version \d+$/.test(l))) return null;
  type Bad = FailedTest & { depth: number };
  const bad: Bad[] = [];
  let skipped = 0, nodes = false;
  /** How deep each test that passed was: one that holds others is counted as those, not once more. */
  let good: number[] = [];
  for (let i = 0; i < c.lines.length; i++) {
    const m = /^(\s*)(not )?ok(?: \d+)?(?: - )?(.*)$/.exec(c.lines[i] ?? "");
    if (!m) continue;
    const depth = (m[1] ?? "").length, skip = /# (?:SKIP|TODO)\b/i.test(m[3] ?? ""), name = (m[3] ?? "").replace(/\s*(?:\{|# (?:time=|SKIP|TODO)).*$/i, "");
    const yaml: string[] = [];
    if (/^\s*---$/.test(c.lines[i + 1] ?? "")) for (i += 2; i < c.lines.length && !/^\s*\.\.\.$/.test(c.lines[i] ?? ""); i++) yaml.push(c.lines[i] ?? "");
    const inside = bad.filter((b) => b.depth > depth);
    if (inside.length) for (const b of inside) { b.names.unshift(name); b.depth = depth; }
    if (inside.length || good.some((d) => d > depth)) { good = good.map((d) => Math.min(d, depth)); continue; }
    if (yaml.some((l) => /type: 'suite'$/.test(l))) continue;
    if (skip) { skipped++; continue; }
    if (!m[2]) { good.push(depth); continue; }
    const get = (key: string) => firstOf(yaml, (l) => new RegExp(`^\\s*${key}:\\s*(.*)$`).exec(l)?.[1] ?? null)?.replace(/^(['"])(.*)\1$/, "$2");
    const told = get("error") ?? get("message") ?? "";
    const text = /^[|>]-?$/.test(told) ? yaml.slice(yaml.findIndex((l) => /^\s*(?:error|message):/.test(l)) + 1) : [told];
    const got = get("actual") ?? get("found"), want = get("expected") ?? get("wanted");
    const where = /^(?:file:\/\/)?(.+):(\d+):(\d+)$/.exec(get("location") ?? "");
    if (where) nodes = true;
    const stack = firstOf(yaml, (l) => frame(/^\s*(?:at |❯)/.test(l) ? l : ` at ${l.trim()}`));
    const line = num(get("lineNumber") ?? get("line")), file = get("fileName") ?? get("file");
    const message = says(text) || (got !== undefined && want !== undefined ? clip(`Expected ${want}, received ${got}`) : "");
    bad.push({ depth, names: [name], message, ...c.place(stack ?? (file && line ? { shown: file, line } : where ? { shown: where[1] ?? "", line: num(where[2]), col: num(where[3]) } : null)), ...(where?.[1] ? { id: where[1] } : {}) });
  }
  const counts = nodeCounts(c.lines);
  if (!counts && !good.length && !bad.length) return null;
  return { runner: nodes ? "node" : "tap", ...(counts ?? { passed: good.length, failed: bad.length, skipped }), tests: bad.map(({ depth: _, ...t }) => ({ ...t, ...(nodes ? { names: t.names.slice(-1) } : {}) })) };
};

// ------------------------------------------------------------------ vitest

const vitest: Reader = (c) => {
  const sum = [...c.lines].reverse().find((l) => /^\s*Tests\s+(?:no tests$|\d+ (?:failed|passed|skipped|todo|expected fail))/.test(l));
  if (!sum || !c.lines.some((l) => /^\s*Test Files\s+\d/.test(l))) return null;
  const heads: string[][] = [], tests: FailedTest[] = [];
  let suites = 0;
  for (const b of blocks(c.lines, (l) => /^ FAIL {2}(\S.*)$/.exec(l)?.[1] ?? null, (l) => /^⎯+/.test(l))) {
    const parts = b.head.replace(/^(?:\|[^|]+\||\[[^\]]+\]) /, "").split(" > "), file = (parts[0] ?? "").replace(/ \[ .* \]$/, "").trim();
    heads.push(parts);
    // Tests that failed with the same error are named one under the other, and the error is told once.
    if (!b.body.some((l) => l.trim())) continue;
    const at = firstOf(b.body, frame) ?? null, message = says(b.body);
    for (const p of heads.splice(0)) {
      const f = (p[0] ?? "").replace(/ \[ .* \]$/, "").trim(), whole = p.length < 2;
      if (whole) suites++;
      tests.push({ names: whole ? [f] : p.slice(1), message, ...c.place(at ?? { shown: f || file, line: 0 }), id: f });
    }
  }
  return { passed: count(sum, "passed"), failed: count(sum, "failed") + suites, skipped: count(sum, "skipped") + count(sum, "todo"), tests };
};

// ------------------------------------------------------------------ jest

const jest: Reader = (c) => {
  const sum = [...c.lines].reverse().find((l) => /^Tests:\s+.*\d+ total$/.test(l));
  if (!sum || !c.lines.some((l) => /^Test Suites:\s/.test(l))) return null;
  const tests: FailedTest[] = [], seen = new Set<string>();
  let file: string | null = null, suites = 0;
  const heads = blocks(c.lines, (l) => {
    const f = /^(?:FAIL|PASS)\s+(?:.*\s)?(\S+\.\w+)(?: \([\d.]+ m?s\))?$/.exec(l);
    if (f) { file = f[1] ?? null; return null; }
    const m = /^ {2}● (?!Console$)(.+)$/.exec(l);
    return m ? { name: m[1] ?? "", file } : null;
  }, (l) => /^(?:FAIL|PASS|Test Suites:|Summary of all failing tests)\b/.test(l));
  for (const { head, body } of heads) {
    const key = `${head.file}\n${head.name}`;
    if (seen.has(key)) continue; // told again at the end of a long run
    seen.add(key);
    const whole = head.name === "Test suite failed to run";
    if (whole) suites++;
    tests.push({ names: whole ? [head.file ?? head.name] : head.name.split(" › "), message: says(body), ...c.place(firstOf(body, frame) ?? (head.file ? { shown: head.file, line: 0 } : null)), ...(head.file ? { id: head.file } : {}) });
  }
  return { passed: count(sum, "passed"), failed: count(sum, "failed") + suites, skipped: count(sum, "skipped") + count(sum, "todo"), tests };
};

// ------------------------------------------------------------------ pytest

const pytest: Reader = (c) => {
  const sum = [...c.lines].reverse().find((l) => /^=*\s?(?:\d+ (?:failed|passed|skipped|errors?|xfailed|xpassed|warnings?|deselected|rerun)(?:, )?)+ in [\d.]+s(?: \([\d:]+\))?\s?=*$/.test(l));
  if (!sum) return null;
  const told = new Map<string, { at: Place | null; message: string }>();
  for (const { head, body } of blocks(c.lines, (l) => /^_{3,} (?:ERROR (?:at \w+ of |collecting ))?(.+?) _{3,}$/.exec(l)?.[1] ?? null, (l) => /^=+ .* =+$/.test(l))) {
    const e = body.flatMap((l) => /^E\s{3,}(.*)$/.exec(l)?.[1] ?? []);
    let at: Place | null = null;
    // The last place that is the person's own: the assertion itself, not the package that raised it.
    for (const l of body) { const m = /^((?:[^\s:]*\/)?[^\s:/]+\.py):(\d+): /.exec(l); if (m?.[1] && !NOT_YOURS.test(m[1])) at = { shown: m[1], line: num(m[2]) }; }
    if (!told.has(head)) told.set(head, { at, message: clip(plain(e[0] ?? "")) });
  }
  const tests: FailedTest[] = [];
  for (const l of c.lines) {
    const m = /^(?:FAILED|ERROR) ([^\s].*?\.py(?:::.+?)?)(?: - (.*))?$/.exec(l);
    if (!m?.[1]) continue;
    const [file = "", ...names] = m[1].split("::"), known = told.get(names.length ? names.join(".") : file);
    tests.push({ names: names.length ? names : [file], message: known?.message || clip(plain(m[2] ?? "")), ...c.place(known?.at ?? { shown: file, line: 0 }), id: m[1] });
  }
  return { passed: count(sum, "passed") + count(sum, "xpassed"), failed: count(sum, "failed") + count(sum, "error"), skipped: count(sum, "skipped") + count(sum, "xfailed"), tests };
};

// ------------------------------------------------------------------ cargo test

const cargo: Reader = (c) => {
  const sums = c.lines.filter((l) => /^test result: \w+\. \d+ passed; \d+ failed;/.test(l));
  if (!sums.length) return null;
  const tests: FailedTest[] = [];
  let target = "";
  for (const { head, body } of blocks(c.lines, (l) => {
    const r = /^\s*(?:Running (?:unittests )?(\S+)|(Doc-tests) )/.exec(l), f = r?.[1] ?? "";
    if (r) { target = r[2] ? "--doc" : /^tests\//.test(f) ? `--test ${f.replace(/^tests\//, "").replace(/(?:\/main)?\.rs$/, "")}` : f === "src/lib.rs" ? "--lib" : f === "src/main.rs" ? "--bins" : ""; return null; }
    const m = /^-{4} (.+) stdout -{4}$/.exec(l);
    return m ? { name: m[1] ?? "", target } : null;
  }, (l) => /^failures:$/.test(l))) {
    const i = body.findIndex((l) => /panicked at /.test(l)), l = body[i] ?? "";
    const now = /panicked at (.+?):(\d+):(\d+):$/.exec(l), old = /panicked at '(.*)', (.+?):(\d+):(\d+)$/.exec(l);
    const said: string[] = [];
    if (now) for (const x of body.slice(i + 1)) { if (!x.trim() || /^(?:note: |stack backtrace:)/.test(x)) break; said.push(x.trim()); }
    const at = now ? { shown: now[1] ?? "", line: num(now[2]), col: num(now[3]) } : old ? { shown: old[2] ?? "", line: num(old[3]), col: num(old[4]) } : null;
    const first = said[0] ?? "", left = said.find((x) => x.startsWith("left: ")), right = said.find((x) => x.startsWith("right: "));
    const message = old ? clip(old[1] ?? "") : left && right ? clip(`${/^assertion `[^`]*` failed: (.+)$/.exec(first)?.[1] ?? "Not the same"}: ${left}, ${right}`) : clip(said.join(" ") || (body.find((x) => x.trim()) ?? ""));
    tests.push({ names: head.name.split("::"), message, ...c.place(at && !NOT_YOURS.test(at.shown) ? at : null), id: `${head.target}\n${head.name}` });
  }
  const add = (w: string) => sums.reduce((n, l) => n + count(l, w), 0);
  return { passed: add("passed"), failed: add("failed"), skipped: add("ignored"), tests };
};

// ------------------------------------------------------------------ go test

const go: Reader = (c) => {
  const ends = c.lines.filter((l) => /^(?:ok|FAIL)\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(l));
  if (!ends.length) return null;
  const logs = new Map<string, string[]>(), verbose = c.lines.some((l) => /^=== RUN /.test(l));
  type Bad = { name: string; body: string[]; pkg: string };
  const bad: Bad[] = [], fresh: Bad[] = [];
  let now: string[] | null = null, passed = 0, skipped = 0;
  for (const l of c.lines) {
    const run = /^=== (?:RUN|CONT|NAME)\s+(\S+)/.exec(l), res = /^(\s*)--- (FAIL|PASS|SKIP): (\S+)/.exec(l), end = /^(?:ok|FAIL)\s+(\S+)\s+(?:[\d.]+s|\(cached\))/.exec(l);
    if (run) { now = logs.get(run[1] ?? "") ?? []; logs.set(run[1] ?? "", now); }
    else if (res) {
      now = null;
      if (res[2] === "PASS") passed++; else if (res[2] === "SKIP") skipped++;
      else { const b: Bad = { name: res[3] ?? "", body: [...(logs.get(res[3] ?? "") ?? [])], pkg: "" }; now = b.body; bad.push(b); fresh.push(b); }
    } else if (end) { for (const b of fresh.splice(0)) b.pkg = end[1] ?? ""; logs.clear(); now = null; }
    else if (!/^(?:FAIL|PASS)$/.test(l)) now?.push(l);
  }
  const alone = bad.filter((b) => !bad.some((x) => x !== b && x.pkg === b.pkg && x.name.startsWith(`${b.name}/`)));
  const tests = alone.map(({ name, body, pkg }): FailedTest => {
    const panic = body.findIndex((l) => /^panic: /.test(l));
    const names = name.split("/"), base = { names, id: pkg };
    if (panic >= 0) {
      const at = firstOf(body, (l) => { const m = /^\s+(\/\S+\.go):(\d+)(?: \+0x\w+)?$/.exec(l); return m?.[1] && !/\/src\/(?:testing|runtime|reflect)\//.test(m[1]) ? { shown: m[1], line: num(m[2]) } : null; });
      return { ...base, message: clip((body[panic] ?? "").replace(/^panic: /, "").replace(/ \[recovered.*$/, "")), ...c.place(at) };
    }
    const i = body.findIndex((l) => /^\s+[^\s:]+\.go:\d+: /.test(l)), m = /^\s+([^\s:]+\.go):(\d+): (.*)$/.exec(body[i] ?? "");
    if (!m) return { ...base, message: clip(body.find((l) => l.trim()) ?? ""), ...c.place(null) };
    const file = m[1] ?? "", parts = pkg.split("/");
    const maybe = parts.map((_, k) => c.place({ shown: [...parts.slice(k + 1), file].join("/"), line: 1 }).file).filter((f): f is string => f !== null);
    return { ...base, message: clip([m[3], ...(m[3] ? [] : body.slice(i + 1, i + 3))].join(" ")), file: null, shown: file, line: num(m[2]), maybe };
  });
  return { passed: verbose ? passed : null, failed: alone.length, skipped, tests };
};

// ------------------------------------------------------------------ playwright

const playwright: Reader = (c) => {
  if (!c.lines.some((l) => /^Running \d+ tests? using \d+ workers?/.test(l))) return null;
  const last = (w: string) => num(firstOf([...c.lines].reverse(), (l) => new RegExp(`^ {2}(\\d+) ${w}(?: \\([\\d.]+m?s?\\)|$)`).exec(l)?.[1] ?? null) ?? "0");
  const passed = last("passed"), failed = last("failed"), skipped = last("skipped") + last("did not run");
  if (!passed && !failed && !skipped) return null;
  const tests: FailedTest[] = [], seen = new Set<string>();
  for (const { head, body } of blocks(c.lines, (l) => /^ {2}\d+\) (.+?)(?: [─=]+)?$/.exec(l)?.[1] ?? null, (l) => /^ {2}\d+ (?:failed|passed|skipped|flaky)/.test(l))) {
    const m = /^(?:\[([^\]]+)\] › )?(.+?):(\d+):(\d+) › (.+)$/.exec(head);
    if (!m?.[2] || seen.has(head)) continue;
    seen.add(head);
    const at = firstOf(body, frame);
    tests.push({ names: (m[5] ?? "").split(" › "), message: says(body.filter((l) => !/^\s*(?:Retry #|─)/.test(l))), ...c.place(at ?? { shown: m[2], line: num(m[3]), col: num(m[4]) }), id: `${m[1] ?? ""}\n${m[2]}:${m[3]}` });
  }
  return { passed, failed, skipped, tests: tests.slice(0, Math.max(failed, 0) || undefined) };
};

// ------------------------------------------------------------------ phpunit

const phpunit: Reader = (c) => {
  const ok = firstOf(c.lines, (l) => /^OK \((\d+) tests?, \d+ assertions?\)$/.exec(l)?.[1] ?? null);
  if (ok !== null) return { passed: num(ok), failed: 0, skipped: 0, tests: [] };
  const sum = c.lines.find((l) => /^Tests: \d+, Assertions: \d+/.test(l));
  if (!sum) return null;
  const n = (w: string) => num(new RegExp(`\\b${w}: (\\d+)`).exec(sum)?.[1]);
  const failed = n("Errors") + n("Failures"), skipped = n("Skipped") + n("Incomplete");
  const tests: FailedTest[] = [];
  let bad = false;
  const list = blocks(c.lines, (l) => { const s = /^There (?:was|were) \d+ (.+):$/.exec(l); if (s) bad = /error|failure/.test(s[1] ?? ""); return bad ? /^\d+\) (.+::.+)$/.exec(l)?.[1] ?? null : null; }, (l) => l === "--" || /^(?:FAILURES|ERRORS)!$/.test(l));
  for (const { head, body } of list) {
    const at = firstOf([...body].reverse(), (l) => { const m = /^(\/\S.*\.php|[A-Za-z]:\\.*\.php):(\d+)$/.exec(l); return m?.[1] && !NOT_YOURS.test(m[1]) ? { shown: m[1], line: num(m[2]) } : null; });
    const said: string[] = [];
    for (const l of body) { if (!l.trim()) break; said.push(l); }
    tests.push({ names: head.split("::"), message: clip(plain(said.join(" "))), ...c.place(at), id: head });
  }
  return { passed: Math.max(0, n("Tests") - failed - skipped), failed, skipped, tests };
};

// ------------------------------------------------------------------ rspec

const rspec: Reader = (c) => {
  const sum = [...c.lines].reverse().find((l) => /^\d+ examples?, \d+ failures?/.test(l));
  if (!sum) return null;
  const again = new Map(c.lines.flatMap((l) => { const m = /^rspec (\S+(?::\d+|\[[\d:,]+\])) # (.+)$/.exec(l); return m?.[1] && m[2] ? [[m[2], m[1]] as const] : []; }));
  const from = c.lines.indexOf("Failures:"), tests: FailedTest[] = [];
  for (const { head, body } of from < 0 ? [] : blocks(c.lines.slice(from + 1), (l) => /^ {2}\d+\) (.+)$/.exec(l)?.[1] ?? null, (l) => /^(?:Finished in |Failed examples:)/.test(l))) {
    const at = firstOf(body, (l) => { const m = /^\s*# (\S+\.rb):(\d+)(?::in |$)/.exec(l); return m?.[1] && !NOT_YOURS.test(m[1]) ? { shown: m[1], line: num(m[2]) } : null; });
    const text = body.filter((l) => l.trim() && !/^\s*#/.test(l)).map((l) => l.trim()), want = text.find((l) => /^expected: /.test(l)), got = text.find((l) => /^got: /.test(l));
    const rest = text.filter((l) => !/^Failure\/Error:/.test(l));
    const id = again.get(head);
    tests.push({ names: [head], message: want && got ? clip(`${want}, ${got}`) : clip((/^\w+(?:::\w+)*:$/.test(rest[0] ?? "") ? rest.slice(0, 2) : rest.slice(0, 1)).join(" ") || (text[0] ?? "").replace(/^Failure\/Error: /, "")), ...c.place(at), ...(id ? { id } : {}) });
  }
  const failed = count(sum, "failures?") + count(sum, "errors?"), skipped = count(sum, "pending");
  return { passed: Math.max(0, count(sum, "examples?") - failed - skipped), failed, skipped, tests };
};

// ------------------------------------------------------------------ bun test

const bun: Reader = (c) => {
  if (!c.lines.some((l) => /^bun test v/.test(l)) || !c.lines.some((l) => /^Ran \d+ tests? across /.test(l))) return null;
  const last = (w: string) => num(firstOf([...c.lines].reverse(), (l) => new RegExp(`^ (\\d+) ${w}$`).exec(l)?.[1] ?? null) ?? "0");
  const tests: FailedTest[] = [];
  let body: string[] = [], file: string | null = null;
  for (const l of c.lines) {
    const f = /^(\S.*\.\w+):$/.exec(l), t = /^(✗|✓|»|✎|\((?:fail|pass|skip|todo)\)) (.+?)(?: \[[\d.]+m?s\])?$/.exec(l);
    if (f) { file = f[1] ?? null; body = []; } else if (t) {
      if (t[1] === "✗" || t[1] === "(fail)") {
        const i = body.findIndex((x) => /^error: /.test(x));
        tests.push({ names: (t[2] ?? "").split(" > "), message: i < 0 ? "" : says((body.slice(i)).map((x) => x.replace(/^error: /, ""))), ...c.place(firstOf(body, frame) ?? (file ? { shown: file, line: 0 } : null)), ...(file ? { id: file } : {}) });
      }
      body = [];
    } else body.push(l);
  }
  return { passed: last("pass"), failed: last("fail"), skipped: last("skip") + last("todo"), tests };
};

// ------------------------------------------------------------------ which one

const READERS: readonly [Runner, Reader][] = [["vitest", vitest], ["jest", jest], ["node", node], ["pytest", pytest], ["cargo", cargo], ["playwright", playwright], ["phpunit", phpunit], ["rspec", rspec], ["bun", bun], ["go", go], ["tap", tap]];

/** What a test run said, or null when this was not one that is known here. */
export function readTests(raw: readonly string[], ctx: { command: string | null; cwd: string }): TestRun | null {
  const lines = raw.map((l) => stripAnsi(l.slice(0, LINE_MAX)).trimEnd()), home = workFolder(ctx.command, ctx.cwd);
  for (const [runner, read] of READERS) {
    const got = read({
      lines,
      place: (p) => {
        if (!p?.shown) return { file: null, shown: null };
        const abs = /^(?:\/|[A-Za-z]:[\\/])/.test(p.shown);
        const base = home === null || abs ? home : runner === "cargo" ? fromRoot(p.shown, home) : home;
        return { file: abs ? p.shown : base === null ? null : resolvePath(p.shown, base), shown: p.shown, ...(p.line ? { line: p.line } : {}), ...(p.line && p.col ? { col: p.col } : {}) };
      },
    });
    if (got) return { runner, ...got, tests: got.tests.slice(0, TESTS_MAX) };
  }
  return null;
}

// ------------------------------------------------------------------ words

/** "48 passed, 2 failed"; null for a run that counted nothing at all. */
export function testWords(r: Pick<TestRun, "passed" | "failed" | "skipped">): string {
  const parts = [r.passed ? `${r.passed} passed` : "", r.failed ? `${r.failed} failed` : "", !r.passed && !r.failed && r.skipped ? `${r.skipped} skipped` : ""].filter(Boolean);
  return parts.join(", ") || (r.passed === null ? "All tests passed" : "No tests ran");
}
export const testName = (t: Pick<FailedTest, "names">): string => t.names.join(" › ");
