// The control bar drives the tab's control state that every agent action checks first (see automation.test.ts for the refusals).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { options, type VNode } from "preact";

const agent = {
  pauseAgent: vi.fn(async (_id: string) => {}), takeOver: vi.fn(async (_id: string) => {}), resume: vi.fn(async (_id: string) => {}), stopAgent: vi.fn(async (_id: string) => {}),
};
const toast = vi.fn(), toastError = vi.fn();
vi.mock("../agent", () => agent);
// The SDK's `activeInterval`, small: a timer only while the frame is active, and on return one run at once if it is due.
let active = true;
const watchers = new Set<(a: boolean) => void>();
const setActive = (a: boolean) => { active = a; for (const w of [...watchers]) w(a); };
function activeInterval(fn: () => void, ms: number) {
  let t: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();
  const run = () => { last = Date.now(); fn(); };
  const w = (a: boolean) => {
    if (!a) { clearInterval(t); t = undefined; return; }
    if (t === undefined) { t = setInterval(run, ms); if (Date.now() - last >= ms) run(); }
  };
  watchers.add(w); w(active);
  return () => { watchers.delete(w); clearInterval(t); };
}
vi.mock("../mini", () => ({ standalone: false, mini: { activeInterval, ui: { toast, toastError }, kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, cap: vi.fn(async () => ({})) } }));

const { ControlBar, AccessBar, PersonalTabBar } = await import("./ControlBar");
const Live = await import("../live");
const Acc = await import("../access");

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); Object.values(agent).forEach((f) => f.mockClear()); toast.mockClear(); toastError.mockClear(); Live.agentSteps.value = {}; Acc.revokeAccess(); });
afterEach(() => { render(null, root); root.remove(); });

const tab = (extra: Record<string, unknown> = {}) => ({ id: "ag", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: true, control: "agent", lastActive: 1, ...extra }) as any;
const show = async (v: any) => { await act(() => { render(v, root); }); };
const click = async (label: string) => { await act(() => { ([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement).click(); }); };

describe("while the agent drives", () => {
  it("shows the current step and offers Pause, Take over and Stop", async () => {
    Live.setAgentStep("ag", "Click: Checkout");
    await show(h(ControlBar, { tab: tab() }));
    expect(root.textContent).toContain("The agent is using this tab");
    expect(root.textContent).toContain("Click: Checkout");
    await click("Pause"); expect(agent.pauseAgent).toHaveBeenCalledWith("ag");
    await click("Take over"); expect(agent.takeOver).toHaveBeenCalledWith("ag");
    await click("Stop");
    expect(agent.stopAgent).toHaveBeenCalledWith("ag");
    expect(toast).toHaveBeenCalledWith("The tab is yours now.");
  });
  it("shows what went wrong with the last step, in the agent's words", async () => {
    Live.setAgentStep("ag", "Click: Pay");
    Live.failAgentStep("ag", "That button has gone from the page.");
    await show(h(ControlBar, { tab: tab() }));
    expect(root.querySelector(".err")!.textContent).toBe("That button has gone from the page.");
  });
});

describe("when the person has the page", () => {
  it("taken over: Hand back and Stop, no Pause", async () => {
    await show(h(ControlBar, { tab: tab({ control: "person" }) }));
    expect(root.textContent).toContain("You have control of this tab");
    expect([...root.querySelectorAll("button")].map((b) => b.textContent!.trim())).toEqual(["Hand back", "Stop"]);
    await click("Hand back");
    expect(agent.resume).toHaveBeenCalledWith("ag");
  });
  it("paused: Resume, Take over and Stop", async () => {
    await show(h(ControlBar, { tab: tab({ control: "person", paused: true }) }));
    expect(root.textContent).toContain("The agent is paused");
    expect([...root.querySelectorAll("button")].map((b) => b.textContent!.trim())).toEqual(["Resume", "Take over", "Stop"]);
    await click("Resume"); expect(agent.resume).toHaveBeenCalledWith("ag");
    await click("Take over"); expect(agent.takeOver).toHaveBeenCalledWith("ag");
  });
});

it.each(["driving", "paused", "newer focus", "different tab"] as const)(
  "focuses the confirmed takeover status only for its original control (%s)", async (scenario) => {
    const paused = scenario === "paused";
    const source = tab({ control: paused ? "person" : "agent", paused, openedAt: 1 });
    await show(h(ControlBar, { tab: source }));
    const take = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Take over");
    if (!take) throw new Error("Missing Take over");
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      take.focus();
      expect(document.activeElement).toBe(take);
      await act(() => { take.click(); });
      expect(agent.takeOver).toHaveBeenCalledExactlyOnceWith("ag");
      expect(document.activeElement).toBe(take);
      if (scenario === "newer focus") outside.focus();

      await show(h(ControlBar, { tab: { ...source, id: scenario === "different tab" ? "different" : source.id, control: "person", paused: false } }));
      const status = root.querySelector(".ab-text b");
      expect(status?.textContent).toBe("You have control of this tab");
      if (scenario === "newer focus") expect(document.activeElement).toBe(outside);
      else if (scenario === "different tab") expect(document.activeElement).not.toBe(status);
      else {
        expect(document.activeElement).toBe(status);
        expect((status as HTMLElement).tabIndex).toBe(-1);
      }
      expect(agent.takeOver).toHaveBeenCalledOnce();
      expect(agent.resume).not.toHaveBeenCalled();
      expect(agent.stopAgent).not.toHaveBeenCalled();
    } finally { outside.remove(); }
  },
);

