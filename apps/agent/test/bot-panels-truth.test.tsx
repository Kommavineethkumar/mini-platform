// @vitest-environment happy-dom
// The supporting panels tell the truth: a read that failed says so (and offers Retry) instead of showing the empty-state
// words; a file that cannot be read shows why; a scheduled-run action or the "May assign work" switch that fails says so
// next to the control and the control shows what is really saved.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../src/core/types";
import type { ScheduledRun } from "../src/core/schedule-queue";
import type { Controller, UiState } from "../src/ui/controller";
import * as actions from "../src/ui/bots/actions";
import { FleetHome, PackImport } from "../src/ui/bots/Fleet";
import { RunLedger } from "../src/ui/bots/Ledger";
import { TestBench } from "../src/ui/bots/TestBench";
import { MemoryInspector } from "../src/ui/bots/Memory";
import { BotWorkSettings, ScheduledRunsList } from "../src/ui/WorkView";

vi.mock("../src/ui/bots/actions", async (orig) => ({
  ...(await orig<typeof import("../src/ui/bots/actions")>()),
  loadFleet: vi.fn(),
  loadBotLedger: vi.fn(),
  ledgerTestInput: vi.fn(),
  readBotMemory: vi.fn(),
  runSandbox: vi.fn(),
}));

const mocked = vi.mocked(actions);
const C = {} as unknown as Controller;
const S = { convs: [], sessions: {}, runs: {}, deadLetters: [], tasks: { runs: [] } } as unknown as UiState;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const mount = (node: preact.VNode) => { const root = document.createElement("div"); document.body.appendChild(root); act(() => render(node, root)); return root; };
const byText = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const click = (el: Element | undefined | null) => act(() => { (el as HTMLElement).click(); });
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? "";
const bot = { id: "b1", title: "Scout", bot: true } as unknown as Conversation;

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { document.body.innerHTML = ""; });

describe("a read that failed", () => {
  it("in the fleet says it could not load, with Retry, and not 'No bots yet'", async () => {
    mocked.loadFleet.mockRejectedValueOnce(new Error("The store is unreachable."));
    mount(<FleetHome c={C} s={S} onSelect={() => {}} onStart={() => {}} />);
    await tick();
    expect(alertText()).toContain("Could not load");
    expect(alertText()).toContain("The store is unreachable.");
    expect(document.body.textContent).not.toContain("No bots yet");
    mocked.loadFleet.mockResolvedValueOnce([]);
    await click(byText("Retry"));
    await tick();
    expect(document.body.textContent).toContain("No bots yet");
    expect(alertText()).toBe("");
  });

  it("in the run ledger says it could not load, with Retry, and not 'no ledger entries'", async () => {
    mocked.loadBotLedger.mockRejectedValueOnce(new Error("The ledger is unreachable."));
    mount(<RunLedger c={C} s={S} conv={bot} onLoad={() => {}} />);
    await tick();
    expect(alertText()).toContain("Could not load");
    expect(alertText()).toContain("The ledger is unreachable.");
    expect(document.body.textContent).not.toContain("no ledger entries");
    expect(byText("Retry")).toBeTruthy();
  });

  it("in what a bot keeps says it could not load, with Retry, and not 'keeps nothing'", async () => {
    mocked.readBotMemory.mockRejectedValueOnce(new Error("Memory is unreachable."));
    mount(<MemoryInspector c={C} conv={bot} running={false} />);
    await tick();
    expect(alertText()).toContain("Could not load");
    expect(alertText()).toContain("Memory is unreachable.");
    expect(document.body.textContent).not.toContain("keeps nothing");
    mocked.readBotMemory.mockResolvedValueOnce({ v: 2, keys: {}, updatedAt: 0 });
    await click(byText("Retry"));
    await tick();
    expect(document.body.textContent).toContain("keeps nothing");
  });
});

