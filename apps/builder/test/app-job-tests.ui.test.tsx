// @vitest-environment happy-dom
// "What it should do" in Test (ui/TestJobs.tsx): the app's own tests, what came of each, one taken away and one asked for. And the
// run of them after a change made by hand (ui/useJobTests.ts).
import { h, render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type JobResult, readTests, TESTS_ASK, withTests } from "../src/core/app/jobTests";
import type { AppDraft } from "../src/core/types";
import { TestView } from "../src/ui/TestFix";
import { useJobTests, withTestsRun } from "../src/ui/useJobTests";
import { type TestHost, useTestFix } from "../src/ui/useTestFix";

const BARE = "<!doctype html><html><head></head><body><button>Add</button></body></html>";
const ADD = { job: "Add a task", steps: [{ kind: "press", name: "Add" }, { kind: "expect", text: "Water plants" }] } as const;
const TOTAL = { job: "The total adds up", steps: [{ kind: "expect", text: "2 tasks" }] } as const;
const PAGE = withTests(BARE, [{ ...ADD, steps: [...ADD.steps] }, { ...TOTAL, steps: [...TOTAL.steps] }]);

// The copies in frames are not what this is about: only the app's own tests come back.
vi.mock("../src/ui/testCopies", async (original) => ({
  ...(await original<typeof import("../src/ui/testCopies")>()),
  lastTest: () => undefined,
  keepTest: () => undefined,
  testApp: async (html: string, o: { smoke?: (html: string, signal: AbortSignal) => Promise<{ tests?: JobResult[] }> }) => ({
    findings: [], screens: ["Tasks"], parts: 2, forms: 0, missed: 0, tried: true, jobs: (await o.smoke?.(html, new AbortController().signal))?.tests ?? [],
  }),
}));

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const press = async (name: RegExp) => { await act(async () => { [...root.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))?.click(); }); await settle(); };
const list = () => root.querySelector(".bd-tj")?.textContent ?? "";

describe("What it should do", () => {
  const asks: string[] = [];
  let kept = "";
  function Stage({ start, results, model = true, answer = (html: string) => html }: { start: string; results: JobResult[]; model?: boolean; answer?: (html: string) => string }) {
    const [html, setHtml] = useState(start);
    const put = (next: string) => { kept = next; setHtml(next); return Promise.resolve(next === html ? null : next); };
    const host: TestHost = {
      smoke: async () => ({ problems: [], tests: results }) as never, onKeep: (next) => put(next), onAsk: (ask) => { asks.push(ask); return put(answer(html)); },
      onUndo: () => undefined, onStop: () => undefined, model, busy: false,
    };
    const tester = useTestFix({ html, kv: undefined, open: true, host, frame: useRef(null) });
    return h(TestView, { tester, html, theme: "light", name: "Tasks", onClose: () => undefined });
  }
  const show = async (o: Parameters<typeof Stage>[0]) => { asks.length = 0; kept = ""; act(() => { render(h(Stage, o), root); }); await settle(); await settle(); };

  it("says of each whether it works, with its steps and the one that went wrong a press away", async () => {
    await show({ start: PAGE, results: [{ job: "Add a task", state: "broken", at: 1 }, { job: "The total adds up", state: "works" }] });
    expect(list()).toContain("Add a taskDoesn't work");
    expect(list()).toContain("The total adds upWorks");
    await press(/^Add a task/);
    expect([...root.querySelectorAll(".bd-tj-steps li")].map((l) => [l.textContent, l.getAttribute("data-bad")])).toEqual([["Press “Add”", null], ["“Water plants” shows", "true"]]);
  });

  it("stops testing one, and leaves the app and the other tests as they were", async () => {
    await show({ start: PAGE, results: [{ job: "Add a task", state: "works" }, { job: "The total adds up", state: "works" }] });
    await press(/^Add a task/);
    await press(/^Stop testing: Add a task/);
    expect(readTests(kept).map((t) => t.job)).toEqual(["The total adds up"]);
    expect(withTests(kept, [])).toBe(withTests(PAGE, []));
    expect(asks).toEqual([]);
  });

  it("asks Builder for tests in an app from before, and offers nothing without a model", async () => {
    await show({ start: BARE, results: [], answer: () => PAGE });
    expect(list()).toContain("Builder can write tests");
    await press(/^Write tests/);
    expect(asks).toEqual([TESTS_ASK]);
    expect(list()).toContain("Add a task");
    await show({ start: BARE, results: [], model: false });
    act(() => render(null, root));
    await show({ start: BARE, results: [], model: false });
    expect(root.querySelector(".bd-tj")).toBeNull();
  });
});

describe("after a change made by hand", () => {
  const at = (html: string, turn: object = {}) => ({ html, head: 0, turns: [{ id: "t", ask: "x", at: 0, status: "done", ...turn }] }) as unknown as AppDraft;
  it("runs the app's tests once it is left alone, and keeps what came of them", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = vi.fn(async () => [{ job: "Add a task", state: "broken", at: 0 }, { job: "The total adds up", state: "works" }] as JobResult[]);
    let app = at(PAGE);
    const Host = (p: { app: AppDraft; idle: boolean }) => { useJobTests({ ...p, run, onDone: (html, r) => { app = withTestsRun(p.app, html, r); } }); return null; };
    const draw = (idle: boolean) => act(() => { render(h(Host, { app, idle }), root); });
    draw(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(run).not.toHaveBeenCalled();
    draw(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(run).toHaveBeenCalledTimes(1);
    expect(app.turns[0]).toMatchObject({ tests: { of: 2, ok: 1 }, left: [{ code: "test:Add a task" }] });
    draw(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("leaves an app without tests alone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = vi.fn(async () => [] as JobResult[]);
    const Host = () => { useJobTests({ app: at(BARE), idle: true, run, onDone: () => undefined }); return null; };
    act(() => { render(h(Host, {}), root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(run).not.toHaveBeenCalled();
  });
});
