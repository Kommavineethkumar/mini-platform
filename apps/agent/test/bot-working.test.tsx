// @vitest-environment happy-dom
// Work a bot started elsewhere, on screen (item F): the "Working on" strip under the bot's header, the bot reading
// as working while a piece is still going, the sub-task card that does not call a dead piece running, and the way
// back from an opened piece to the bot that started it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { BotWorking } from "../src/ui/bots/Working";
import { Chat } from "../src/ui/Chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { SubagentCard } from "../src/ui/parts";
import { RunView } from "../src/ui/RunView";

function stub() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async (_q: { actor?: string }): Promise<unknown[]> => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, toasts };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const one = (sel: string) => root.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const text = (sel: string) => all(sel).map((el) => el.textContent?.trim() ?? "");

/** A controller with two bots: Relay, then Scout (the open chat), and what the shell was asked to open. */
async function setup() {
  const s = stub();
  const opened: { view: string; params?: Record<string, unknown> }[] = [];
  s.mini.ui.openView = ((spec: { view: string; params?: Record<string, unknown> }) => { opened.push(spec); }) as never;
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  const relay = c.state.conv?.id ?? "";
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  const scout = c.state.conv?.id ?? "";
  return { c, ...s, opened, scout, relay };
}

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** A run Scout handed to Relay. One still going carries a report its owner made just now. */
const handed = (id: string, relay: string, scout: string, o: Partial<Run> = {}): Run => run(id, relay, {
  origin: "worker", triggerSource: `handoff:${scout}`,
  ...(o.status === "running" ? { endedAt: undefined, startedAt: Date.now() - 5000, resume: { heartbeatAt: Date.now() } as Run["resume"] } : {}),
  ...o,
});

/** The strip for the open chat, following the controller. */
async function strip(c: Controller) {
  const Host = () => { const s = useCtl(c); return s.conv?.bot ? <BotWorking c={c} s={s} conv={s.conv} /> : null; };
  await act(() => render(<Host />, root));
  await settle(); // the handed-over runs are read
}

describe("the strip of work a bot started elsewhere", () => {
  it("is not drawn for a bot that started nothing", async () => {
    const { c } = await setup();
    await strip(c);
    expect(one(".bot-working")).toBeNull();
  });

  it("lists a piece that is going: what it is, who is doing it, and its state in words", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Escalate the outage" }));
    await strip(c);
    expect(one(".bot-working")?.getAttribute("aria-label")).toBe("Work Scout started elsewhere");
    expect(one(".bot-working-head")?.textContent).toBe("Working on");
    expect(text(".bot-working-item .bot-working-title")).toEqual(["Escalate the outage"]);
    expect(text(".bot-working-item .bot-working-who")).toEqual(["Handed to Relay"]);
    expect(text(".bot-working-item .bot-working-state")).toEqual(["Running"]);
    expect(one(".bot-working-item")?.getAttribute("data-state")).toBe("running");
    expect(one(".bot-working-item .mini-bot")).not.toBeNull(); // Relay's avatar
  });

  it("keeps known handoff work on a failed refresh and clears it on a confirmed empty read", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Recorded handoff" }));
    await strip(c);
    expect(text(".bot-working-item .bot-working-title")).toEqual(["Recorded handoff"]);
    const read = vi.spyOn(c.store, "listRuns").mockRejectedValueOnce(new Error("Storage temporarily unavailable"));
    await act(async () => { await c.loadBotStarted(); });
    expect(read).toHaveBeenCalled();
    expect(text(".bot-working-item .bot-working-title")).toEqual(["Recorded handoff"]);
    read.mockResolvedValueOnce([]);
    await act(async () => { await c.loadBotStarted(); });
    expect(one(".bot-working")).toBeNull();
  });

  it("opens the piece's run when it is chosen", async () => {
    const { c, scout, relay, opened } = await setup();
    await c.store.saveRun(handed("run_h", relay, scout, { status: "running" }));
    await strip(c);
    await act(async () => { one("button.bot-working-open")?.click(); });
    expect(opened).toEqual([{ view: "run", params: { runId: "run_h" }, slot: "pane" }]);
  });

  it("folds pieces that ended into a count, which opens to list them with how each ended", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(handed("run_a", relay, scout, { title: "First", startedAt: 1000, endedAt: 2000 }));
    await c.store.saveRun(handed("run_b", relay, scout, { title: "Second", status: "error", error: "The model went away", startedAt: 3000, endedAt: 4000 }));
    await strip(c);
    expect(one(".bot-working-head")).toBeNull(); // nothing is going
    expect(all(".bot-working-item")).toHaveLength(0);
    const more = one("button.bot-working-more");
    expect(more?.textContent).toBe("2 ended · 1 did not finish");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { more?.click(); });
    expect(one("button.bot-working-more")?.getAttribute("aria-expanded")).toBe("true");
    expect(text(".bot-working-item .bot-working-title")).toEqual(["Second", "First"]);
    expect(text(".bot-working-item .bot-working-state")).toEqual(["Failed", "Done"]);
  });

  it("does not list as going a piece whose owner stopped reporting, and says it is lost", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(handed("run_dead", relay, scout, { status: "running", resume: { heartbeatAt: 1000 } as Run["resume"] }));
    await strip(c);
    expect(one(".bot-working-head")).toBeNull();
    expect(one("button.bot-working-more")?.textContent).toBe("1 ended · 1 did not finish");
    await act(async () => { one("button.bot-working-more")?.click(); });
    expect(text(".bot-working-item .bot-working-state")[0]).not.toBe("Running");
  });

  it("keeps the newest few of a long list and says how many more there are", async () => {
    const { c, scout, relay } = await setup();
    for (let i = 0; i < 11; i++) await c.store.saveRun(handed(`run_${i}`, relay, scout, { title: `Piece ${i}`, startedAt: 1000 * (i + 1), endedAt: 1000 * (i + 1) + 500 }));
    await strip(c);
    await act(async () => { one("button.bot-working-more")?.click(); });
    expect(all(".bot-working-item")).toHaveLength(8);
    expect(text(".bot-working-item .bot-working-title")[0]).toBe("Piece 10");
    expect(one(".bot-working-earlier")?.textContent).toBe("and 3 earlier");
  });

  it("sits under the header of the bot's chat, where the bot reads as working while the piece is going", async () => {
    const { c, scout, relay } = await setup();
    await c.store.saveRun(handed("run_h", relay, scout, { status: "running", title: "Escalate the outage" }));
    await act(() => render(<Chat c={c} />, root));
    await settle();
    await act(async () => { await c.loadBotStarted(); });
    expect(one(".bot-presence-state")?.textContent).toBe("1 task running");
    expect(one(".bot-presence .mini-bot")?.getAttribute("data-state")).toBe("working");
    expect(text(".bot-working-item .bot-working-title")).toEqual(["Escalate the outage"]);
    const order = all(".bot-presence, .bot-working").map((el) => el.className.split(" ")[0]);
    expect(order).toEqual(["bot-presence", "bot-working"]);
  });
});

