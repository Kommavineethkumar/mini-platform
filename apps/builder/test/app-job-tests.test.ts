import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { runTurn, type SmokeProblem, type TurnRequest } from "../src/core/app/engine";
import { reviveApp } from "../src/core/app/history";
import { runJobs } from "../src/core/app/jobRun";
import { hasTests, type JobResult, type JobTest, readStep, readTests, stepLine, stepWords, TESTS_ASK_NEW, testAskFor, testProblems, testsAskChange, testsGone, testsHeld, testsRetold, withTests } from "../src/core/app/jobTests";
import { problemWords } from "../src/core/app/problemWords";
import type { PromptMessage } from "../src/core/app/prompt";
import { type SmokePass, tryProblem } from "../src/core/app/smoke";
import { armTries } from "../src/core/app/tries";
import type { TryStep } from "../src/core/app/planread";
import { sanitize } from "../src/core/app/sanitize";
import { draftOf } from "../src/core/blueprints";
import { problemFindings } from "../src/core/testRun";
import type { Draft } from "../src/core/types";
import { withTestsRun } from "../src/ui/useJobTests";
import { runApp } from "./smokeRun";

// The tests that travel with a made app: how they are read and kept, how they are run, and what the engine does with one that fails.

const T = (job: string, ...lines: string[]): JobTest => ({ job, steps: lines.map((l) => readStep(l) ?? expect.fail(`not a step: ${l}`)) });
const block = (rows: unknown) => `<script type="application/json" data-mini-tests>${JSON.stringify(rows)}</script>`;

describe("the block", () => {
  it("reads every kind of step and writes it back the same", () => {
    const lines = ['press "New lead"', 'press "Done" in "Quill Test Ltd"', 'fill "Company" with "Quill \\"Q\\" Ltd"', 'fill "Note" with ""', 'fill "Due" with "today+3"', 'expect "$120.00"', 'expect "Won" in "Quill"', 'expect no "Quill"', "reopen"];
    for (const l of lines) expect(stepLine(readStep(l) ?? expect.fail(l))).toBe(l);
    expect(readStep('Press “Save”.')).toEqual({ kind: "press", name: "Save" });
    expect(readStep('click "Save"')).toEqual({ kind: "press", name: "Save" });
    expect(readStep("wait 3 seconds")).toBeNull();
    expect(lines.map((l) => stepWords(readStep(l) as never))).toContain("“Quill” is gone");
  });

  it("leaves out a test it can't read whole, one that expects nothing and the second of a job", () => {
    const html = block([{ job: "Add", steps: ['press "Add"', 'expect "1"'] }, { job: "add", steps: ['expect "2"'] }, { job: "Odd", steps: ['press "Add"', "look around", 'expect "1"'] }, { job: "Blind", steps: ['press "Add"'] }, 7, null]);
    expect(readTests(html).map((t) => t.job)).toEqual(["Add"]);
    expect(readTests(block({ a: 1 }))).toEqual([]);
    expect(readTests("<script data-mini-tests>nope</script>")).toEqual([]);
    expect(hasTests("<script data-mini-tests>nope</script>")).toBe(true);
    expect(hasTests('<script type="application/json" data-mini-tables>[]</script>')).toBe(false);
  });

  it("is put before the end of the body, replaced where it stands, and taken away whole", () => {
    const page = "<html><body><p>Hi</p><script>const a = '</body>x';</script>\n</body></html>", tests = [T("Say </script>", 'expect "$& </script>"')];
    const once = withTests(page, tests);
    expect(readTests(once)).toEqual(tests);
    expect(once.match(/<\/script/g)).toHaveLength(2);
    const twice = withTests(once, [T("Add", 'expect "1"')]);
    expect(readTests(twice).map((t) => t.job)).toEqual(["Add"]);
    expect(withTests(twice, [])).toBe(page);
    expect(JSON.stringify(sanitize(once))).toContain("data-mini-tests");
  });

  it("keeps the tests across a change and a repair, and follows words changed by hand", () => {
    const a = T("Add", 'press "Add"', 'expect "1"'), b = T("Drop", 'press "Drop"', 'expect "0"'), a2 = T("Add", 'press "New"', 'expect "1"');
    expect(testsGone([a, b], [a2])).toEqual([b]);
    expect(testsGone([a], [{ ...a, job: "Add one" }])).toEqual([]);
    expect(testsHeld([a, b], [a2], new Set())).toEqual([a, b]);
    expect(testsHeld([a, b], [a2], new Set(["Add"]))).toEqual([a2, b]);
    expect(readTests(testsRetold(withTests("<body></body>", [a, b]), "Add", "New"))[0]).toEqual({ ...a2, job: "Add" });
  });

  it("is asked for in the same reply, and a change is told to leave it", () => {
    expect(TESTS_ASK_NEW).toContain("data-mini-tests");
    expect(testsAskChange(withTests("<body></body>", [T("Add", 'expect "1"')]))).toContain("Leave a test as it is");
    expect(testsAskChange("<body></body>")).toContain("has no tests yet");
    expect(testAskFor(" Overdue ones are red. ")).toBe("Add one test to this app's tests: Overdue ones are red. Change nothing else.");
  });
});

