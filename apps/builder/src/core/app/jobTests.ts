// Tests that travel with a made app (docs/design/builder-tests.md). When Builder writes an app it also writes what the app is for,
// as three to six short tests of its main jobs: "Add a lead", "Move a lead to Won", "The total adds up". Each is a few steps a person
// could follow. They stand in the page as a block of data, so every version has the tests that belong to it and Undo brings both
// back. Mini runs them on every version (jobRun.ts), in hidden frames that start with nothing saved: the person's own records are
// never near them.
//
//   <script type="application/json" data-mini-tests>[{"job":"Add a lead","steps":["press \"New lead\"", …]}]</script>
//
// Pure: reading and writing the block, what is kept across a change, and the words for the model.
import type { SmokeProblem } from "./engine";

export const TESTS_ATTR = "data-mini-tests";
/** One step, as a person would say it. `row` narrows a press, a fill or a look to the line, card or row that shows those words. */
export type JobStep =
  | { kind: "press"; name: string; row?: string }
  | { kind: "fill"; name: string; value: string; row?: string }
  | { kind: "expect"; text: string; row?: string }
  | { kind: "absent"; text: string; row?: string }
  | { kind: "reopen" };
export interface JobTest {
  /** What the person can do, in their words: "Add a lead". */
  job: string;
  steps: JobStep[];
}
/** The most tests an app has, and steps in one. */
export const JOB_LIMITS = { tests: 8, steps: 16, job: 60 } as const;

/** What came of one test. `unclear`: it could not be finished, which says nothing about the app. */
export interface JobResult {
  job: string;
  state: "works" | "broken" | "unclear";
  /** Which step went wrong (from 0), and what the page read then. */
  at?: number;
  saw?: string;
  /** The part that still shows what should be gone. */
  where?: string;
  /** The test had added a first record of the person's own, and the examples had gone by then. */
  own?: true;
  /** The step's button or field was not there at all. */
  missing?: true;
}
/** What came of an app's tests, kept with the version: how many there were and how many came out right. */
export interface JobTally { of: number; ok: number }

const BLOCK = /[ \t]*<script\b(?=[^>]*\sdata-mini-tests(?=[\s=>]))[^>]*>([\s\S]*?)<\/script\s*>[ \t]*\r?\n?/i;
const QUOTED = `"((?:[^"\\\\]|\\\\.){1,120})"`, IN = `(?:\\s+in\\s+${QUOTED})?`;
const plain = (s: string | undefined) => (s ?? "").replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
const row = (s: string | undefined) => (s ? { row: plain(s) } : {});
const LINES: ReadonlyArray<[RegExp, (m: RegExpExecArray) => JobStep]> = [
  [new RegExp(`^(?:press|click|tap|tick)\\s+${QUOTED}${IN}$`, "i"), (m) => ({ kind: "press", name: plain(m[1]), ...row(m[2]) })],
  [new RegExp(`^(?:fill|choose|set)\\s+${QUOTED}\\s+(?:with|to|as)\\s+(?:""|${QUOTED})${IN}$`, "i"), (m) => ({ kind: "fill", name: plain(m[1]), value: plain(m[2]), ...row(m[3]) })],
  [new RegExp(`^expect\\s+no\\s+${QUOTED}${IN}$`, "i"), (m) => ({ kind: "absent", text: plain(m[1]), ...row(m[2]) })],
  [new RegExp(`^expect\\s+${QUOTED}${IN}$`, "i"), (m) => ({ kind: "expect", text: plain(m[1]), ...row(m[2]) })],
  [/^re-?open(?:\s+the\s+app)?$/i, () => ({ kind: "reopen" })],
];

/** One step from its words, or null. */
export function readStep(line: string): JobStep | null {
  const said = line.replace(/[“”]/g, '"').trim().replace(/[.;]$/, "");
  for (const [re, make] of LINES) {
    const m = re.exec(said);
    if (m) return make(m);
  }
  return null;
}
const quote = (s: string) => `"${s.replace(/["\\]/g, "\\$&")}"`;
/** A step as it stands in the block. */
export function stepLine(s: JobStep): string {
  if (s.kind === "reopen") return "reopen";
  const where = s.row ? ` in ${quote(s.row)}` : "";
  if (s.kind === "press") return `press ${quote(s.name)}${where}`;
  if (s.kind === "fill") return `fill ${quote(s.name)} with ${quote(s.value)}${where}`;
  return `expect ${s.kind === "absent" ? "no " : ""}${quote(s.text)}${where}`;
}
/** A step for the person. */
export function stepWords(s: JobStep): string {
  if (s.kind === "reopen") return "Close the app and open it again";
  const where = s.row ? ` in “${s.row}”` : "";
  if (s.kind === "press") return `Press “${s.name}”${where}`;
  if (s.kind === "fill") return s.value ? `Put “${s.value}” in “${s.name}”${where}` : `Empty “${s.name}”${where}`;
  return s.kind === "absent" ? `“${s.text}” is gone${where && ` from “${s.row}”`}` : `“${s.text}” shows${where}`;
}

