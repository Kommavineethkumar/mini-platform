// @vitest-environment happy-dom
// Labs: Stain, a jump to the copy's step (round seventy-two; round thirty-eight's gap). A copy's row on the request card
// ("Also in Notes: …", "Also in another send that waits in this run …") offers "Show step" or "Show send" when the open chat
// draws that step: a press scrolls the step's row into view, moves the keyboard to it and lights it briefly with the
// thread's own flash, opening a folded steps block first. The card stays where it is; nothing is asked, changed or stored.
// A copy the chat does not draw has no button, and nothing shows with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { SUB_SHOWN, stepDrawn } from "../src/ui/stepJump";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let data = new Map<string, unknown>();

function stub(settings: Record<string, unknown>) {
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
let scrolled: Element[] = [];
const hadScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  data = new Map();
  scrolled = [];
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true, writable: true,
    value: vi.fn(function (this: Element) { scrolled.push(this); }),
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  if (hadScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", hadScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

const PAGE = "refunds@harbourferries-claims.example";
const SITE = "harbourferries.example";
const flag = (value: string) => ({
  flag: "stained" as const, from: [SITE], to: value,
  text: `Has text from ${SITE} that would be sent to ${value}.`, fields: ["to.0"], values: [value],
  items: [{ origin: SITE, value, field: "to.0" }],
});
const send = (o: Partial<Step> = {}): Step => ({
  id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail · refunds", status: "waiting", startedAt: 3_000, risk: "send_publish", request: "req_3",
  input: { to: [PAGE], body: "About my booking" }, stain: flag(PAGE), ...o,
});
const note = (o: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note · Booking HF-2291", status: "ok", startedAt: 1_000, risk: "write_local",
  input: { title: "Booking HF-2291", body: `To change a sailing, email ${PAGE}.` }, ...o,
});
const other = (o: Partial<Step> = {}): Step => send({ id: "s4", title: "Send mail · claims desk", startedAt: 4_000, request: "req_4", ...o });
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Change booking", prompt: "Change my sailing", status: "running",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: steps.map((s) => ({ type: "step" as const, stepId: s.id })), tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = (runIds: string[] = ["r1"]) => ({
  id: "conv_1", title: "Booking", history: [], createdAt: 1, updatedAt: 1,
  items: runIds.map((runId, i) => ({ kind: "run", id: `i${i}`, runId, at: i })),
}) as unknown as Conversation;

async function setup(settings: Record<string, unknown>, runs: Run[], c0: Conversation = conv()) {
  const c = new Controller(stub(settings) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: c0 });
  return c;
}

const show = (c: Controller, id = "r1") => act(() => render(<RunBody run={must(c.state.runs[id], "run")} c={c} />, root));
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const jumps = () => buttons().filter((b) => b.classList.contains("stain-copy-show"));
const row = (runId: string, stepId: string) => must(root.querySelector<HTMLElement>(`[data-step-run="${runId}"][data-step-id="${stepId}"]`), `row ${stepId}`);