describe("the sub-task card", () => {
  const step: Step = { id: "st1", kind: "tool", title: "Look into the logs", status: "running", startedAt: 1000, virtual: "delegate", subRunId: "sub_1", subRole: "researcher" } as Step;

  async function card(parent: Partial<Run>) {
    const { c, scout } = await setup();
    await c.store.saveRun(run("r1", scout, { steps: [step], ...parent }));
    await c.store.saveRun(run("sub_1", "sub_conv", { status: "running", endedAt: undefined, parentRunId: "r1", parentStepId: "st1", rootConversationId: scout, title: "Look into the logs" }));
    await act(async () => { await c.loadRun("r1"); await c.loadRun("sub_1"); });
    const Host = () => { const s = useCtl(c); return <SubagentCard step={step} sub={s.runs.sub_1} c={c} />; };
    await act(() => render(<Host />, root));
    return c;
  }

  it("says a piece is working while the run that started it is going", async () => {
    await card({ status: "running", endedAt: undefined, resume: { heartbeatAt: Date.now() } as Run["resume"] });
    expect(one(".sub-card")?.textContent).toContain("Working");
    expect(text(".sub-card button")).toContain("Cancel sub-agent");
  });

  it("distinguishes an unreadable starting run from a lost sub-task and retries only the read", async () => {
    const { c, scout, mini } = await setup();
    const starter = run("starter", scout, { status: "running", endedAt: undefined,
      resume: { heartbeatAt: Date.now() } as Run["resume"] });
    const sub = run("sub_1", "sub_conv", {
      status: "running", endedAt: undefined, parentRunId: starter.id, parentStepId: step.id,
      rootConversationId: scout, title: "Tidy the draft notes",
    });
    await c.store.saveRun(starter);
    let reads = 0, refuse: (() => void) | undefined, finish: (() => void) | undefined;
    const saved = c.store.getRun.bind(c.store);
    vi.spyOn(c.store, "getRun").mockImplementation(async (id) => {
      if (id !== starter.id) return saved(id);
      if (++reads === 1) return new Promise<never>((_, reject) => { refuse = () => reject(new Error("Temporary read failure")); });
      await new Promise<void>((resolve) => { finish = resolve; });
      return saved(id);
    });
    const load = vi.spyOn(c, "loadRun");
    const invoke = vi.spyOn(mini, "invoke");
    const stop = vi.spyOn(c, "requestStop");
    const Host = () => { useCtl(c); return <SubagentCard step={step} sub={sub} c={c} />; };
    await act(() => render(<Host />, root));
    await vi.waitFor(() => expect(reads).toBe(1));
    const first = load.mock.results[0];
    if (!refuse || first?.type !== "return") throw new Error("Expected the original read to be pending");
    await act(async () => { refuse?.(); await first.value; });
    expect(one(".sub-state")?.textContent).toBe("Status unconfirmed");
    expect(one(".sub-lost")).toBeNull();
    expect(text(".sub-card button")).toContain("Open trace");
    expect(text(".sub-card button")).not.toContain("Cancel sub-agent");

    const retry = all(".sub-card button").find((button) => button.textContent?.trim() === "Retry status");
    if (!retry) throw new Error("Missing Retry status");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(one(".sub-state")?.textContent).toBe("Checking status…");
    await act(() => { finish?.(); });
    await vi.waitFor(() => expect(one(".sub-state")?.textContent).toBe("Working"));
    expect(text(".sub-card button")).toContain("Cancel sub-agent");
    expect(text(".sub-card button")).not.toContain("Retry status");
    expect(load.mock.calls).toEqual([[starter.id], [starter.id]]);
    expect(invoke).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
  });

  it("says a piece is lost when the run that started it ended and it never reported back", async () => {
    await card({ status: "done" });
    expect(one(".sub-card")?.textContent).not.toContain("Working");
    expect(one(".sub-card")?.textContent).toContain("Lost");
    expect(one(".sub-card .sub-lost")?.textContent).toBe("The run that started it ended before it reported back.");
    expect(text(".sub-card button")).not.toContain("Cancel sub-agent");
    expect(text(".sub-card button")).toContain("Open trace");
  });
});

