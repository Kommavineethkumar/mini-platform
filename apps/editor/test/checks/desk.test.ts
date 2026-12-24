// When a checker runs: never before a yes, one run at a time for each tool, the newest wins, a slow one rests, and nothing while
// nobody looks.
import { Text } from "@codemirror/state";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Call = { input: Record<string, unknown>; answer(v: unknown): void; refuse(e: unknown): void };
const mocks = vi.hoisted(() => ({ kv: new Map<string, unknown>(), runs: [] as Call[], finds: 0, here: true, files: {} as Record<string, string> }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "ws" },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); } },
  fs: { list: async (p: string) => (p.replace(/^\$\{workspace\}\/?/, "") ? [] : Object.keys(mocks.files).map((name) => ({ name, kind: "file" }))), read: async (p: string) => mocks.files[p.replace(/^\$\{workspace\}\//, "")] ?? "" },
  cap: (_cap: string, op: string, input: Record<string, unknown>) => {
    if (op === "find") { mocks.finds++; return Promise.resolve({ folder: "/w", found: (input.commands as string[]).map((command) => ({ command, project: mocks.here ? `node_modules/.bin/${command}` : null, projectOutside: false, computer: null })) }); }
    return new Promise((answer, refuse) => { mocks.runs.push({ input, answer, refuse }); });
  },
} }));
import { type Doc, makeCheckDesk } from "../../src/checks/desk";

const KEY = "editor.format.v1:ws", yes = (tool: string, more = {}) => ({ folder: "/w", tool, whose: "project", program: `node_modules/.bin/${tool}`, at: 1, check: true, ...more });
let text = Text.of(["let a = 1;"]), disk = { doc: text, mtime: 0 }, active = true, low = false, taken = false;
const doc = (t: Text) => t as unknown as Doc;
const make = () => makeCheckDesk({ workspace: () => "ws", taken: () => taken, active: () => active, low: () => low, front: () => "a.ts", text: (p) => (p === "a.ts" ? { doc: doc(text), crlf: false } : null), disk: () => ({ doc: doc(disk.doc), mtime: disk.mtime }), open: () => ["a.ts"], changed: () => {}, now: () => Date.now() });
let desk: ReturnType<typeof make>;
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const last = () => mocks.runs.at(-1);
const lint = (...rules: string[]) => ({ code: rules.length ? 1 : 0, stdout: JSON.stringify([{ messages: rules.map((ruleId) => ({ ruleId, severity: 2, message: `about ${ruleId}`, line: 1, column: 5, endLine: 1, endColumn: 6 })) }]), stderr: "", timedOut: false });
const type = (t: string) => { text = Text.of(t.split("\n")); desk.edited("a.ts"); };
const said = () => desk.problems("a.ts", doc(text)).map((p) => p.source);

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  Object.assign(mocks, { runs: [], finds: 0, here: true, files: { "a.ts": "", "eslint.config.js": "" } });
  mocks.kv.clear(); mocks.kv.set(KEY, [yes("eslint"), yes("tsc")]);
  text = Text.of(["let a = 1;"]); disk = { doc: text, mtime: 0 }; active = true; low = false; taken = false;
  desk = make();
});
afterEach(() => { desk.close(); vi.useRealTimers(); });

