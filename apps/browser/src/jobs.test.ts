// Jobs from the address field against a fake Agent: started, followed, answered, stopped, failed, and found again after a restart.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOBS_AT_ONCE, PRIVATE_JOB, jobPrompt, jobSource, type Job } from "./core/jobs";

const KEY = "browser.jobs";
const store = new Map<string, unknown>();
const handlers = new Map<string, (e: unknown) => void>();
const S = {
  tabs: signal<{ tabs: Record<string, unknown>[]; activeId: string | null }>({ tabs: [], activeId: "mine" }),
  activeTab: signal<Record<string, unknown>>({ id: "mine", url: "https://news.example/", private: false, agent: false }),
  allHistory: signal<Record<string, unknown>[]>([]), agentSteps: signal<Record<string, { text: string; at: number }>>({}),
  visible: true, closed: [] as string[], island: [] as unknown[][],
};
/** The Agent: its runs by id, and the asks that wait for an answer. */
const agent = { runs: [] as Record<string, unknown>[], asks: [] as { input: unknown; answer(v: unknown): void; fail(e: unknown): void }[], cancelled: [] as string[] };
const ui = { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() };
const notice = vi.fn(async () => {});

vi.mock("./live", () => ({ agentSteps: S.agentSteps }));
vi.mock("./tabActions", () => ({ closeTab: async (id: string) => { S.closed.push(id); return true; } }));
let n = 0;
vi.mock("./state", () => ({ activeTab: S.activeTab, tabs: S.tabs, allHistory: S.allHistory, flushHistory: async () => {}, uid: (p: string) => `${p}${++n}` }));
vi.mock("./mini", () => ({
  isVisible: () => S.visible,
  mini: {
    app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, ui, notify: { toast: notice },
    activities: {
      start: async (a: unknown) => { S.island.push(["start", a]); }, update: async (_i: string, a: unknown) => { S.island.push(["update", a]); }, end: async (_i: string, a: unknown) => { S.island.push(["end", a]); },
      onAction: (f: (e: unknown) => void) => { handlers.set("action", f); return () => {}; }, onDismiss: () => () => {},
    },
    on: (name: string, f: (e: unknown) => void) => { handlers.set(name, f); return () => {}; },
    activeInterval: () => () => {},
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); } },
    cap: async (_c: string, _op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { value: unknown } }) => {
      const same = a.expected.present ? JSON.stringify(store.get(a.key)) === JSON.stringify(a.expected.value) : !store.has(a.key);
      if (same) store.set(a.key, JSON.parse(JSON.stringify(a.replacement.value)));
      return { swapped: same };
    },
    call: async (action: string, input: { task: string }) => {
      if (action === "agent.ask.v1") return new Promise((answer, fail) => { agent.asks.push({ input, answer, fail }); });
      if (action === "agent.runs.list.v1") return { runs: agent.runs };
      if (action === "agent.run.cancel.v1") { agent.cancelled.push(input.task); return { cancelled: true }; }
      const run = agent.runs.find((r) => r.id === input.task);
      if (!run) throw Object.assign(new Error("There is no run."), { code: "not_found" });
      return { runId: run.id, conversationId: run.conversationId, status: run.status, text: run.text, error: run.error, card: run.card };
    },
  },
}));

const J = await import("./jobs");
const settled = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const only = () => J.jobs.value[0] as Job;
const saved = () => store.get(KEY) as Job[];
/** Start a job and let the Agent take it. */
async function begin(words = "find the clinic's opening hours", runId = "run_1") {
  expect(await J.startJob(words)).toBe(true);
  await settled();
  agent.runs.push({ id: runId, conversationId: `chat_${runId}`, status: "running", triggerSource: jobSource(only().id), card: { current: -1, steps: [] } });
  await J.lookAtJobs();
  return only();
}
const agentTab = (id: string, run: string, over: Record<string, unknown> = {}) => ({ id, url: "https://clinic.example/", agent: true, pinned: false, private: false, lastActive: 1, run: { id: run }, ...over });

beforeEach(() => {
  store.clear(); handlers.clear();
  J.resetJobsForTests();
  Object.assign(S, { visible: true, closed: [], island: [] });
  S.tabs.value = { tabs: [], activeId: "mine" }; S.allHistory.value = []; S.agentSteps.value = {};
  S.activeTab.value = { id: "mine", url: "https://news.example/", private: false, agent: false };
  Object.assign(agent, { runs: [], asks: [], cancelled: [] });
  vi.clearAllMocks();
});
afterEach(settled);