describe("the way back from an opened piece", () => {
  async function page(c: Controller, r: Run) {
    await c.store.saveRun(r);
    await act(() => render(<RunView c={c} runId={r.id} />, root));
    await settle();
    await settle();
  }
  const click = async (el: HTMLElement | null) => { if (!el) throw new Error("Nothing to click"); await act(async () => { el.click(); }); };

  it("a run handed over by a bot leads back to that bot's chat, under its avatar", async () => {
    const { c, scout, relay, opened } = await setup();
    await page(c, handed("run_h", relay, scout));
    const back = one("button.run-started");
    expect(back?.textContent).toBe("Handed over by Scout");
    expect(back?.querySelector(".mini-bot")).not.toBeNull();
    await click(back);
    expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
  });

  it("a sub-task's run says which bot started it and leads back to that bot's chat", async () => {
    const { c, scout, opened } = await setup();
    await page(c, run("sub_1", "sub_conv", { parentRunId: "r1", parentStepId: "st1", rootConversationId: scout }));
    const back = one("button.run-started");
    expect(back?.textContent).toBe("Started by Scout");
    expect(back?.querySelector(".mini-bot")).not.toBeNull();
    await click(back);
    expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
  });

  it("Open chat on a sub-task's run opens the chat it belongs to, not the sub-task's own", async () => {
    const { c, scout, opened } = await setup();
    await page(c, run("sub_1", "sub_conv", { parentRunId: "r1", rootConversationId: scout }));
    await click(all("button").find((b) => b.textContent?.trim() === "Open chat") ?? null);
    expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: scout } }]);
  });

  it("a sub-task of a plain chat's run leads back to the run that started it", async () => {
    const { c, opened } = await setup();
    await c.store.saveConversation({ id: "conv_plain", title: "Notes", createdAt: 1, updatedAt: 1, items: [], history: [] } as never);
    await page(c, run("sub_2", "sub_conv2", { parentRunId: "r9", rootConversationId: "conv_plain" }));
    const back = one("button.run-started");
    expect(back?.textContent).toBe("Started by another run");
    expect(back?.querySelector(".mini-bot")).toBeNull();
    await click(back);
    expect(opened).toEqual([{ view: "run", params: { runId: "r9" }, slot: "pane" }]);
  });

  it("an ordinary run has no way back to offer", async () => {
    const { c, scout } = await setup();
    await page(c, run("run_1", scout));
    expect(one("button.run-started")).toBeNull();
    expect(one(".run-started")?.textContent).toBe("Asked by you");
  });
});
