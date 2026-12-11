// @vitest-environment happy-dom
// Run health: "The agent said..." under a finished run whose agent flagged something (its own words, in the run's details only).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RunNotice } from "../src/core/run-health-view";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import type { NoticeRead } from "../src/ui/controllerHealth";
import { RunBody } from "../src/ui/parts";
import { RunView } from "../src/ui/RunView";

const report = (id: string, kind: string, note: string) => ({ id, virtualKind: "report", kind: "tool", status: "ok", input: { kind, note } });
const TWO = [report("s1", "tool_broken", "The calendar tool times out."), report("s2", "missing_context", "I was never told which year.")];
const run = (o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "Q", prompt: "Compare", startedAt: 1000, endedAt: Date.now(), status: "done", mode: "ask", research: false,
  maxSteps: 25, segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", steps: TWO, ...o,
}) as unknown as Run;
const notice = (o: Partial<RunNotice> = {}): RunNotice => ({
  runId: "r1", bad: [{ id: "repeated_tool_error", key: "web.fetch.v1" }], also: [{ id: "used_fallback_model" }],
  errorsByTool: [{ tool: "web.fetch.v1", count: 3 }], issueFps: [], ...o,
});
const none: NoticeRead = { state: "none" } as NoticeRead;
const fake = (on = true, read: NoticeRead = none) => ({
  healthOn: () => on, runNotice: vi.fn(async () => read), toggleInspector: vi.fn(),
  state: { actions: [], runs: {}, sessions: {} }, subscribeRun: () => () => {},
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const show = async (r: Run, c: unknown, compact = false) => { await act(async () => { render(<RunBody run={r} c={c as Controller} compact={compact} />, root); }); };
const line = () => root.querySelector<HTMLElement>(".agent-said");
const lines = () => root.querySelectorAll(".agent-said").length;
const toggle = () => [...(line()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Details");
const click = async (el: Element | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); };

it("counts what the agent flagged, and says it in its own words, with the kind in closed words, behind Details", async () => {
  await show(run(), fake());
  expect(line()?.textContent).toContain("The agent flagged 2 things about this run.");
  expect(line()?.textContent).not.toContain("calendar");
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  await click(toggle());
  expect(line()?.textContent).toContain("The agent said...");
  expect(line()?.textContent).toContain("\"The calendar tool times out.\" (a tool is broken)");
  expect(line()?.textContent).toContain("\"I was never told which year.\" (missing context)");
});

it("says 'thing' for one report", async () => {
  await show(run({ steps: TWO.slice(0, 1) } as Partial<Run>), fake());
  expect(line()?.textContent).toContain("The agent flagged 1 thing about this run.");
});

it("shows a note as text, never as markup", async () => {
  await show(run({ steps: [report("s1", "other", "<img src=x onerror=alert(1)>")] } as Partial<Run>), fake());
  await click(toggle());
  expect(line()?.textContent).toContain("<img src=x onerror=alert(1)>");
  expect(root.querySelector("img")).toBeNull();
});

it("shows no line for a running run, a run without reports, a sub-agent run, or while the switch is off", async () => {
  await show(run({ status: "running", endedAt: undefined }), fake());
  expect(line()).toBeNull();
  await show(run({ steps: [] } as Partial<Run>), fake());
  expect(line()).toBeNull();
  await show(run({ parentRunId: "p1" } as Partial<Run>), fake());
  expect(line()).toBeNull();
  await show(run(), fake(false));
  expect(line()).toBeNull();
});

it("shows in the message body once, and not in a compact body or a live one", async () => {
  await show(run(), fake());
  expect(lines()).toBe(1);
  await show(run(), fake(), true);
  expect(lines()).toBe(0);
  await show(run({ status: "running", endedAt: undefined }), fake());
  expect(lines()).toBe(0);
});

it("does not depend on the Noticed marker", async () => {
  await show(run(), fake());
  expect(root.querySelector(".noticed")).toBeNull();
  expect(lines()).toBe(1);
  const marked: NoticeRead = { state: "notice", notice: { runId: "r1", bad: [{ id: "repeated_tool_error", key: "web.fetch.v1" }], also: [], errorsByTool: [{ tool: "web.fetch.v1", count: 3 }], issueFps: [] } as RunNotice };
  await show(run({ steps: [] } as Partial<Run>), fake(true, marked));
  await vi.waitFor(() => expect(root.querySelector(".noticed")).toBeTruthy());
  expect(lines()).toBe(0);
});

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" } };
it("shows once on the run page too", async () => {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return cap === "actions.invoke" && op === "skills" ? { skills: [] } : { actions: [] };
    },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, init as never);
  await c.load();
  vi.spyOn(c, "healthOn").mockReturnValue(true);
  vi.spyOn(c, "runNotice").mockResolvedValue(none);
  const r = run({ status: "error", error: "Boom" });
  await c.store.saveRun(r);
  await act(async () => { render(<RunView c={c} runId={r.id} />, root); });
  await vi.waitFor(() => expect(lines()).toBe(1), { timeout: 5000 });
  expect(root.textContent).toContain("Boom");
  c.dispose();
});

it("tells the two Details buttons apart by name while both still read Details", async () => {
  await show(run(), fake(true, { state: "notice", notice: notice() } as NoticeRead));
  const named = (n: string) => root.querySelectorAll(`button[aria-label="${n}"]`);
  expect(named("Details: what happened").length).toBe(1);
  expect(named("Details: what the agent flagged").length).toBe(1);
  expect(named("Details: what happened")[0]?.textContent?.trim()).toBe("Details");
  expect(named("Details: what the agent flagged")[0]?.textContent?.trim()).toBe("Details");
});

it("wraps a long note with no spaces inside its list item", async () => {
  await show(run({ steps: [report("s1", "other", "x".repeat(280))] } as Partial<Run>), fake());
  await click(toggle());
  const li = [...root.querySelectorAll<HTMLElement>(".agent-said li")].find((e) => e.textContent?.includes("x".repeat(280)));
  expect(li?.style.overflowWrap).toBe("anywhere");
});
