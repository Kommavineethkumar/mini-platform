// @vitest-environment happy-dom
// "What do you want to do?": the first card of a new Dashboard, from its goals to stepping back and going away.
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { START_GOALS } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import { modal } from "../src/ui/ctx";
import { SETUP_DISMISSED_KEY, SETUP_PROGRESS_KEY } from "../src/core/setup";
import { cardGoals, goalOpens, nextGoal, underWay } from "../src/core/firstCard";
import type { ActivityRow, HostApi } from "../src/client";
import { DOC_KEY } from "../src/core/doc";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); modal.value = null; });

const ALL = ["notes", "schedule", "teamboard", "reader", "browser", "focus", "canvas", "editor", "terminal", "builder", "agent"].map((x) => `dev.mini.${x}`);
const agentDid: ActivityRow = { id: "a", at: Date.now(), kind: "action", summary: "a", result: "ok", actorKind: "agent" };
const card = () => root.querySelector<HTMLElement>("section.fc");
const goals = () => [...root.querySelectorAll<HTMLElement>(".fc-goal")].map((g) => g.dataset.goal);
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const press = async (b: Element | null | undefined) => { assert(b instanceof HTMLElement, "nothing to press"); await act(() => { b.click(); }); await settle(); };
const stores: Store[] = [];
afterEach(() => { for (const s of stores.splice(0)) s.dispose(); });

