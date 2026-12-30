// @vitest-environment happy-dom
// Labs: A helper's work, told in order (`labsHelperStory`), on screen: the opened helper, the card behind a figure, the plan a
// person cuts down and sends, the arrows between helpers, and the chips over the message box. Off: as before.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step } from "../src/core/types";
import { AgentsPanel } from "../src/ui/agents/AgentsPanel";
import { AgentsStrip } from "../src/ui/agents/AgentsStrip";
import { forgetPlanChoices } from "../src/ui/agents/planChoice";
import type { Controller, UiState } from "../src/ui/controller";
import { NumbersMasked } from "../src/ui/numbersShown";

const T = 1_000_000;
const run = (id: string, o: Partial<Run> = {}): Run => ({ id, conversationId: "chat", title: id, prompt: id, status: "done", startedAt: T, endedAt: T + 161_000, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o });
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: T, endedAt: T + 1, action: "files.read.v1", ...o } as Step);
const seg = (stepId: string) => ({ type: "step", stepId }) as const;
const say = (text: string) => ({ type: "text", text }) as const;
const PLAN = "It drops from $61,300 to $31,100, with 18% to spare.\n\n## Move the reports\n\n1. Save the settings\n2. Move them to 01:00\n3. Post the savings";

let root: HTMLElement;
let c: Controller & { state: UiState };
let sent: string[];
let outcome: "accepted" | "not-sent" | "unconfirmed";
let paint: () => Promise<void>;

function setup(o: { lab?: boolean; masked?: boolean; planner?: Partial<Run>; focus?: string; kv?: Record<string, unknown>; running?: boolean } = {}) {
  const lead = run("lead", { steps: [
    tool("d1", { virtual: "delegate", subRunId: "s1", subRole: "planner", input: { task: "Plan the savings" } } as Partial<Step>),
    tool("d2", { virtual: "delegate", subRunId: "s2", subRole: "explore", input: { task: "Find idle machines" } } as Partial<Step>),
  ] });
  const s1 = run("s1", { conversationId: "c1", parentRunId: "lead", steps: [
    tool("a", { title: "Read a file · bill.csv", input: { path: "bill.csv" }, output: "service,cost\nreports,61300" }),
    tool("b", { title: "Read a file · after.csv", input: { path: "after.csv" }, output: "service,cost\nreports,31100" }),
  ], segments: [say("Reading the bill first. Then more."), seg("a"), seg("b"), say(PLAN)], ...o.planner });
  const s2 = run("s2", { conversationId: "c2", parentRunId: "lead", steps: [tool("x", { input: { path: "usage.json" }, output: "idle 14" })], segments: [seg("x"), say("14 machines are idle.")] });
  const listeners = new Set<() => void>();
  const state = { runs: { lead, s1, s2 }, convs: [], conv: { id: "chat" }, sessions: {}, session: { running: !!o.running }, inspectorOpen: true, inspectorTab: "agents", agentFocus: { runId: "lead", id: o.focus ?? "d1" } } as unknown as UiState;
  sent = [];
  outcome = "accepted";
  c = {
    state, mini: { settings: { labsHelperStory: o.lab ?? true }, context: { workspace: "w" }, activeInterval: () => () => {} }, init: {}, store: { kv: { get: vi.fn(async (k: string) => o.kv?.[k]) } },
    set(p: Partial<UiState>) { Object.assign(state, p); for (const l of listeners) l(); },
    applyReviewFix: vi.fn(async (t: string) => { sent.push(t); return outcome; }), requestStop: vi.fn(), loadRun: vi.fn(async () => undefined), openAgents: vi.fn(),
  } as unknown as Controller & { state: UiState };
  paint = async () => {
    await act(async () => {
      render(<NumbersMasked.Provider value={!!o.masked}><AgentsPanel c={c} s={{ ...state }} run={state.runs.lead} /><AgentsStrip c={c} s={{ ...state }} run={state.runs.lead} /></NumbersMasked.Provider>, root);
      await new Promise((r) => setTimeout(r, 15));
    });
    // The figures are worked out just after the first draw.
    await settle();
    await settle();
  };
  listeners.add(() => void paint());
  return paint();
}

beforeEach(() => { root = document.createElement("div"); document.body.append(root); forgetPlanChoices(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.querySelectorAll(".mini-portal, .mini-overlays").forEach((el) => { el.remove(); }); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 25)); });
const all = (sel: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(sel)];
const the = (sel: string, within: ParentNode = document) => { const el = within.querySelector<HTMLElement>(sel); if (!el) throw new Error(`Missing ${sel}`); return el; };
const nth = (sel: string, i: number) => { const el = all(sel)[i]; if (!el) throw new Error(`Missing ${sel} ${i}`); return el; };
const button = (name: string) => { const el = all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name); if (!el) throw new Error(`No button ${name}`); return el; };
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const fig = (text: string) => { const el = all(".hs-fig").find((x) => x.textContent === text); if (!el) throw new Error(`No figure ${text}`); return el; };

