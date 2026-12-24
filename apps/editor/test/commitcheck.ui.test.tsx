// @vitest-environment happy-dom
// Review and commit (Labs, `labsCommit`) with "Run and fix" (`labsRun`): which command is proposed, and the line that runs it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { CheckLine } from "../src/commit/CheckLine";
import { checkKey, checkName, guessCheck, keptCheck, readCheck } from "../src/commit/checks";
import type { Change } from "../src/commit/model";
import type { ViewMemory } from "../src/commit/useCommit";
import type { Runnable } from "../src/run/model";
import type { Run } from "../src/run/useRun";

const mocks = vi.hoisted(() => ({ kv: new Map<string, unknown>(), mtime: 1 }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "ws" }, fs: { stat: async () => ({ kind: "file", exists: true, size: 1, mtime: mocks.mtime }) }, ui: { toast: () => {}, toastError: () => {} }, on: () => () => {},
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); } },
} }));

const cmd = (name: string, more: Partial<Runnable> = {}): Runnable => ({ kind: "script", name, command: `npm run ${name}`, folder: "", from: "package.json", ...more }) as Runnable;

it("proposes the project's own tests or check, its top folder's first, and never a script that only fails", () => {
  expect(guessCheck([cmd("dev"), cmd("lint"), cmd("test")])?.name).toBe("test");
  expect(guessCheck([cmd("test", { folder: "api" }), cmd("check")])?.name).toBe("check");
  expect(guessCheck([cmd("test", { does: 'echo "Error: no test specified" && exit 1' }), cmd("Lint")])?.name).toBe("Lint");
  expect(guessCheck([cmd("dev"), cmd("test", { kind: "file" })])).toBeNull();
});
it("a choice is kept for its workspace, but not a line that holds a password", () => {
  expect([checkKey("a"), readCheck(keptCheck(cmd("test"), 5))?.command, readCheck({ v: 1 }), readCheck(undefined)]).toEqual(["editor.check.v1:a", "npm run test", null, null]);
  expect(keptCheck(cmd("DB_PASSWORD=hunter2secret npm test", { kind: "typed", command: "DB_PASSWORD=hunter2secret npm test" } as Partial<Runnable>), 5)).toBeUndefined();
  expect(checkName(cmd("a".repeat(60))).length).toBeLessThan(36);
});

const START = { phase: "idle", what: null as Runnable | null, startedAt: 0, ms: 0, exit: null, result: null as unknown, tail: [] as string[], note: "", session: null, said: { n: 0, words: "" } };
let state: typeof START, fns: Set<() => void>, offered: Runnable[], root: HTMLElement, memory: ViewMemory;
const set = (next: Partial<typeof START>) => act(async () => { state = { ...state, ...next }; for (const fn of [...fns]) fn(); });
const desk = { state: () => state, subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; }, project: async () => offered, stop: vi.fn(), show: vi.fn() };
const check = vi.fn((what: Runnable) => { void set({ phase: "starting", what, startedAt: Date.now(), result: null, tail: [], note: "" }); }), goTo = vi.fn(), results = vi.fn();
const show = (changes: Change[] = [{ path: "a.ts", kind: "changed" } as Change]) => act(async () => { render(<CheckLine run={{ on: true, desk, ready: async () => desk, check, goTo } as unknown as Run} memory={memory} changes={changes} onLibrary={() => {}} onResults={results} />, root); });
const button = (words: string) => vi.waitFor(() => { const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").includes(words)); if (!b) throw new Error(`no ${words}: ${root.textContent}`); return b; });
const press = async (words: string) => { const b = await button(words); await act(async () => { b.focus(); b.click(); }); };
const went = () => root.querySelector(".gc-went")?.textContent;

beforeEach(() => { state = { ...START }; fns = new Set(); offered = [cmd("dev"), cmd("test")]; memory = { ticks: {}, at: null } as unknown as ViewMemory; mocks.kv.clear(); mocks.mtime = 1; for (const f of [check, goTo, results]) f.mockClear(); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("runs only by its press, says how it goes, and keeps the keyboard where the press was", async () => {
  await show();
  await button("Run “test” first");
  expect(check).not.toHaveBeenCalled();
  await press("Run “test” first");
  expect(check.mock.calls[0]?.[0].command).toBe("npm run test");
  expect(went()).toBe("Starting “test”…");
  await set({ phase: "running" });
  expect(went()).toMatch(/^Running “test”, /);
  await press("Stop");
  expect(desk.stop).toHaveBeenCalled();
  await set({ phase: "passed", ms: 2000 });
  expect(went()).toMatch(/^“test” passed, 2/);
  expect(document.activeElement?.textContent).toBe("Run again");
  expect(root.querySelector('.gc-went[role="status"]')).not.toBeNull();
});
it("a failure lists the first places it names; what was written since is said", async () => {
  await show();
  await press("Run “test” first");
  const errors = Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, path: "src/a.ts", line: i + 1, message: `wrong ${i}` }));
  await set({ phase: "failed", result: { id: 1, disk: new Map(), found: { files: [{ path: "src/a.ts", inside: true, errors }], errors: 7, warnings: 0, more: 0 } }, tail: ["7 failed"] });
  expect(went()).toMatch(/^“test” failed: 7 errors$/);
  expect(root.querySelectorAll(".gc-errors li")).toHaveLength(5);
  await press("wrong 1");
  expect(goTo).toHaveBeenCalledWith(errors[1]);
  await press("See all of them");
  expect(results).toHaveBeenCalled();
  mocks.mtime = Date.now() + 5000;
  await show([{ path: "a.ts", kind: "changed" } as Change]);
  await vi.waitFor(() => expect(went()).toContain("but files changed since"));
});
it("asks which one when the project has nothing that looks like a check; the choice kept for this workspace comes first", async () => {
  offered = [cmd("dev")];
  await show();
  await button("Run a check first…");
  await act(async () => { render(null, root); });
  mocks.kv.set(checkKey("ws"), keptCheck(cmd("verify", { command: "make verify" }), 5));
  await show();
  await button("Run “verify” first");
});
it("says nothing of a run for a commit that is made, nor of another command's run", async () => {
  state = { ...START, phase: "passed", what: cmd("test"), startedAt: 50, ms: 10 };
  memory.checked = 50;
  await show();
  await button("Run “test” first");
  await set({ phase: "failed", what: cmd("dev"), startedAt: 60 });
  await button("Run “test” first");
  expect(went()).toBeUndefined();
});