describe("the agent asks to use the person's own tab", () => {
  it("Allow for this task and Don't allow answer the request", async () => {
    const spy = vi.spyOn(Acc, "answerAccess");
    const r = { id: "acc_1", tabId: "mine", title: "My bank", host: "bank.example", run: "r1", at: 1 };
    await show(h(AccessBar, { request: r, extra: 1 }));
    expect(root.textContent).toContain("The agent wants to use your tab My bank");
    expect(root.textContent).toContain("1 more waiting");
    await click("Allow for this task"); expect(spy).toHaveBeenLastCalledWith("acc_1", true);
    await click("Don't allow"); expect(spy).toHaveBeenLastCalledWith("acc_1", false);
  });
  it("the person's tab shows the take-back bar only while the agent is working in it and a yes is in force", async () => {
    await show(h(PersonalTabBar, { tab: tab({ agent: false, control: undefined }) }));
    expect(root.textContent).toBe("");
    Live.setAgentStep("ag", "Reading the page");
    await show(h(PersonalTabBar, { tab: tab({ agent: false, control: undefined }) }));
    expect(root.textContent).toBe(""); // no yes yet
    Acc.grants.value = { r1: Date.now() };
    await show(h(PersonalTabBar, { tab: tab({ agent: false, control: undefined }) }));
    expect(root.textContent).toContain("Reading the page");
    await click("Take back access");
    expect(Acc.accessGranted()).toBe(false);
  });
});

describe("the activity line", () => {
  it("says the current step, then that the agent is deciding the next one once the step is old", async () => {
    const { stepLine } = await import("./ControlBar");
    expect(stepLine(undefined, 0, "Starting…")).toBe("Starting…");
    expect(stepLine({ text: "Click: Checkout", at: 1000 }, 2000)).toBe("Click: Checkout");
    expect(stepLine({ text: "Click: Checkout", at: 1000 }, 60_000)).toBe("Deciding what to do next · last: Click: Checkout");
    expect(stepLine({ text: "Click", at: 1000 }, 2000)).not.toMatch(/of \d+/);
  });
});

