// @vitest-environment happy-dom
// Labs: Porthole (labsPorthole): a card for the run. Pure parts first, then the composer with the switch off and on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSettings } from "../src/core/settings";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { Composer } from "../src/ui/parts";
import { ENDED_KEEP_MS, PortholeCard, STOP_RETRY_MS, cardRun } from "../src/ui/Porthole";
import { PEEK_GAP_MS, currentStep, hostOf, lastPicture, phaseOf, picturesOf, placeOf, planLines, portholeOn, progressOf, shouldPeek, statusLine, verbFor, wakeOf } from "../src/ui/portholeModel";

const step = (o: Partial<Step> & { id: string }): Step => ({ kind: "tool", title: "Working", status: "ok", startedAt: 1_000, ...o } as Step);
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "Find the cheapest flight", prompt: "p", status: "running", startedAt: 500, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: {}, ...o } as unknown as Run);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Porthole: the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(portholeOn(undefined)).toBe(false);
    expect(portholeOn({ labsPorthole: "true" })).toBe(false);
    expect(portholeOn({ labsPorthole: true })).toBe(true);
    expect(readSettings({}).labsPorthole).toBe(false);
    expect(readSettings({ labsPorthole: true }).labsPorthole).toBe(true);
  });

  it("is a boolean app setting, off by default", () => {
    const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../manifest.json"), "utf8")) as { settings: { key: string }[] };
    expect(manifest.settings.find((s) => s.key === "labsPorthole")).toMatchObject({ type: "boolean", default: false });
  });
});

