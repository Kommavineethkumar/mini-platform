// Run and fix (Labs, `labsRun`): one run from the press to its end, with Terminal played by the test.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type DeskHost, makeDesk, SAVE_PAUSE_MS } from "../src/run/desk";
import type { Runnable } from "../src/run/model";
import { WORKSPACE } from "../src/paths";

const TEST: Runnable = { name: "test", command: "npm test", folder: "", kind: "script" }, DEV: Runnable = { ...TEST, name: "dev", command: "npm run dev" };
type Call = { action: string; input: Record<string, unknown>; answer(v: unknown): void; fail(e: unknown): void };

function setup(more: Partial<DeskHost> = {}) {
  const calls: Call[] = [], toasts: string[] = [], kept: unknown[] = [];
  const h = {
    calls, toasts, kept, ws: "ws", saves: { saved: [] as string[], held: [] as string[] },
    of: (action: string) => calls.filter((c) => c.action === `terminal.${action}.v1`),
    /** The newest question of this kind, answered. */
    say: async (action: string, v: unknown) => { h.of(action).at(-1)?.answer(v); await vi.advanceTimersByTimeAsync(0); },
  };
  const host: DeskHost = {
    workspace: () => h.ws, call: <T,>(action: string, input: unknown) => new Promise<T>((ok, fail) => { calls.push({ action, input: input as Record<string, unknown>, answer: ok as (v: unknown) => void, fail }); }),
    saveAll: async () => h.saves, onDisk: () => new Map(), exists: async () => true, refusal: () => null, project: async () => [],
    remembered: { load: async () => [], save: async (_ws, list) => { kept.push(list); } }, toast: (t) => { toasts.push(t); }, explain: (e) => (e as Error).message, now: () => Date.now(), ...more,
  };
  return Object.assign(h, { desk: makeDesk(() => host) });
}
const started = (sessionId = "pty_1") => ({ started: true, sessionId, mark: "0:1", cwd: "/w", shellIntegration: true, reused: false });
const ended = (exitCode: number | null, output = "") => ({ state: "finished", exitCode, output, truncated: false });
const go = async (h: ReturnType<typeof setup>, what = TEST) => { void h.desk.run(what); await vi.advanceTimersByTimeAsync(0); await h.say("task.run", started()); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("runs, follows with one question after another, and says how it ended once", async () => {
  const h = setup();
  await go(h);
  expect(h.of("task.run")[0]?.input).toEqual({ command: "npm test", cwd: WORKSPACE });
  expect(h.desk.state()).toMatchObject({ phase: "running", session: "pty_1" });
  await h.say("task.follow", { state: "running" });
  expect(h.of("task.follow")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(h.of("task.follow")).toHaveLength(2); // nothing is asked while an answer is out
  await h.say("task.follow", ended(1, "src/a.js:3:5: error: no\nsrc/b.js:1:1: error: also"));
  expect(h.desk.state()).toMatchObject({ phase: "failed", ms: 4_000, said: { n: 1, words: "“test” failed: 2 errors" } });
  expect(h.kept).toEqual([[{ ...TEST, at: expect.any(Number), session: "pty_1" }]]);
});

it("keeps the errors while it runs again in the same session, and lets them go when it passes", async () => {
  const h = setup();
  await go(h); await h.say("task.follow", ended(1, "a.js:1:1: error: no"));
  expect(h.desk.again()).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.of("task.run")[1]?.input).toMatchObject({ sessionId: "pty_1" });
  expect(h.desk.state()).toMatchObject({ phase: "starting", result: { found: { errors: 1 } } });
  await h.say("task.run", started()); await h.say("task.follow", ended(0));
  expect(h.desk.state()).toMatchObject({ phase: "passed", result: null, said: { words: "“test” passed, 0 s" } });
});

it("a failure that names no place keeps its last lines; a command that is not there says so", async () => {
  const h = setup();
  await go(h); await h.say("task.follow", ended(127, "npm test\nsh: npm: not found\n$ "));
  expect(h.desk.state()).toMatchObject({ phase: "failed", result: null, tail: ["sh: npm: not found"], note: expect.stringMatching(/did not find/) });
});

it("a typed line the shell does not know is not offered again", async () => {
  const h = setup();
  await go(h, { name: "nmp test", command: "nmp test", folder: "", kind: "typed" }); await h.say("task.follow", ended(127));
  expect(h.kept.map((l) => (l as unknown[]).length)).toEqual([1, 0]);
});

it("asks before it runs without text it could not save, and starts nothing until then", async () => {
  const h = setup();
  h.saves = { saved: ["a.js"], held: ["b.js"] };
  void h.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state()).toMatchObject({ phase: "idle", ask: { files: ["b.js"] } });
  h.desk.answer(false); await vi.advanceTimersByTimeAsync(0);
  expect(h.calls).toHaveLength(0);
  void h.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  h.desk.answer(true); await vi.advanceTimersByTimeAsync(0);
  expect(h.of("task.run")).toHaveLength(1);
});

