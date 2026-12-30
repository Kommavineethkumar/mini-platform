// @vitest-environment happy-dom
// The live preview in the chat, with Labs › Porthole (labsPorthole) off and on. Pure parts first, then the card.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSettings } from "../src/core/settings";
import type { Run, Step } from "../src/core/types";
import { Composer } from "../src/ui/parts";
import { ENDED_KEEP_MS, RunPreview, cardRun, previewRun } from "../src/ui/Porthole";
import { PEEK_GAP_MS, currentStep, floatRoom, hostOf, lastPicture, phaseOf, picturesOf, placeOf, portholeOn, shouldPeek, statusLine, verbFor, wakeOf } from "../src/ui/portholeModel";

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
  it("names the step it is on: the one running or waiting, else the checklist's current item", () => {
    const todo = [{ text: "Read the post", status: "done" }, { text: "Find the code", status: "in_progress" }] as Run["todo"];
    expect(currentStep(run([], { todo }))).toBe("Find the code");
    expect(currentStep(run([step({ id: "go", title: "Open x.com", status: "running" })], { todo }))).toBe("Open x.com");
    expect(currentStep(run([step({ id: "d" })]))).toBeUndefined();
  });

  it("has nothing to preview until the run is in an app, and the Agent's own steps are not one", () => {
    const at = (r: Run) => ({ session: { running: true, runId: "r1", queue: [] }, runs: { r1: r } }) as never;
    for (const lab of [false, true]) {
      expect(previewRun(at(run([])), lab)).toBeUndefined();
      expect(previewRun(at(run([step({ id: "m", kind: "model", status: "running" })])), lab)).toBeUndefined();
      expect(previewRun(at(run([step({ id: "a", action: "agent.memory.search.v1" })])), lab)).toBeUndefined();
    }
    const shell = run([step({ id: "t", action: "terminal.run.v1", status: "running" })]);
    expect(previewRun(at(shell), false)).toBeUndefined();
    expect(previewRun(at(shell), true)?.id).toBe("r1");
  });

  it("floats beside the column only where a copy fits, never over it", () => {
    expect(floatRoom(0)).toBe(0);
    expect(floatRoom(180)).toBe(0);
    expect(floatRoom(230)).toBeGreaterThanOrEqual(176);
    expect(floatRoom(900)).toBe(240);
  });

  it("reads the run's phase and a short status line", () => {
    expect(phaseOf(run([]))).toBe("working");
    expect(phaseOf(run([], { paused: true }))).toBe("paused");
    expect(phaseOf(run([step({ id: "w", status: "waiting" })]))).toBe("waiting");
    expect(phaseOf(run([], { status: "error" }))).toBe("failed");
    expect(statusLine(run([step({ id: "t", action: "terminal.run.v1", title: "Run · ls", status: "running" })]))).toBe("Running a command");
    expect(statusLine(run([step({ id: "w", title: "Send mail · to x", status: "waiting" })]))).toBe("Asking to send mail");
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

  it("says how many sub-agents are at work while the run splits the task (Crew)", () => {
    const kids = [{ id: "a", subRunId: "s1", task: "x", status: "done", startedAt: 1 }, { id: "b", subRunId: "s2", task: "y", status: "running", startedAt: 1 }, { id: "c", subRunId: "s3", task: "z", status: "running", startedAt: 1 }];
    expect(statusLine(run([step({ id: "f", virtual: "delegate", virtualKind: "fanout", status: "running", children: kids as never })]))).toBe("3 helpers at work, 1 done");
    expect(statusLine(run([step({ id: "d", virtual: "delegate", status: "running" })]))).toBe("A helper is working on it");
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

// ---------------------------------------------------------------- in the chat

type Listener = (v: unknown) => void;
const root = document.createElement("div");
const q = (sel: string, from: ParentNode = root) => from.querySelector(sel) as HTMLElement;
document.body.append(root);
afterEach(() => { render(null, root); vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup(settings: Record<string, unknown>, invoke?: (action: string, input: unknown) => Promise<unknown>) {
  const listeners: Listener[] = [];
  const invoked: { action: string; input: unknown }[] = [];
  const opened: unknown[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [{ text: "Checklist item", status: "pending" }], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, send: async () => true,
    setResearch: () => {}, setEnsemble: () => {}, stop: () => {},
    mini: {
      settings,
      on: (ev: string, fn: Listener) => { if (ev === "settings") listeners.push(fn); return () => {}; },
      ui: { openView: (spec: unknown) => { opened.push(spec); } },
      invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return (invoke ?? (async () => ({ status: "ok", output: { mime: "image/png", data: PNG } })))(action, input); },
    },
  };
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, runs: {}, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", actions: [{ id: "browser.screenshot.v1", sideEffect: "none" }], ...o });
  return { c, state, listeners, invoked, opened };
}

const scroller = () => root;
const settle = () => act(async () => { await Promise.resolve(); });
const show = async (c: object, s: unknown) => {
  Object.assign(c, { state: s });
  await act(async () => { render(<RunPreview c={c as never} s={s as never} scroller={scroller} />, root); });
};
const compose = async (c: object, s: unknown) => {
  Object.assign(c, { state: s });
  await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
};
const press = (sel: string) => act(async () => { q(sel).click(); });
const running = (r: Run) => ({ session: { running: true, runId: r.id, queue: [] }, runs: { [r.id]: r } });
const browsing = (o: Partial<Run> = {}) => run([
  step({ id: "n", action: "browser.navigate.v1", title: "Open x.com", output: { ok: true, tabId: "t1", url: "https://x.com/LukeW", title: "LukeW" } }),
  step({ id: "r", action: "browser.read.v1", title: "Read the post · x.com", status: "running", output: undefined }),
], { tabId: "t1", ...o });
const refused = async () => ({ status: "denied" });

describe("the live preview in the chat", () => {
  it("shows nothing for a run that has opened no app, whatever the switch says", async () => {
    for (const settings of [{}, { labsPorthole: true }]) {
      render(null, root);
      const { c, state, invoked } = setup(settings);
      await show(c, state(running(run([step({ id: "m", kind: "model", status: "running" })]))));
      expect(root.textContent).toBe("");
      expect(root.querySelector(".rp-card")).toBeNull();
      expect(invoked).toEqual([]);
    }
  });

  it("comes up when the run opens a page: its title, site and step, one live dot, and a picture asked for once", async () => {
    const { c, state, invoked } = setup({});
    await show(c, state(running(run([step({ id: "m", kind: "model", status: "running" })]))));
    await show(c, state(running(browsing())));
    await settle();
    expect(q(".rp-title").textContent).toBe("LukeW");
    expect(q(".rp-doing").textContent).toMatch(/^x\.com · Reading a page/);
    expect(q(".rp-dot").textContent).toBe("Live");
    expect(invoked).toEqual([{ action: "browser.screenshot.v1", input: { tabId: "t1", runId: "r1" } }]);
    expect(q(".rp-glass img").getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    await show(c, state(running(browsing())));
    expect(invoked).toHaveLength(1);
  });

  it("has no Stop of its own: that is the message box's", async () => {
    const { c, state } = setup({ labsPorthole: true });
    await show(c, state(running(browsing())));
    expect([...root.querySelectorAll("button")].filter((b) => /stop/i.test(`${b.textContent} ${b.getAttribute("aria-label") ?? ""}`))).toEqual([]);
  });

  it("is not in the message box, which keeps its checklist", async () => {
    const { c, state } = setup({ labsPorthole: true });
    await compose(c, state(running(browsing())));
    expect(root.querySelector('[data-mini-region="agent/porthole"]')).toBeNull();
    expect(root.textContent).not.toContain("Not in an app yet");
    expect(root.textContent).toContain("Checklist item");
  });

  it("Show opens the run's tab in Browser beside the chat", async () => {
    const { c, state, opened } = setup({}, refused);
    await show(c, state(running(browsing())));
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Show")?.click(); });
    expect(opened).toEqual([{ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: "t1" } }]);
  });

  it("follows a run through other apps only with the lab on, as one line with no empty window", async () => {
    const shell = run([step({ id: "t", action: "terminal.run.v1", title: "Run · ls", status: "running" })]);
    const off = setup({});
    await show(off.c, off.state(running(shell)));
    expect(root.querySelector(".rp-card")).toBeNull();
    render(null, root);
    const on = setup({ labsPorthole: true });
    await show(on.c, on.state(running(shell)));
    expect(q(".rp-title").textContent).toBe("Terminal");
    expect(q(".rp-doing").textContent).toContain("Running a command");
    expect(root.querySelector(".rp-glass")).toBeNull();
    expect(root.querySelector('[aria-label="Fold the preview"]')).toBeNull();
    expect(on.invoked).toEqual([]);
  });

  it("asks for no picture of a tab the run did not open, while it waits, or once a try failed, and drops the window then", async () => {
    const a = setup({});
    await show(a.c, a.state(running(browsing({ tabId: "other" }))));
    expect(a.invoked).toEqual([]);
    expect(root.querySelector(".rp-glass")).toBeNull();

    const b = setup({}, async () => { throw new Error("unsupported"); });
    await show(b.c, b.state(running(browsing({ id: "r2" }))));
    await settle();
    expect(b.invoked).toHaveLength(1);
    expect(root.querySelector(".rp-glass")).toBeNull();
    const more = browsing({ id: "r2" });
    more.steps.push(step({ id: "c", action: "browser.click.v1", status: "running", startedAt: 99_000_000 }));
    await show(b.c, b.state(running(more)));
    expect(b.invoked).toHaveLength(1);

    const d = setup({});
    await show(d.c, d.state(running(browsing({ id: "r3", status: "waiting" }))));
    expect(d.invoked).toEqual([]);
    expect(q(".rp-dot").textContent).toBe("Waiting for you");
  });

  it("folds to its line and opens again", async () => {
    const { c, state } = setup({});
    await show(c, state(running(browsing())));
    await settle();
    await press('[aria-label="Fold the preview"]');
    expect(root.querySelector(".rp-glass")).toBeNull();
    expect(q(".rp-title").textContent).toBe("LukeW");
    await press('[aria-label="Open the preview"]');
    expect(root.querySelector(".rp-glass")).not.toBeNull();
  });

  it("goes when the run ends; with the lab on it stays folded, says how it ended, and can be closed", async () => {
    const ended = (o: Partial<Run>) => { const r = browsing({ endedAt: Date.now(), ...o }); r.steps = r.steps.map((st) => ({ ...st, status: "ok" as const })); return { conv: { id: "a", lastRunId: r.id }, session: { running: false, queue: [] }, runs: { [r.id]: r } }; };
    const off = setup({});
    await show(off.c, off.state(ended({ status: "done" })));
    expect(root.querySelector(".rp-card")).toBeNull();

    render(null, root);
    const on = setup({ labsPorthole: true });
    await show(on.c, on.state(ended({ status: "stopped" })));
    expect(q(".rp-dot").textContent).toBe("Stopped");
    await show(on.c, on.state(ended({ id: "r2", status: "done" })));
    expect(q(".rp-doing").textContent).toContain("Done in 2 steps");
    expect(root.querySelector(".rp-glass")).toBeNull();
    await press('[aria-label="Close the preview"]');
    expect(root.querySelector(".rp-card")).toBeNull();
  });

  it("does not show an expired run on the first archived paint of a long-open chat", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const at = 1_800_000_000_000;
    vi.setSystemTime(at);
    const { c, state, invoked, opened } = setup({ labsPorthole: true });
    await show(c, state({ actions: [] }));
    expect(root.querySelector(".rp-card")).toBeNull();
    // Nothing was being previewed, so no archive interval had been ticking.
    vi.setSystemTime(at + ENDED_KEEP_MS + 60_000);
    const archived = (id: string, endedAt: number) => {
      const r = run([step({ id: "t", action: "terminal.run.v1", title: "Fixture command" })], { id, conversationId: id, status: "done", endedAt });
      return state({ conv: { id, lastRunId: id }, runs: { [id]: r }, actions: [] });
    };
    await show(c, archived("old", at));
    expect(root.querySelector(".rp-card")).toBeNull();

    await show(c, archived("fresh", Date.now() - ENDED_KEEP_MS + 1000));
    expect(root.querySelector(".rp-card")).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(root.querySelector(".rp-card")).toBeNull();
    expect(invoked).toEqual([]);
    expect(opened).toEqual([]);
  });

  it("leaves a sub-agent's run to its parent", async () => {
    const { c, state } = setup({ labsPorthole: true });
    await show(c, state(running(browsing({ parentRunId: "p" }))));
    expect(root.querySelector(".rp-card")).toBeNull();
  });

  it("does not show pixels from another page on the same site as the current one", async () => {
    const { c, state } = setup({ labsPorthole: true });
    const shot = (id: string, page: string, title: string) => step({ id, action: "browser.screenshot.v1", output: { url: page, title, mime: "image/png", data: PNG, tabId: "t1" } });
    const old = shot("old-page", "https://fixture.test/old", "Old page");
    const moved = step({ id: "new-navigation", action: "browser.navigate.v1", output: { url: "https://fixture.test/new", title: "New page", tabId: "t1" } });
    const display = (steps: Step[]) => show(c, state({ ...running(run(steps, { tabId: "t1" })), actions: [] }));
    await display([old]);
    expect(q(".rp-glass img").getAttribute("alt")).toContain("Old page");
    await display([old, moved]);
    expect(root.querySelector(".rp-glass img")).toBeNull();
    expect(q(".rp-title").textContent).toBe("New page");
    await display([old, moved, shot("new-page", "https://fixture.test/new", "New page")]);
    expect(q(".rp-glass img").getAttribute("alt")).toContain("New page");
  });

  it("does not keep a late picture from another run with the same step ids", async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    const { c, state } = setup({}, () => pending);
    await show(c, state(running(browsing())));
    await show(c, state({ ...running(browsing({ id: "another-run" })), actions: [] }));
    await act(async () => { finish({ status: "ok", output: { mime: "image/png", data: PNG } }); await pending; });
    expect(root.querySelector(".rp-glass img")).toBeNull();
  });

  it("keeps the places it has been, and holds an earlier picture until Back to now, also as the run moves on", async () => {
    const shot = step({ id: "p1", action: "browser.screenshot.v1", output: { url: "https://github.com/k", mime: "image/png", data: PNG } });
    const page = step({ id: "n", action: "browser.navigate.v1", output: { url: "https://x.com/a", tabId: "t1" } });
    const shell = step({ id: "t", action: "terminal.run.v1", title: "Run · ls", status: "running" });
    const { c, state } = setup({ labsPorthole: true });
    await show(c, state(running(run([shot, page, shell], { tabId: "t1" }))));
    expect([...root.querySelectorAll(".rp-wake li")].map((l) => l.textContent)).toEqual(["github.com", "x.com", "Terminal"]);
    expect(q(".rp-wake li.here").textContent).toBe("Terminal");
    await press('.rp-wake button[title="See github.com as it was"]');
    expect(q(".rp-glass img").getAttribute("alt")).toContain("github.com");
    expect(q(".rp-held").textContent).toBe("Earlier: github.com");
    expect(q(".rp-title").textContent).toBe("Terminal");

    const reader = step({ id: "e", action: "reader.current.v1", title: "Read it", status: "running" });
    await show(c, state(running(run([shot, page, { ...shell, status: "ok" }, reader], { tabId: "t1" }))));
    expect(q(".rp-held").textContent).toBe("Earlier: github.com");
    expect(q(".rp-title").textContent).toBe("Reader");
    await press(".rp-back");
    expect(root.querySelector(".rp-back")).toBeNull();
    expect(root.querySelector(".rp-glass img")).toBeNull();
  });

  it("follows the switch as it changes", async () => {
    const { c, state, listeners } = setup({});
    await show(c, state(running(run([step({ id: "t", action: "terminal.run.v1", status: "running" })]))));
    expect(root.querySelector(".rp-card")).toBeNull();
    await act(() => { for (const l of listeners) l({ labsPorthole: true }); });
    expect(root.querySelector(".rp-card")).not.toBeNull();
  });
});

describe("the floating copy", () => {
  /** Stands in for the browser's own observer: `move(seen)` is the person scrolling the card out of or into view. */
  const watch = (right: number) => {
    let tell: ((all: { isIntersecting: boolean }[]) => void) | undefined;
    vi.stubGlobal("IntersectionObserver", class { constructor(fn: typeof tell) { tell = fn; } observe() {} disconnect() {} });
    Object.defineProperty(root, "clientWidth", { value: 1200, configurable: true });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return { left: 0, right: this === root ? 1200 : right } as DOMRect; });
    return (seen: boolean) => act(async () => { tell?.([{ isIntersecting: seen }]); });
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it("shows only while the card is scrolled away, beside the column where there is room, and goes back on a press", async () => {
    const move = watch(900);
    const { c, state } = setup({});
    await show(c, state(running(browsing())));
    await settle();
    expect(root.querySelector(".rp-float")).toBeNull();
    await move(false);
    expect(q(".rp-float").classList.contains("side")).toBe(true);
    expect(root.querySelector(".rp-float img")).not.toBeNull();
    const back = vi.fn();
    q(".rp-card").scrollIntoView = back;
    await press(".rp-float-go");
    expect(back).toHaveBeenCalledOnce();
    await move(true);
    expect(root.querySelector(".rp-float")).toBeNull();
  });

  it("is a one-line pill with no picture where the column fills the window, and can be put away for this run", async () => {
    const move = watch(1190);
    const { c, state } = setup({});
    await show(c, state(running(browsing())));
    await settle();
    await move(false);
    expect(q(".rp-float").classList.contains("side")).toBe(false);
    expect(root.querySelector(".rp-float img")).toBeNull();
    await press('[aria-label="Stop floating the preview for this task"]');
    expect(root.querySelector(".rp-float")).toBeNull();
    expect(root.querySelector(".rp-card")).not.toBeNull();
  });

  it("goes with the run", async () => {
    const move = watch(900);
    const { c, state } = setup({ labsPorthole: true });
    await show(c, state(running(browsing())));
    await move(false);
    expect(root.querySelector(".rp-float")).not.toBeNull();
    const done = browsing({ status: "done", endedAt: Date.now() });
    await show(c, state({ conv: { id: "a", lastRunId: "r1" }, runs: { r1: done } }));
    expect(root.querySelector(".rp-float")).toBeNull();
  });
});

describe("with Shades on too", () => {
  it("leaves the working line to the preview while there is one, and still docks a request", async () => {
    const { c, state } = setup({ labsPorthole: true, labsShades: true });
    await compose(c, state(running(run([step({ id: "m", kind: "model", status: "running" })]))));
    expect(root.querySelector(".ag-shade-now")).not.toBeNull();
    await compose(c, state(running(browsing())));
    expect(root.querySelector(".ag-shade-now")).toBeNull();
    const waiting = browsing({ status: "waiting" });
    waiting.steps.push(step({ id: "w", title: "Send mail · to x", status: "waiting", request: "req1" }));
    await compose(c, state(running(waiting)));
    expect(q(".ag-shade-now.wait").textContent).toContain("Allow send mail?");
  });
});