describe("Porthole: what the card says", () => {
  it("lists the model's checklist as the plan, and counts it for the ring", () => {
    const r = run([], { todo: [{ text: "Read the post", status: "done" }, { text: "Find the code", status: "in_progress" }, { text: "Build it", status: "pending" }, { text: "Merge", status: "blocked", blockedReason: "checks red" }] });
    expect(planLines(r).lines.map((l) => [l.text, l.state])).toEqual([["Read the post", "done"], ["Find the code", "now"], ["Build it", "next"], ["Merge", "blocked"]]);
    expect(planLines(r).lines[3]?.note).toBe("checks red");
    expect(progressOf(r)).toEqual({ done: 1, total: 4 });
    expect(currentStep(r)).toBe("Find the code");
  });

  it("shows the newest steps when the run keeps no checklist, and no step as current once it has ended", () => {
    const steps = Array.from({ length: 8 }, (_, i) => step({ id: `s${i}`, title: `Step ${i} · detail` }));
    steps.push(step({ id: "m", kind: "model", title: "claude" }), step({ id: "go", title: "Open x.com", status: "running" }));
    const p = planLines(run(steps));
    expect(p.fromSteps).toBe(true);
    expect(p.hidden).toBe(3);
    expect(p.lines.map((l) => l.text)).toEqual(["Step 3", "Step 4", "Step 5", "Step 6", "Step 7", "Open x.com"]);
    expect(p.lines.at(-1)?.state).toBe("now");
    expect(planLines(run([step({ id: "go", status: "running" })], { status: "stopped" })).lines[0]?.state).toBe("next");
    expect(planLines(run([step({ id: "d", status: "denied" })])).lines[0]).toMatchObject({ state: "blocked", note: "Not allowed" });
  });

  it("reads the run's phase and a short status line", () => {
    expect(phaseOf(run([]))).toBe("working");
    expect(phaseOf(run([], { paused: true }))).toBe("paused");
    expect(phaseOf(run([step({ id: "w", status: "waiting" })]))).toBe("waiting");
    expect(phaseOf(run([], { status: "error" }))).toBe("failed");
    expect(statusLine(run([step({ id: "t", action: "terminal.run.v1", title: "Run · ls", status: "running" })]))).toBe("Running a command");
    expect(statusLine(run([step({ id: "w", title: "Send mail · to x", status: "waiting" })]))).toBe("Waiting for you to allow send mail");
    expect(statusLine(run([step({ id: "q", virtual: "ask", status: "waiting" })]))).toBe("Asking you something");
    expect(statusLine(run([step({ id: "m", kind: "model", status: "running" })]))).toBe("Thinking");
    expect(statusLine(run([step({ id: "a" }), step({ id: "b" })], { status: "done" }))).toBe("Done in 2 steps");
    expect(statusLine(run([step({ id: "a" })], { status: "done" }))).toBe("Done in 1 step");
    expect(statusLine(run([], { status: "done" }))).toBe("Done");
    expect(statusLine(run([], { status: "stopped" }))).toBe("You stopped it");
    expect(statusLine(run([], { takenOver: true }))).toMatch(/hand it back/);
    expect(verbFor({ action: "browser.read.v1", title: "x" })).toBe("Reading a page");
    expect(verbFor({ action: "notes.create.v1", title: "Create note · x" })).toBe("Create note");
  });

  it("finds where the run acts: the site for the Browser, filled in from the step that opened it", () => {
    const r = run([
      step({ id: "n", action: "browser.navigate.v1", input: { url: "https://www.x.com/lukew" }, output: { ok: true, tabId: "t1", url: "https://x.com/LukeW/status/1", title: "LukeW on X" } }),
      step({ id: "c", action: "browser.click.v1", output: JSON.stringify({ ok: true }), status: "running" }),
    ], { tabId: "t1" });
    expect(placeOf(r)).toEqual({ app: "browser", label: "x.com", icon: "globe", url: "https://x.com/LukeW/status/1", title: "LukeW on X", stepId: "c", tabId: "t1" });
    expect(placeOf(run([step({ id: "t", action: "terminal.run.v1" })]))).toMatchObject({ app: "terminal", label: "Terminal", icon: "term" });
    expect(placeOf(run([step({ id: "m", kind: "model" })]))).toBeUndefined();
    expect(hostOf("file:///etc/passwd")).toBeUndefined();
    expect(hostOf("not a url")).toBeUndefined();
  });

  it("distinguishes working and returned sub-agents (Crew)", () => {
    const kids = [{ id: "a", subRunId: "s1", task: "x", status: "done", startedAt: 1 }, { id: "b", subRunId: "s2", task: "y", status: "running", startedAt: 1 }, { id: "c", subRunId: "s3", task: "z", status: "running", startedAt: 1 }];
    expect(statusLine(run([step({ id: "f", virtual: "delegate", virtualKind: "fanout", status: "running", children: kids as never })]))).toBe("Sub-agents: 2 working, 1 returned");
    expect(statusLine(run([step({ id: "d", virtual: "delegate", status: "running" })]))).toBe("A sub-agent is working on it");
  });

  it("traces the run's wake: each change of site or app, in order, a return making a new stop", () => {
    const w = wakeOf(run([
      step({ id: "1", action: "browser.navigate.v1", input: { url: "https://x.com/a" } }),
      step({ id: "2", action: "browser.read.v1", output: { url: "https://x.com/a" } }),
      step({ id: "3", action: "browser.click.v1" }),
      step({ id: "m", kind: "model" }),
      step({ id: "4", action: "terminal.run.v1" }),
      step({ id: "5", action: "browser.navigate.v1", output: { url: "https://www.github.com/k/m" } }),
      step({ id: "6", action: "browser.navigate.v1", output: { url: "https://x.com/b" } }),
    ]));
    expect(w.stops.map((st) => [st.label, st.stepIds])).toEqual([["x.com", ["1", "2", "3"]], ["Terminal", ["4"]], ["github.com", ["5"]], ["x.com", ["6"]]]);
    expect(wakeOf(run(Array.from({ length: 9 }, (_, i) => step({ id: `s${i}`, action: i % 2 ? "notes.create.v1" : "terminal.run.v1" }))), 6).hidden).toBe(3);
  });

  it("uses a picture the run took itself", () => {
    const r = run([step({ id: "p", action: "browser.screenshot.v1", output: { ok: true, mime: "image/png", data: PNG } })]);
    expect(lastPicture(r)).toEqual({ src: `data:image/png;base64,${PNG}`, stepId: "p" });
    expect(lastPicture(run([step({ id: "p", action: "browser.screenshot.v1", output: "[image attached]" })]))).toBeUndefined();
    expect(picturesOf(r)).toEqual([{ src: `data:image/png;base64,${PNG}`, stepId: "p" }]);
  });

  it("asks for a live picture only of the run's own tab, while open and working, once per step, spaced out, and never after a failure", () => {
    const place = { app: "browser", label: "x.com", icon: "globe", stepId: "s2", tabId: "t1" };
    const base = { open: true, phase: "working" as const, place, now: 100_000, failed: false, available: true };
    expect(shouldPeek(base)).toBe(true);
    expect(shouldPeek({ ...base, open: false })).toBe(false);
    expect(shouldPeek({ ...base, phase: "waiting" })).toBe(false);
    expect(shouldPeek({ ...base, failed: true })).toBe(false);
    expect(shouldPeek({ ...base, available: false })).toBe(false);
    expect(shouldPeek({ ...base, place: { ...place, tabId: undefined } })).toBe(false);
    expect(shouldPeek({ ...base, place: { ...place, app: "terminal" } })).toBe(false);
    expect(shouldPeek({ ...base, lastStepId: "s2", lastAt: 0 })).toBe(false);
    expect(shouldPeek({ ...base, lastStepId: "s1", lastAt: base.now - PEEK_GAP_MS + 1 })).toBe(false);
    expect(shouldPeek({ ...base, lastStepId: "s1", lastAt: base.now - PEEK_GAP_MS })).toBe(true);
  });

  it("is about the open chat's live run, or its last run for a while after it ended, never a sub-agent's", () => {
    const live = run([]);
    expect(cardRun({ session: { running: true, runId: "r1", queue: [] }, runs: { r1: live } } as never)?.id).toBe("r1");
    expect(cardRun({ session: { running: true, runId: "r1", queue: [] }, runs: { r1: { ...live, parentRunId: "p" } } } as never)).toBeUndefined();
    const ended = run([], { status: "done", endedAt: 10_000 });
    const s = { session: { running: false, queue: [] }, conv: { id: "a", lastRunId: "r1" }, runs: { r1: ended } } as never;
    expect(cardRun(s, 10_000 + ENDED_KEEP_MS)?.id).toBe("r1");
    expect(cardRun(s, 10_000 + ENDED_KEEP_MS + 1)).toBeUndefined();
  });
});