describe("choosing a pack file that cannot be read", () => {
  it("shows why instead of an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    mount(<PackImport c={C} />);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    const bad = { size: 10, text: () => Promise.reject(new Error("The file could not be read.")) } as unknown as File;
    Object.defineProperty(input, "files", { value: [bad] });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await tick();
    process.off("unhandledRejection", unhandled);
    expect(alertText()).toContain("The file could not be read.");
    expect(unhandled).not.toHaveBeenCalled();
  });
});

it("issues one ledger replay when actions are pressed before repaint", async () => {
  const data: actions.BotLedger = {
    stamps: new Map(), versions: [],
    entries: [{ runId: "fixture-run", conversationId: bot.id, at: Date.now(), source: "Fixture", status: "done", steps: 1,
      tokens: { inputTokens: 2, outputTokens: 3 } }],
    health: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 },
  };
  mocked.loadBotLedger.mockResolvedValue(data);
  let finish!: (result: { status: string }) => void;
  const pending = new Promise<{ status: string }>((resolve) => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { status: "done" } }).mockReturnValueOnce(pending);
  const c = { mini: { invoke } } as unknown as Controller;
  mount(<RunLedger c={c} s={S} conv={bot} onLoad={() => {}} />);
  await tick();
  const live = byText("Replay live");
  const dry = byText("Replay as dry run");
  expect(live).toBeTruthy();
  expect(dry).toBeTruthy();
  act(() => { live?.click(); live?.click(); dry?.click(); });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("agent.bot.replay.v1", { botId: bot.id, runId: "fixture-run", dryRun: false });
  await act(async () => { finish({ status: "pending" }); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Waiting for your OK"));
  await click(byText("Replay as dry run"));
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith("agent.bot.replay.v1", { botId: bot.id, runId: "fixture-run", dryRun: true });
});

it("retires the old replay button during an explicit ledger refresh", async () => {
  const fixture = (runId: string): actions.BotLedger => ({
    stamps: new Map(), versions: [],
    entries: [{ runId, conversationId: bot.id, at: 1, source: "Fixture", status: "done", steps: 1,
      tokens: { inputTokens: 2, outputTokens: 3 } }],
    health: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 },
  });
  let finish = (_ledger: actions.BotLedger) => {};
  const held = new Promise<actions.BotLedger>((resolve) => { finish = resolve; });
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { status: "done" } });
  const c = { mini: { invoke } } as unknown as Controller;
  let reads = 0;
  mocked.loadBotLedger.mockImplementation(async (controller) => {
    if (controller !== c) return fixture("other");
    switch (++reads) {
      case 1: return fixture("old");
      case 2: return held;
      default: return fixture("current");
    }
  });
  const root = mount(<RunLedger c={c} s={S} conv={bot} onLoad={() => {}} />);
  await vi.waitFor(() => expect(root.querySelector('[data-run="old"]')).not.toBeNull());
  const oldReplay = byText("Replay live");
  if (!oldReplay) throw new Error("Missing old replay control");
  await act(async () => { byText("Refresh")?.click(); oldReplay.click(); });
  expect(invoke).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Loading the ledger");
  await act(async () => { finish(fixture("current")); });
  await vi.waitFor(() => expect(root.querySelector('[data-run="current"]')).not.toBeNull());
  await click(byText("Replay live"));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("agent.bot.replay.v1", { botId: bot.id, runId: "current", dryRun: false });
});

