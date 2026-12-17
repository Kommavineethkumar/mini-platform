// @vitest-environment happy-dom
// The sub-agent viewer on screen: the Agents list in the inspector (a tree of rows, each opened in place and left with
// Back or Escape), the strip above the composer, and the transcript cards that name a sub-agent and lead to the list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { AgentsStrip } from "../src/ui/agents/AgentsStrip";
import { AgentViewContext } from "../src/ui/agents/view";
import { Chat } from "../src/ui/Chat";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { StepRow, SubagentCard } from "../src/ui/parts";

function stub() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    // The view is always showing here, so the SDK's visibility-aware timer is a plain interval.
    activeInterval: (fn: () => void, ms: number) => { const timer = setInterval(fn, ms); return () => clearInterval(timer); },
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
    activity: { list: async (): Promise<unknown[]> => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data };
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
const one = (sel: string, within: ParentNode = root) => within.querySelector<HTMLElement>(sel);
/** A value the test relies on being there; it fails by name when it is not. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}
const the = (sel: string, within: ParentNode = root) => must(one(sel, within), sel);
const nth = <T,>(list: readonly T[], i: number) => must(list[i], `item ${i}`);
const all = (sel: string, within: ParentNode = root) => [...within.querySelectorAll<HTMLElement>(sel)];
const text = (sel: string, within: ParentNode = root) => all(sel, within).map((el) => el.textContent?.trim() ?? "");
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const byLabel = (label: string, within: ParentNode = root) => all("[aria-label]", within).find((el) => el.getAttribute("aria-label") === label);
const row = (name: string) => all("button.ag-agent-open").find((b) => b.querySelector(".ag-agent-name")?.textContent === name);

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, action: "files.read.v1", ...o } as Step);

/**
 * A chat (the bot Scout) whose last run started: a researcher still going, which itself started an explorer that is done;
 * a delegate to the bot Relay, which failed; and a background helper that is done. The run is driven (its owner just reported).
 */