// ---------------------------------------------------------------- in the composer

type Listener = (v: unknown) => void;
const root = document.createElement("div");
const q = (sel: string, from: ParentNode = root) => from.querySelector(sel) as HTMLElement;
document.body.append(root);
afterEach(() => { render(null, root); vi.useRealTimers(); });

function setup(settings: Record<string, unknown>, invoke?: (action: string, input: unknown) => Promise<unknown>) {
  const listeners: Listener[] = [];
  const calls: string[] = [];
  const invoked: { action: string; input: unknown }[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [{ text: "Checklist item", status: "pending" }], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, send: async () => true,
    setResearch: () => {}, setEnsemble: () => {}, stop: () => calls.push("stop"),
    mini: {
      settings,
      on: (ev: string, fn: Listener) => { if (ev === "settings") listeners.push(fn); return () => {}; },
      ui: { openView: () => {} },
      invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return (invoke ?? (async () => ({ status: "ok", output: { mime: "image/png", data: PNG } })))(action, input); },
    },
  };
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, runs: {}, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", actions: [{ id: "browser.screenshot.v1", sideEffect: "none" }], ...o });
  return { c, state, listeners, calls, invoked };
}

const show = async (c: object, s: unknown) => {
  Object.assign(c, { state: s });
  await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
};
const running = (r: Run) => ({ session: { running: true, runId: r.id, queue: [] }, runs: { [r.id]: r } });
const browsing = (o: Partial<Run> = {}) => run([
  step({ id: "n", action: "browser.navigate.v1", title: "Open x.com", output: { ok: true, tabId: "t1", url: "https://x.com/LukeW", title: "LukeW" } }),
  step({ id: "r", action: "browser.read.v1", title: "Read the post · x.com", status: "running", output: undefined }),
], { tabId: "t1", todo: [{ text: "Read the post", status: "in_progress" }, { text: "Build it", status: "pending" }], ...o });