describe("a job from the address field", () => {
  it("asks the Agent in the person's words and says which run is its own", async () => {
    const job = await begin("find the hours");
    expect(agent.asks[0]?.input).toEqual({ prompt: jobPrompt("find the hours"), triggerSource: jobSource(job.id) });
    expect(job).toMatchObject({ state: "working", runId: "run_1", chatId: "chat_run_1" });
    expect(saved()[0]).toEqual(job);
  });

  it("keeps the answer with the pages it opened, and closes the tabs it worked in", async () => {
    const job = await begin();
    S.tabs.value = { activeId: "seen", tabs: [agentTab("a", "run_1"), agentTab("seen", "run_1"), agentTab("held", "run_1", { control: "person" }), agentTab("other", "run_9"), { id: "mine", agent: false }] };
    S.allHistory.value = [
      { url: "https://clinic.example/hours", title: "Hours", by: "agent", run: "run_1", visitedAt: 1 },
      { url: "https://else.example/", title: "Someone else's", by: "agent", run: "run_9", visitedAt: 2 },
      { url: "https://mine.example/", title: "The person's", by: "you", visitedAt: 3 },
    ];
    agent.asks[0]?.answer({ text: "Open 9 to 5.\nPages:\nhttps://clinic.example/hours\nhttps://mine.example/", status: "done", runId: "run_1", conversationId: "chat_run_1" });
    await settled();
    expect(only()).toMatchObject({ id: job.id, state: "done", answer: "Open 9 to 5.", pages: [{ url: "https://clinic.example/hours", title: "Hours" }], cited: true });
    expect(saved()[0]).toEqual(only());
    expect(S.closed).toEqual(["a"]);
    expect(notice).not.toHaveBeenCalled();
    expect(S.island.at(-1)).toEqual(["end", { dismissAfterMs: 0 }]);
  });

  it("tells the person elsewhere in Mini, without the words", async () => {
    await begin("a private matter of mine");
    S.visible = false;
    agent.asks[0]?.answer({ text: "Yes.", status: "done", runId: "run_1" });
    await settled();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(S.island.at(-1)).toMatchObject(["end", { final: { title: "Your answer is ready" } }]);
    expect(JSON.stringify([notice.mock.calls, S.island])).not.toContain("private matter");
  });

  it("is never started from a private tab, and nothing is kept", async () => {
    S.activeTab.value = { id: "p", url: "https://a.example/", private: true };
    expect(await J.startJob("find the hours")).toBe(false);
    expect(ui.toast).toHaveBeenCalledWith(PRIVATE_JOB);
    expect(store.size).toBe(0);
    expect(agent.asks).toHaveLength(0);
  });

  it("runs only a few at once", async () => {
    for (let i = 0; i < JOBS_AT_ONCE; i++) expect(await J.startJob(`job number ${i}`)).toBe(true);
    expect(await J.startJob("one more")).toBe(false);
    expect(ui.toast).toHaveBeenCalledWith(J.BUSY_JOBS);
    await settled();
    expect(agent.asks).toHaveLength(JOBS_AT_ONCE);
  });

  it("says what it is doing, and when it waits for the person", async () => {
    const job = await begin();
    S.tabs.value = { activeId: "mine", tabs: [agentTab("a", "run_1")] };
    S.agentSteps.value = { a: { text: "Reading the page", at: 5 }, zz: { text: "Another run's step", at: 9 } };
    expect(J.jobLine(job)).toBe("Reading the page");
    expect(J.jobTab(job)).toBe("a");
    Object.assign(agent.runs[0] ?? {}, { status: "waiting", card: { waiting: true, current: 0, steps: [{ title: "Book" }] } });
    await J.lookAtJobs();
    expect(J.jobLine(job)).toBe("It needs your answer to go on.");
  });

  it("goes on in the chat the job has, and nowhere without one", () => {
    J.openJobChat({});
    expect(ui.openView).not.toHaveBeenCalled();
    J.openJobChat({ chatId: "c1" });
    expect(ui.openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "panel", slot: "pane", params: { conversationId: "c1" } });
  });

  it("counts a helper's tabs and pages as the job's", async () => {
    const job = await begin();
    agent.runs.push({ id: "run_2", conversationId: "x", status: "running", parentRunId: "run_1" });
    await J.lookAtJobs();
    expect(J.jobOfRun("run_2")?.id).toBe(job.id);
    expect(J.jobOfRun("run_9")).toBeUndefined();
  });

  it("knows its run from the first page it opens, before the next look", async () => {
    await J.startJob("find the hours");
    await settled();
    agent.runs.push({ id: "run_1", conversationId: "c", status: "running", triggerSource: jobSource(only().id) }, { id: "run_9", conversationId: "d", status: "running" });
    expect(await J.isJobRun("run_9")).toBe(false);
    expect(await J.isJobRun("run_1")).toBe(true);
    expect(await J.isJobRun(undefined)).toBe(false);
  });
});