it("does not load a replay payload after the original bot ledger closes", async () => {
  const makeLedger = (id: string): actions.BotLedger => ({
    stamps: new Map(), versions: [],
    entries: [{ runId: `run-${id}`, conversationId: id, at: Date.now(), source: "Fixture", status: "done", steps: 1,
      tokens: { inputTokens: 2, outputTokens: 3 } }],
    health: { consecutiveFailures: 0, totalRuns: 1, successRuns: 1, failedRuns: 0 },
  });
  const other = { ...bot, id: "b2", title: "Reader" };
  mocked.loadBotLedger.mockImplementation(async (_c, selected) => makeLedger(selected.id));
  type Result = Awaited<ReturnType<typeof actions.ledgerTestInput>>;
  let finish!: (result: Result) => void;
  mocked.ledgerTestInput.mockReturnValueOnce(new Promise<Result>((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce({ input: { prompt: "Current fixture prompt" }, exact: true });
  const onLoad = vi.fn();
  const root = mount(<RunLedger key={bot.id} c={C} s={S} conv={bot} onLoad={onLoad} />);
  await tick();
  await click(byText("Load into Test Bench"));
  expect(mocked.ledgerTestInput).toHaveBeenCalledExactlyOnceWith(C, bot, "run-b1");
  await act(async () => render(<RunLedger key={other.id} c={C} s={S} conv={other} onLoad={onLoad} />, root));
  await act(async () => finish({ input: { prompt: "Old fixture prompt" }, exact: true }));
  await tick();
  expect(onLoad).not.toHaveBeenCalled();
  await click(byText("Load into Test Bench"));
  await vi.waitFor(() => expect(onLoad).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ input: { prompt: "Current fixture prompt" } })));
  expect(mocked.ledgerTestInput).toHaveBeenLastCalledWith(C, other, "run-b2");
});

it("does not show results for an earlier sandbox prompt after editing the Test Bench", async () => {
  const replies: ((value: Awaited<ReturnType<typeof actions.runSandbox>>) => void)[] = [];
  mocked.runSandbox.mockImplementation(() => new Promise(resolve => { replies.push(resolve); }));
  const answer = (text: string): Awaited<ReturnType<typeof actions.runSandbox>> => ({
    runId: "fixture-run", botId: bot.id, dryRun: true, renderedPrompt: "",
    status: "done", triggerMatched: true, text, metrics: { durationMs: 1, steps: 1, tokens: { inputTokens: 1, outputTokens: 1 } },
    proposedMutations: [], stateDiff: { changedKeys: [], before: {}, after: {} }, handoffPreview: [], trace: [],
  });
  const root = mount(<TestBench c={C} s={S} conv={bot} />);
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Test prompt override"]');
  if (!input) throw new Error("Missing sandbox prompt");
  const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
  try {
    await act(() => type("First test"));
    await click(byText("Run sandbox test"));
    expect(mocked.runSandbox).toHaveBeenCalledTimes(1);
    await act(() => type("Second test"));
    await act(async () => { replies[0]?.(answer("First result")); });
    expect(root.textContent).not.toContain("First result");
    expect(input.value).toBe("Second test");
    await vi.waitFor(() => expect(byText("Run sandbox test")?.disabled).toBe(false));
    await click(byText("Run sandbox test"));
    expect(mocked.runSandbox).toHaveBeenLastCalledWith(C, bot, { prompt: "Second test" }, expect.any(AbortSignal));
    await act(async () => { replies[1]?.(answer("Second result")); });
    expect(root.textContent).toContain("Second result");
  } finally { await act(() => render(null, root)); }
});