it("says what it saved first", async () => {
  const h = setup(); h.saves = { saved: ["a.js", "b.js"], held: [] };
  await go(h);
  expect(h.toasts).toEqual(["Saved a.js and b.js first"]);
});

it("the same command never runs twice at once; another one leaves it to Terminal", async () => {
  const h = setup();
  await go(h, DEV);
  void h.desk.run(DEV); await vi.advanceTimersByTimeAsync(0);
  expect(h.of("task.run")).toHaveLength(1);
  void h.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  expect(h.toasts).toEqual(["“dev” is still running", "“dev” goes on in Terminal"]);
  await h.say("task.run", started("pty_2"));
  h.of("task.follow")[0]?.answer(ended(1)); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state()).toMatchObject({ phase: "running", session: "pty_2" }); // dev's end is not test's
});

it("stops with Ctrl+C in its own session", async () => {
  const h = setup();
  await go(h); void h.desk.stop(); await vi.advanceTimersByTimeAsync(0);
  expect(h.of("input")[0]?.input).toEqual({ sessionId: "pty_1", data: "\x03" });
  expect(h.desk.state().phase).toBe("stopping");
  await h.say("task.follow", ended(1));
  expect(h.desk.state().phase).toBe("stopped");
});

it("runs again on save only when ticked, once for several saves, one at a time", async () => {
  const h = setup();
  await go(h); await h.say("task.follow", ended(0));
  h.desk.saved(); await vi.advanceTimersByTimeAsync(5_000);
  expect(h.of("task.run")).toHaveLength(1);
  h.desk.setOnSave(true);
  h.desk.saved(); h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);
  expect(h.of("task.run")).toHaveLength(2);
  expect(h.of("task.run")[1]?.input).toMatchObject({ sessionId: "pty_1", onlyThere: true });
  await h.say("task.run", started());
  h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS); h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);
  expect(h.of("task.run")).toHaveLength(2); // still running: it waits its turn
  await h.say("task.follow", ended(0));
  expect(h.of("task.run")).toHaveLength(3);
  await h.say("task.run", started()); await h.say("task.follow", ended(0));
  expect(h.of("task.run")).toHaveLength(3);
});

it("running on save ends with the Terminal tab, and waits while that tab is busy", async () => {
  const h = setup();
  await go(h); await h.say("task.follow", ended(0)); h.desk.setOnSave(true);
  h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);
  await h.say("task.run", { started: false, why: "busy" });
  expect(h.desk.state()).toMatchObject({ phase: "refused", onSave: true });
  h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);
  await h.say("task.run", { started: false, why: "closed" });
  expect(h.desk.state()).toMatchObject({ phase: "closed", onSave: false, session: null, note: "It no longer runs when you save." });
  h.desk.saved(); await vi.advanceTimersByTimeAsync(5_000);
  expect(h.of("task.run")).toHaveLength(3);
});

it("the session closed under a run", async () => {
  const h = setup();
  await go(h); await h.say("task.follow", { state: "closed" });
  expect(h.desk.state()).toMatchObject({ phase: "closed", session: null, note: "" });
  void h.desk.again(); await vi.advanceTimersByTimeAsync(0);
  expect(h.of("task.run")[1]?.input).toMatchObject({ sessionId: "pty_1" }); // Terminal finds it gone and starts another
});

it("without shell integration it says that nobody can tell", async () => {
  const h = setup();
  void h.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  await h.say("task.run", { ...started(), shellIntegration: false });
  expect(h.desk.state()).toMatchObject({ phase: "untold", session: "pty_1", note: expect.stringMatching(/Shell integration/) });
  expect(h.of("task.follow")).toHaveLength(0);
});

