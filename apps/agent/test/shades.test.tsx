// @vitest-environment happy-dom
// Labs: Shades (labsShades): the message box's states. Pure parts first, then the composer with the switch off and on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSettings } from "../src/core/settings";
import type { Run, Step } from "../src/core/types";
import { applyLook } from "../src/ui/look";
import { Composer } from "../src/ui/parts";
import { AFTERWORD_MS } from "../src/ui/Shades";
import { afterword, dictationError, elapsed, nowLine, recognitionCtor, runningPlaceholder, shadesOn, stepName, withDictation } from "../src/ui/shadesModel";

const step = (o: Partial<Step> & { id: string }): Step => ({ kind: "tool", title: "Working", status: "ok", startedAt: 1_000, ...o } as Step);
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "a", title: "t", prompt: "p", status: "running", startedAt: 500, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: {}, ...o } as unknown as Run);

describe("Shades: the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(shadesOn(undefined)).toBe(false);
    expect(shadesOn({ labsShades: "true" })).toBe(false);
    expect(shadesOn({ labsShades: true })).toBe(true);
    expect(readSettings({}).labsShades).toBe(false);
    expect(readSettings({ labsShades: true }).labsShades).toBe(true);
  });

  it("is a boolean app setting, off by default", () => {
    const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../manifest.json"), "utf8")) as { settings: { key: string }[] };
    expect(manifest.settings.find((s) => s.key === "labsShades")).toMatchObject({ type: "boolean", default: false });
  });
});

describe("Shades: the live line", () => {
  it("says what the running tool step is doing, from when it started", () => {
    const line = nowLine(run([step({ id: "1" }), step({ id: "2", title: "Read cart.ts · 3 KB", status: "running", startedAt: 4_000 })]));
    expect(line).toEqual({ kind: "working", text: "Read cart.ts", since: 4_000, step: 2 });
  });

  it("says Thinking while the model works or between steps", () => {
    expect(nowLine(run([step({ id: "1", kind: "model", title: "claude", status: "running", startedAt: 2_000 })]))).toMatchObject({ kind: "thinking", text: "Thinking", since: 2_000 });
    expect(nowLine(run([step({ id: "1", endedAt: 3_000 })]))).toMatchObject({ kind: "thinking", since: 3_000 });
    expect(nowLine(run([]))).toMatchObject({ kind: "thinking", since: 500, step: 0 });
  });

  it("puts a waiting request first, with its request id and risk, and a question as a question", () => {
    const req = step({ id: "w", title: "Run command · pnpm vitest", status: "waiting", request: "req1", risk: "write_external", startedAt: 9_000 });
    expect(nowLine(run([step({ id: "1", status: "running" }), req], { status: "waiting" }))).toEqual({ kind: "request", text: "Allow run command?", what: "run command", since: 9_000, stepId: "w", request: "req1", risk: "write_external" });
    const ask = step({ id: "q", virtual: "ask", status: "waiting", ask: { prompt: "Which  branch?" } });
    expect(nowLine(run([ask]))).toMatchObject({ kind: "ask", text: "Asks you: Which branch?", stepId: "q" });
  });

  it("says nothing for an ended run, or one that holds for a reason the box already shows", () => {
    expect(nowLine(undefined)).toBeUndefined();
    expect(nowLine(run([], { status: "done" }))).toBeUndefined();
    expect(nowLine(run([], { paused: true }))).toBeUndefined();
    expect(nowLine(run([], { takenOver: true }))).toBeUndefined();
    expect(nowLine(run([], { pause: { kind: "budget", used: 2, limit: 1 } }))).toBeUndefined();
  });

  it("formats elapsed time and never goes negative", () => {
    expect(elapsed(-5_000)).toBe("0s");
    expect(elapsed(4_900)).toBe("4s");
    expect(elapsed(65_000)).toBe("1m 05s");
    expect(elapsed(3_725_000)).toBe("1h 02m");
  });

  it("says what came of a request from its step, and nothing while it still waits", () => {
    expect(afterword(step({ id: "w", title: "Run command · x", status: "waiting" }))).toBeUndefined();
    expect(afterword(step({ id: "w", title: "Run command · x", status: "running" }))).toBe("Allowed: Run command");
    expect(afterword(step({ id: "w", title: "Run command", status: "ok" }))).toBe("Allowed: Run command");
    expect(afterword(step({ id: "w", title: "Run command", status: "denied" }))).toBe("Denied: Run command");
    expect(afterword(step({ id: "w", title: "Run command", status: "stopped" }))).toBe("Not answered, the run stopped: Run command");
    expect(afterword(step({ id: "q", status: "ok" }), true)).toBe("Answered");
    expect(afterword(undefined)).toBeUndefined();
    expect(stepName({ title: "" })).toBe("Working");
  });

  it("has short words while a run goes, and dictation joins what was there", () => {
    expect(runningPlaceholder("queue")).toBe("Queue a follow-up");
    expect(runningPlaceholder("steer")).toBe("Steer the run");
    expect(withDictation("", " hello ")).toBe("hello");
    expect(withDictation("Fix", "the cart")).toBe("Fix the cart");
    expect(withDictation("Fix ", "the cart")).toBe("Fix the cart");
    expect(withDictation("Fix", "")).toBe("Fix");
    expect(recognitionCtor({})).toBeNull();
    expect(dictationError("not-allowed")).toMatch(/microphone/);
  });
});