describe("Work", () => {
  const run: ScheduledRun = { id: "r1", botId: "b1", label: "Morning check", source: "schedule", scheduledAt: Date.now() - 1000 } as unknown as ScheduledRun;

  it("retires scheduled-run actions as soon as a fresh queue check starts", async () => {
    let finish!: (next: ScheduledRun[]) => void;
    const checking = new Promise<ScheduledRun[]>((resolve) => { finish = resolve; });
    const fresh = { ...run, id: "r2", label: "Afternoon check" };
    const scheduledRuns = vi.fn().mockResolvedValue([]).mockResolvedValueOnce([run]).mockReturnValueOnce(checking);
    const startScheduledRun = vi.fn().mockResolvedValue(true);
    const dismissScheduledRun = vi.fn().mockResolvedValue(true);
    const c = { scheduledRuns, startScheduledRun, dismissScheduledRun, state: { convs: [bot] } } as unknown as Controller;
    mount(<ScheduledRunsList c={c} bots={1} />);
    await tick();
    const oldStart = byText("Start");
    const oldDismiss = byText("Dismiss");
    act(() => {
      byText("Check scheduled runs")?.click();
      oldStart?.click();
      oldDismiss?.click();
    });
    expect(scheduledRuns).toHaveBeenCalledTimes(2);
    expect(startScheduledRun).not.toHaveBeenCalled();
    expect(dismissScheduledRun).not.toHaveBeenCalled();
    await act(async () => { finish([fresh]); });
    expect(document.body.textContent).toContain(fresh.label);
    await click(byText("Start"));
    expect(startScheduledRun).toHaveBeenCalledExactlyOnceWith(fresh.botId, fresh.id);
  });

  it("runs just one read for rapid checks or retries, and can check again", async () => {
    let finish!: (value: ScheduledRun[]) => void;
    const checking = new Promise<ScheduledRun[]>((resolve) => { finish = resolve; });
    const scheduledRuns = vi.fn().mockResolvedValue([]).mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(checking);
    const startScheduledRun = vi.fn(), dismissScheduledRun = vi.fn();
    const c = { scheduledRuns, startScheduledRun, dismissScheduledRun, state: { convs: [bot] } } as unknown as Controller;
    mount(<ScheduledRunsList c={c} bots={1} />);
    await tick();
    act(() => {
      const retry = byText("Retry scheduled runs");
      if (!retry) throw new Error("no Retry scheduled runs button");
      retry.click();
      retry.click();
    });
    expect(scheduledRuns).toHaveBeenCalledTimes(2);
    await act(async () => { finish([run]); });
    expect(document.body.textContent).toContain(run.label);
    act(() => {
      const check = byText("Check scheduled runs");
      if (!check) throw new Error("no Check scheduled runs button");
      check.click();
      check.click();
    });
    expect(scheduledRuns).toHaveBeenCalledTimes(3);
    expect(startScheduledRun).not.toHaveBeenCalled();
    expect(dismissScheduledRun).not.toHaveBeenCalled();
  });

  it("a scheduled run that fails to start says so next to it", async () => {
    const c = { scheduledRuns: async () => [run], startScheduledRun: vi.fn().mockRejectedValue(new Error("Scout is busy.")), dismissScheduledRun: vi.fn(), state: { convs: [bot] } } as unknown as Controller;
    mount(<ScheduledRunsList c={c} bots={1} />);
    await tick();
    await click(byText("Start"));
    await tick();
    expect(alertText()).toContain("Scout is busy.");
    expect(byText("Start")?.disabled).toBe(false);
  });

  it("a scheduled run that fails to be dismissed says so next to it", async () => {
    const c = { scheduledRuns: async () => [run], startScheduledRun: vi.fn(), dismissScheduledRun: vi.fn().mockRejectedValue(new Error("Could not drop it.")), state: { convs: [bot] } } as unknown as Controller;
    mount(<ScheduledRunsList c={c} bots={1} />);
    await tick();
    await click(byText("Dismiss"));
    await tick();
    expect(alertText()).toContain("Could not drop it.");
  });

  it("'May assign work' that fails to save says so and shows what is really saved", async () => {
    const c = { workTeam: () => true, setBotMayAssign: vi.fn().mockRejectedValue(new Error("Not allowed.")), setBotTakesWork: vi.fn() } as unknown as Controller;
    mount(<BotWorkSettings c={c} conv={{ ...bot, botTakesWork: true, botMayAssign: false } as Conversation} />);
    const box = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes("May assign work"))?.querySelector("input") as HTMLInputElement;
    await click(box);
    await tick();
    expect(alertText()).toContain("Not allowed.");
    expect(box.checked).toBe(false);
  });
});