async function setup(o: { root?: Partial<Run>; empty?: boolean } = {}) {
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
  const steps: Step[] = o.empty ? [tool("plain")] : [
    tool("st_res", { title: "Look into the logs", status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub_res", subRole: "researcher" } as Partial<Step>),
    tool("st_bot", { title: "Ask Relay", status: "error", error: "Relay could not be reached", virtual: "delegate", subRunId: "sub_bot", subRole: `bot:${relay}` } as Partial<Step>),
  ];
  const r1 = run("r1", scout, {
    status: "running", endedAt: undefined, startedAt: Date.now() - 60_000, resume: { heartbeatAt: Date.now() } as Run["resume"], steps,
    ...(o.empty ? {} : { childJobs: [{ id: "job_1", parentRunId: "r1", runId: "sub_job", state: "done" as const, startedAt: 1000, endedAt: 2000, delivered: true }] }),
    ...o.root,
  });
  await c.store.saveRun(r1);
  await c.store.saveRun(run("sub_res", "sub_conv", {
    status: "running", endedAt: undefined, startedAt: Date.now() - 42_000, parentRunId: "r1", parentStepId: "st_res", rootConversationId: scout, title: "Look into the logs", model: "deep",
    steps: [tool("res_read", { title: "Read server.log", summary: "812 lines" }), tool("st_exp", { title: "Find the config", virtual: "delegate", subRunId: "sub_exp", subRole: "explore" } as Partial<Step>)],
    segments: [{ type: "text", text: "The **timeouts** start at 09:14." }],
  }));
  await c.store.saveRun(run("sub_exp", "sub_conv2", { parentRunId: "sub_res", parentStepId: "st_exp", rootConversationId: scout, title: "Find the config", model: "fast", startedAt: 1000, endedAt: 8000, segments: [{ type: "text", text: "It is in config/app.toml." }] }));
  await c.store.saveRun(run("sub_bot", relay, { status: "error", error: "Relay could not be reached", parentRunId: "r1", parentStepId: "st_bot", rootConversationId: scout, title: "Ask Relay about the outage" }));
  await c.store.saveRun(run("sub_job", "job_conv", { title: "Index the repo", parentRunId: "r1" }));
  await act(async () => { await c.loadRun("r1"); c.set({ conv: { ...must(c.state.conv), lastRunId: "r1" } }); });
  return { c, scout, relay, opened, steps };
}

/** The Agents list for the chat's last run, following the controller (the child runs are read as the list asks for them). */
async function panel(c: Controller) {
  const Host = () => { const s = useCtl(c); return <AgentsPanel c={c} s={s} run={s.runs.r1} />; };
  await act(() => render(<Host />, root));
  await settle();
  await settle();
}

describe("the Agents list", () => {
  it("says so when the run started no sub-agents", async () => {
    const { c } = await setup({ empty: true });
    await panel(c);
    expect(all(".ag-agent-row")).toHaveLength(0);
    expect(root.textContent).toContain("This run started no sub-agents.");
  });

  it("lists every sub-agent as a row: going ones first, each with a face, its state and its task, children under their parent", async () => {
    const { c } = await setup();
    await panel(c);
    expect(text(".ag-agents-list > li > .ag-agent-row .ag-agent-name")).toEqual(["Researcher", "Explore", "Relay", "Background helper"]);
    // The explorer sits in a list of its own under the researcher that started it.
    expect(text(".ag-agents-list .ag-agents-list .ag-agent-name")).toEqual(["Explore"]);
    expect(text(".ag-agent-state")).toEqual(["Working", "Done", "Failed", "Done"]);
    expect(one(".ag-agents-sum")?.textContent).toBe("1 working · 2 done · 1 failed");
    const rows = all(".ag-agent-row");
    expect(rows.map((r) => r.getAttribute("data-state"))).toEqual(["running", "done", "failed", "done"]);
    expect(nth(rows, 0).hasAttribute("data-going")).toBe(true);
    expect(nth(rows, 1).hasAttribute("data-going")).toBe(false);
    // Each row is a real button with a face: a tile for a role or a helper, the bot's own round face for a bot.
    expect(rows.every((r) => r.querySelector("button.ag-agent-open"))).toBe(true);
    expect(nth(rows, 0).querySelector(".ag-face .mini-bot")).not.toBeNull();
    expect(nth(rows, 3).querySelector('.ag-face[data-kind="helper"]')).not.toBeNull();
    // The second line: what it is doing, why it failed, or the task. The model's id is not on a row (it is in the
    // opened piece's technical details).
    expect(the(".ag-agent-l2", nth(rows, 0)).textContent).toBe("Find the config");
    expect(the(".ag-agent-l2", nth(rows, 1)).textContent).toBe("Find the config");
    expect(text(".ag-agent-l2").some((t) => /\b(deep|fast)\b/.test(t))).toBe(false);
    // The list holds a bot (Relay): its heading is true of both, the tab's own word.
    expect(the(".ag-agents-head .cap").textContent).toBe("Agents");
    expect(the(".ag-agents > .ag-agents-list").getAttribute("aria-label")).toBe("Agents of this run");
    // Room is kept at each row's end for the most actions a row shows (Stop and the trace while one goes), so they come
    // in beside the state on hover and never take its place.
    expect(the(".ag-agents").getAttribute("data-acts")).toBe("2");
    expect(the(".ag-agent-l2", nth(rows, 2)).textContent).toBe("Relay could not be reached");
    expect(the(".ag-agent-l2", nth(rows, 3)).textContent).toBe("Index the repo");
    // A going piece ticks; one that ended says how long it took.
    expect(the(".ag-agent-time", nth(rows, 0)).textContent).toMatch(/^4\ds$/);
    expect(the(".ag-agent-time", nth(rows, 1)).textContent).toBe("7s");
  });

  it("draws a delegate to a bot with that bot's face and name, never its raw role", async () => {
    const { c, relay } = await setup();
    await panel(c);
    const bot = must(must(row("Relay")).closest(".ag-agent-row"));
    expect(bot.querySelector(".mini-bot")).not.toBeNull();
    expect(bot.querySelector(".ag-face")?.getAttribute("data-shape")).toBe("round"); // a bot is round, not a tile
    expect(bot.querySelector(".mini-bot")?.classList.contains("ag-orb")).toBe(true); // the bot's own orb
    expect(bot.querySelector(".ag-face-mark")).toBeNull();
    expect(root.textContent).not.toContain("bot:");
    expect(root.textContent).not.toContain(relay);
  });

  it("stops a sub-agent that is going, and opens any sub-agent's trace", async () => {
    const { c, opened } = await setup();
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue(undefined as never);
    await panel(c);
    expect(all(".ag-agent-acts button").filter((b) => b.getAttribute("aria-label")?.startsWith("Stop")).map((b) => b.getAttribute("aria-label"))).toEqual(["Stop Researcher"]);
    await click(byLabel("Stop Researcher"));
    expect(stop).toHaveBeenCalledWith("sub_res");
    await click(byLabel("Open trace of Relay"));
    expect(opened.at(-1)).toEqual({ view: "run", params: { runId: "sub_bot" }, slot: "pane" });
  });

  it("pills what a sub-agent is only where its name does not say it: a bot is pilled, a role is not", async () => {
    const { c } = await setup();
    await panel(c);
    await click(row("Relay"));
    expect(text(".ag-agent-pills > *")[0]).toBe("Bot");
    // The role, the state, and the time beside the state.
    expect(text(".ag-agent-pills > *")).toHaveLength(3);
    expect(text(".ag-agent-pills > *")[1]).toBe("Failed");
    // The reason is said once, without a "Failed:" of its own.
    expect(the(".ag-agent-note[data-tone=\"danger\"]").textContent).not.toMatch(/^Failed/);
  });

  it("opens a sub-agent in place: who it is, how it went, its steps, its reply and whom it started", async () => {
    const { c } = await setup();
    await panel(c);
    await click(row("Researcher"));
    expect(all(".ag-agents-head")).toHaveLength(0);
    const detail = the(".ag-agent-detail");
    expect(detail.getAttribute("aria-label")).toBe("Sub-agent: Researcher");
    expect(the(".ag-agent-who .ag-agent-name", detail).textContent).toBe("Researcher");
    expect(one('.ag-agent-who .ag-face[data-size="lg"]', detail)).not.toBeNull();
    expect(the(".ag-agent-task", detail).textContent).toBe("Look into the logs");
    // The role is not said twice: a role's own sub-agent is named by it, so only the state is pilled.
    // The state is the pill, its time right after it (the time's tooltip names it), not a fact as well.
    expect(text(".ag-agent-pills > *", detail)[0]).toBe("Working");
    expect(the(".ag-agent-pills > .ag-agent-time", detail).textContent).toMatch(/^4\ds$/);
    expect(the(".ag-agent-pills > .ag-agent-time", detail).getAttribute("title")).toMatch(/^Working for 4\ds$/);
    // How many steps is said once, by the Steps heading, not as a fact above it too.
    expect(all(".ag-agent-detail > .ag-agent-facts", detail)).toHaveLength(0);
    expect(the('section[aria-label="Steps"] .cap', detail).textContent).toBe("Steps · 2");
    // Tokens and the model's id wait, closed, under Technical details: still there, never the main text.
    const tech = the("details.ag-agent-tech", detail) as HTMLDetailsElement;
    expect(tech.open).toBe(false);
    expect(the("summary", tech).textContent).toBe("Technical details");
    const techFacts = Object.fromEntries(all(".ag-agent-facts > div", tech).map((d) => [the("dt", d).textContent, the("dd", d).textContent]));
    expect(techFacts).toMatchObject({ Model: "deep" });
    // Its steps as the run view shows them, and its reply as formatted text.
    expect(text(".ag-agent-steps button.step .t", detail)).toEqual(["Read server.log · 812 lines", "Find the config"]);
    expect(the(".ag-agent-reply strong", detail).textContent).toBe("timeouts");
    // What it started is listed and opens in turn, with the way back up.
    expect(text('section[aria-label="Sub-agents it started"] .ag-agent-name', detail)).toEqual(["Explore"]);
    expect(document.activeElement?.textContent).toBe("Back to all agents");
    await click(all('section[aria-label="Sub-agents it started"] button.ag-agent-open')[0]);
    expect(the(".ag-agent-detail").getAttribute("aria-label")).toBe("Sub-agent: Explore");
    expect(text(".ag-agent-crumbs button")).toEqual(["Researcher"]);
    expect(the('.ag-agent-crumbs [aria-current="page"]').textContent).toBe("Explore");
    expect(the(".ag-agent-reply").textContent).toContain("It is in config/app.toml.");
    await click(one(".ag-agent-crumbs button"));
    expect(the(".ag-agent-detail").getAttribute("aria-label")).toBe("Sub-agent: Researcher");
  });

  it.each(["read failed", "record not available"] as const)("retries only the exact child’s steps after %s without moving selection", async issue => {
    const { c } = await setup();
    const load = c.store.getRun.bind(c.store);
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue(undefined as never);
    const send = vi.spyOn(c, "send");
    let finish!: () => void;
    const pending = new Promise<void>(r => { finish = r; });
    let exactReads = 0;
    const read = vi.spyOn(c.store, "getRun").mockImplementation(async (id) => {
      if (id !== "sub_res") return load(id);
      if (++exactReads === 1) {
        if (issue === "read failed") throw new Error("Storage briefly unavailable");
        return undefined;
      }
      await pending;
      return load(id);
    });
    try {
      await panel(c);
      await click(row("Researcher"));
      const steps = () => must(byLabel("Steps", the(".ag-agent-detail")));
      expect(steps().textContent).toContain("Couldn’t read this sub-agent’s steps.");
      expect(steps().textContent).not.toContain("Loading its steps");
      const retry = must(all("button", steps()).find(b => b.textContent === "Retry steps"));
      const heading = the(".cap", steps());
      const elsewhere = must(byLabel("Open trace of Researcher", the(".ag-agent-detail")));
      const usingKeyboard = issue === "read failed";
      (usingKeyboard ? retry : elsewhere).focus();
      const previouslyRead = read.mock.calls.map(([id]) => id);
      await act(() => { retry.click(); retry.click(); });
      expect(steps().textContent).toContain("Loading its steps");
      expect(read.mock.calls.slice(previouslyRead.length)).toEqual([["sub_res"]]);
      expect(retry.isConnected).toBe(false);
      expect(document.activeElement === (usingKeyboard ? heading : elsewhere)).toBe(true);
      await click(all("button").find(b => b.textContent === "Back to all agents"));
      await click(row("Relay"));
      await act(async () => { finish(); await pending; });
      await vi.waitFor(() => expect(c.state.runs.sub_res?.id).toBe("sub_res"));
      expect(the(".ag-agent-detail").getAttribute("aria-label")).toBe("Sub-agent: Relay");
      expect(the(".ag-agent-note").textContent).toContain("Relay could not be reached");

      await click(all("button").find(b => b.textContent === "Back to all agents"));
      await click(row("Researcher"));
      expect(steps().textContent).toContain("Read server.log");
      expect(the(".ag-agent-reply").textContent).toContain("timeouts");
      expect(steps().textContent).not.toContain("Retry steps");
      expect(exactReads).toBe(2);
      expect(stop).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally { finish(); }
  });

  it.each(["newer focus", "another run", "another controller"] as const)("does not restore a stale sub-agent row after %s", async scenario => {
    const oldRun = run("fixture-run-a", "fixture-chat", { steps: [
      tool("same-step", { virtual: "delegate", subRunId: "fixture-child-a", subRole: "researcher", title: "Review A" }),
    ] });
    const nextRun = run("fixture-run-b", "fixture-chat", { steps: [
      tool("same-step", { virtual: "delegate", subRunId: "fixture-child-b", subRole: "researcher", title: "Review B" }),
    ] });
    const childA = run("fixture-child-a", "fixture-chat", { title: "Review A", parentRunId: oldRun.id });
    const childB = run("fixture-child-b", "fixture-chat", { title: "Review B", parentRunId: nextRun.id });
    const runs = Object.fromEntries([oldRun, nextRun, childA, childB].map(r => [r.id, r]));
    const loadRun = vi.fn();
    let activeRun = oldRun;
    const create = () => ({
      mini: { context: { workspace: "fixture" }, settings: {} },
      loadRun,
      set: (patch: Pick<Controller["state"], "agentFocus">) => paint(activeRun, patch.agentFocus),
    });
    let ctl = create();
    const paint = (selected: Run, agentFocus?: Controller["state"]["agentFocus"]) => {
      activeRun = selected;
      const s = { runs, agentFocus, session: { running: false }, convs: [] } as unknown as Controller["state"];
      render(<AgentsPanel c={ctl as unknown as Controller} s={s} run={selected} />, root);
    };
    const outside = document.body.appendChild(document.createElement("textarea"));
    outside.value = "Stay in this local draft";
    const sameRow = () => the('button[data-agent-id="same-step"]');
    try {
      await act(() => paint(oldRun));
      const original = sameRow();
      original.focus();
      await click(original);
      const back = the(".ag-agent-back button");
      expect(document.activeElement).toBe(back);
      expect(the(".ag-agent-task").textContent).toBe("Review A");

      await act(() => {
        if (scenario === "newer focus") { back.click(); outside.focus(); }
        else if (scenario === "another run") paint(nextRun, { runId: oldRun.id, id: "same-step" });
        else { ctl = create(); paint(oldRun); }
      });
      const shown = sameRow();
      expect(shown.textContent).toContain(scenario === "another run" ? "Review B" : "Review A");
      expect(one(".ag-agent-detail")).toBeNull();
      expect(document.activeElement).toBe(scenario === "newer focus" ? outside : document.body);
      expect(outside.value).toBe("Stay in this local draft");
      expect(loadRun).not.toHaveBeenCalled();

      await click(shown);
      await click(the(".ag-agent-back button"));
      expect(document.activeElement).toBe(sameRow());
    } finally { outside.remove(); }
  });


  it("goes back with the button or Escape, and puts focus on the row that was opened", async () => {
    const { c } = await setup();
    await panel(c);
    await click(row("Relay"));
    expect(one(".ag-agent-detail")).not.toBeNull();
    expect(the('.ag-agent-note[data-tone="danger"]').textContent).toBe("Relay could not be reached");
    await click(all("button").find((b) => b.textContent === "Back to all agents"));
    expect(one(".ag-agent-detail")).toBeNull();
    expect(document.activeElement).toBe(row("Relay"));
    await click(row("Background helper"));
    await act(async () => { the(".ag-agent-detail").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(one(".ag-agent-detail")).toBeNull();
    expect(document.activeElement).toBe(row("Background helper"));
  });
});

describe("ids, helpers and waiting", () => {
  const kid = (subRunId: string, task: string) => ({ id: "t1", subRunId, task, status: "done" as const, startedAt: 1000, endedAt: 2000 });

  it("opens the right child when a run fanned out twice with the same task ids, and returns focus to its row", async () => {
    const steps = [tool("f1", { children: [kid("a1", "First round")] } as Partial<Step>), tool("f2", { children: [kid("a2", "Second round")] } as Partial<Step>)];
    const { c } = await setup({ root: { steps, childJobs: [] } });
    await panel(c);
    const rows = all("button.ag-agent-open");
    expect(rows.map((b) => b.dataset.agentId)).toEqual(["f1:t1", "f2:t1"]);
    await click(nth(rows, 1));
    expect(the(".ag-agent-task").textContent).toBe("Second round");
    await click(all("button").find((b) => b.textContent === "Back to all agents"));
    expect(document.activeElement).toBe(nth(all("button.ag-agent-open"), 1));
  });

  it("lists a delegate sent to the background once, in the list and in the strip", async () => {
    const steps = [tool("st_bg", { title: "Index the repo", status: "ok", virtual: "delegate", subRunId: "sub_job", subRole: "explore" } as Partial<Step>)];
    const { c } = await setup({ root: { steps, childJobs: [{ id: "job_1", parentRunId: "r1", runId: "sub_job", state: "running", startedAt: Date.now() - 5000, delivered: false }] } });
    const Host = () => { const s = useCtl(c); return <><AgentsStrip c={c} s={s} run={s.runs.r1} /><AgentsPanel c={c} s={s} run={s.runs.r1} /></>; };
    await act(() => render(<Host />, root));
    await settle();
    await settle();
    expect(text(".ag-agent-row .ag-agent-name")).toEqual(["Explore"]);
    expect(the(".ag-agents-sum").textContent).toBe("1 working");
    expect(the(".ag-strip-line").textContent).toBe("1 working");
    expect(all(".ag-strip-chip")).toHaveLength(1);
    expect(one('.ag-agent-row .ag-face[data-kind="helper"]')).not.toBeNull();
    // It can still be stopped from its row.
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue(undefined as never);
    await click(byLabel("Stop Explore"));
    expect(stop).toHaveBeenCalledWith("sub_job");
  });

  it("says a sub-agent blocked on the person is waiting for them, with its time; only a child not begun is queued", async () => {
    const steps = [
      tool("st_res", { title: "Look into the logs", status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub_ask", subRole: "researcher" } as Partial<Step>),
      tool("fan", { status: "running", endedAt: undefined, children: [{ id: "t1", subRunId: "", task: "Not begun", role: "explore", status: "waiting", startedAt: Date.now() }] } as Partial<Step>),
    ];
    const { c } = await setup({ root: { steps, childJobs: [] } });
    await c.store.saveRun(run("sub_ask", "ask_conv", { status: "waiting", endedAt: undefined, startedAt: Date.now() - 42_000, parentRunId: "r1", title: "Look into the logs", steps: [tool("q", { status: "waiting", endedAt: undefined, virtual: "ask" } as Partial<Step>)] }));
    const Host = () => { const s = useCtl(c); return <><AgentsStrip c={c} s={s} run={s.runs.r1} /><AgentsPanel c={c} s={s} run={s.runs.r1} /></>; };
    await act(() => render(<Host />, root));
    await settle();
    await settle();
    expect(text(".ag-agent-state")).toEqual(["Waiting for you", "Queued"]);
    // The summary says "1 waiting for you": the waiting row keeps its mark and its time, its word is read aloud only. The
    // queued row keeps its word.
    expect(all(".ag-agent-state").map((x) => x.classList.contains("visually-hidden"))).toEqual([true, false]);
    const rows = all(".ag-agent-row");
    expect(the(".ag-agent-time", nth(rows, 0)).textContent).toMatch(/^4\ds$/);
    expect(one(".ag-agent-time", nth(rows, 1))).toBeNull();
    expect(the(".mini-bot", nth(rows, 0)).getAttribute("data-state")).toBe("needs-you");
    expect(the(".mini-bot", nth(rows, 1)).getAttribute("data-state")).toBe("thinking");
    expect(all(".ag-strip-chip").map((b) => b.getAttribute("aria-label"))).toEqual(["Researcher: waiting for you. Open it", "Explore: queued. Open it"]);
    // The strip's summary already says "1 waiting for you": the waiting chip shows its face, name and time, not the words
    // again. The queued chip keeps its word. Its accessible name still says it.
    expect(text(".ag-strip-chip .ag-strip-state")).toEqual(["Queued"]);
    expect(one(".ag-strip-chip[data-state=\"waiting\"] .ag-strip-state")).toBeNull();
    expect(one(".ag-strip-chip[data-state=\"waiting\"] .ag-strip-name")?.textContent).toBe("Researcher");
    expect(one(".ag-strip-chip[data-state=\"waiting\"] .ag-strip-time")).not.toBeNull();
    await click(row("Researcher"));
    expect(text(".ag-agent-pills .mini-pill, .ag-agent-pills > *").some((t) => t === "Waiting for you")).toBe(true);
    const facts = Object.fromEntries(all(".ag-agent-facts > div").map((d) => [the("dt", d).textContent, the("dd", d).textContent]));
    expect(facts.Status).toBeUndefined();
    // One state (the pill) and its time beside it, not a second "Waiting for" row; the time's tooltip says what it is.
    expect(facts["Waiting for"]).toBeUndefined();
    expect(facts["Working for"]).toBeUndefined();
    expect(the(".ag-agent-pills > .ag-agent-time").textContent).toMatch(/^4\ds$/);
    expect(the(".ag-agent-pills > .ag-agent-time").getAttribute("title")).toMatch(/^Waiting for 4\ds$/);
    // In the opened piece nothing summarises it, so the pill says "Waiting for you" there.
    expect(all(".ag-agent-detail .visually-hidden").map((x) => x.textContent)).not.toContain("Waiting for you");
  });

  it("says waiting in the strip's count, its button's name and the list's header, with the attention dot", async () => {
    const steps = [tool("st_res", { title: "Look into the logs", status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub_ask", subRole: "researcher" } as Partial<Step>)];
    const { c } = await setup({ root: { steps, childJobs: [] } });
    await c.store.saveRun(run("sub_ask", "ask_conv", { status: "waiting", endedAt: undefined, startedAt: Date.now() - 5_000, parentRunId: "r1", title: "Look into the logs", steps: [tool("q", { status: "waiting", endedAt: undefined, virtual: "ask" } as Partial<Step>)] }));
    const Host = () => { const s = useCtl(c); return <><AgentsStrip c={c} s={s} run={s.runs.r1} /><AgentsPanel c={c} s={s} run={s.runs.r1} /></>; };
    await act(() => render(<Host />, root));
    await settle();
    await settle();
    expect(the(".ag-strip-line").textContent).toBe("1 waiting for you");
    expect(the(".ag-strip-open").getAttribute("aria-label")).toBe("Sub-agents: 1 waiting for you. Show all agents");
    expect(the(".ag-agents-sum").textContent).toBe("1 waiting for you");
    expect(one(".ag-strip-open .ag-attn-dot")?.getAttribute("aria-hidden")).toBe("true");
    expect(the(".ag-strip-chip").getAttribute("data-state")).toBe("waiting");
    expect(the(".ag-strip-chip .ag-strip-time").getAttribute("title")).toMatch(/^Waiting for \ds$/);
    expect(the(".ag-agent-row .ag-agent-time").getAttribute("title")).toMatch(/^Waiting for \ds$/);
  });
});

describe("the inspector's Agents tab", () => {
  it("labels the selected earlier sub-agent roster while the latest run details are unavailable", async () => {
    const { c, scout, opened } = await setup();
    const latest = "known-latest";
    const Host = () => { const s = useCtl(c); return <Inspector c={c} s={s} sheet />; };
    await act(() => {
      c.set({ conv: { ...must(c.state.conv), lastRunId: latest }, agentFocus: { runId: "r1" } });
      c.toggleInspector(true, "agents");
    });
    const load = vi.spyOn(c, "loadRun");
    await act(() => render(<Host />, root));
    const note = () => one('.ag-agents-earlier[role="note"]');
    const showLatest = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Show the latest run");
    expect(row("Relay")).toBeDefined();
    expect(showLatest()).toBeUndefined();
    expect(load.mock.calls.some(([id]) => id === latest)).toBe(false);
    expect(opened).toEqual([]);
    expect(note()?.textContent ?? "").toContain("Sub-agents of an earlier run.");
    expect(note()?.textContent).toContain("The latest run’s details aren’t available.");

    await act(() => { c.set({ runs: { ...c.state.runs, [latest]: run(latest, scout) } }); });
    expect(note()?.textContent ?? "").toContain("Sub-agents of an earlier run.");
    expect(note()?.textContent).not.toContain("aren’t available");
    expect(showLatest()).toBeDefined();
    expect(row("Relay")).toBeDefined();
    expect(load.mock.calls.some(([id]) => id === latest)).toBe(false);
  });


  it("comes after Run, counts the sub-agents the list holds, and shows the list", async () => {
    const { c } = await setup();
    const Host = () => { const s = useCtl(c); return <Inspector c={c} s={s} sheet />; };
    await act(async () => { c.toggleInspector(true, "agents"); });
    await act(() => render(<Host />, root));
    await settle();
    // The tab counts the rows the list shows.
    expect(text('[role="tab"]').slice(0, 3)).toEqual(["Run", `Agents · ${all(".ag-inspector-body .ag-agent-row").length}`, "Changes"]);
    expect(the('[role="tab"][aria-selected="true"]').textContent).toBe("Agents · 4");
    expect(text(".ag-inspector-body .ag-agents-list > li > .ag-agent-row .ag-agent-name")).toContain("Relay");
    // The Run tab no longer lists helpers as raw job ids.
    await act(async () => { c.toggleInspector(true, "run"); });
    expect(one('[aria-label="Child jobs"]')).toBeNull();
    expect(root.textContent).not.toContain("job_1");
  });

  it("still counts the list's rows when nothing is going, so the tab and the list agree", async () => {
    const { c } = await setup({ root: { status: "done", endedAt: 5000 } });
    await act(async () => { c.toggleInspector(true, "agents"); });
    await act(() => render(<Inspector c={c} s={c.state} sheet />, root));
    expect(text('[role="tab"]')[1]).toBe(`Agents · ${all(".ag-inspector-body .ag-agent-row").length}`);
    expect(one('[role="tab"] .ag-attn-dot')).toBeNull();
  });
});

describe("the strip above the composer", () => {
  async function strip(c: Controller, onOpen?: (focusId?: string) => void) {
    const Host = () => { const s = useCtl(c); return <AgentsStrip c={c} s={s} run={s.runs.r1} onOpen={onOpen} />; };
    await act(() => render(<Host />, root));
    await settle();
    await settle();
  }

  it("is not drawn for a run that started no one", async () => {
    const { c } = await setup({ empty: true });
    await strip(c);
    expect(one(".ag-strip")).toBeNull();
  });

  it("shows the faces and the count, and a chip for each sub-agent that is going", async () => {
    const { c } = await setup();
    await strip(c);
    const el = the(".ag-strip");
    expect(el.getAttribute("role")).toBe("group");
    expect(el.getAttribute("aria-label")).toBe("Sub-agents of this run");
    expect(the(".ag-strip-line").textContent).toBe("1 working · 2 done · 1 failed");
    // The chip carries the going piece's face: the button keeps its count and chevron, without a stack that repeats it.
    expect(one(".ag-strip-open .ag-face-stack")).toBeNull();
    expect(one(".ag-strip-open .ag-strip-line")).not.toBeNull();
    expect(one(".ag-strip-open .ag-attn-dot")).toBeNull();
    expect(text(".ag-strip-chip .ag-strip-name")).toEqual(["Researcher"]);
    expect(the(".ag-strip-chip .ag-strip-time").textContent).toMatch(/^4\ds$/);
    // The time is on show but not in the name: a label that changed each second would be read out each second.
    expect(the(".ag-strip-chip").getAttribute("aria-label")).toBe("Researcher: working. Open it");
  });

  it("has no chips once everything ended", async () => {
    const { c } = await setup({ root: { status: "done", endedAt: 5000 } });
    await strip(c);
    expect(one(".ag-strip")).not.toBeNull();
    expect(all(".ag-strip-chip")).toHaveLength(0);
    expect(the(".ag-strip-line").textContent).not.toContain("working");
    // With no chip to carry them, the faces are the stack's.
    expect(one(".ag-strip-open .ag-face-stack")).not.toBeNull();
  });

  it("opens the inspector on the Agents tab, and a chip opens that sub-agent there", async () => {
    const { c } = await setup();
    await strip(c);
    await click(one(".ag-strip-open"));
    expect(c.state.inspectorOpen).toBe(true);
    expect(c.state.inspectorTab).toBe("agents");
    expect(c.state.agentFocus).toEqual({ runId: "r1" });
    await click(one(".ag-strip-chip"));
    expect(c.state.agentFocus).toEqual({ runId: "r1", id: "st_res" });
  });

  it("calls onOpen instead when the host gives one", async () => {
    const { c } = await setup();
    const onOpen = vi.fn();
    await strip(c, onOpen);
    await click(one(".ag-strip-open"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith(undefined);
    // A chip names its sub-agent to the host.
    await click(one(".ag-strip-chip"));
    expect(onOpen).toHaveBeenLastCalledWith("st_res");
    expect(c.state.inspectorOpen).toBe(false);
  });

  it("sits above the composer of the chat, and its chip lands on that sub-agent in the inspector", async () => {
    const { c } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await settle();
    await settle();
    const order = all(".ag-strip, .composer").map((el) => el.className.split(" ")[0]);
    expect(order).toEqual(["ag-strip", "composer"]);
    await click(one(".ag-strip-chip"));
    await settle(60); // the inspector is loaded on demand
    expect(one('.ag-inspector [role="tab"][aria-selected="true"]')?.textContent).toBe("Agents · 4");
    expect(one(".ag-inspector .ag-agent-detail")?.getAttribute("aria-label")).toBe("Sub-agent: Researcher");
  });
});

describe("the transcript cards", () => {
  it("a delegate to a bot shows that bot's face and name, never a raw bot role", async () => {
    const { c, relay, steps } = await setup();
    await act(async () => { await c.loadRun("sub_bot"); });
    await act(() => render(<SubagentCard step={nth(steps, 1)} sub={c.state.runs.sub_bot} c={c} />, root));
    const card = the(".sub-card");
    expect(card.querySelector(".mini-bot")).not.toBeNull();
    expect(card.querySelector(".ag-face")?.getAttribute("data-shape")).toBe("round");
    expect(the(".sub-name", card).textContent).toBe("Relay");
    expect(card.textContent).not.toContain("bot:");
    expect(card.textContent).not.toContain(relay);
  });

  it("a sub-task shows a role tile and the role's name, and View leads to it in the Agents list", async () => {
    const { c, steps } = await setup();
    await act(async () => { await c.loadRun("sub_res"); });
    const seen: [string, string][] = [];
    await act(() => render(<AgentViewContext.Provider value={(runId, id) => { seen.push([runId, id]); }}><SubagentCard step={nth(steps, 0)} sub={c.state.runs.sub_res} c={c} /></AgentViewContext.Provider>, root));
    const card = the(".sub-card");
    expect(card.querySelector(".ag-face .mini-bot")).not.toBeNull();
    expect(the(".sub-name", card).textContent).toBe("Researcher");
    expect(card.hasAttribute("data-going")).toBe(true);
    // In the order they are drawn (no CSS `order`), so Tab meets them left to right and View, at the line's end, last.
    expect(text(".sub-acts button", card)).toEqual(["Cancel sub-agent", "Open trace", "View"]);
    expect(the(".sub-acts", card).lastElementChild?.textContent).toBe("View");
    await click(byLabel("View Researcher in the agents list", card));
    expect(seen).toEqual([["r1", "st_res"]]);
  });

  it("offers no View where there is no Agents list beside the card", async () => {
    const { c, steps } = await setup();
    await act(() => render(<SubagentCard step={nth(steps, 0)} c={c} />, root));
    expect(text(".sub-card button")).not.toContain("View");
    expect(text(".sub-card button")).toContain("Open trace");
  });

  it("a fan-out child shows a face and a readable name, and View leads to that child", async () => {
    const { c, relay } = await setup();
    const fan = tool("fan", { title: "Research in parallel", virtualKind: "fanout", children: [
      { id: "k1", subRunId: "sub_k1", task: "Look up A", role: "explore", status: "done", summary: "A is fine.", startedAt: 1000, endedAt: 3500 },
      { id: "k2", subRunId: "sub_k2", task: "Ask Relay", role: `bot:${relay}`, status: "running", startedAt: Date.now() },
    ] } as Partial<Step>);
    await c.store.saveRun(run("r2", must(c.state.conv).id, { steps: [fan] }));
    await act(async () => { await c.loadRun("r2"); });
    const seen: [string, string][] = [];
    await act(() => render(<AgentViewContext.Provider value={(runId, id) => { seen.push([runId, id]); }}><StepRow step={fan} c={c} /></AgentViewContext.Provider>, root));
    const kids = all(".fan-child");
    expect(kids.map((k) => the(".fan-name", k).textContent)).toEqual(["Explore", "Relay"]);
    expect(kids.map((k) => k.getAttribute("aria-label"))).toEqual(["Explore: Look up A", "Relay: Ask Relay"]);
    expect(nth(kids, 0).querySelector(".ag-face")).not.toBeNull();
    expect(nth(kids, 1).querySelector(".mini-bot")).not.toBeNull();
    expect(nth(kids, 0).querySelector(".ag-face")?.getAttribute("data-shape")).toBe("tile");
    expect(nth(kids, 1).querySelector(".ag-face")?.getAttribute("data-shape")).toBe("round");
    expect(nth(kids, 1).querySelector(".mini-bot")?.classList.contains("ag-orb")).toBe(true);
    expect(nth(kids, 0).querySelector(".mini-bot")?.classList.contains("ag-orb")).toBe(false);
    // The bot is working on this piece, whatever its own chat is doing: the shared dot says so.
    expect(nth(kids, 1).querySelector(".ag-face-state")?.getAttribute("data-state")).toBe("working");
    expect(the(".fan-card").textContent).not.toContain("bot:");
    // Open trace then View, as drawn: View ends the line and is the last tab stop of the child.
    expect(kids.map((k) => text(".fan-acts button", k))).toEqual([["Open trace", "View"], ["Open trace", "View"]]);
    await click(byLabel("View Relay in the agents list", nth(kids, 1)));
    expect(seen).toEqual([["r2", "fan:k2"]]);
  });

  it("View on a card inside a sub-agent's own steps leads to the run the person started, not to the sub-agent", async () => {
    const { c } = await setup();
    await act(async () => { await c.loadRun("sub_res"); await c.loadRun("sub_exp"); });
    const inner = must(c.state.runs.sub_res?.steps.find((x) => x.id === "st_exp"));
    const seen: [string, string][] = [];
    await act(() => render(<AgentViewContext.Provider value={(runId, id) => { seen.push([runId, id]); }}><SubagentCard step={inner} sub={c.state.runs.sub_exp} c={c} /></AgentViewContext.Provider>, root));
    await click(byLabel("View Explore in the agents list"));
    expect(seen).toEqual([["r1", "st_exp"]]);
    // And that lands on the explorer in the list, under the researcher that started it.
    await act(() => render(null, root));
    await act(async () => { c.openAgents({ runId: "r1", id: "st_exp" }); });
    const Host = () => { const s = useCtl(c); return <Inspector c={c} s={s} sheet />; };
    await act(() => render(<Host />, root));
    await settle();
    expect(the(".ag-agent-detail").getAttribute("aria-label")).toBe("Sub-agent: Explore");
    expect(text(".ag-agent-crumbs button")).toEqual(["Researcher"]);
  });
});