// An app as Builder writes one: a list that is kept, a dialog, rows with their own buttons.
const LIST = `<!doctype html><html><head><title>Leads</title></head><body>
<h1>Leads</h1><button id="new">New lead</button><p id="sum" role="status"></p><ul id="list"></ul>
<dialog id="d"><form id="f"><label>Company <input id="co"></label><label>Value <input id="val" type="number"></label><label>Stage <select id="st"><option value="o">Open</option><option value="w">Won</option></select></label><button>Save</button></form></dialog>
<script>
const $ = (s) => document.querySelector(s), KEY = "leads";
let rows = JSON.parse(localStorage.getItem(KEY) || "[]");
const save = () => { KEEP; draw(); };
const draw = () => {
  $("#list").innerHTML = rows.map((r, i) => '<li><b>' + r.co + '</b> <span>' + r.st + '</span> <button data-i="' + i + '">Remove</button></li>').join("");
  $("#sum").textContent = "Total $" + rows.reduce((n, r) => n + r.val, 0);
};
$("#new").addEventListener("click", () => { $("#d").setAttribute("open", ""); });
$("#f").addEventListener("submit", (e) => { e.preventDefault(); rows.push({ co: $("#co").value, val: Number($("#val").value), st: $("#st").value === "w" ? "Won" : "Open" }); $("#d").removeAttribute("open"); save(); });
$("#list").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { rows.splice(Number(b.dataset.i), 1); save(); } });
draw();
</script></body></html>`;
const KEPT = LIST.replace("KEEP", "localStorage.setItem(KEY, JSON.stringify(rows))"), LOST = LIST.replace("KEEP", "0");
const ADD = ['press "New lead"', 'fill "Company" with "Quill Test Ltd"', 'fill "Value" with "120"', 'fill "Stage" with "Won"', 'press "Save"'];
const run = (html: string, ...tests: JobTest[]) => runJobs((seed, _s, mode) => runApp(html, seed, undefined, mode), tests, { signal: new AbortController().signal });