/**
 * The app's tests. A test with a step in any other shape, too many steps or nothing it expects is left out: with a step missing
 * it would check the wrong thing. The same job twice counts once.
 */
export function readTests(html: string): JobTest[] {
  const block = BLOCK.exec(html)?.[1];
  if (!block?.trim()) return [];
  let raw: unknown;
  try { raw = JSON.parse(block); } catch { return []; }
  const out: JobTest[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    const job = typeof t?.job === "string" ? t.job.replace(/\s+/g, " ").trim().slice(0, JOB_LIMITS.job) : "";
    const lines: unknown[] = Array.isArray(t?.steps) ? t.steps : [];
    const steps = lines.map((l) => (typeof l === "string" ? readStep(l) : null));
    if (!job || !steps.length || steps.length > JOB_LIMITS.steps || out.some((o) => o.job.toLowerCase() === job.toLowerCase())) continue;
    if (!steps.every((s): s is JobStep => s !== null) || !steps.some((s) => s.kind === "expect" || s.kind === "absent")) continue;
    out.push({ job, steps });
    if (out.length === JOB_LIMITS.tests) break;
  }
  return out;
}
export const hasTests = (html: string): boolean => BLOCK.test(html);

/** The page with exactly these tests: in the place of the ones it has, or before the end of the body. None: no block. */
export function withTests(html: string, tests: readonly JobTest[]): string {
  if (tests.length === 0) return html.replace(BLOCK, "");
  const rows = tests.map((t) => `  ${JSON.stringify({ job: t.job, steps: t.steps.map(stepLine) }).replace(/</g, "\\u003c")}`);
  const block = `<script type="application/json" ${TESTS_ATTR}>[\n${rows.join(",\n")}\n]</script>\n`;
  if (BLOCK.test(html)) return html.replace(BLOCK, () => block);
  const end = html.search(/<\/body\s*>(?![\s\S]*<\/body)/i);
  return end < 0 ? html + block : html.slice(0, end) + block + html.slice(end);
}

const same = (a: JobTest, b: JobTest) => JSON.stringify(a.steps) === JSON.stringify(b.steps);
const named = (list: readonly JobTest[], t: JobTest) => list.find((x) => x.job.toLowerCase() === t.job.toLowerCase());
/** The tests of `was` that `now` no longer has, by job or, under another name, by its steps. */
export const testsGone = (was: readonly JobTest[], now: readonly JobTest[]): JobTest[] => was.filter((t) => !named(now, t) && !now.some((n) => same(n, t)));

/**
 * The tests after a repair, which mends the app and not its tests: they stay as they were, but for those named in `open` (new
 * with this change and failing), which the repair may have put right itself.
 */
export function testsHeld(before: readonly JobTest[], after: readonly JobTest[], open: ReadonlySet<string>): JobTest[] {
  return before.map((t) => (open.has(t.job) ? (named(after, t) ?? t) : t));
}

/** Words the person changed on the page by hand (a button's name, a heading), changed in the tests that go by them. */
export function testsRetold(html: string, before: string, after: string): string {
  const from = plain(before), to = plain(after), tests = readTests(html);
  if (!from || !to || from === to) return html;
  const swap = (s: string) => (s.toLowerCase() === from.toLowerCase() ? to : s);
  const next = tests.map((t) => ({ ...t, steps: t.steps.map((s): JobStep => (s.kind === "press" || s.kind === "fill" ? { ...s, name: swap(s.name) } : s.kind === "reopen" ? s : { ...s, text: swap(s.text) })) }));
  return next.every((t, i) => same(t, tests[i] as JobTest)) ? html : withTests(html, next);
}