// ---------------------------------------------------------------- the composer

type Listener = (v: unknown) => void;

class FakeRecognition {
  static last: FakeRecognition | undefined;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() { FakeRecognition.last = this; }
  start() { this.started = true; }
  stop() { this.onend?.(); }
  abort() { this.onend?.(); }
  say(text: string, isFinal = false) { this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] }); }
}

const root = document.createElement("div");
document.body.append(root);
afterEach(() => {
  render(null, root);
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
  vi.useRealTimers();
});

function setup(settings: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const listeners: Listener[] = [];
  const opened: unknown[] = [];
  const calls: string[] = [];
  const c = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {}, send: async () => true,
    setResearch: (v: boolean) => calls.push(`research:${v}`), setEnsemble: (v: boolean) => calls.push(`ensemble:${v}`), stop: () => calls.push("stop"),
    mini: { settings, on: (ev: string, fn: Listener) => { if (ev === "settings") listeners.push(fn); return () => {}; }, ui: { openView: (spec: unknown) => opened.push(spec) } },
  };
  const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, runs: {}, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", ...extra, ...o });
  return { c, state, listeners, opened, calls };
}

const show = async (c: unknown, s: unknown) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };
const running = (r: Run) => ({ session: { running: true, runId: r.id, queue: [] }, runs: { [r.id]: r } });