describe("the run", () => {
  it("does each test as a person would and says which hold", async () => {
    const out = await run(KEPT,
      T("Add a lead", ...ADD, 'expect "Quill Test Ltd"', 'expect "Won" in "Quill Test Ltd"', 'expect "$120"'),
      T("Keep a lead", ...ADD, "reopen", 'expect "Quill Test Ltd"'),
      T("Remove a lead", ...ADD, 'press "Remove" in "Quill Test Ltd"', 'expect no "Quill Test Ltd"', 'expect "$0"'));
    expect(out).toEqual([{ job: "Add a lead", state: "works" }, { job: "Keep a lead", state: "works" }, { job: "Remove a lead", state: "works" }]);
  });

  it("finds Mini's own buttons in an app in another language, when a test calls them by their English words", async () => {
    const german = KEPT.replace("<html>", '<html lang="de">').replace(">Save</button>", ">Speichern</button>").replace(">Remove</button>", ">Entfernen</button>");
    expect(german.match(/Speichern|Entfernen/g)).toHaveLength(2);
    const out = await run(german,
      T("Add a lead", ...ADD, 'expect "Quill Test Ltd"'),
      T("Remove a lead", ...ADD, 'press "Remove" in "Quill Test Ltd"', 'expect no "Quill Test Ltd"'),
      T("Archive", 'press "Archive"', 'expect "None"'));
    expect(out.map((r) => r.state)).toEqual(["works", "works", "broken"]);
  });

  it("names the step that did not hold, also after the app was opened again", async () => {
    const tests = [T("Keep a lead", ...ADD, "reopen", 'expect "Quill Test Ltd"'), T("Archive", 'press "Archive"', 'expect "None"')];
    const [keep, archive] = await run(LOST, ...tests);
    expect(keep).toMatchObject({ state: "broken", at: 6 });
    expect(keep?.missing).toBeUndefined();
    expect(archive).toMatchObject({ state: "broken", at: 0, missing: true });
    const [p, q] = testProblems(tests, [keep, archive] as JobResult[]);
    expect(p).toMatchObject({ code: "test:Keep a lead", severity: "warn" });
    expect(p?.message).toContain('reopen, expect "Quill Test Ltd" did not hold');
    expect(q?.message).toContain('press "Archive" found no such control');
    expect(problemWords(p as SmokeProblem)).toBe("“Keep a lead” doesn't work.");
    expect(problemFindings([p as SmokeProblem])).toMatchObject([{ key: "test:Keep a lead", kind: "job", title: "“Keep a lead” doesn't work" }]);
  });

  it("says that the examples had made room, and where words still stand that should be gone", async () => {
    // A tick kept in a table of its own is the person's first record: only the habit it is for stays.
    const HABITS = `<!doctype html><html><head></head><body><label>Kind <select><option>All kinds</option><option>Health</option></select></label><p id="n"></p><ul id="l"></ul><h2 id="open">Drink water</h2>
<script type="application/json" data-mini-tables>{"habits":{"one":"habit","title":"name","fields":{"name":"text!"}},"checks":{"one":"check","title":"day","partOf":"habit","fields":{"habit":"link!: habits","day":"text"}}}</script>
<script>const habits = mini.table("habits"), checks = mini.table("checks");
habits.examples([{ id: "a", name: "Read" }, { id: "b", name: "Stretch" }, { id: "c", name: "Drink water" }]);
checks.examples([{ id: "x", habit: "c", day: "1" }]);
function draw() { const all = habits.all(); document.getElementById("n").textContent = checks.all().length + " of " + all.length + " done";
  document.getElementById("l").replaceChildren(...all.map((h) => { const li = document.createElement("li"), b = document.createElement("button"); b.textContent = "Tick " + h.name; b.addEventListener("click", () => checks.add({ habit: h.id, day: "2" })); li.append(b); return li; })); }
habits.onChange(draw); checks.onChange(draw); draw();</script></body></html>`;
    const tests = [T("Tick a habit", 'expect "1 of 3 done"', 'press "Tick Read"', 'expect "2 of 3 done"'), T("Tick one of my own", 'press "Tick Read"', 'expect "1 of 1 done"', 'expect no "Drink water"'), T("Look first", 'expect "3 of 3 done"')];
    const out = await run(HABITS, ...tests);
    expect(out[0]).toMatchObject({ state: "broken", at: 2, own: true });
    expect(out[0]?.saw).toContain("1 of 1 done");
    expect(out[0]?.saw).not.toContain("Health");
    expect(out[1]).toMatchObject({ state: "broken", at: 2, where: '<h2 id="open">' });
    expect(out[2]).toMatchObject({ state: "broken", at: 0 });
    expect(out[2]?.own).toBeUndefined();
    const [a, b, c] = testProblems(tests, out).map((p) => p.message);
    expect(a).toContain("correct the test");
    expect(b).toContain('It still stands in <h2 id="open">.');
    expect(c).not.toContain("examples had gone");
    // The same in the brief's worked example, which the reviewer is not to bend the app to.
    const steps: TryStep[] = [{ kind: "press", name: "Tick Read" }, { kind: "expect", text: "2 of 3 done" }], disarm = armTries(HABITS, steps);
    const { tried } = await runApp(HABITS, {});
    disarm();
    expect(tried?.failed).toMatchObject({ after: true, own: true });
    expect(tried && tryProblem(tried)?.message).toContain("A plan that still counts them is wrong, and the app is right.");
  });

  it("starts each test afresh and never blames the app for a frame that did not finish", async () => {
    const seeds: string[] = [];
    const pass = (tried: SmokePass["tried"], saved = {}): SmokePass => ({ ...(tried ? { tried } : {}), saved, errors: [], warnings: [], pressed: [], skipped: [], filled: 0 }) as unknown as SmokePass;
    const out = await runJobs(async (seed, signal, mode) => {
      seeds.push(JSON.stringify(seed));
      if (mode.steps[0]?.kind === "expect" && mode.steps[0].text === "slow") await new Promise((_r, no) => signal.addEventListener("abort", () => no(signal.reason)));
      return pass({ done: mode.steps.length, total: mode.steps.length }, { k: "1" });
    }, [T("A", 'press "x"', "reopen", 'expect "y"'), T("B", 'expect "slow"')], { signal: new AbortController().signal, deadlineMs: 30, atOnce: 1 });
    expect(seeds).toEqual(["{}", '{"k":"1"}', "{}"]);
    expect(out.map((r) => r.state)).toEqual(["works", "unclear"]);
  });
});