export const TEST_CODE = "test:";
export const isTestCode = (code: string): boolean => code.startsWith(TEST_CODE);
export const testCode = (job: string): string => `${TEST_CODE}${job}`;
/** From storage, which may be old or damaged. */
export function readTally(raw: unknown): JobTally | undefined {
  const { of, ok } = (raw ?? {}) as Partial<JobTally>;
  return Number.isInteger(of) && Number.isInteger(ok) && Number(of) > 0 && Number(ok) >= 0 && Number(ok) <= Number(of) ? { of: Number(of), ok: Number(ok) } : undefined;
}
export const tallyOf = (results: readonly JobResult[]): JobTally => ({ of: results.length, ok: results.filter((r) => r.state === "works").length });

const OWN_THEN = " The examples had gone by then, as they should: a first record of the person's own ends them, and only what it is linked to stays. If the test still counts on them, correct the test.";

/** The tests that failed, as problems for the engine. Warnings: the app runs, so the rest of it stays usable while these are fixed. */
export function testProblems(tests: readonly JobTest[], results: readonly JobResult[]): SmokeProblem[] {
  return results.flatMap((r): SmokeProblem[] => {
    const test = named(tests, { job: r.job, steps: [] });
    if (r.state !== "broken" || !test) return [];
    const at = r.at ?? 0, step = test.steps[at], before = test.steps.slice(0, at).map(stepLine).join("; ");
    const what = !step ? "it did not finish" : `${stepLine(step)} ${r.missing ? "found no such control" : "did not hold"}`;
    return [{ code: testCode(r.job), severity: "warn", message: `The app's own test "${r.job}" fails: ${before ? `after ${before}, ` : ""}${what}.${r.where ? ` It still stands in ${r.where}.` : ""}${r.saw ? ` The page then read: "${r.saw}".` : ""}${r.own ? OWN_THEN : ""}` }];
  });
}
/** What a person is told of a failing test. */
export const testFailWords = (code: string): string => `“${code.slice(TEST_CODE.length)}” doesn't work`;

const SHAPE = `<script type="application/json" ${TESTS_ATTR}>[{"job":"Add a lead","steps":["press \\"New lead\\"","fill \\"Company\\" with \\"Quill Test Ltd\\"","press \\"Save\\"","expect \\"Quill Test Ltd\\"","reopen","expect \\"Quill Test Ltd\\""]}]</script>`;
const HOW = `Mini runs each by itself on the app as it opens the first time, examples showing. The steps are: press "a button, tab or tick box by its visible words or aria-label"; fill "a field's label or aria-label" with "text", an option's words, or a date as "today", "today+3" or "today-5"; expect "text on the page"; expect no "text"; reopen (what was saved is still there). Add in "words of a row or card" to act on or look at that one: press "Done" in "Quill Test Ltd". At most ${JOB_LIMITS.steps} steps, ending in an expect. Go by the exact words the page shows (the whole name of a control wins over a part of one; a passing message is no proof), opening the right tab and dialog first; name what you add so nothing else has that name; expect results worked out by hand ("$120.00"), and no date, time or random text. The first record a test adds ends the examples of every table, but for what it is linked to (a tick or a payment kept in a table is a record too): from then on count only what the test added. Where the app puts a thing in one of several places (a column, a list, a total), expect it in that place.`;
/** Added to a new app's request: the tests come in the same reply, so they are no step of their own. */
export const TESTS_ASK_NEW = `TESTS. In the same document, right before the app's main script, put 3 to 6 tests of the main jobs this app is for (for a game or a tool, what it does), each job named in 2 to 6 of the person's own words. If a thing can be added in more than one way, test each way up to where it lands (what "Add to Doing" adds is in Doing):
${SHAPE}
${HOW}`;
/** Added to a change's request. */
export const testsAskChange = (html: string): string =>
  hasTests(html)
    ? `TESTS. The file's ${TESTS_ATTR} block tests its main jobs, and Mini runs it after this change. Leave a test as it is unless the request itself changes what it does or a name it goes by; then change that test. A new job the request adds gets a test in the same way, and so does a job without one whose code you change, as it works now. At most ${JOB_LIMITS.tests} in all; with ${JOB_LIMITS.tests} there, put the new steps into the test nearest to it. Never alter a test to hide something that stopped working.`
    : `TESTS. This file has no tests yet. Once, with this change, put 3 to 6 tests of the app's main jobs right before its main script, each job named in 2 to 6 of the person's own words:
${SHAPE}
${HOW}`;
/** The change that writes tests for an app that has none, or one more from the person's words. */
export const TESTS_ASK = "Write tests for this app's main jobs. Change nothing else.";
export const testAskFor = (words: string): string => `Add one test to this app's tests: ${words.trim().replace(/[.\s]+$/, "")}. Change nothing else.`;