async function mount(o: { apps?: string[]; model?: boolean; kv?: Map<string, unknown>; activity?: ActivityRow[]; ask?: HostApi["askAgent"] } = {}) {
  const m = o.kv ?? new Map<string, unknown>();
  if (!m.has(DOC_KEY)) m.set(DOC_KEY, { v: 1, items: [{ id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" }], customs: {}, edited: false, seeded: [] });
  const openView = vi.fn();
  const host: HostApi = {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; }, async invokePerson() { return {}; },
    async invokeRead(action) { if (action !== "agent.ready.v1") return {}; if (o.model === undefined) throw new Error("no such action"); return { model: o.model }; },
    async activity() { return o.activity ?? []; }, async requests() { return { ok: true, requests: [] }; },
    async summary() { const ids = o.apps ?? ALL; return { count: ids.length, apps: ids.map((id) => ({ id, name: id })), sessions: null, source: "apps" }; },
    appIconUrl: () => "", openView, askAgent: o.ask ?? (async () => "intent"), toast: vi.fn(),
  };
  const s = new Store({ host, kv: { async get(k) { return m.get(k) ?? null; }, async set(k, v) { m.set(k, v); } }, inOrg: () => false });
  stores.push(s);
  await s.load();
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return { s, m, openView };
}

describe("what it offers", () => {
  it("offers the goals whose apps are here, then the ones that need an app first", () => {
    expect(cardGoals(ALL).slice(0, 4).every((g) => !g.gets)).toBe(true);
    const few = cardGoals(["dev.mini.browser", "dev.mini.editor", "dev.mini.terminal", "dev.mini.notes"]);
    expect(few.slice(0, 4).map((g) => [g.goal.id, g.gets])).toEqual([["write", undefined], ["research", undefined], ["code", undefined], ["week", "dev.mini.schedule"]]);
    expect(goalOpens(few[3])).toEqual({ app: "core", view: "library", params: { tab: "apps", show: "dev.mini.schedule", goal: "week" } });
  });
  it("offers nothing that begins something for the team to somebody who may only look there", async () => {
    const { s } = await mount();
    expect(goals()).toContain("project");
    await act(() => { s.mayWrite.value = false; });
    expect(goals()).not.toContain("project");
    expect(goals()).toContain("write"); // a note of their own
  });
  it("has Mini open a goal's two apps together, so one never takes the other's place", () => {
    const read = cardGoals(ALL).find((g) => g.goal.id === "read");
    assert(read);
    expect(goalOpens(read)).toEqual({ app: "core", view: "library", params: { tab: "apps", show: "dev.mini.reader", goal: "read" } });
  });
  it("has one fitting next goal for each, never one already started", () => {
    const all = cardGoals(null);
    for (const g of START_GOALS) {
      const { next, rest } = nextGoal(all, [g.id]);
      expect(next && next.goal.id !== g.id, g.id).toBe(true);
      expect(rest.length).toBe(START_GOALS.length - 2);
    }
    expect(nextGoal(all, ["project", "week", "write"]).next?.goal.id).not.toBe("project");
    expect(nextGoal(all, START_GOALS.map((g) => g.id))).toEqual({ next: undefined, rest: [] });
    expect(nextGoal(all, []).next).toBeUndefined();
  });
  it("counts asking the agent as one thing started", () => {
    expect([underWay({ goals: ["write"] }, false), underWay({ goals: ["write"] }, true), underWay({ goals: ["write", "week"] }, false)]).toEqual([false, true, true]);
  });
});

describe("on the Dashboard", () => {
  it("shows four goals, the rest behind More, and opens the app ready to work", async () => {
    const { openView, m } = await mount();
    expect(card()?.textContent).toContain("What do you want to do?");
    expect(goals()).toEqual(["write", "week", "ask", "project"]);
    await press(button("More to do"));
    expect(goals().length).toBe(START_GOALS.length);
    expect([...root.querySelectorAll(".fc h3")].map((x) => x.textContent)).toEqual(["At work", "At home"]);
    await press(root.querySelector('[data-goal="week"]'));
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { startWith: "week" } });
    expect(m.get(SETUP_PROGRESS_KEY)).toEqual({ asked: false, explored: false, goals: ["week"] });
  });

  it("asks for a goal whose app is not here yet, and counts it once that app is", async () => {
    const { s, openView, m } = await mount();
    await press(button("More to do"));
    const bills = root.querySelector('[data-goal="bills"]');
    expect(bills?.getAttribute("title")).toBe("Adds Bills first");
    await press(bills);
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { tab: "apps", show: "dev.mini.bills", goal: "bills" } });
    expect(m.get(SETUP_PROGRESS_KEY)).toBeUndefined();
    await act(() => { s.installed.value = [...ALL, "dev.mini.bills"]; });
    await settle();
    expect(m.get(SETUP_PROGRESS_KEY)).toEqual({ asked: false, explored: false, goals: ["bills"] });
  });

  it("folds the long list once something was chosen from it", async () => {
    await mount();
    await press(button("More to do"));
    expect(goals().length).toBe(START_GOALS.length);
    await press(root.querySelector('[data-goal="week"]'));
    expect(goals()).toHaveLength(1);
    expect(button("More to do")).toBeDefined();
  });

  it("comes with the dashboard: what it offers was read before the first drawing", async () => {
    const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items: [], customs: {}, edited: false, seeded: [] }]]);
    const waiting: ((v: unknown) => void)[] = [];
    const host = { async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; }, async invokePerson() { return {}; },
      invokeRead: (a: string) => (a === "agent.ready.v1" ? new Promise((r) => { waiting.push(r); }) : Promise.resolve({})), async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
      async summary() { return { count: ALL.length, apps: ALL.map((id) => ({ id, name: id })), sessions: null, source: "apps" }; }, appIconUrl: () => "", openView: vi.fn(), askAgent: async () => "intent", toast: vi.fn() } as unknown as HostApi;
    const s = new Store({ host, kv: { async get(k) { return m.get(k) ?? null; }, async set(k, v) { m.set(k, v); } }, inOrg: () => false });
    stores.push(s);
    await s.load();
    await act(() => { render(<App store={s} />, root); });
    // The Agent has not answered yet: the goals are here, and the count waits for it.
    expect(goals()).toEqual(["write", "week", "ask", "project"]);
    expect(card()?.textContent).not.toMatch(/\d of \d done/);
    for (const answer of waiting) answer({ model: false });
    await settle();
    expect(card()?.textContent).toMatch(/0 of \d done/);
  });

  it("steps aside while the widgets are arranged, and is back after", async () => {
    const { s } = await mount();
    await act(() => { s.editing.value = true; }); await settle();
    expect(card()).toBeNull();
    await act(() => { s.editing.value = false; }); await settle();
    expect(card()?.textContent).toContain("What do you want to do?");
  });

  it("an e in the middle of words is a letter, not Edit", async () => {
    const { s } = await mount();
    const type = (words: string) => act(() => { for (const k of words) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    await type("Call the printer");
    expect(s.editing.value).toBe(false);
    await act(async () => { await new Promise((r) => setTimeout(r, 750)); });
    await type("e");
    expect(s.editing.value).toBe(true);
    await type("e");
    expect(s.editing.value).toBe(false);
  });

  it("comes back with Undo when it was hidden by mistake", async () => {
    const { m, s } = await mount();
    await press(button("Hide this card"));
    expect(card()).toBeNull();
    expect(m.get(SETUP_DISMISSED_KEY)).toBe(true);
    expect(s.toastText.value).toBe("First steps are off your Dashboard.");
    await press(button("Undo"));
    expect(card()?.textContent).toContain("What do you want to do?");
    expect(m.get(SETUP_DISMISSED_KEY)).toBe(false);
  });

  it("steps back to one line after two, and can start something else", async () => {
    await mount({ model: false });
    await press(root.querySelector('[data-goal="write"]'));
    expect(goals()).toEqual(["project"]);
    await press(root.querySelector('[data-goal="project"]'));
    expect(goals()).toEqual([]);
    expect(card()?.textContent).toContain("Finish setting up");
    await press(button("Start something else"));
    expect(goals().length).toBe(4);
  });

  it("moves on by itself after the first thing, to one that goes with it, and keeps the rest behind More", async () => {
    await mount({ model: false });
    await press(root.querySelector('[data-goal="project"]'));
    expect(card()?.textContent).toContain("What you could do next");
    expect(goals()).toEqual(["week"]);
    await press(button("More to do"));
    expect(card()?.textContent).toContain("What do you want to do next?");
    expect(goals()[0]).toBe("week");
    expect(goals()).not.toContain("project");
    expect(goals().length).toBe(START_GOALS.length - 1);
    await press(button("Show less"));
    expect(goals()).toEqual(["week"]);
  });

  it("knows what was started in first run", async () => {
    const { s } = await mount({ model: false });
    await act(async () => { s.heardGoals(["trip"]); });
    expect(goals()).toEqual(["bills"]);
    // Also when the shell said it before the Dashboard had read what it keeps.
    s.setup.value = null;
    await act(async () => { await s.loadSetup(); });
    expect(goals()).toEqual(["bills"]);
  });

  it("goes once two things were started and setup is done", async () => {
    await mount({ model: true, activity: [agentDid], kv: new Map<string, unknown>([[SETUP_PROGRESS_KEY, { goals: ["write"] }]]) });
    expect(card()).toBeNull();
  });

  it("keeps every setup step reachable, and counts only what it can read", async () => {
    const { openView } = await mount({ model: false });
    expect(card()?.textContent).toContain("0 of 2 done");
    await press(root.querySelector(".mini-disc-head"));
    expect([...root.querySelectorAll<HTMLElement>(".fc-step")].map((li) => [li.dataset.id, !!li.querySelector(".fc-mark")])).toEqual([["model", true], ["agent", true], ["recovery", false], ["team", false], ["engine", false]]);
    for (const l of ["Connect: Connect a model", "Open: Save your recovery key", "Open: Work with your team", "Open: Choose how websites open"]) await press(button(l));
    expect(openView.mock.calls.map(([v]) => v.params)).toEqual([
      { section: "models", row: "providers", connect: "found" }, { section: "privacy", row: "recovery-key" }, { section: "accounts", row: "connect-portal" }, { section: "engine", row: "default-engine" }]);
    await press(button("Ask: Ask the agent something"));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask the Agent, or write something down");
  });

  it("stays away for good once hidden, and never shows to someone who dismissed the old checklist", async () => {
    const { m } = await mount();
    await press(button("Hide this card"));
    expect(card()).toBeNull();
    expect(m.get(SETUP_DISMISSED_KEY)).toBe(true);
    render(null, root);
    const again = await mount({ kv: m });
    expect(card()).toBeNull();
    expect(again.s.firstRead.value).toBe(false);
  });
});

describe("the Ask box on a new Mini", () => {
  const chips = () => [...root.querySelectorAll('[role="group"][aria-label="Suggestions"] button')].map((b) => b.textContent);
  it("suggests what works from an empty start, then what needs a history", async () => {
    await mount({ model: true });
    expect(chips()).toEqual(["What can you do for me?", "Help me plan my week", "Help me write a first draft"]);
    render(null, root);
    await mount({ model: true, activity: [agentDid] });
    expect(chips()?.[0]).toBe("What needs my attention today?");
  });
  it("answers what it can do with the Agent's own list, with no question asked", async () => {
    const { openView, m } = await mount({ model: false });
    await press([...root.querySelectorAll("button")].find((b) => b.textContent === "What can you do for me?"));
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "main", params: { ideas: true } });
    expect(m.get(SETUP_PROGRESS_KEY)).toBeUndefined();
  });
  it("says the question waits in the Agent when there is no model, and does not count it as asked", async () => {
    const { m } = await mount({ model: false });
    await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Help me plan my week"));
    expect(root.querySelector(".g-status")?.textContent).toBe("Your question is kept in the Agent. Connect a model there to send it.");
    expect(m.get(SETUP_PROGRESS_KEY)).toBeUndefined();
  });
});