describe("off", () => {
  it("the opened sub-agent and the chips are as they were", async () => {
    await setup({ lab: false });
    expect(all(".hs")).toHaveLength(0);
    expect(button("Back to all agents").textContent).toContain("Back to all agents");
    expect(all(".ag-strip-chip")).toHaveLength(0);
    expect(the(".ag-agent-reply").textContent).toContain("Reading the bill first");
  });
});

describe("the story", () => {
  it("tells how long it worked, its notes and what it looked at, then the answer without them", async () => {
    await setup();
    expect(the(".hs-work-head").textContent).toBe("Worked for 2m 41s");
    expect(all(".hs-beat").map((b) => b.dataset.kind)).toEqual(["note", "looked", "end"]);
    expect(all(".hs-src-name").map((x) => x.textContent)).toEqual(["bill.csv", "after.csv"]);
    expect(the('.hs-beat[data-kind="end"]').textContent).toBe("Plan ready");
    expect(the(".hs-answer").textContent).toBe("It drops from $61,300 to $31,100, with 18% to spare.");
  });
  it("folds, and says how much is folded", async () => {
    await setup();
    await press(the(".hs-work-head"));
    expect(the(".hs-work-head").getAttribute("aria-expanded")).toBe("false");
    expect(the(".hs-work-head").textContent).toContain("3 steps");
    expect(all(".hs-beat")).toHaveLength(0);
  });
  it("a source opens under the others with what it gave back, and closes again", async () => {
    await setup();
    await press(nth(".hs-src", 0));
    expect(nth(".hs-src", 0).getAttribute("aria-expanded")).toBe("true");
    expect(the(".hs-open").textContent).toContain("61300");
    await press(nth(".hs-src", 0));
    expect(all(".hs-open")).toHaveLength(0);
  });
  it("the arrows go to the next helper and keep the keyboard, and Escape goes back to the list", async () => {
    await setup();
    const spoken = () => the('.hs-nav [role="status"]').textContent;
    expect(spoken()).toBe("");
    expect(the(".hs-name").tagName).toBe("H3");
    await press(button("Next agent"));
    expect(the(".hs-name").textContent).toBe("Explore");
    expect(spoken()).toBe("Explore, 2 of 2");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Next agent");
    expect(the('.ag-strip-chip[aria-current="true"]').textContent).toContain("Explore");
    await act(async () => { the(".hs-name").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(all(".hs")).toHaveLength(0);
    expect(all(".ag-agent-row")).toHaveLength(2);
  });
  it("says plainly that a helper failed, with no answer to check", async () => {
    await setup({ planner: { status: "error", error: "No access", segments: [say("The bill has two parts."), seg("a"), seg("b")] } });
    expect(all(".hs-answer")).toHaveLength(0);
    expect(the('.hs-beat[data-kind="note"]').textContent).toBe("The bill has two parts.");
    expect(the('.hs-beat[data-kind="end"]').textContent).toBe("Failed");
    expect(the(".hs").textContent).toContain("No access");
    expect(all(".hs-check, .hs-plan")).toHaveLength(0);
  });
});

describe("where a figure was read", () => {
  it("a press shows the line with the figure marked, and opens the source", async () => {
    await setup();
    expect(all(".hs-fig").map((x) => [x.textContent, x.dataset.v])).toEqual([["$61,300", "read"], ["$31,100", "read"], ["18%", "absent"]]);
    await press(fig("$61,300"));
    const card = the('[role="dialog"]');
    expect(card.getAttribute("aria-label")).toBe("Where $61,300 was read");
    expect(the(".hs-hit-name", card).textContent).toBe("bill.csv");
    expect(the("mark", card).textContent).toBe("61300");
    expect(all(".hs-src").map((x) => x.hasAttribute("data-lit"))).toEqual([true, false]);
    await press(button("Open bill.csv"));
    expect(the(".hs-open").textContent).toContain("61300");
    expect(all('[role="dialog"]')).toHaveLength(0);
  });
  it("the line under the answer leads to the figure that was not read, and asking puts a question in the box, unsent", async () => {
    await setup();
    expect(the(".hs-check").textContent).toContain("2 of 3 figures are in what it read");
    await press(button("Show the other"));
    expect(the('[role="dialog"]').textContent).toContain("18% is not in anything Planner read.");
    await press(button("Ask where it comes from"));
    expect(c.state.prefill?.text).toBe("Where does 18% in Planner’s report come from?");
    expect(sent).toEqual([]);
  });
  it("when no figure was read, the button does not speak of others", async () => {
    await setup({ planner: { segments: [seg("a"), say("It is 18% and 19%.")] } });
    expect(the(".hs-check").textContent).toContain("Neither figure is in what it read");
    await press(button("Show them"));
    expect(the('[role="dialog"]').textContent).toContain("18% is not in anything Planner read.");
  });
  it("reads the whole of a long result from where it is kept, and is silent when it cannot", async () => {
    const steps = [tool("a", { input: { path: "bill.csv" }, output: { _truncated: true, preview: '"serv' }, outputRef: "out:s1:a", outputChars: 90_000 })];
    await setup({ planner: { steps, segments: [seg("a"), say("It is $61,300 and 18%.")] }, kv: { "out:s1:a": { v: 1, text: "service,cost\nreports,61300", chars: 26 } } });
    expect(all(".hs-fig").map((x) => x.dataset.v)).toEqual(["read", "absent"]);
    await act(() => render(null, root));
    await setup({ planner: { steps, segments: [seg("a"), say("It is $61,300 and 18%.")] } });
    expect(all(".hs-fig")).toHaveLength(0);
    expect(all(".hs-check")).toHaveLength(0);
  });
  it("works the figures out once, not again on every draw", async () => {
    await setup();
    const before = fig("$61,300");
    const trace = vi.spyOn(globalThis, "setTimeout");
    // Outside act, so draws and effects run on their own as they do in the app.
    await new Promise((r) => setTimeout(r, 200));
    const zero = trace.mock.calls.filter(([, ms]) => ms === 0).length;
    trace.mockRestore();
    expect(zero).toBeLessThan(3);
    expect(fig("$61,300")).toBe(before);
  });
  it("resting on a source lights the figures that came from it", async () => {
    await setup();
    await act(async () => { nth(".hs-src", 1).dispatchEvent(new Event("pointerenter")); });
    expect(all(".hs-fig").map((x) => x.hasAttribute("data-lit"))).toEqual([false, true, false]);
  });
  it("where numbers are masked, a card number in the line stays hidden", async () => {
    await setup({ masked: true, planner: { steps: [tool("a", { input: { path: "pay.csv" }, output: "paid 61300 with 4242 4242 4242 4242" })], segments: [seg("a"), say("Paid $61,300.")] } });
    await press(fig("$61,300"));
    expect(the('[role="dialog"]').textContent).not.toContain("4242 4242 4242");
  });
});

describe("the plan", () => {
  it("sends the steps left on as one message, and then says so on the card and the chip", async () => {
    await setup();
    expect(the('.ag-strip-chip[aria-current="true"]').textContent).toContain("3 steps to look at");
    await press(nth(".hs-plan input", 2));
    expect(the(".hs-plan-n").textContent).toBe("2 of 3 steps");
    await press(button("Do 2 steps"));
    expect(sent).toEqual(["Do these 2 steps from Planner’s report (Move the reports):\n\n1. Save the settings\n2. Move them to 01:00\n\nLeave out:\n- Post the savings"]);
    expect(the(".hs-plan-done").textContent).toContain("Sent to the chat");
    expect(all(".hs-plan input, .hs-plan button")).toHaveLength(0);
    expect(the(".hs-plan s").textContent).toBe("Post the savings");
    expect(the('.ag-strip-chip[aria-current="true"]').textContent).not.toContain("to look at");
  });
  it("cannot be sent with no step, or while the reply is going", async () => {
    await setup();
    for (const box of all(".hs-plan input")) await press(box);
    expect((button("Choose a step") as HTMLButtonElement).disabled).toBe(true);
    await act(() => render(null, root));
    await setup({ running: true });
    expect((button("Do 3 steps") as HTMLButtonElement).disabled).toBe(true);
  });
  it("a message that did not go through is not called sent", async () => {
    await setup();
    outcome = "not-sent";
    await press(button("Do 3 steps"));
    expect(the('[role="alert"]').textContent).toContain("were not sent");
    outcome = "accepted";
    await press(button("Do 3 steps"));
    expect(all(".hs-plan-done")).toHaveLength(1);
    // The send was taken but failed on its way: the chat holds it as unsent, and the card offers it again.
    await act(async () => { c.set({ failedSend: { text: sent[0] } as UiState["failedSend"] }); });
    await settle();
    expect(all(".hs-plan-done")).toHaveLength(0);
    expect(button("Do 3 steps")).toBeTruthy();
  });
  it("knows a plan sent from another window by the chat itself", async () => {
    await setup();
    const prompt = "Do this step from Planner’s report (Move the reports):\n\n1. Save the settings\n\nLeave out:\n- Move them to 01:00\n- Post the savings";
    await act(async () => { c.set({ runs: { ...c.state.runs, later: run("later", { prompt, startedAt: T + 200_000 }) } }); });
    await settle();
    expect(all(".hs-plan s").map((x) => x.textContent)).toEqual(["Move them to 01:00", "Post the savings"]);
  });
  it("can be edited in the message box first, or set aside and brought back", async () => {
    await setup();
    await press(button("Edit first"));
    expect(c.state.prefill?.text).toContain("Do these 3 steps from Planner’s report");
    expect(sent).toEqual([]);
    await press(button("Set aside"));
    expect(all(".hs-plan")).toHaveLength(0);
    await press(button("Show them"));
    expect(all(".hs-plan input")).toHaveLength(3);
  });
});