describe("Shades in the composer", () => {
  it("changes nothing while the switch is off", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({});
    await show(c, state({ ...running(run([step({ id: "1", title: "Read cart.ts", status: "running" })])), research: true }));
    expect(root.querySelector(".ag-shade-now")).toBeNull();
    expect(root.querySelector('[aria-label="Dictate"]')).toBeNull();
    expect(root.textContent).not.toContain("Read cart.ts");
    expect(root.querySelector("textarea")!.placeholder).toContain("sent when this run is done");
  });

  it("shows the live line, ticking, and shorter words while a run goes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(10_000);
    const { c, state } = setup({ labsShades: true });
    await show(c, state(running(run([step({ id: "1" }), step({ id: "2", title: "Read cart.ts · 3 KB", status: "running", startedAt: 8_000 })]))));
    const line = root.querySelector(".ag-shade-now")!;
    expect(line.textContent).toContain("Read cart.ts");
    expect(line.textContent).toContain("2s");
    expect(line.textContent).toContain("step 2");
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(root.querySelector(".ag-shade-now")!.textContent).toContain("5s");
    expect(root.querySelector("textarea")!.placeholder).toBe("Queue a follow-up");
    expect(root.querySelector("textarea")!.title).toMatch(/Alt\+Enter steers/);
  });

  it("docks a waiting request with Review (answered in the shell, never here), then says what came of it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const { c, state, opened } = setup({ labsShades: true });
    const waiting = step({ id: "w", title: "Run command · pnpm vitest", status: "waiting", request: "req1", risk: "write_external" });
    await show(c, state(running(run([waiting], { status: "waiting" }))));
    const dock = root.querySelector(".ag-shade-now.wait")!;
    expect(dock.textContent).toContain("Waiting for you");
    expect(dock.getAttribute("role")).toBe("status");
    expect(dock.textContent).toContain("Allow run command?");
    const buttons = [...dock.querySelectorAll("button")].map((b) => b.textContent);
    expect(buttons).toEqual(["Show", "Review"]);
    await act(() => { (dock.querySelectorAll("button")[1] as HTMLButtonElement).click(); });
    expect(opened).toEqual([{ app: "core", view: "requests", params: { id: "req1" } }]);
    // Allowed in the review: the step runs on, and the box says so for a moment.
    await show(c, state(running(run([{ ...waiting, status: "running" }]))));
    expect(root.querySelector(".ag-shade-now")!.textContent).toContain("Run command");
    await show(c, state({ session: { running: false, queue: [] }, runs: { r1: run([{ ...waiting, status: "ok" }], { status: "done" }) } }));
    expect(root.querySelector(".ag-shade-now.done")!.textContent).toBe("Allowed: Run command");
    await act(async () => { vi.advanceTimersByTime(AFTERWORD_MS + 10); });
    expect(root.querySelector(".ag-shade-now")).toBeNull();
  });

  it("shows Research and Double-check as chips whose × turns them off", async () => {
    const { c, state, calls } = setup({ labsShades: true });
    await show(c, state({ research: true, ensemble: true }));
    expect(root.querySelector(".ensemble-badge")).toBeNull();
    await act(() => { (root.querySelector('[aria-label="Turn Research off"]') as HTMLButtonElement).click(); });
    await act(() => { (root.querySelector('[aria-label="Turn Double-check off"]') as HTMLButtonElement).click(); });
    expect(calls).toEqual(["research:false", "ensemble:false"]);
  });

  it("dictates into the box after what was typed, with a listening line in place of the pickers", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({ labsShades: true });
    await show(c, state());
    const input = root.querySelector("textarea")!;
    await act(() => { input.value = "Fix"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { (root.querySelector('[aria-label="Dictate"]') as HTMLButtonElement).click(); });
    expect(FakeRecognition.last!.started).toBe(true);
    expect(FakeRecognition.last!.interimResults).toBe(true);
    expect(root.querySelector(".ag-shade-listen")).not.toBeNull();
    expect(root.querySelector('[aria-label^="Model:"]')).toBeNull();
    await act(() => { FakeRecognition.last!.say("the cart"); });
    expect(input.value).toBe("Fix the cart");
    await act(() => { (root.querySelector('[aria-label="Stop dictation"]') as HTMLButtonElement).click(); });
    expect(root.querySelector(".ag-shade-listen")).toBeNull();
    expect(root.querySelector('[aria-label^="Model:"]')).not.toBeNull();
    expect(input.value).toBe("Fix the cart");
  });

  it("keeps a typed revision to dictated words instead of restoring an older transcript", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({ labsShades: true });
    const saves = vi.spyOn(c, "saveDraft");
    await show(c, state());
    const input = root.querySelector("textarea");
    if (!input) throw new Error("no message box");
    const begin = async () => {
      const button = root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]');
      if (!button) throw new Error("no Dictate button");
      await act(() => { button.click(); });
      const rec = FakeRecognition.last;
      if (!rec) throw new Error("dictation did not start");
      return rec;
    };
    const revise = (text: string) => act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await revise("Check");
    const first = await begin();
    const abort = vi.spyOn(first, "abort").mockImplementation(() => {}); // end arrives later
    await act(() => { first.say("the red cart"); });
    expect(input.value).toBe("Check the red cart");

    await revise("Check the blue cart");
    saves.mockClear();
    await act(() => { first.say("the red cart again", true); });
    expect(input.value).toBe("Check the blue cart");
    expect(saves).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledTimes(1);

    const second = await begin();
    expect(second).not.toBe(first);
    await act(() => { first.onend?.(); second.say("today", true); });
    expect(root.querySelector('[aria-label="Stop dictation"]')).not.toBeNull();
    expect(input.value).toBe("Check the blue cart today");
    expect(saves).toHaveBeenCalledWith("a", "Check the blue cart today");
  });

  it("lets IME composition take over dictation before the first typed input", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({ labsShades: true });
    const saves = vi.spyOn(c, "saveDraft");
    await show(c, state());
    const input = root.querySelector("textarea");
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]');
    if (!input || !button) throw new Error("no dictation controls");
    await act(() => { button.click(); });
    const rec = FakeRecognition.last;
    if (!rec) throw new Error("dictation did not start");
    await act(() => { rec.say("Keep"); });
    expect(input.value).toBe("Keep");
    const abort = vi.spyOn(rec, "abort").mockImplementation(() => {});
    saves.mockClear();

    await act(() => {
      input.focus();
      input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      rec.say("Stale", true);
    });
    expect(input.value).toBe("Keep");
    expect(saves).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);

    await act(() => {
      input.value = "訂正";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    expect(input.value).toBe("訂正");
    expect(saves).toHaveBeenCalledWith("a", "訂正");
  });

  it("does not restore text taken back through a cable during dictation", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c: controller, state } = setup({ labsShades: true });
    const c = { ...controller, tookBack: vi.fn() };
    const saves = vi.spyOn(c, "saveDraft");
    await show(c, state());
    const input = root.querySelector("textarea");
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]');
    if (!input || !button) throw new Error("no dictation controls");
    await act(() => {
      input.value = "Check this\n\nPasted excerpt";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { button.click(); });
    const rec = FakeRecognition.last;
    if (!rec) throw new Error("dictation did not start");
    const abort = vi.spyOn(rec, "abort").mockImplementation(() => {});
    await show(c, state({ takeBack: { text: "Not in the draft", n: 1 } }));
    expect(c.tookBack).toHaveBeenLastCalledWith(1, false);
    expect(abort).not.toHaveBeenCalled();
    expect(root.querySelector('[aria-label="Stop dictation"]')).not.toBeNull();

    await show(c, state({ takeBack: { text: "Pasted excerpt", n: 2 } }));
    expect(c.tookBack).toHaveBeenLastCalledWith(2, true);
    expect(input.value).toBe("Check this");
    saves.mockClear();
    await act(() => { rec.say("today", true); });
    expect(input.value).toBe("Check this");
    expect(saves).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it("stops when Shades hides the microphone, ignoring late words and an old end after a restart", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state, listeners } = setup({ labsShades: true });
    const saves = vi.spyOn(c, "saveDraft");
    await show(c, state());
    const input = root.querySelector("textarea");
    if (!input) throw new Error("no message box");
    const begin = () => act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]')?.click(); });
    await begin();
    const first = FakeRecognition.last;
    if (!first) throw new Error("dictation did not start");
    const abort = vi.spyOn(first, "abort").mockImplementation(() => {}); // end arrives later
    await act(() => { first.say("keep"); });
    expect(input.value).toBe("keep");
    saves.mockClear();
    await act(() => { for (const l of listeners) l({ labsShades: false }); });
    expect(abort).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".ag-shade-mic")).toBeNull();
    await act(() => { first.say("late", true); });
    expect(saves).not.toHaveBeenCalled();
    expect(input.value).toBe("keep");
    await act(() => { for (const l of listeners) l({ labsShades: true }); });
    await begin();
    const second = FakeRecognition.last;
    if (!second || second === first) throw new Error("dictation did not restart");
    await act(() => { first.onerror?.({ error: "network" }); first.onend?.(); });
    expect(root.querySelector('[aria-label="Stop dictation"]')).not.toBeNull();
    expect(root.textContent).not.toContain(dictationError("network"));
    await act(() => { second.say("going"); });
    expect(input.value).toBe("keep going");
    expect(saves).toHaveBeenCalledWith("a", "keep going");
  });

  it("keeps listening for the independent Dictation setting but aborts when the model becomes unavailable", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state, listeners } = setup({ labsShades: true });
    try {
      await act(() => { applyLook({ lookDictation: "on" }); });
      await show(c, state());
      await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]')?.click(); });
      const rec = FakeRecognition.last;
      if (!rec) throw new Error("dictation did not start");
      const abort = vi.spyOn(rec, "abort");
      await act(() => { for (const l of listeners) l({ labsShades: false }); });
      expect(abort).not.toHaveBeenCalled();
      expect(root.querySelector('[aria-label="Stop dictation"]')).not.toBeNull();
      await show(c, state({ models: [] }));
      expect(abort).toHaveBeenCalledTimes(1);
      expect(root.querySelector(".ag-shade-listen")).toBeNull();
    } finally {
      await act(() => { applyLook({}); });
    }
  });

  it("discards speech queued across unmount, even when abort has not ended", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({ labsShades: true, lookDictation: "off" });
    const saves = vi.spyOn(c, "saveDraft");
    await show(c, state({ conv: undefined }));
    await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Dictate"]')?.click(); });
    const rec = FakeRecognition.last;
    if (!rec) throw new Error("dictation did not start");
    const abort = vi.spyOn(rec, "abort").mockImplementation(() => {});
    await act(() => { render(null, root); });
    expect(abort).toHaveBeenCalledTimes(1);
    saves.mockClear();
    await act(() => { rec.say("too late", true); });
    expect(saves).not.toHaveBeenCalled();
  });

  it("offers dictation alone when the look's Dictation is on and the lab is off", async () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { c, state } = setup({});
    try {
      await act(() => { applyLook({ lookDictation: "on" }); });
      await show(c, state({ ...running(run([step({ id: "1", title: "Read cart.ts", status: "running" })])) }));
      expect(root.querySelector(".ag-shade-now")).toBeNull();
      await act(() => { (root.querySelector('[aria-label="Dictate"]') as HTMLButtonElement).click(); });
      expect(root.querySelector(".ag-shade-listen")).not.toBeNull();
      await act(() => { FakeRecognition.last?.say("hello"); });
      expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("hello");
    } finally {
      await act(() => { applyLook({}); });
    }
  });

  it("offers no dictation where the device has no speech recognition", async () => {
    const { c, state } = setup({ labsShades: true });
    await show(c, state());
    expect(root.querySelector('[aria-label="Dictate"]')).toBeNull();
  });

  it("follows the switch as it changes, and shows where the run works under the box", async () => {
    const { c, state, listeners } = setup({});
    await show(c, state({ workspaceName: "acme/web", conv: { id: "a", worktree: { path: "/w", branch: "main" } } }));
    expect(root.querySelector(".ag-shade-strip")).toBeNull();
    await act(() => { for (const l of listeners) l({ labsShades: true }); });
    expect(root.querySelector(".ag-shade-strip")!.textContent).toBe("acme/webmain");
  });
});