it("nothing runs before the person said yes, and nothing where they said no", async () => {
  mocks.kv.clear();
  await desk.front("a.ts"); type("let b"); await tick(60_000);
  expect(desk.stands("a.ts").map((s) => s.is)).toEqual(["unasked"]);
  await desk.allow(desk.stands("a.ts"), false, 1); await desk.front("a.ts"); await tick(60_000);
  expect(desk.stands("a.ts").map((s) => s.is)).toEqual(["off"]);
  expect(mocks.runs).toHaveLength(0);
});
it("a yes given to another copy of the program is no yes", async () => {
  mocks.kv.set(KEY, [yes("eslint", { program: "../x/eslint" })]);
  await desk.front("a.ts");
  expect(desk.stands("a.ts")[0]?.is).toBe("unasked");
});
it("looks at the text as it is typed, after a pause, with the newest words", async () => {
  await desk.front("a.ts"); await tick(1_300);
  last()?.answer(lint("one")); await tick(0);
  expect(said()).toEqual(["ESLint: one"]);
  type("let ab = 1;"); await tick(500); type("let abc = 1;"); await tick(500);
  expect(mocks.runs).toHaveLength(1);
  await tick(400);
  expect(mocks.runs).toHaveLength(2);
  expect(last()?.input).toMatchObject({ command: "eslint", from: "project", stdin: "let abc = 1;", args: expect.arrayContaining(["--stdin-filename", "a.ts"]) });
});
it("one run at a time: what is typed meanwhile is looked at once, as it is then", async () => {
  await desk.front("a.ts"); await tick(1_300);
  type("let ab = 1;"); await tick(3_000); type("let abcd = 1;"); await tick(3_000);
  expect(mocks.runs).toHaveLength(1);
  last()?.answer(lint()); await tick(20_000);
  expect(mocks.runs.map((r) => r.input.stdin)).toEqual(["let a = 1;", "let abcd = 1;"]);
});
it("a file that was checked as it is, is not checked again on the way back to it", async () => {
  await desk.front("a.ts"); await tick(1_300); last()?.answer(lint()); await tick(0);
  await desk.front("a.ts"); await tick(60_000);
  expect(mocks.runs).toHaveLength(1);
});
it("waits while nobody looks, and catches up", async () => {
  active = false;
  await desk.front("a.ts"); await tick(60_000);
  expect(mocks.runs).toHaveLength(0);
  active = true; desk.wake(); await tick(0);
  expect(mocks.runs).toHaveLength(1);
});
it("a checker of saved files runs after a save, rests as long as it took, and not on a low battery", async () => {
  mocks.files = { "a.ts": "", "tsconfig.json": "{}" };
  const at = "a.ts(1,5): error TS2322: Wrong kind.\n";
  await desk.front("a.ts"); await tick(1_300); await tick(8_700); // it takes 8.8 seconds
  last()?.answer({ code: 2, stdout: at, stderr: "", timedOut: false }); await tick(0);
  expect(said()).toEqual(["TypeScript"]);
  type("let a = 2;"); await tick(30_000);
  expect(mocks.runs).toHaveLength(1);
  await desk.saved("a.ts"); await tick(400);
  expect(mocks.runs).toHaveLength(2);
  last()?.answer({ code: 0, stdout: "", stderr: "", timedOut: false }); await tick(0);
  low = true; await desk.saved("a.ts"); await tick(120_000);
  expect(mocks.runs).toHaveLength(2);
  desk.now("a.ts"); await tick(0);
  expect(mocks.runs).toHaveLength(3); // asked for, it runs all the same
});
it("the rest after a slow run", async () => {
  mocks.files = { "a.ts": "", "tsconfig.json": "{}" };
  await desk.front("a.ts"); await tick(1_200); await tick(10_000);
  last()?.answer({ code: 0, stdout: "", stderr: "", timedOut: false }); await tick(0);
  await desk.saved("a.ts"); await tick(5_000);
  expect(mocks.runs).toHaveLength(1);
  await tick(6_000);
  expect(mocks.runs).toHaveLength(2);
});
it("two that never end put it to sleep until it is asked for; the last answer does not stay as if it were true", async () => {
  await desk.front("a.ts"); await tick(1_300); last()?.answer(lint("one")); await tick(0);
  for (const t of ["b", "c"]) { type(t); await tick(6_000); if (t === "c") { expect(mocks.runs).toHaveLength(2); await desk.saved("a.ts"); await tick(400); } // so slow is asked at a save only
    await tick(20_000); last()?.answer({ code: null, stdout: "", stderr: "", timedOut: true }); await tick(30_000); }
  const checker = desk.stands("a.ts")[0]?.checker;
  expect(checker && desk.last(checker.tool)).toMatchObject({ asleep: true, held: "ESLint took longer than 20 seconds, so it was stopped." });
  expect(said()).toEqual([]);
  const n = mocks.runs.length;
  await desk.saved("a.ts"); await tick(120_000);
  expect(mocks.runs).toHaveLength(n);
  desk.now("a.ts"); await tick(0);
  expect(mocks.runs).toHaveLength(n + 1);
});
it("one that breaks says why, and the next good answer clears it", async () => {
  await desk.front("a.ts"); await tick(1_300);
  last()?.answer({ code: 2, stdout: "", stderr: "Error: Cannot find module 'x'\n", timedOut: false }); await tick(0);
  expect(desk.last("eslint")?.held).toBe("ESLint could not check: Cannot find module 'x'.");
  type("b"); await tick(2_000); last()?.answer(lint()); await tick(0);
  expect(desk.last("eslint")?.held).toBeUndefined();
});
it("an answer for a workspace that was left goes nowhere", async () => {
  await desk.front("a.ts"); await tick(1_300); const run = last();
  desk.clear(); run?.answer(lint("one")); await tick(0);
  expect(said()).toEqual([]);
});
it("a file written since the project was checked says nothing until the next check", async () => {
  mocks.files = { "a.ts": "", "tsconfig.json": "{}" };
  disk.mtime = Date.now() + 60_000_000; // the clock of the computer that keeps the files is ahead
  await desk.front("a.ts"); await tick(1_300);
  last()?.answer({ code: 2, stdout: "a.ts(1,5): error TS2322: Wrong kind.\nb.ts(1,1): error TS2322: Wrong kind.\n", stderr: "", timedOut: false }); await tick(0);
  expect(said()).toEqual(["TypeScript"]);
  disk = { doc: Text.of(["other"]), mtime: Date.now() + 5 }; text = disk.doc;
  expect(said()).toEqual([]);
  expect([...desk.others("a.ts").keys()]).toEqual(["b.ts"]);
});
it("knows that it looked after a run did", async () => {
  await desk.front("a.ts"); await tick(1_300); last()?.answer(lint()); await tick(0);
  expect([desk.answered("eslint", "a.ts", 1_000_000), desk.answered("eslint", "a.ts", Date.now() + 1), desk.answered("eslint", "b.ts", 0), desk.answered("tsc", "a.ts", 0)]).toEqual([true, false, false, false]);
});
