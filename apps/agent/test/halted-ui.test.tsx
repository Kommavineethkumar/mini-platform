// @vitest-environment happy-dom
// AGT-09 in the UI: the "Halted safely" card under a stopped or paused run in the thread and on the run page, and the
// Tasks page's row menu (Pause, Take over, Hand back, Stop with a help sentence each, Stop kept on the row).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { toBase64 } from "../src/ui/images";
import { RunBody } from "../src/ui/parts";
import { RunView } from "../src/ui/RunView";
import { Tasks } from "../src/ui/Tasks";

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

/** A stub Mini whose model answers only when `release()` is called, and that keeps each model request as JSON text. */
function stub(skills: unknown[] = []) {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const gates: (() => void)[] = [];
  const requests: string[] = [];
  let streams = 0;
  const mini = {
    context: { workspace: "test" }, settings: {},
    on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "skills") return { skills };
      if (cap === "actions.invoke" && op === "skill") return { ...(skills[0] as object), body: "Read the board without editing it." };
      return { actions: [] };
    },
    capStream: async function* (_cap: string, _op: string, req: unknown) {
      requests.push(JSON.stringify(req));
      streams++;
      await new Promise<void>((r) => gates.push(r));
      yield { type: "text", text: "Done." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, views, requests, release: () => { for (const g of gates.splice(0)) g(); }, streams: () => streams };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const releases: (() => void)[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const r of releases.splice(0)) r();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup(skills: unknown[] = []) {
  const s = stub(skills);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  releases.push(s.release);
  await c.load();
  return { c, ...s };
}
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const until = async (check: () => void | Promise<void>) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const btn = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
/** The one element a selector must find. */
const one = <E extends Element = HTMLElement>(sel: string, within: ParentNode = root) => need(within.querySelector<E>(sel), sel);
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); };