describe("re-renders", () => {
  let renders = 0;
  const prev = options.diffed;
  beforeEach(() => {
    vi.useFakeTimers(); renders = 0;
    options.diffed = (v: VNode) => { if (v.type === ControlBar || v.type === PersonalTabBar) renders++; prev?.(v); };
  });
  afterEach(() => { options.diffed = prev; setActive(true); vi.useRealTimers(); });
  const tenMinutes = async () => { for (let i = 0; i < 600; i++) await act(() => { vi.advanceTimersByTime(1000); }); };

  it("none while the frame is parked, and the line is current at once on return", async () => {
    Live.setAgentStep("ag", "Click: Checkout");
    await show(h(ControlBar, { tab: tab() }));
    renders = 0;
    await act(() => { setActive(false); });
    await tenMinutes();
    console.log(`[measure] ControlBar renders, 10 min parked: ${renders}`);
    expect(renders).toBe(0);
    await act(() => { setActive(true); });
    expect(root.textContent).toContain("Deciding what to do next · last: Click: Checkout");
  });

  it("only when what it says changes while shown", async () => {
    Live.setAgentStep("ag", "Click: Checkout");
    Live.failAgentStep("ag", "The button moved");
    await show(h(ControlBar, { tab: tab() }));
    renders = 0;
    await tenMinutes();
    console.log(`[measure] ControlBar renders, 10 min shown, one step: ${renders}`);
    // The step turns old at 6 s and its error is dropped at 30 s.
    expect(renders).toBeLessThanOrEqual(2);
    expect(root.textContent).toContain("Deciding what to do next");
    expect(root.textContent).not.toContain("The button moved");
  });

  it("the take-back bar goes once the agent's step is old, and not before", async () => {
    Acc.grants.value = { r1: Date.now() };
    Live.setAgentStep("mine", "Read the page");
    await show(h(PersonalTabBar, { tab: tab({ id: "mine", agent: false, control: undefined }) }));
    expect(root.textContent).toContain("Take back access");
    renders = 0;
    await act(() => { vi.advanceTimersByTime(12_000); });
    expect(root.textContent).toContain("Take back access");
    await tenMinutes();
    console.log(`[measure] PersonalTabBar renders, 10 min shown: ${renders}`);
    expect(renders).toBeLessThanOrEqual(1);
    expect(root.textContent).not.toContain("Take back access");
  });
});

it("does not claim Stop succeeded until the tab release finishes", async () => {
  let release!: () => void;
  agent.stopAgent.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  await show(h(ControlBar, { tab: tab() }));
  try {
    await click("Stop");
    expect(agent.stopAgent).toHaveBeenCalledWith("ag");
    expect(toast).not.toHaveBeenCalled();
  } finally { await act(async () => release()); }
  expect(toast).toHaveBeenCalledWith("The tab is yours now.");
});

it("does not issue Stop twice while waiting for the same tab to release", async () => {
  let release = () => {};
  agent.stopAgent.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  await show(h(ControlBar, { tab: tab() }));
  const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Stop");
  if (!button) throw new Error("Missing Stop button");
  try {
    await act(() => { button.click(); button.click(); });
    expect(agent.stopAgent).toHaveBeenCalledExactlyOnceWith("ag");
    expect(button.disabled).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  } finally { await act(async () => release()); }
  expect(toast).toHaveBeenCalledExactlyOnceWith("The tab is yours now.");
});

it("does not allow Resume or Take over to race a Stop already releasing the paused tab", async () => {
  let fail = () => {};
  agent.stopAgent.mockReturnValueOnce(new Promise<void>((_resolve, reject) => {
    fail = () => reject(new Error("Fixture Stop not confirmed"));
  }));
  await show(h(ControlBar, { tab: tab({ control: "person", paused: true }) }));
  const buttons = [...root.querySelectorAll("button")];
  const stop = buttons.find(b => b.textContent?.trim() === "Stop");
  const resume = buttons.find(b => b.textContent?.trim() === "Resume");
  const take = buttons.find(b => b.textContent?.trim() === "Take over");
  if (!stop || !resume || !take) throw new Error("Missing control buttons");
  try {
    await act(() => { stop.click(); resume.click(); take.click(); });
    expect(agent.stopAgent).toHaveBeenCalledExactlyOnceWith("ag");
    expect(agent.resume).not.toHaveBeenCalled();
    expect(agent.takeOver).not.toHaveBeenCalled();
    expect(resume.disabled && take.disabled).toBe(true);
  } finally { await act(async () => { fail(); }); }
  expect(toastError).toHaveBeenCalledWith("Browser couldn’t confirm Stop. Check who controls the tab before continuing.");
  await vi.waitFor(() => expect(resume.disabled || take.disabled).toBe(false));
});

it("reports an unconfirmed Stop without showing success if tab release fails", async () => {
  agent.stopAgent.mockRejectedValueOnce(new Error("Test release was not confirmed"));
  await show(h(ControlBar, { tab: tab() }));
  await click("Stop");
  expect(toast).not.toHaveBeenCalled();
  expect(toastError).toHaveBeenCalledWith("Browser couldn’t confirm Stop. Check who controls the tab before continuing.");
});