describe("stopping a job", () => {
  it("stops its run, once, and puts the card away when it has ended", async () => {
    const job = await begin();
    await J.stopJob(job.id);
    await J.stopJob(job.id);
    await J.lookAtJobs();
    expect(agent.cancelled).toEqual(["run_1"]);
    expect(J.jobLine(only())).toBe("Stopping…");
    agent.asks[0]?.answer({ text: "", status: "stopped", runId: "run_1" });
    await settled();
    expect(only()).toMatchObject({ state: "stopped", seen: true });
    expect(only().stopping).toBeUndefined();
  });

  it("stops a run that is only found after Stop was pressed", async () => {
    await J.startJob("find the hours");
    await settled();
    const job = only();
    await J.stopJob(job.id);
    expect(agent.cancelled).toEqual([]);
    agent.runs.push({ id: "run_1", conversationId: "c", status: "running", triggerSource: jobSource(job.id) });
    await J.lookAtJobs();
    expect(agent.cancelled).toEqual(["run_1"]);
  });

  it("goes for the whole job when Stop is pressed on one of its tabs, and leaves other runs alone", async () => {
    await begin();
    J.stopJobOfRun("run_9");
    J.stopJobOfRun(undefined);
    J.stopJobOfRun("run_1");
    await settled();
    expect(agent.cancelled).toEqual(["run_1"]);
  });
});

describe("a job that does not work out", () => {
  it("says why, and leaves its tabs to look at", async () => {
    await begin();
    S.tabs.value = { activeId: "mine", tabs: [agentTab("a", "run_1")] };
    Object.assign(agent.runs[0] ?? {}, { status: "error", error: "No model is set up. Add one in Settings › Agent › Models." });
    agent.asks[0]?.fail(Object.assign(new Error("No model is set up. Add one in Settings › Agent › Models."), { code: "upstream_error" }));
    await settled();
    expect(only()).toMatchObject({ state: "failed", problem: "No model is set up. Add one in Settings › Agent › Models." });
    expect(S.closed).toEqual([]);
  });

  it("names the Agent when it is not there", async () => {
    await J.startJob("find the hours");
    await settled();
    agent.asks[0]?.fail(Object.assign(new Error("Unknown action agent.ask.v1"), { code: "not_found" }));
    await settled();
    expect(only()).toMatchObject({ state: "failed", problem: "Mini’s Agent is turned off or not installed." });
  });

  it("goes on when only the call failed and the run did not", async () => {
    await begin();
    agent.asks[0]?.fail(new TypeError("Failed to fetch"));
    await settled();
    expect(only().state).toBe("working");
    Object.assign(agent.runs[0] ?? {}, { status: "done", text: "Open 9 to 5." });
    await J.lookAtJobs();
    await settled();
    expect(only()).toMatchObject({ state: "done", answer: "Open 9 to 5." });
  });

  it("starts again with the same words, and the old card goes", async () => {
    const job = await begin("find the hours");
    agent.asks[0]?.answer({ text: "", status: "done", runId: "run_1" });
    await settled();
    expect(only().state).toBe("failed");
    await J.tryAgain(only());
    await settled();
    expect(J.jobs.value).toHaveLength(1);
    expect(only()).toMatchObject({ ask: "find the hours", state: "working" });
    expect(only().id).not.toBe(job.id);
  });
});

describe("after the Browser was closed and opened again", () => {
  const working = (over: Partial<Job> = {}): Job => ({ id: "old", ask: "find the hours", state: "working", startedAt: Date.now() - 200_000, ...over });

  it("takes up a job whose run went on", async () => {
    store.set(KEY, [working({ runId: "run_1" })]);
    agent.runs.push({ id: "run_1", conversationId: "chat_1", status: "done", text: "Open 9 to 5." });
    const stop = J.startJobs();
    await settled(); await settled();
    expect(only()).toMatchObject({ state: "done", answer: "Open 9 to 5.", chatId: "chat_1" });
    stop();
  });

  it("says so when the Agent never took it, or no longer knows it", async () => {
    store.set(KEY, [working(), working({ id: "gone", runId: "run_7" })]);
    const stop = J.startJobs();
    await settled(); await settled();
    expect(J.jobs.value.map((j) => [j.state, j.problem])).toEqual([["failed", "Mini was closed before this was finished."], ["failed", "Mini was closed before this was finished."]]);
    stop();
  });

  it("writes nothing over a list it cannot read", async () => {
    store.set(KEY, { odd: true });
    await J.loadJobs();
    expect(J.jobsStatus.value).toBe("unavailable");
    expect(await J.startJob("find the hours")).toBe(false);
    expect(store.get(KEY)).toEqual({ odd: true });
  });
});