let n = 0;
const step = (title: string, o: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", action: "files.move.v1", title, status: "ok", risk: "write_local", startedAt: 1, endedAt: 2, ...o });
const run = (o: Partial<Run> = {}): Run => ({ id: "r_halt", conversationId: "conv_x", title: "Tidy Downloads", prompt: "Tidy Downloads", status: "stopped", reason: "stopped", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [step("Move a file"), step("Move invoice-0912.pdf")], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  todo: [{ text: "Move invoice-0911.pdf", status: "done" }, { text: "Move invoice-0912.pdf", status: "done" }, { text: "Move photo.jpg", status: "pending" }], ...o } as Run);

describe("AGT-09 · the Halted safely card in the thread", () => {
  function pausedControlReply() {
    let reject!: (reason: Error) => void;
    const reply = new Promise<void>((_, no) => { reject = no; });
    // The old click handler does not await the command. Catch the fixture's raw rejection for the baseline.
    const settled = reply.catch(() => {});
    return { reply, settled, fail: () => reject(new Error("private transport detail")) };
  }

  it.each([
    { takenOver: false, label: "Resume", pending: "Resuming…", notice: "Could not confirm that the run resumed." },
    { takenOver: true, label: "Hand back", pending: "Handing back…", notice: "Could not confirm that the run was handed back." },
  ])("P3793 reports unconfirmed $label on the same live paused run", async ({ takenOver, label, pending, notice }) => {
    const s = await setup();
    const { c } = s;
    const original = run({ status: "running", paused: true, takenOver });
    const { reply, settled, fail } = pausedControlReply();
    const resume = vi.spyOn(c, takenOver ? "handBack" : "requestResume").mockReturnValueOnce(reply).mockResolvedValue();
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue();
    c.set({ runs: { [original.id]: original } });
    try {
      await act(() => render(<RunBody run={original} c={c} />, root));
      const card = one(".halted-card");
      const control = need(btn(label, card), label);
      await act(() => { control.click(); control.click(); });
      expect.soft(resume, "one manual command even with two same-tick clicks").toHaveBeenCalledExactlyOnceWith(original.id);
      expect.soft(btn(pending, card)?.getAttribute("aria-busy"), "announce the pending command").toBe("true");
      expect(need(btn("Stop", card), "Stop").disabled).toBe(false);
      expect(document.querySelector(".halted-card [role='alert']")).toBeNull();
      await act(async () => { fail(); await settled; });
      expect.soft(card.querySelector('[role="alert"]')?.textContent, "show the unconfirmed command in the paused run").toBe(notice);
      expect(card.textContent).not.toContain("private transport detail");
      expect(card.textContent).toContain("is holding before the next step");
      expect.soft(resume).toHaveBeenCalledTimes(1);
      expect(stop).not.toHaveBeenCalled();
      await click(btn(label, card));
      expect(resume.mock.calls).toEqual([[original.id], [original.id]]);
      expect(card.querySelector('[role="alert"]')).toBeNull();
      expect(card.textContent).toContain("is holding before the next step");
      expect(s.streams()).toBe(0);
    } finally { fail(); }
  });

  it("P3793 ignores late paused-control failures after replacing the mode or workspace", async () => {
    const s = await setup();
    const { c } = s;
    const original = run({ status: "running", paused: true });
    const manual = { ...original, takenOver: true };
    const first = pausedControlReply(), second = pausedControlReply();
    const resume = vi.spyOn(c, "requestResume").mockReturnValue(first.reply);
    const handBack = vi.spyOn(c, "handBack").mockReturnValueOnce(second.reply).mockResolvedValue();
    const show = (r: Run) => act(() => {
      c.set({ runs: { [r.id]: r } });
      render(<RunBody run={r} c={c} />, root);
    });
    try {
      await show(original);
      await click(btn("Resume", root));
      await show(manual);
      await act(async () => { first.fail(); await first.settled; });
      expect(root.textContent).not.toContain("Could not confirm");
      await click(btn("Hand back", root));
      s.mini.context.workspace = "workspace_two";
      await show(manual);
      await act(async () => { second.fail(); await second.settled; });
      expect(root.textContent).not.toContain("Could not confirm");
      expect(resume).toHaveBeenCalledExactlyOnceWith(original.id);
      expect(handBack).toHaveBeenCalledExactlyOnceWith(original.id);
      await click(btn("Hand back", root));
      expect(handBack.mock.calls).toEqual([[original.id], [original.id]]);
      expect(s.streams()).toBe(0);
    } finally { first.fail(); second.fail(); }
  });

  const portalInterruption = (format: "run record" | "checkpoint"): Run => {
    const interrupted = run({ status: "interrupted", reason: "interrupted", steps: [], segments: [], todo: [] });
    const point = { runId: interrupted.id, conversationId: interrupted.conversationId, ownerId: "fixture-owner",
      generation: 2, heartbeatAt: 1, historyLength: 0, stepIndex: 0, segmentIndex: 0, tokens: { inputTokens: 0, outputTokens: 0 } };
    return format === "run record" ? { ...interrupted, resume: point, work: { taskId: "task-fixture" } }
      : { ...interrupted, resume: { ...point, options: { mode: "ask", research: false, maxSteps: 25, work: {
        taskId: "task-fixture", bot: "bot:usr_fixture/helper", botName: "Fixture helper",
        depth: 0, own: true, workspaceId: "workspace-fixture", projectId: "project-fixture",
      } } } };
  };

  it.each([
    ["transcript", "run record"], ["transcript", "checkpoint"], ["details", "run record"], ["details", "checkpoint"],
  ] as const)("does not offer ordinary Resume for a known Portal task in %s (%s)", async (surface, format) => {
    const { c, streams, views } = await setup();
    const saved = portalInterruption(format);
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await c.store.saveRun(saved);
    await act(() => render(surface === "transcript" ? <RunBody run={saved} c={c} /> : <RunView c={c} runId={saved.id} />, root));
    await until(() => expect(btn("Discard", root)).toBeDefined());
    expect(btn("Resume", root), "known Portal work has no ordinary Resume").toBeUndefined();
    expect([...root.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain(
      "This run was started for a Portal task and can’t be resumed here.",
    );
    expect(resume).not.toHaveBeenCalled();
    await click(btn("Discard", root));
    expect(discard).toHaveBeenCalledExactlyOnceWith(saved.id);
    expect(streams()).toBe(0);
    expect(views).toEqual([]);
  });

  it.each(["ordinary checkpoint", "unknown legacy origin"] as const)(
    "keeps Resume and Discard for an interrupted transcript with %s", async format => {
      const { c, streams } = await setup();
      const saved = portalInterruption("run record");
      const ordinary = { ...saved, work: undefined, resume: format === "ordinary checkpoint" ? saved.resume : undefined };
      const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
      await act(() => render(<RunBody run={ordinary} c={c} />, root));
      expect(root.textContent).not.toContain("started for a Portal task");
      expect(btn("Discard", root)).toBeDefined();
      await click(btn("Resume", root));
      expect(resume).toHaveBeenCalledExactlyOnceWith(ordinary.id);
      expect(streams()).toBe(0);
    },
  );

  it("refuses the still painted Resume after the exact run is positively identified as a Portal task", async () => {
    const { c, streams } = await setup();
    const saved = portalInterruption("run record");
    const initial = { ...saved, work: undefined };
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    c.set({ runs: { [saved.id]: initial } });
    await act(() => render(<RunBody run={initial} c={c} />, root));
    const old = need(btn("Resume", root), "ordinary Resume when no Portal task was known");
    await act(() => {
      c.set({ runs: { [saved.id]: saved } });
      expect(old.isConnected).toBe(true);
      old.click();
    });
    expect(resume, "positive work evidence supersedes the still painted Resume").not.toHaveBeenCalled();
    expect(streams()).toBe(0);
  });

  it("keeps Resume and Discard from racing in the exact interrupted transcript card", async () => {
    const s = await setup();
    const { c } = s;
    const original = run({ id: "original-interruption", status: "interrupted", steps: [], todo: [] });
    const next = run({ id: "another-interruption", status: "interrupted", steps: [], todo: [] });
    const show = (r: Run) => act(() => render(<RunBody run={r} c={c} />, root));
    let finishResume!: (outcome: "unconfirmed") => void;
    let finishDiscard!: (outcome: "unconfirmed") => void;
    const resuming = new Promise<"unconfirmed">(resolve => { finishResume = resolve; });
    const discarding = new Promise<"unconfirmed">(resolve => { finishDiscard = resolve; });
    const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValueOnce(resuming).mockResolvedValue();
    const discard = vi.spyOn(c, "discardInterrupted").mockReturnValueOnce(discarding).mockResolvedValue();
    const button = (label: string) => need(btn(label, root), label);
    try {
      await show(original);
      const resumeFirst = button("Resume"), discardFirst = button("Discard");
      await act(() => { resumeFirst.click(); discardFirst.click(); resumeFirst.click(); });
      expect(resume).toHaveBeenCalledExactlyOnceWith(original.id);
      expect(discard).not.toHaveBeenCalled();
      expect(button("Resuming…").disabled).toBe(true);
      expect(button("Discard").disabled).toBe(true);
      await act(async () => { finishResume("unconfirmed"); await resuming; });
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm that this run resumed.");
      expect(button("Discard").disabled).toBe(false);

      await act(() => { button("Discard").click(); });
      expect(discard).toHaveBeenCalledExactlyOnceWith(original.id);
      expect(button("Discarding…").disabled).toBe(true);
      await show(next);
      expect(button("Resume").disabled).toBe(false);
      await act(async () => { finishDiscard("unconfirmed"); await discarding; });
      expect(root.textContent).not.toContain("Could not confirm");
      await act(() => { button("Resume").click(); });
      expect(resume.mock.calls).toEqual([[original.id], [next.id]]);
      expect(s.streams()).toBe(0);
    } finally { finishResume("unconfirmed"); finishDiscard("unconfirmed"); }
  });

  it("replaces the generic “Stopped.” with what finished and what was left, and opens the trace where it stopped", async () => {
    const { c, views } = await setup();
    await act(() => render(<RunBody run={run()} c={c} />, root));
    const card = one(".halted-card");
    expect(card).toBeTruthy();
    expect(one("b", card).textContent).toBe("Halted safely");
    expect(card.getAttribute("aria-labelledby")).toBe("halted-r_halt");
    expect(card.textContent).toContain("Stopped before it finished.");
    expect(card.textContent).toContain("It finished “Move invoice-0912.pdf” and stopped before the next step. 2 of 3 checklist items are done; 1 is left.");
    expect([...card.querySelectorAll(".halted-left li")].map((li) => li.textContent)).toEqual(["Move photo.jpg"]);
    expect(card.textContent).toContain("What went through: Move a file, Move invoice-0912.pdf.");
    expect(root.textContent).not.toMatch(/(^|\s)Stopped\.(\s|$)/);
    await click(btn("Look at where it stopped", card));
    expect(views.at(-1)).toEqual({ view: "run", params: { runId: "r_halt" }, slot: "pane" });
  });

  it("warns when a change was cut off half way, and drops “safely”", async () => {
    const { c } = await setup();
    await act(() => render(<RunBody run={run({ steps: [step("Move a file"), step("Move photo.jpg", { status: "stopped" })] })} c={c} />, root));
    const card = one(".halted-card.unsure");
    expect(one("b", card).textContent).toBe("Halted");
    expect(one(".halted-unsure", card).textContent).toBe("“Move photo.jpg” was going when it stopped and may not have finished.");
  });

  it("keeps Continue on a step-limit stop, and shows the card on a paused run with Resume (or Hand back) and Stop", async () => {
    const { c } = await setup();
    await act(() => render(<RunBody run={run({ reason: "max_steps", maxSteps: 3 })} c={c} />, root));
    expect(one(".halted-card").textContent).toContain("Reached the step limit (3 steps).");
    const resume = vi.spyOn(c, "requestResume").mockResolvedValue(undefined as never);
    const handBack = vi.spyOn(c, "handBack").mockResolvedValue(undefined as never);
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue(undefined as never);
    await act(() => render(<RunBody run={run({ status: "running", paused: true, endedAt: undefined })} c={c} />, root));
    const card = one(".halted-card");
    expect(card.textContent).toContain("is holding before the next step");
    await click(btn("Resume", card));
    expect(resume).toHaveBeenCalledWith("r_halt");
    await click(btn("Stop", card));
    expect(stop).toHaveBeenCalledWith("r_halt");
    await act(() => render(<RunBody run={run({ status: "running", paused: true, takenOver: true, endedAt: undefined })} c={c} />, root));
    await click(btn("Hand back", one(".halted-card")));
    expect(handBack).toHaveBeenCalledWith("r_halt");
    // A run that is going, or that ended well, has no card.
    await act(() => render(<RunBody run={run({ status: "running", endedAt: undefined })} c={c} />, root));
    expect(root.querySelector(".halted-card")).toBeNull();
    await act(() => render(<RunBody run={run({ status: "done", reason: "end_turn" })} c={c} />, root));
    expect(root.querySelector(".halted-card")).toBeNull();
  });

  describe("Continue after a Stop", () => {
    const openChat = (c: Controller, lastRunId = "r_halt") => c.set({ conv: { id: "conv_x", title: "Notes", createdAt: 1, updatedAt: 1, items: [], history: [], lastRunId, lastStatus: "stopped" } as never });
    const labels = (within: ParentNode) => [...within.querySelectorAll("button")].map((b) => b.textContent?.trim());

    it("offers Continue and Retry on the latest run the person stopped", async () => {
      const { c } = await setup();
      openChat(c);
      await act(() => render(<RunBody run={run()} c={c} />, root));
      const card = one(".halted-card");
      expect(labels(card)).toEqual(["Continue", "Retry", "Look at where it stopped"]);
      expect(need(btn("Continue", card), "Continue").classList.contains("primary")).toBe(true);
      expect(need(btn("Retry", card), "Retry").classList.contains("ghost")).toBe(true);
    });

    it("calls continueRun once with the run id when Continue is pressed on a stopped run", async () => {
      const { c } = await setup();
      openChat(c);
      const cont = vi.spyOn(c, "continueRun").mockResolvedValue(true);
      const retry = vi.spyOn(c, "retryRun").mockResolvedValue(true);
      await act(() => render(<RunBody run={run()} c={c} />, root));
      await click(btn("Continue", one(".halted-card")));
      expect(cont).toHaveBeenCalledExactlyOnceWith("r_halt");
      expect(retry).not.toHaveBeenCalled();
    });

    it("keeps Retry on a stopped run", async () => {
      const { c } = await setup();
      openChat(c);
      const cont = vi.spyOn(c, "continueRun").mockResolvedValue(true);
      const retry = vi.spyOn(c, "retryRun").mockResolvedValue(true);
      await act(() => render(<RunBody run={run()} c={c} />, root));
      await click(btn("Retry", one(".halted-card")));
      expect(retry).toHaveBeenCalledWith("r_halt");
      expect(cont).not.toHaveBeenCalled();
    });

    it("offers no Continue on a stopped run that is not the chat's latest", async () => {
      const { c } = await setup();
      openChat(c, "r_other");
      await act(() => render(<RunBody run={run()} c={c} />, root));
      const card = one(".halted-card");
      expect(btn("Continue", card)).toBeUndefined();
      expect(btn("Look at where it stopped", card)).toBeTruthy();
      expect(btn("Retry", card)).toBeTruthy();
    });

    it("offers no Continue or Retry while the chat is busy", async () => {
      const { c } = await setup();
      openChat(c);
      c.set({ sessions: { conv_x: { conversationId: "conv_x", running: true, queue: [] } } as never });
      await act(() => render(<RunBody run={run()} c={c} />, root));
      const card = one(".halted-card");
      expect(btn("Continue", card)).toBeUndefined();
      expect(btn("Retry", card)).toBeUndefined();
      expect(btn("Look at where it stopped", card)).toBeTruthy();
    });

    it("does not offer Continue for budget, cost or no-progress stops", async () => {
      const { c } = await setup();
      openChat(c);
      for (const reason of ["budget", "max_cost", "no_progress"]) {
        await act(() => render(<RunBody run={run({ reason: reason as never })} c={c} />, root));
        expect(root.querySelector(".halted-card"), reason).not.toBeNull();
        expect(btn("Continue", root), reason).toBeUndefined();
      }
    });

    it("keeps the step-limit card as it was", async () => {
      const { c } = await setup();
      openChat(c);
      await act(() => render(<RunBody run={run({ reason: "max_steps", maxSteps: 3 })} c={c} />, root));
      expect(labels(one(".halted-card"))).toEqual(["Continue", "Look at where it stopped"]);
    });

    it("does not offer Continue on a stopped sub-agent run", async () => {
      const { c } = await setup();
      openChat(c);
      await act(() => render(<RunBody run={run({ parentRunId: "r_parent" })} c={c} />, root));
      const card = one(".halted-card");
      expect(btn("Continue", card)).toBeUndefined();
      expect(btn("Retry", card)).toBeUndefined();
    });
  });

  it("shows on the run page too, in place of the old one-line limit note", async () => {
    const { c } = await setup();
    await c.store.saveRun(run({ reason: "budget", budget: 5000 }));
    await act(() => render(<RunView c={c} runId="r_halt" />, root));
    await until(() => expect(root.querySelector(".halted-card")).toBeTruthy());
    expect(one(".halted-card").textContent).toContain("Stopped at the token budget (5,000 tokens).");
  });
});

describe("Run Details stop request", () => {
  const live = (id = "r_halt") => run({ id, status: "running", reason: undefined, endedAt: undefined });

  it("keeps one Run Details Stop in flight and distinguishes a request from a finished run", async () => {
    const { c, streams } = await setup();
    await c.store.saveRun(live());
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const stop = vi.spyOn(c, "requestStop").mockReturnValue(pending);
    const pause = vi.spyOn(c, "requestPause").mockResolvedValue(undefined);
    await act(() => render(<RunView c={c} runId="r_halt" />, root));
    await until(() => expect(btn("Stop", root)).toBeTruthy());
    const button = need(btn("Stop", root), "Stop");
    const oldPause = need(btn("Pause", root), "Pause");
    try {
      await act(() => { button.click(); button.click(); oldPause.click(); });
      expect(stop.mock.calls).toEqual([["r_halt"]]);
      expect(pause).not.toHaveBeenCalled();
      expect(btn("Requesting stop…", root)?.disabled).toBe(true);
      expect(root.querySelector(".halted-card")).toBeNull();
      await act(async () => { finish(); await pending; });
      expect(root.textContent).toContain("Stop requested. Waiting for the run to stop.");
      expect(root.querySelector(".halted-card")).toBeNull();

      const ended = run();
      await c.store.saveRun(ended);
      await act(async () => { c.set({ runs: { r_halt: ended } }); });
      await until(() => expect(root.querySelector(".halted-card")).toBeTruthy());
      expect(root.textContent).not.toContain("Stop requested");
      expect(stop.mock.calls).toEqual([["r_halt"]]);
      expect(streams()).toBe(0);
    } finally { finish(); }
  });

  it("shows an unconfirmed Run Details Stop without retrying or claiming it stopped", async () => {
    const { c, streams } = await setup();
    await c.store.saveRun(live());
    const stop = vi.spyOn(c, "requestStop").mockRejectedValueOnce(new Error("Fixture write response lost")).mockResolvedValue(undefined);
    await act(() => render(<RunView c={c} runId="r_halt" />, root));
    await until(() => expect(btn("Stop", root)).toBeTruthy());
    await click(btn("Stop", root));
    await until(() => expect(root.textContent).toContain("Could not confirm the stop request."));
    expect(root.querySelector(".halted-card")).toBeNull();
    expect(stop.mock.calls).toEqual([["r_halt"]]);
    await click(btn("Stop", root));
    await until(() => expect(root.textContent).toContain("Stop requested. Waiting for the run to stop."));
    expect(root.textContent).not.toContain("Could not confirm");
    expect(stop.mock.calls).toEqual([["r_halt"], ["r_halt"]]);
    expect(streams()).toBe(0);
  });

  it("does not attach a late Run Details stop result to a replacement run", async () => {
    const { c, streams } = await setup();
    await c.store.saveRun(live());
    await c.store.saveRun({ ...live("r_other"), title: "Another run" });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const stop = vi.spyOn(c, "requestStop").mockReturnValueOnce(pending).mockResolvedValue(undefined);
    await act(() => render(<RunView c={c} runId="r_halt" />, root));
    await until(() => expect(btn("Stop", root)).toBeTruthy());
    const old = need(btn("Stop", root), "original Stop");
    try {
      await click(old);
      await act(() => render(<RunView c={c} runId="r_other" />, root));
      await until(() => expect(root.textContent).toContain("Another run"));
      await act(async () => { finish(); await pending; });
      expect(root.textContent).not.toContain("Stop requested");
      expect(stop.mock.calls).toEqual([["r_halt"]]);
      await click(btn("Stop", root));
      await until(() => expect(root.textContent).toContain("Stop requested"));
      expect(stop.mock.calls).toEqual([["r_halt"], ["r_other"]]);
      expect(streams()).toBe(0);
    } finally { finish(); }
  });
});

describe("AGT-09 · the Tasks row menu", () => {
  async function running() {
    const f = await setup();
    await act(async () => { void f.c.send("Tidy Downloads"); });
    await until(() => expect(f.streams()).toBe(1));
    await act(() => render(<Tasks c={f.c} onOpenChat={() => {}} />, root));
    await until(async () => {
      await act(() => f.c.loadTasks());
      expect(root.querySelector(".trow")?.textContent).toContain("Tidy Downloads");
    });
    return f;
  }
  const row = () => need([...root.querySelectorAll<HTMLElement>(".trow")].find((r) => r.textContent?.includes("Tidy Downloads")), "row");
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]');

  it("puts Pause, Take over and Stop in one menu with a help sentence each; Stop stays on the row", async () => {
    const { c } = await running();
    expect(btn("Pause", row())).toBeUndefined();
    expect(btn("Take over", row())).toBeUndefined();
    expect(btn("Stop", row())).toBeTruthy();
    const opener = need(btn("Control", row()), "Control");
    expect(opener.getAttribute("aria-haspopup")).toBe("menu");
    expect(opener.getAttribute("aria-label")).toBe("Control Tidy Downloads");
    await click(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    const m = need(menu(), "menu");
    expect(m.getAttribute("aria-label")).toBe("Controls for Tidy Downloads");
    const items = [...m.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => one(".run-menu-label", i).textContent)).toEqual(["Pause", "Take over", "Stop"]);
    expect(items.map((i) => one(".run-menu-help", i).textContent)).toEqual([
      "Lets the step that is going finish, then holds before the next one.",
      "Pauses it and gives you its chat and browser tab to steer yourself.",
      "Ends the run. What it finished stays; its chat says what was left.",
    ]);
    const pause = vi.spyOn(c, "requestPause");
    await click(items[0]);
    expect(pause).toHaveBeenCalledWith(c.state.tasks.runs[0].id);
    expect(menu()).toBeNull();
  });

  it("Take over and Stop in the menu call the same controls the row had", async () => {
    const { c } = await running();
    const id = c.state.tasks.runs[0].id;
    const take = vi.spyOn(c, "takeOver").mockResolvedValue(true);
    const stop = vi.spyOn(c, "requestStop").mockResolvedValue(undefined as never);
    await click(btn("Control", row()));
    await click(need(menu(), "menu").querySelectorAll<HTMLElement>('[role="menuitem"]')[1]);
    expect(take).toHaveBeenCalledExactlyOnceWith(id, c.state.tasks.runs[0].conversationId, expect.any(Function));
    await click(btn("Control", row()));
    await click(need(menu(), "menu").querySelectorAll<HTMLElement>('[role="menuitem"]')[2]);
    expect(stop).toHaveBeenCalledWith(id);
    stop.mockClear();
    await click(btn("Stop", row()));
    expect(stop).toHaveBeenCalledWith(id);
  });

  it("offers Hand back once the run is taken over, from a button that says so", async () => {
    const { c } = await running();
    const r = c.state.tasks.runs[0];
    await act(() => { c.set({ tasks: { ...c.state.tasks, runs: [{ ...r, paused: true, takenOver: true }] } }); });
    const opener = need(btn("Hand back…", row()), "Hand back…");
    expect(opener.getAttribute("aria-label")).toBe("Hand back Tidy Downloads");
    const hand = vi.spyOn(c, "handBack").mockResolvedValue(undefined as never);
    await click(opener);
    const labels = [...need(menu(), "menu").querySelectorAll(".run-menu-label")].map((x) => x.textContent);
    expect(labels).toEqual(["Hand back", "Stop"]);
    await click(need(menu(), "menu").querySelector<HTMLElement>('[role="menuitem"]'));
    expect(hand).toHaveBeenCalledWith(r.id);
  });
});

describe("Retry without attachments", () => {
  const B64 = toBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]));
  const REJECTED = "messages.0.content.0.image.source.base64: image exceeds 5 MB maximum";
  const skill = { id: "team:acme:project:p_alpha:report", name: "report", description: "", source: "team:acme", version: 1, scope: "project", scopeId: "p_alpha" };
  const userItem = (id: string, text: string, attachments?: { kind: string; label: string; mediaType?: string; data?: string }[]): ConvItem =>
    ({ kind: "user", id, text, at: 1, ...(attachments ? { attachments } : {}) } as ConvItem);
  const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
  const failed = (id: string, error: string, o: Partial<Run> = {}) => run({ id, conversationId: "conv_1", prompt: "Look at this", status: "error", reason: undefined, error, steps: [], todo: [], ...o });
  const chat = (items: ConvItem[], history: ModelMessage[], o: Partial<Conversation> = {}): Conversation =>
    ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items, history, lastRunId: "r1", lastStatus: "error", ...o });
  const withImage = (text: string): ModelMessage =>
    ({ role: "user", content: [{ type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: `<context kind="page" label="Docs">\nPAGE-TEXT-MARKER\n</context>\n\n${text}` }] });
  /** The chat as the loop leaves it after a failed first turn that carried an image and a page. */
  const imageChat = (text = "Look at this", o: Partial<Conversation> = {}) => chat(
    [userItem("m1", text, [{ kind: "image", label: "shot.png", mediaType: "image/png", data: B64 }, { kind: "page", label: "Docs" }]), runItem("i1", "r1")], [withImage(text)], o);

  async function seed(c: Controller, conv: Conversation, runs: Run[]) {
    for (const r of runs) await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open(conv.id); });
  }
  /** Start the retry, let the model see the request, then let it finish. */
  async function retried(c: Controller, s: ReturnType<typeof stub>, go: () => Promise<boolean>) {
    const done = go();
    await until(() => expect(s.requests.length).toBe(1));
    s.release();
    const ok = await done;
    await act(async () => { await c.session.idle(); });
    return ok;
  }
  const savedUsers = async (c: Controller) => ((await c.store.getConversation("conv_1")) as Conversation).items.filter((i) => i.kind === "user") as Extract<ConvItem, { kind: "user" }>[];

  it("sends the same text again with no image and no page, and says so", async () => {
    const s = await setup();
    const { c } = s;
    await seed(c, imageChat(), [failed("r1", REJECTED)]);
    expect(await retried(c, s, () => c.retryRun("r1", { withoutAttachments: true }))).toBe(true);
    expect(s.requests[0]).toContain("Look at this");
    expect(s.requests[0]).not.toContain('"type":"image"');
    expect(s.requests[0]).not.toContain("PAGE-TEXT-MARKER");
    const users = await savedUsers(c);
    expect(users.map((u) => u.text)).toEqual(["Look at this"]);
    expect(users[0]?.attachments ?? []).toEqual([]);
    expect(c.state.info).toBe("Sent again without the attachments.");
  });

  it("plain Retry and Edit & resend still send what the turn carried", async () => {
    for (const again of [(c: Controller) => c.retryRun("r1"), (c: Controller) => c.editAndResend("m1", "Look at this")]) {
      const s = await setup();
      await seed(s.c, imageChat(), [failed("r1", REJECTED)]);
      expect(await retried(s.c, s, () => again(s.c))).toBe(true);
      expect(s.requests[0]).toContain('"type":"image"');
      expect(s.requests[0]).toContain("PAGE-TEXT-MARKER");
      expect(s.c.state.info).not.toBe("Sent again without the attachments.");
    }
  });

  it("still sends the skill of a /skill turn", async () => {
    const s = await setup([skill]);
    const { c } = s;
    await c.loadSkills();
    const text = "/report Q3";
    const history: ModelMessage[] = [{ role: "user", content: [{ type: "image", mediaType: "image/png", data: B64 },
      { type: "text", text: `<context kind="skill" label="report">\nSteps\n</context>\n\n${text}` }] }];
    await seed(c, chat([userItem("m1", text, [{ kind: "image", label: "shot.png", mediaType: "image/png", data: B64 }, { kind: "skill", label: "report" }]), runItem("i1", "r1")], history,
      { projectId: "p_alpha", projectWorkspace: "acct/ws_alpha" }), [failed("r1", REJECTED, { prompt: text })]);
    expect(await retried(c, s, () => c.retryRun("r1", { withoutAttachments: true }))).toBe(true);
    expect(s.requests[0]).toContain("Read the board without editing it.");
    expect(s.requests[0]).not.toContain('"type":"image"');
  });

  it("is refused while a turn cannot start, and says nothing about attachments", async () => {
    const s = await setup();
    const { c } = s;
    await seed(c, imageChat(), [failed("r1", REJECTED)]);
    vi.spyOn(c as unknown as { turnBlocked: () => string }, "turnBlocked").mockReturnValue("Wait for the agent to finish.");
    expect(await c.retryRun("r1", { withoutAttachments: true })).toBe(false);
    expect(c.state.error).toBe("Wait for the agent to finish.");
    expect(c.state.info).toBeUndefined();
    expect(s.streams()).toBe(0);
  });

  it("refuses an earlier turn with a plain sentence and starts nothing", async () => {
    const s = await setup();
    const { c } = s;
    const conv = chat([userItem("m1", "Look at this", [{ kind: "image", label: "shot.png", mediaType: "image/png", data: B64 }]), runItem("i1", "r1"), userItem("m2", "And now?"), runItem("i2", "r2")],
      [{ role: "user", content: "Look at this" }, { role: "user", content: "And now?" }], { lastRunId: "r2", lastStatus: "done" });
    await seed(c, conv, [failed("r1", REJECTED), failed("r2", "boom", { prompt: "And now?", status: "done", error: undefined })]);
    expect(await c.retryRun("r1", { withoutAttachments: true })).toBe(false);
    expect(c.state.error).toBe("Only the latest turn can be retried without attachments.");
    expect(c.state.info).toBeUndefined();
    expect(s.streams()).toBe(0);
    expect(((await c.store.getConversation("conv_1")) as Conversation).items).toEqual(conv.items);
  });

  const recordedActivity = { id: "fixture-step", kind: "tool", title: "Record fixture count", action: "fixture.counter.v1",
    status: "ok", startedAt: 2, endedAt: 3, output: { count: 1 } } as const;

  it.each([false, true])("keeps the saved run when an attachment failure follows recorded activity (text-only: %s)", async withoutAttachments => {
    const s = await setup();
    const { c } = s;
    const saved = failed("r1", REJECTED, { steps: [recordedActivity] });
    const conv = imageChat();
    await seed(c, conv, [saved]);
    const beforeConv = await c.store.getConversation(conv.id);
    const beforeRun = await c.store.getRun(saved.id);
    let repeated = 0;
    // These entry points do nothing outside the fixture: a call increments only a disposable counter.
    const rewind = vi.spyOn(c, "editAndResend").mockImplementation(async () => { repeated++; return false; });
    const resend = vi.spyOn(c, "send").mockImplementation(async () => { repeated++; return false; });
    expect(await c.retryRun(saved.id, withoutAttachments ? { withoutAttachments: true } : {})).toBe(false);
    expect(repeated).toBe(0);
    expect(rewind).not.toHaveBeenCalled();
    expect(resend).not.toHaveBeenCalled();
    expect(c.state.error).toContain("Review the saved run before sending again");
    expect(await c.store.getConversation(conv.id)).toEqual(beforeConv);
    expect(await c.store.getRun(saved.id)).toEqual(beforeRun);
    expect(s.streams()).toBe(0);
  });

  describe("on the failed card", () => {
    const show = (c: Controller, r: Run) => act(() => render(<RunBody run={r} c={c} />, root));
    const labels = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());

    it("offers the saved run for review instead of either retry after recorded activity", async () => {
      const { c } = await setup();
      const saved = failed("r1", REJECTED, { steps: [recordedActivity] });
      await seed(c, imageChat(), [saved]);
      const retry = vi.spyOn(c, "retryRun").mockResolvedValue(false);
      await show(c, saved);
      expect(btn("Retry", root)).toBeUndefined();
      expect(btn("Retry without attachments", root)).toBeUndefined();
      expect(root.textContent).toContain("Review the saved run before sending again");
      expect(btn("Review saved run", root)).toBeTruthy();
      expect(retry).not.toHaveBeenCalled();
    });

    it("offers both buttons for an image the provider turned down, even when the image was not kept, and sends the flag", async () => {
      const { c } = await setup();
      const r = failed("r1", REJECTED);
      // The thread item recorded the image's kind and label but not its data.
      await seed(c, chat([userItem("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1")], [{ role: "user", content: "Look at this" }]), [r]);
      const retry = vi.spyOn(c, "retryRun").mockResolvedValue(true);
      await show(c, r);
      expect(labels()).toEqual(expect.arrayContaining(["Retry without attachments", "Retry"]));
      await click(btn("Retry without attachments", root));
      expect(retry.mock.calls).toEqual([["r1", { withoutAttachments: true }]]);
      await click(btn("Retry", root));
      expect(retry.mock.calls[1]).toEqual(["r1"]);
    });

    it("offers only Retry when the turn carried nothing, the error is not about an attachment, or the attachment was a skill", async () => {
      const { c } = await setup();
      const cases: [string, ConvItem, string][] = [
        ["nothing carried", userItem("m1", "Look at this"), REJECTED],
        ["a rate limit", userItem("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), "429 Too many requests while reading the image"],
        ["only a skill", userItem("m1", "Look at this", [{ kind: "skill", label: "report" }]), REJECTED],
      ];
      for (const [what, item, error] of cases) {
        const r = failed("r1", error);
        await seed(c, chat([item, runItem("i1", "r1")], [{ role: "user", content: "Look at this" }]), [r]);
        await show(c, r);
        expect(btn("Retry", root), what).toBeTruthy();
        expect(btn("Retry without attachments", root), what).toBeUndefined();
      }
    });

    it("offers only Retry on an earlier turn and nothing on a run that is still going", async () => {
      const { c } = await setup();
      const r1 = failed("r1", REJECTED);
      await seed(c, chat([userItem("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1"), userItem("m2", "And now?"), runItem("i2", "r2")],
        [{ role: "user", content: "Look at this" }, { role: "user", content: "And now?" }], { lastRunId: "r2", lastStatus: "done" }),
      [r1, failed("r2", "", { prompt: "And now?", status: "done", error: undefined })]);
      await show(c, r1);
      expect(btn("Retry", root)).toBeTruthy();
      expect(btn("Retry without attachments", root)).toBeUndefined();
      await show(c, failed("r1", "", { status: "running", error: undefined, endedAt: undefined }));
      expect(btn("Retry", root)).toBeUndefined();
      expect(btn("Retry without attachments", root)).toBeUndefined();
    });
  });
});