it("Terminal missing or a refused folder: not run, and why", async () => {
  const h = setup();
  void h.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  h.of("task.run")[0]?.fail(new Error("Terminal is off.")); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state()).toMatchObject({ phase: "refused", note: "Terminal is off." });
  const off = setup({ refusal: () => "No folder." });
  void off.desk.run(TEST); await vi.advanceTimersByTimeAsync(0);
  expect(off.desk.state()).toMatchObject({ phase: "refused", note: "No folder." });
  expect(off.calls).toHaveLength(0);
});

it("asks again after a lost answer, less and less often, then says so", async () => {
  const h = setup();
  await go(h);
  for (const [i, wait] of [1_000, 3_000, 8_000, 20_000].entries()) {
    h.of("task.follow").at(-1)?.fail(new Error("gone")); await vi.advanceTimersByTimeAsync(wait);
    expect(h.of("task.follow")).toHaveLength(i + 2);
  }
  h.of("task.follow").at(-1)?.fail(new Error("gone")); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state()).toMatchObject({ phase: "untold", note: "Mini lost track of this run. gone" });
});

it("another workspace: nothing of the run shows any more, and a late answer goes nowhere", async () => {
  const h = setup();
  await go(h); h.desk.setOnSave(true); h.ws = "other"; h.desk.leave();
  expect(h.desk.state()).toMatchObject({ phase: "idle", what: null, onSave: false });
  await h.say("task.follow", ended(1, "a.js:1:1: error: no"));
  h.desk.saved(); await vi.advanceTimersByTimeAsync(5_000);
  expect(h.desk.state().phase).toBe("idle");
  expect(h.of("task.run")).toHaveLength(1);
});

const ONE: Runnable = { name: "adds", command: "npx vitest run a.test.ts -t '^adds$'", folder: "web", kind: "test" }, TWO: Runnable = { ...ONE, name: "takes", command: "npx vitest run a.test.ts -t '^takes$'" };
it("the single tests of a folder take turns in one Terminal tab, and a run on save stays with its own test", async () => {
  const h = setup();
  await go(h, ONE); await h.say("task.follow", ended(1, "a.test.ts:1:1: error: no"));
  h.desk.setOnSave(true);
  h.desk.saved(); await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS);
  expect(h.of("task.run")[1]?.input).toEqual({ command: ONE.command, cwd: `${WORKSPACE}/web`, sessionId: "pty_1", onlyThere: true });
  await h.say("task.run", started()); await h.say("task.follow", ended(0));
  await go(h, TWO);
  expect(h.of("task.run")[2]?.input).toEqual({ command: TWO.command, cwd: `${WORKSPACE}/web`, sessionId: "pty_1", earlier: ONE.command });
  await h.say("task.follow", ended(0));
  await go(h, { ...TWO, folder: "" });
  expect(h.of("task.run")[3]?.input).toEqual({ command: TWO.command, cwd: WORKSPACE });
});

it("a single test that was not found is not a pass", async () => {
  const h = setup();
  await go(h, ONE); await h.say("task.follow", ended(0, "      Tests  2 skipped (2)"));
  expect(h.desk.state()).toMatchObject({ phase: "refused", note: expect.stringMatching(/^No test ran/), said: { words: "“adds” was not run" } });
  await go(h); await h.say("task.follow", ended(0, "      Tests  2 skipped (2)")); // the whole suite is what the project says it is
  expect(h.desk.state().phase).toBe("passed");
});

it("tells Terminal how each run ended, and has what it says of the last pass only after a failure", async () => {
  const said: unknown[] = [], since = { passedAt: 1_000, changed: 1, since: { command: "npm test", passedAt: 1_000, top: "", commit: null, files: [{ path: "a.js", was: { text: "one" } }] } };
  const h = setup({ ended: async (run) => { said.push(run); return run.exit ? since : null; } });
  await go(h); await h.say("task.follow", ended(0)); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state()).toMatchObject({ phase: "passed", before: null });
  h.desk.again(); await vi.advanceTimersByTimeAsync(0);
  await h.say("task.run", started()); await h.say("task.follow", ended(1, "a.js:1:1: error: no")); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state().before).toEqual(since);
  expect(said).toMatchObject([{ command: "npm test", cwd: "/w", exit: 0 }, { command: "npm test", cwd: "/w", exit: 1 }]);
  h.desk.again(); await vi.advanceTimersByTimeAsync(0);
  expect(h.desk.state().before).toBeNull(); // it runs again: what was said is of the run before
  await h.say("task.run", started()); await h.say("task.follow", ended(130)); // stopped by the person: no word on the code
  expect(said).toHaveLength(2);
});