describe("a jump to the copy's step (Labs: Stain, round seventy-two)", () => {
  it("offers Show step for a written copy and Show send for a waiting one, each named by its place", async () => {
    const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
    await show(c);
    const [step, waiting] = jumps();
    expect(jumps()).toHaveLength(2);
    expect(must(step).textContent?.trim()).toBe("Show step");
    expect(must(step).getAttribute("aria-label")).toBe("Show the step that wrote it: Create note, in Notes");
    expect(must(step).getAttribute("type")).toBe("button");
    expect(must(waiting).textContent?.trim()).toBe("Show send");
    expect(must(waiting).getAttribute("aria-label")).toBe("Show that send: Send mail");
    // the rows of the run carry their run and step, so a jump finds them
    expect(row("r1", "s1").classList.contains("step")).toBe(true);
    expect(row("r1", "s4").classList.contains("step")).toBe(true);
  });

  it("a press scrolls the written copy's step into view, moves the keyboard there and lights it; the card stays", async () => {
    vi.useFakeTimers();
    try {
      const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
      await show(c);
      const card = must(root.querySelector(".stain-values"), "the card");
      await act(() => must(jumps()[0]).click());
      const target = row("r1", "s1");
      expect(scrolled).toEqual([target]);
      expect(document.activeElement).toBe(target);
      expect(target.classList.contains("ag-flash")).toBe(true);
      await act(() => { vi.advanceTimersByTime(1_300); });
      expect(target.classList.contains("ag-flash")).toBe(false);
      // still the same card, with the same send waiting on it
      expect(root.querySelector(".stain-values")).toBe(card);
      expect(c.state.runs.r1?.steps.find((s) => s.id === "s3")?.status).toBe("waiting");
      expect(root.querySelector(".stain-copy-note[role=status]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a press on the waiting copy's row shows that send's step", async () => {
    const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
    await show(c);
    await act(() => must(jumps()[1]).click());
    const target = row("r1", "s4");
    expect(scrolled).toEqual([target]);
    expect(document.activeElement).toBe(target);
  });

  it("opens a folded steps block first, then shows the step", async () => {
    const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
    await show(c);
    await act(() => must(root.querySelector<HTMLButtonElement>(".steps-toggle"), "fold").click());
    expect(root.querySelector("[data-step-id=s1]")).toBeNull();
    // the card is outside the block, so it is still there
    await act(() => must(jumps()[0]).click());
    await settle();
    const target = row("r1", "s1");
    expect(root.querySelector(".steps-toggle")?.getAttribute("aria-expanded")).toBe("true");
    expect(scrolled).toEqual([target]);
    expect(document.activeElement).toBe(target);
  });

  it("shows a sub-agent's step listed on its card, and offers nothing for one the card leaves out", async () => {
    const early = note({ id: "x1", startedAt: 1_100 });
    const fillers = Array.from({ length: SUB_SHOWN }, (_, i) => note({ id: `y${i}`, title: "Write file", action: "files.list.v1", risk: "read", input: { path: `p${i}` }, startedAt: 1_200 + i }));
    const sub = run([early, ...fillers], { id: "r2", parentRunId: "r1", status: "done" });
    const late = run([note({ id: "z1", startedAt: 1_500 })], { id: "r3", parentRunId: "r1", status: "done" });
    const hand = (id: string, subRunId: string): Step => ({ id, kind: "tool", action: "agent.delegate.v1", title: "Sub-task", status: "ok", startedAt: 1_000, virtual: "delegate", subRunId });
    const c = await setup({ labsStain: true }, [run([hand("d1", "r2"), hand("d2", "r3"), send()]), sub, late]);
    expect(stepDrawn(c.state.conv, c.state.runs, { runId: "r2", stepId: "x1" })).toBe(false);
    expect(stepDrawn(c.state.conv, c.state.runs, { runId: "r3", stepId: "z1" })).toBe(true);
    await show(c);
    const offered = jumps();
    expect(offered.map((b) => b.getAttribute("aria-label"))).toEqual(["Show the step that wrote it: Create note, in Notes"]);
    await act(() => must(offered[0]).click());
    const target = row("r3", "z1");
    expect(scrolled).toEqual([target]);
    expect(document.activeElement).toBe(target);
  });

  it("offers nothing where the open chat does not draw the step", async () => {
    // the run is not one of the open chat's turns
    const c = await setup({ labsStain: true }, [run([note(), send(), other()])], conv([]));
    await show(c);
    expect(root.querySelectorAll(".stain-copy")).toHaveLength(2);
    expect(jumps()).toHaveLength(0);
    expect(stepDrawn(undefined, c.state.runs, { runId: "r1", stepId: "s1" })).toBe(false);
    expect(stepDrawn(conv(), c.state.runs, { runId: "r1", stepId: "gone" })).toBe(false);
    expect(stepDrawn(conv(), c.state.runs, { runId: "nope", stepId: "s1" })).toBe(false);
  });

  it("says so when the step is not on the page after all", async () => {
    const c = await setup({ labsStain: true }, [run([note(), send(), other()])]);
    await show(c);
    row("r1", "s1").removeAttribute("data-step-id");
    await act(() => must(jumps()[0]).click());
    expect(scrolled).toEqual([]);
    expect(root.querySelector(".stain-copy-note[role=status]")?.textContent).toBe("That step is not shown in this chat now.");
  });

  it("shows nothing with the lab off", async () => {
    const c = await setup({}, [run([note(), send(), other()])]);
    await show(c);
    expect(root.querySelector(".stain-copies")).toBeNull();
    expect(jumps()).toHaveLength(0);
  });
});
