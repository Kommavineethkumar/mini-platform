// @vitest-environment happy-dom
// Run health: the Noticed marker under a finished run that went wrong (one quiet line, a Details link, "See it in Issues").
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { THRESHOLDS } from "../src/core/run-health";
import type { RunNotice } from "../src/core/run-health-view";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import type { NoticeRead } from "../src/ui/controllerHealth";
import { useRunNotice } from "../src/ui/Noticed";
import { RunBody } from "../src/ui/parts";
import { RunView } from "../src/ui/RunView";

const TOOL = "web.fetch.v1";
const notice = (o: Partial<RunNotice> = {}): RunNotice => ({
  runId: "r1", bad: [{ id: "repeated_tool_error", key: TOOL }], also: [{ id: "used_fallback_model" }],
  errorsByTool: [{ tool: TOOL, count: 3 }], issueFps: [], ...o,
});
const run = (o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "c1", title: "Q", prompt: "Compare", startedAt: 1000, endedAt: Date.now(), status: "done", mode: "ask", research: false,
  maxSteps: 25, segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", steps: [], ...o,
}) as unknown as Run;
const fake = (read: NoticeRead | (() => NoticeRead) = { state: "notice", notice: notice() }, on = true) => ({
  healthOn: () => on, runNotice: vi.fn(async () => (typeof read === "function" ? read() : read)), toggleInspector: vi.fn(),
  state: { actions: [], runs: {}, sessions: {} }, subscribeRun: () => () => {},
});
type Fake = ReturnType<typeof fake>;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });

const show = async (r: Run, c: unknown, compact = false) => { await act(async () => { render(<RunBody run={r} c={c as Controller} compact={compact} />, root); }); };
const marker = () => root.querySelector<HTMLElement>(".noticed");
const details = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Details");
const issuesLink = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "See it in Issues");
const click = async (el: Element | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); };

it("says one quiet line and keeps the rest behind Details", async () => {
  await show(run(), fake());
  expect(marker()?.textContent).toContain("Noticed: a tool failed 3 times in this run.");
  expect(details()?.getAttribute("aria-expanded")).toBe("false");
  expect(root.textContent).not.toContain("What happened");
  expect(root.textContent).not.toContain("It ran on its backup model.");
});

it("names its Details button for what it opens", async () => {
  await show(run(), fake());
  const b = document.querySelector('button[aria-label="Details: what happened"]');
  expect(b?.textContent?.trim()).toBe("Details");
  expect(details()).toBe(b);
  await click(b ?? undefined);
  expect(root.textContent).toContain("What happened");
});

it("opens Details to What happened and Also, and closes them again", async () => {
  await show(run(), fake());
  await click(details());
  expect(details()?.getAttribute("aria-expanded")).toBe("true");
  for (const s of ["What happened", "A tool failed 3 times in this run.", `${TOOL}: 3 steps failed`, "Also", "It ran on its backup model."]) expect(root.textContent).toContain(s);
  await click(details());
  expect(root.textContent).not.toContain("What happened");
  await show(run(), fake({ state: "notice", notice: notice({ also: [] }) }));
  await click(details());
  expect(root.textContent).toContain("What happened");
  expect(root.textContent).not.toContain("Also");
});

it("links to Issues only when the run is in an open or snoozed Issue", async () => {
  const c = fake({ state: "notice", notice: notice({ issueFps: ["x"] }) });
  await show(run(), c);
  await click(details());
  await click(issuesLink());
  expect(c.toggleInspector).toHaveBeenCalledWith(true, "issues");
  await show(run(), fake());
  await click(details());
  expect(issuesLink()).toBeUndefined();
});

it("renders an empty container when there is nothing to say", async () => {
  await show(run(), fake({ state: "none" }));
  expect(marker()).toBeNull();
  expect(details()).toBeUndefined();
});

it("does not call a stop at the person's own spending or token limit a problem, unless something else went wrong too", async () => {
  const at = (limit: string, more: { id: "repeated_tool_error" }[] = []) => fake({ state: "notice", notice: notice({ bad: [{ id: "stopped_by_limit" }, ...more], limit, also: [], errorsByTool: [] }) });
  for (const limit of ["cost_budget", "budget"]) {
    await show(run({ status: "stopped", reason: limit as never }), at(limit));
    expect(marker(), limit).toBeNull();
  }
  await show(run({ status: "stopped", reason: "cost_budget" }), at("cost_budget", [{ id: "repeated_tool_error" }]));
  expect(marker()?.textContent).toContain("Noticed: it reached its spending limit (and 1 more).");
});

it("is not asked when it should not be", async () => {
  const cases: Array<[Partial<Run>, boolean]> = [
    [{ status: "running", endedAt: undefined }, true], [{ status: "waiting" }, true], [{ status: "interrupted" }, true],
    [{ dryRun: true }, true], [{ parentRunId: "p" }, true], [{ ephemeral: true }, true], [{}, false],
  ] as never;
  for (const [o, on] of cases) {
    const c = fake(undefined, on);
    await show(run(o), c);
    expect(c.runNotice).not.toHaveBeenCalled();
    expect(marker()).toBeNull();
  }
  await show(run(), { state: { runs: {}, sessions: {} }, subscribeRun: () => () => {} });
  expect(marker()).toBeNull();
});