// The engine, with what the tests come to scripted by the page's mark.
const HEADER = '@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END';
const COUNT = T("Count one", 'press "Add"', 'expect "1"'), CLEAR = T("Clear", 'press "Clear"', 'expect "0"'), DOUBLE = T("Double", 'press "Double"', 'expect "2"');
const page = (mark: string, tests: readonly JobTest[]) => withTests(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Tally</title>
</head>
<body>
<main>
<h1>Tally</h1>
<button id="add">Add</button>
<p id="count">${mark}</p>
</main>
<script>
const out = document.getElementById("count");
document.getElementById("add").addEventListener("click", () => {
  out.textContent = String(Number(out.textContent) + 1);
});
</script>
</body>
</html>`, tests);
const made = (mark: string, tests: readonly JobTest[]) => `@@SAY Made a tally.\n${HEADER}\n${page(mark, tests)}`;
const edit = (from: string, to: string) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;
const mark = (from: string, to: string) => edit(`<p id="count">${from}</p>`, `<p id="count">${to}</p>`);
const row = (t: JobTest) => JSON.stringify({ job: t.job, steps: t.steps.map(stepLine) });

async function turn(draft: Draft, ask: string, replies: readonly string[], broken: Record<string, string[]>) {
  const calls: PromptMessage[][] = [];
  const model = async function* (messages: PromptMessage[]): AsyncIterable<ModelChunk> {
    const reply = replies[calls.length];
    calls.push(messages);
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  const ran: string[] = [];
  const smoke: TurnRequest["smoke"] = async (html) => {
    const at = /<p id="count">(.*?)<\/p>/.exec(html)?.[1] ?? "?", tests = readTests(html);
    ran.push(`${at}: ${tests.map((t) => t.job).join(", ")}`);
    const results = tests.map((t): JobResult => (broken[at]?.includes(t.job) ? { job: t.job, state: "broken", at: t.steps.length - 1, saw: "Tally" } : { job: t.job, state: "works" }));
    return { problems: testProblems(tests, results), tests: results };
  };
  const result = await runTurn({ draft, ask, model, signal: new AbortController().signal, emit: () => {}, smoke });
  const app = result.draft.app;
  return { result, app, last: app?.turns[app.head], calls, ran, jobs: readTests(app?.html ?? "").map((t) => t.job) };
}
const said = (messages: PromptMessage[] | undefined) => (messages ?? []).map((m) => m.content).join("\n");
const first = (tests: readonly JobTest[]) => turn(draftOf("focus"), "A tally", [made("0", tests)], {});

describe("the engine", () => {
  it("asks for the tests with the app and adds no step when they hold", async () => {
    const t = await first([COUNT, CLEAR]);
    expect(t.calls).toHaveLength(1);
    expect(said(t.calls[0])).toContain("TESTS. In the same document");
    expect(t.last).toMatchObject({ status: "done", tests: { of: 2, ok: 2 } });
    expect(t.last?.left).toBeUndefined();
    expect(reviveApp(JSON.parse(JSON.stringify(t.app)))?.turns[0]?.tests).toEqual({ of: 2, ok: 2 });
  });

  it("mends what a change broke, and a repair can't rewrite an old test to pass", async () => {
    const base = await first([COUNT, CLEAR]);
    const cheat = `${mark("1", "2")}\n${edit(row(COUNT), row(T("Count one", 'expect "Tally"')))}`;
    const t = await turn(base.result.draft, "Start at 1", [mark("0", "1"), cheat], { 1: ["Count one"] });
    expect(t.calls).toHaveLength(2);
    expect(said(t.calls[0])).toContain("Leave a test as it is");
    expect(said(t.calls[1])).toContain('The app\'s own test "Count one" fails');
    expect(readTests(t.app?.html ?? "")).toEqual([COUNT, CLEAR]);
    expect(t.last).toMatchObject({ status: "done", tests: { of: 2, ok: 2 } });
  });

  it("lets a repair correct a new test that was wrong itself", async () => {
    const base = await first([COUNT]), wrong = T("Double", 'press "Double"', 'expect "3"');
    const t = await turn(base.result.draft, "Add doubling", [`${mark("0", "1")}\n${edit(row(COUNT), `${row(COUNT)},\n  ${row(wrong)}`)}`, `${mark("1", "2")}\n${edit(row(wrong), row(DOUBLE))}`], { 1: ["Double"] });
    expect(readTests(t.app?.html ?? "")).toEqual([COUNT, DOUBLE]);
    expect(t.last?.tests).toEqual({ of: 2, ok: 2 });
  });

  it("puts back a test that a change dropped, unless what it tested is gone on purpose", async () => {
    const base = await first([COUNT, CLEAR]);
    const drop = edit(`  ${row(COUNT)},\n  ${row(CLEAR)}`, `  ${row(COUNT)}`);
    const kept = await turn(base.result.draft, "Start at 1", [`${mark("0", "1")}\n${drop}`], {});
    expect(kept.jobs).toEqual(["Count one", "Clear"]);
    const gone = await turn(base.result.draft, "Take Clear away", [`${mark("0", "1")}\n${drop}`], { 1: ["Clear"] });
    expect(gone.calls).toHaveLength(1);
    expect(gone.jobs).toEqual(["Count one"]);
    expect(gone.last).toMatchObject({ tests: { of: 1, ok: 1 } });
    expect(gone.last?.left).toBeUndefined();
  });

  it("says what still does not work after its tries", async () => {
    const base = await first([COUNT]);
    const t = await turn(base.result.draft, "Start at 1", [mark("0", "1"), mark("1", "2"), mark("1", "3")], { 1: ["Count one"], 2: ["Count one"], 3: ["Count one"] });
    expect(t.last).toMatchObject({ status: "done", tests: { of: 1, ok: 0 }, left: [{ code: "test:Count one" }] });
  });

  it("writes what the tests came to on a version made by hand, and only on that one", () => {
    const html = page("0", [COUNT]), app = { html, header: {}, turns: [{ id: "a", left: [{ code: "everyday.edit", message: "Old." }] }], head: 0 } as never;
    const bad = withTestsRun(app, html, [{ job: "Count one", state: "broken", at: 1 }]);
    expect(bad.turns[0]).toMatchObject({ tests: { of: 1, ok: 0 }, left: [{ code: "everyday.edit" }, { code: "test:Count one" }] });
    expect(withTestsRun(bad, html, [{ job: "Count one", state: "works" }]).turns[0]?.left).toHaveLength(1);
    expect(withTestsRun(app, `${html} `, [{ job: "Count one", state: "works" }])).toBe(app);
  });
});