it("reports the actual Crew phases on a mounted Porthole card", async () => {
  vi.useFakeTimers({ now: 10_000, toFake: ["Date", "setInterval", "clearInterval"] });
  const invoked = vi.fn(async () => { throw new Error("Unexpected app action in a Porthole display fixture"); });
  const net = vi.fn(async () => { throw new Error("Unexpected network in a Porthole display fixture"); });
  vi.stubGlobal("fetch", net);
  const stopped = vi.fn();
  const c = { mini: { settings: { labsPorthole: true }, invoke: invoked }, stop: stopped };
  const draw = (states: readonly FanoutChild["status"][]) => {
    const children = states.map((status, i): FanoutChild => ({
      id: `local-child-${i}`, subRunId: "", task: "Local fixture task", startedAt: 1_000, status,
    }));
    const r = run([step({ id: "local-crew", title: "Fixture grouping", status: "running", virtual: "delegate", virtualKind: "fanout", children })], {
      id: "local-porthole-run", title: "Local Porthole fixture",
    });
    const s = { conv: { id: "local-chat" }, session: { running: true, runId: r.id, queue: [] }, runs: { [r.id]: r }, actions: [] };
    return act(async () => { render(<PortholeCard c={c as never} s={s as never} />, root); });
  };
  try {
    const reported: (string | null | undefined)[] = [];
    await draw(["waiting", "waiting", "waiting", "waiting", "waiting"]);
    const card = root.querySelector(".ph-card");
    if (!card) throw new Error("Expected the local Porthole card");
    expect(card.getAttribute("aria-label")).toBe("Run: Local Porthole fixture");
    reported.push(card.querySelector(".ph-status")?.textContent);
    await draw(["running", "waiting", "done", "error", "stopped"]);
    expect(root.querySelector(".ph-card")).toBe(card);
    reported.push(card.querySelector(".ph-status")?.textContent);
    await draw(["done", "done", "done", "error", "stopped"]);
    expect(root.querySelector(".ph-card")).toBe(card);
    reported.push(card.querySelector(".ph-status")?.textContent);

    expect(card.querySelector("img, iframe")).toBeNull();
    expect(invoked).not.toHaveBeenCalled();
    expect(stopped).not.toHaveBeenCalled();
    expect(net).not.toHaveBeenCalled();
    expect(reported).toEqual([
      "Sub-agents: 5 waiting",
      "Sub-agents: 1 working, 1 waiting, 1 returned, 1 failed, 1 stopped",
      "Sub-agents: 3 returned, 1 failed, 1 stopped",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("Porthole in the composer", () => {
  it.each(["open", "folded", "failed"] as const)("rechecks the current Porthole step after an older picture settles (%s)", async (mode) => {
    vi.useFakeTimers({ now: 10_000, toFake: ["Date"] });
    const fixtureImage = { status: "ok", output: { mime: "image/png", data: PNG } };
    let finish: (result: unknown) => void = () => undefined;
    const held = new Promise<unknown>((resolve) => { finish = resolve; });
    let finishNext: (result: unknown) => void = () => undefined;
    const heldNext = new Promise<unknown>((resolve) => { finishNext = resolve; });
    let asked = 0;
    const { c, state, invoked, calls } = setup({ labsPorthole: true }, async () => {
      asked++;
      if (asked === 1) return held;
      if (asked !== 2) throw new Error("Unexpected duplicate fake Porthole invocation");
      return heldNext;
    });
    const fakeFetch = vi.fn(async () => { throw new Error("Unexpected network from Porthole fixture"); });
    vi.stubGlobal("fetch", fakeFetch);
    const before = run([
      step({ id: "fixture-a", action: "browser.navigate.v1", output: { tabId: "t1", url: "https://fixture.invalid/old", title: "Fixture old page" } }),
    ], { tabId: "t1", title: "Synthetic Porthole run" });
    const next = {
      ...before,
      steps: [
        ...before.steps,
        step({ id: "fixture-b", action: "browser.navigate.v1", output: { tabId: "t1", url: "https://fixture.invalid/next", title: "Fixture next page" } }),
      ],
    };
    const expected = { action: "browser.screenshot.v1", input: { tabId: "t1", runId: "r1" } };
    try {
      await show(c, state(running(before)));
      expect(invoked).toEqual([expected]);

      // Do not let the spacing gate explain a missing recheck in the positive.
      vi.setSystemTime(10_000 + PEEK_GAP_MS + 1);
      await show(c, state(running(next)));
      expect(invoked).toEqual([expected]);
      expect(root.querySelector(".ph-glass img")).toBeNull();
      expect(root.querySelector(".ph-sketch")?.textContent).toContain("Fixture next page");
      if (mode === "folded") {
        const fold = root.querySelector<HTMLButtonElement>('button[aria-label="Fold the card"]');
        if (!fold) throw new Error("Expected Porthole fold control");
        await act(() => fold.click());
        expect(root.querySelector(".ph-body")).toBeNull();
      }

      await act(async () => {
        finish(mode === "failed" ? { status: "denied" } : fixtureImage);
        await held;
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
      expect(root.querySelector(".ph-glass img")).toBeNull();
      if (mode === "open") {
        expect(invoked).toEqual([expected, expected]);
        await act(async () => {
          finishNext(fixtureImage);
          await heldNext;
          for (let i = 0; i < 10; i++) await Promise.resolve();
        });
        expect(root.querySelector(".ph-glass img")?.getAttribute("alt")).toBe("The page the agent is on: Fixture next page");
      } else {
        expect(invoked).toEqual([expected]);
      }
      expect(calls).toEqual([]);
      expect(fakeFetch).not.toHaveBeenCalled();
    } finally {
      finish({ status: "denied" });
      finishNext({ status: "denied" });
      vi.unstubAllGlobals();
    }
  });

  it("shows no Porthole card while the switch is off; the Browser preview card takes its place", async () => {
    const { c, state } = setup({});
    await show(c, state(running(browsing())));
    expect(root.querySelector(".ph-card")).toBeNull();
    expect(root.querySelector(".bpeek")).not.toBeNull();
    expect(root.textContent).toContain("Checklist item");
  });

  it("asks for no picture and shows no preview while the run is not in a Browser tab", async () => {
    const { c, state, invoked } = setup({});
    await show(c, state(running(run([step({ id: "t", action: "terminal.run.v1", status: "running" })]))));
    expect(root.querySelector(".bpeek")).toBeNull();
    expect(invoked).toEqual([]);
  });

  it("shows the run's card: title, status, the site with a live dot, the step, the plan and Stop", async () => {
    const { c, state } = setup({ labsPorthole: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    const card = q(".ph-card");
    expect(q(".ph-name", card).textContent).toBe("Find the cheapest flight");
    expect(q(".ph-status", card).textContent).toBe("Reading a page");
    expect(q(".ph-place", card).textContent).toBe("x.com");
    expect(q(".ph-dot", card).textContent).toBe("Live");
    expect(q(".ph-step", card).textContent).toBe("Step: Read the post");
    expect([...card.querySelectorAll(".ph-plan li")].map((l) => l.getAttribute("data-state"))).toEqual(["now", "next"]);
    expect(card.querySelector('[aria-label="0 of 2 steps done"]')).not.toBeNull();
    expect(root.textContent).not.toContain("Checklist item");
    expect(card.querySelector(".ph-stop")).not.toBeNull();
  });

  it("Stop calls the controller's stop and nothing else", async () => {
    const { c, state, calls } = setup({ labsPorthole: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    await act(() => { (root.querySelector(".ph-stop") as HTMLButtonElement).click(); });
    expect(calls).toEqual(["stop"]);
    expect(q(".ph-status").textContent).toBe("Stopping…");
    expect((root.querySelector(".ph-stop") as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not stop a replacement run that arrived before the displayed card repainted", async () => {
    const { c, state, calls } = setup({ labsPorthole: true }, async () => ({ status: "denied" }));
    const live = state(running(browsing()));
    const current = { ...c, state: live };
    await show(current, live);
    const stop = root.querySelector<HTMLButtonElement>(".ph-stop");
    if (!stop) throw new Error("Missing Stop button for the original run");
    current.state = state(running(browsing({ id: "replacement" })));
    await act(() => { stop.click(); });
    expect(calls).toEqual([]);
    expect(q(".ph-status").textContent).not.toBe("Stopping…");
  });

  it("lets Stop be pressed again when the run is still going after a while", async () => {
    vi.useFakeTimers();
    const { c, state, calls } = setup({ labsPorthole: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    await act(() => { (root.querySelector(".ph-stop") as HTMLButtonElement).click(); });
    expect((root.querySelector(".ph-stop") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(STOP_RETRY_MS + 100); });
    expect((root.querySelector(".ph-stop") as HTMLButtonElement).disabled).toBe(false);
    await act(() => { (root.querySelector(".ph-stop") as HTMLButtonElement).click(); });
    expect(calls).toEqual(["stop", "stop"]);
  });

  it("with Shades on too, the card alone says what the run is doing (one status line, one card Stop)", async () => {
    const { c, state } = setup({ labsPorthole: true, labsShades: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    expect(root.querySelectorAll(".ph-status").length).toBe(1);
    expect(root.querySelectorAll(".ph-stop").length).toBe(1);
    expect(root.querySelector(".ag-shade-now")).toBeNull();
  });

  it("shows a live picture of the run's own tab, asked once with the run's id", async () => {
    const { c, state, invoked } = setup({ labsPorthole: true });
    await show(c, state(running(browsing())));
    await act(async () => { await Promise.resolve(); });
    expect(invoked).toEqual([{ action: "browser.screenshot.v1", input: { tabId: "t1", runId: "r1" } }]);
    expect(q(".ph-glass img").getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    await show(c, state(running(browsing())));
    expect(invoked.length).toBe(1);
  });

  it("asks for no picture of a tab the run did not open, while folded, or once a try failed", async () => {
    const a = setup({ labsPorthole: true });
    await show(a.c, a.state(running(browsing({ tabId: "other" }))));
    expect(a.invoked).toEqual([]);
    expect(q(".ph-sketch").textContent).toContain("LukeW");

    const b = setup({ labsPorthole: true }, async () => { throw new Error("unsupported"); });
    await show(b.c, b.state(running(browsing())));
    await act(async () => { await Promise.resolve(); });
    expect(b.invoked.length).toBe(1);
    const more = browsing();
    more.steps.push(step({ id: "c", action: "browser.click.v1", status: "running", startedAt: 99_000_000 }));
    await show(b.c, b.state(running(more)));
    expect(b.invoked.length).toBe(1);

    const d = setup({ labsPorthole: true });
    await show(d.c, d.state(running(browsing({ status: "waiting" }))));
    expect(d.invoked).toEqual([]);
  });

  it("folds and opens, and an ended run's card starts folded with no Stop and can be closed", async () => {
    const { c, state } = setup({ labsPorthole: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    await act(() => { (root.querySelector('[aria-label="Fold the card"]') as HTMLButtonElement).click(); });
    expect(root.querySelector(".ph-body")).toBeNull();
    expect(q(".ph-status").textContent).toBe("Reading a page");
    await act(() => { (root.querySelector(".ph-title") as HTMLButtonElement).click(); });
    expect(root.querySelector(".ph-body")).not.toBeNull();

    // A run that ends while the card was left as it was folds; this one is another run, opened fresh.
    const done = browsing({ id: "r2", status: "done", endedAt: Date.now() });
    done.steps = done.steps.map((st) => ({ ...st, status: "ok" as const }));
    done.todo = (done.todo ?? []).map((t) => ({ ...t, status: "done" as const }));
    await show(c, state({ conv: { id: "a", lastRunId: "r2" }, session: { running: false, queue: [] }, runs: { r2: done } }));
    expect(root.querySelector(".ph-body")).toBeNull();
    expect(q(".ph-status").textContent).toBe("Done in 2 steps");
    expect(root.querySelector(".ph-stop")).toBeNull();
    await act(() => { (root.querySelector('[aria-label="Close the card"]') as HTMLButtonElement).click(); });
    expect(root.querySelector(".ph-card")).toBeNull();
    expect(root.textContent).toContain("Checklist item");
  });

  it("does not label pixels from another page on the same site as the current step", async () => {
    const { c, state, invoked } = setup({ labsPorthole: true });
    const screenshot = (id: string, page: string, title: string) => step({
      id, action: "browser.screenshot.v1", output: { url: page, title, mime: "image/png", data: PNG, tabId: "t1" },
    });
    const old = screenshot("old-page", "https://fixture.test/old", "Old page");
    const navigation = step({
      id: "new-navigation", action: "browser.navigate.v1", output: { url: "https://fixture.test/new", title: "New page", tabId: "t1" },
    });
    const display = (steps: Step[]) => show(c, state({ ...running(run(steps, { tabId: "t1" })), actions: [] }));
    await display([old]);
    expect(q(".ph-glass img").getAttribute("alt")).toContain("Old page");

    await display([old, navigation]);
    expect(root.querySelector(".ph-glass img")).toBeNull();
    expect(q(".ph-sketch").textContent).toContain("New page");

    await display([old, navigation, screenshot("new-page", "https://fixture.test/new", "New page")]);
    expect(q(".ph-glass img").getAttribute("alt")).toContain("New page");
    expect(invoked).toEqual([]);
  });

  it("does not keep a late picture from another run with the same step IDs", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    const { c, state, invoked } = setup({ labsPorthole: true }, () => pending);
    await show(c, state(running(browsing())));
    expect(invoked).toEqual([{ action: "browser.screenshot.v1", input: { tabId: "t1", runId: "r1" } }]);
    await show(c, state({ ...running(browsing({ id: "another-run" })), actions: [] }));
    await act(async () => { finish({ status: "ok", output: { mime: "image/png", data: PNG } }); await pending; });
    expect(root.querySelector(".ph-glass img")).toBeNull();
    expect(q(".ph-sketch").textContent).toContain("LukeW");
    expect(invoked).toHaveLength(1);
  });

  it("shows the wake under the window, and holds an earlier picture until Back to now", async () => {
    const r = run([
      step({ id: "p1", action: "browser.screenshot.v1", output: { url: "https://github.com/k", mime: "image/png", data: PNG } }),
      step({ id: "n", action: "browser.navigate.v1", output: { url: "https://x.com/a", tabId: "t1" } }),
      step({ id: "t", action: "terminal.run.v1", title: "Run · ls", status: "running" }),
    ], { tabId: "t1" });
    const { c, state } = setup({ labsPorthole: true });
    await show(c, state(running(r)));
    const stops = [...root.querySelectorAll(".ph-wake li")].map((l) => l.textContent);
    expect(stops).toEqual(["github.com", "x.com", "Terminal"]);
    expect(q(".ph-wake li.here").textContent).toBe("Terminal");
    expect(root.querySelector(".ph-glass img")).toBeNull();
    expect(q(".ph-sketch").textContent).toContain("Terminal");
    await act(() => { q('.ph-wake button[title="See github.com as it was"]').click(); });
    expect(q(".ph-back").textContent).toBe("Back to now");
    expect(q(".ph-glass img").getAttribute("alt")).toContain("github.com");
    await act(() => { q(".ph-back").click(); });
    expect(root.querySelector(".ph-back")).toBeNull();
    expect(root.querySelector(".ph-glass img")).toBeNull();
    expect(q(".ph-sketch").textContent).toContain("Terminal");
  });

  it("leaves the run's working line to the card when Shades is on too, but still docks a request", async () => {
    const { c, state } = setup({ labsPorthole: true, labsShades: true }, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    expect(root.querySelector(".ag-shade-now")).toBeNull();
    const waiting = browsing({ status: "waiting" });
    waiting.steps.push(step({ id: "w", title: "Send mail · to x", status: "waiting", request: "req1" }));
    await show(c, state(running(waiting)));
    expect(q(".ag-shade-now.wait").textContent).toContain("Allow send mail?");
  });

  it("follows the switch as it changes", async () => {
    const { c, state, listeners } = setup({}, async () => ({ status: "denied" }));
    await show(c, state(running(browsing())));
    expect(root.querySelector(".ph-card")).toBeNull();
    await act(() => { for (const l of listeners) l({ labsPorthole: true }); });
    expect(root.querySelector(".ph-card")).not.toBeNull();
  });
});

describe("Browser preview card (BrowserPeek), like Aside's", () => {
  it("shows the page title, the site and a live picture of the run's own tab", async () => {
    const { c, state, invoked } = setup({});
    await show(c, state(running(browsing())));
    await act(async () => { await Promise.resolve(); });
    const card = q(".bpeek");
    expect(q(".bpeek-title b", card).textContent).toBe("LukeW");
    expect(q(".bpeek-host", card).textContent).toBe("x.com");
    expect(q(".bpeek-status", card).textContent).toBe("Reading a page");
    expect(invoked).toEqual([{ action: "browser.screenshot.v1", input: { tabId: "t1", runId: "r1" } }]);
    expect(q(".bpeek-glass img").getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
  });

  it("Show opens the run's tab in Browser beside the chat; Stop stops the run once", async () => {
    const { c, state, calls } = setup({}, async () => ({ status: "denied" }));
    const opened: unknown[] = [];
    c.mini.ui.openView = ((spec: unknown) => { opened.push(spec); }) as never;
    await show(c, state(running(browsing())));
    expect(q(".bpeek-wait").textContent).toContain("Opening the page");
    const buttons = [...root.querySelectorAll(".bpeek-foot button")] as HTMLButtonElement[];
    await act(async () => { buttons.find((b) => b.textContent === "Show")!.click(); });
    expect(opened).toEqual([{ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: "t1" } }]);
    await act(async () => { buttons.find((b) => b.textContent === "Stop")!.click(); });
    expect(calls).toEqual(["stop"]);
    expect(q(".bpeek-status").textContent).toBe("Stopping…");
    expect((root.querySelector(".bpeek-foot button:disabled") as HTMLButtonElement | null)?.textContent).toBe("Stopping…");
  });

  it("× hides the card for this run only, and a sub-run or an ended run gets none", async () => {
    const { c, state } = setup({});
    await show(c, state(running(browsing())));
    await act(async () => { q('.bpeek-head button[aria-label="Hide the preview for this task"]').click(); });
    expect(root.querySelector(".bpeek")).toBeNull();
    await show(c, state(running(browsing({ id: "r2" }))));
    expect(root.querySelector(".bpeek")).not.toBeNull();
    await show(c, state(running(browsing({ id: "r3", parentRunId: "r2" }))));
    expect(root.querySelector(".bpeek")).toBeNull();
    await show(c, state(running(browsing({ id: "r4", status: "done" }))));
    expect(root.querySelector(".bpeek")).toBeNull();
  });
});