it("asks again for a fresh run whose stamp lands a moment late", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const reads: NoticeRead[] = [{ state: "pending" }, { state: "notice", notice: notice() }];
  const c = fake(() => reads.shift() ?? { state: "pending" });
  await show(run(), c);
  expect(c.runNotice).toHaveBeenCalledTimes(1);
  expect(marker()).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(c.runNotice).toHaveBeenCalledTimes(2);
  expect(marker()?.textContent).toContain("Noticed:");
});

it("asks a long-finished run once, and a stuck-pending fresh run a bounded number of times", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const old = fake({ state: "pending" });
  await show(run({ endedAt: 1000 }), old);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(old.runNotice).toHaveBeenCalledTimes(1);
  const stuck = fake({ state: "pending" });
  await show(run({ id: "r9" }), stuck);
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(stuck.runNotice).toHaveBeenCalledTimes(1 + THRESHOLDS.noticeRetryMs.length);
});

it("never shows the previous finished run's notice on the replacement's first render", async () => {
  const c = fake({ state: "notice", notice: notice() });
  const shown: { run: string; notice?: string }[] = [];
  const Probe = ({ r }: { r: Run }) => {
    const observed = useRunNotice(c as unknown as Controller, r);
    shown.push({ run: r.id, notice: observed?.runId });
    return null;
  };
  await act(async () => { render(<Probe r={run()} />, root); });
  await vi.waitFor(() => expect(shown.at(-1)?.notice).toBe("r1"));
  c.runNotice.mockResolvedValue({ state: "none" });
  await act(async () => { render(<Probe r={run({ id: "r2" })} />, root); });
  expect(shown.filter((r) => r.run === "r2").map((r) => r.notice)).not.toContain("r1");
});

it("does not show the first run's late answer for the run that replaced it", async () => {
  let release: (n: NoticeRead) => void = () => {};
  const first: Fake = { ...fake(), runNotice: vi.fn(() => new Promise<NoticeRead>((r) => { release = r; })) };
  await show(run(), first);
  const second = fake({ state: "none" });
  await show(run({ id: "r2" }), second);
  expect(second.runNotice).toHaveBeenCalledTimes(1);
  await act(async () => { release({ state: "notice", notice: notice() }); });
  expect(marker()).toBeNull();
});

it("sits before the one line of the reply actions and the footer in the thread, and not in compact or live runs", async () => {
  await show(run(), fake());
  const m = marker();
  const actions = root.querySelector(".msg-actions");
  const footer = root.querySelector(".run-footer");
  expect(m && actions && m.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  if (footer) expect(m && m.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const compact = fake();
  await show(run(), compact, true);
  expect(marker()).toBeNull();
  const live = fake();
  await show(run({ status: "running", endedAt: undefined }), live);
  expect(marker()).toBeNull();
  expect(live.runNotice).not.toHaveBeenCalled();
});

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
// The run page, on a real controller whose run-health reads are replaced.
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" } };
async function page(r: Run, read: NoticeRead) {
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
  vi.spyOn(c, "runNotice").mockResolvedValue(read);
  await c.store.saveRun(r);
  await act(async () => { render(<RunView c={c} runId={r.id} />, root); });
  await vi.waitFor(() => expect(root.querySelector(".halted-card, .error-note, [role=alert]")).toBeTruthy(), { timeout: 5000 });
  return c;
}

it("shows on the run page after the halted card, and beside the error note of a failed run", async () => {
  const stopped = notice({ bad: [{ id: "stopped_by_limit" }], limit: "max_steps", also: [], errorsByTool: [] });
  const c = await page(run({ status: "stopped", reason: "max_steps", maxSteps: 3 }), { state: "notice", notice: stopped });
  await vi.waitFor(() => expect(marker()).toBeTruthy());
  expect(marker()?.textContent).toContain("Noticed: it hit its step limit.");
  const card = root.querySelector(".halted-card");
  expect(card && card.compareDocumentPosition(marker() as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  c.dispose();
  render(null, root);
  const d = await page(run({ id: "r2", status: "error", error: "Boom" }), { state: "notice", notice: notice({ runId: "r2" }) });
  await vi.waitFor(() => expect(marker()).toBeTruthy());
  expect(root.textContent).toContain("Boom");
  d.dispose();
});

const why = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "What went wrong?");

it("offers What went wrong? beside Details, and opens it on this run", async () => {
  const c = { ...fake(), openDiagnose: vi.fn(async () => {}) };
  await show(run(), c);
  expect(c.openDiagnose).not.toHaveBeenCalled();
  await click(why());
  expect(c.openDiagnose).toHaveBeenCalledExactlyOnceWith("r1");
});

it("keeps What went wrong? on a failed run with nothing noticed, and not on a finished one or while run health is off", async () => {
  const none = { ...fake({ state: "none" }), openDiagnose: vi.fn(async () => {}) };
  await show(run({ status: "error", error: "x" }), none);
  expect(why()).toBeDefined();
  expect(details()).toBeUndefined();
  await show(run(), none);
  expect(why()).toBeUndefined();
  await show(run({ status: "error", error: "x" }), { ...fake({ state: "none" }, false), openDiagnose: vi.fn() });
  expect(why()).toBeUndefined();
});
