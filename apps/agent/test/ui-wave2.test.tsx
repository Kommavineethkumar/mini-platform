// @vitest-environment happy-dom
// Wave 2 of the Agent UI in a real DOM: the Tasks view without a timer, one-click schedules, Save as recipe through
// Recipes, images in the composer and the thread, questions answered inline through the shell, Continue / Retry /
// Edit & resend, the check-in model with app scopes and the bot's working state, and the side panel's switcher.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { botLook } from "@mini/kit";
import { AgentStore, K, convSummary, runSummary } from "../src/core/store";
import { ExecutionCheckpoint } from "../src/core/resume";
import type { Queued } from "../src/core/loop";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { ANSWER_TIMEOUT_MS } from "../src/ui/askBridge";
import { bindViewLifecycle } from "../src/ui/lifecycle";
import { looksLikeSecret } from "../src/ui/AskCard";
import { BLUEPRINTS, DEFAULT_CHECKIN_PROMPT, accessLine, availableBotScopes, botActivity, botExtras, scheduleArgsFromHint, scheduleSuggestion } from "../src/ui/bot";
import { previewScheduleRuns } from "../src/core/bot-engine";
import { nextRuns, parseSchedulePreset, scheduleFromArgs } from "../../recipes/src/core";
import { TRIAGE_HINT } from "../src/ui/bots/options";
import { Chat } from "../src/ui/Chat";
import { displayModelName } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";
import { recipeIdFor } from "../src/ui/controllerBots";
import { DitherBackdrop, HeroOrb, ORB_SIZE } from "../src/ui/DitherBackdrop";
import { THREAD_ALPHA_LANE, THREAD_ALPHA_OPEN, paintDither, paintOrb, threadAlpha } from "../src/ui/ditherArt";
import { COMPACT_IMAGE_BYTES, IMAGE_ERRORS, MAX_IMAGES, base64Bytes, imageFromOutput, parseDataUrl, readImage, toBase64 } from "../src/ui/images";
import { OFFICE_ATTACH, OFFICE_ERRORS } from "../src/ui/officeText";
import { Panel } from "../src/ui/Panel";
import { RunBody } from "../src/ui/parts";
import { contextsOf, rewindTo } from "../src/ui/rewind";
import { RunView } from "../src/ui/RunView";
import { Tasks } from "../src/ui/Tasks";
import { REFRESH_MIN_MS, UNSENT_EVENT, UnsentStore } from "../src/ui/unsent";
import { action } from "./fake";
import { closeMore, makeFromList, moreRow, pickMore } from "./headerMore";
import { applyLook } from "../src/ui/look";

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; context?: { project?: string; [k: string]: unknown } };

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

type Invoke = (action: string, input: any) => any;

function stub(o: { invoke?: Invoke; actions?: unknown[]; settings?: Record<string, unknown>; skills?: unknown[] } = {}) {
  /** The `context` each host `skills` call was made with. */
  const skillCalls: unknown[] = [];
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const views: any[] = [];
  const toasts: string[] = [];
  const invoked: { action: string; input: any }[] = [];
  const mini = {
    // Run health off unless a test says otherwise: its backfill sweep is a timer of its own, and the timer-count tests here count the view's timers.
    context: { workspace: "test" }, settings: { runHealth: false, ...o.settings },
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "deep", name: "Deep", provider: "test" }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "skills") {
        skillCalls.push(arg?.context);
        return { skills: o.skills ?? [] };
      }
      return { actions: o.actions ?? [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => o.actions ?? [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: any) => { invoked.push({ action, input }); return o.invoke ? o.invoke(action, input) : { status: "ok", output: {} }; },
  };
  const emit = (ev: string, v: unknown) => { for (const cb of [...(listeners.get(ev) ?? [])]) cb(v); };
  return { mini, data, views, toasts, invoked, emit, skillCalls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
let parentDesc: PropertyDescriptor | undefined;
const controllers: Controller[] = [];
beforeAll(() => { parentDesc = Object.getOwnPropertyDescriptor(window, "parent"); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
  if (parentDesc) Object.defineProperty(window, "parent", parentDesc);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(o: Parameters<typeof stub>[0] = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const clickStarter = (label: string) => act(async () => {
  const chip = [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].find((b) => b.textContent?.trim() === label);
  if (!chip) throw new Error(`Missing starter: ${label}`);
  chip.click();
});
const btnStarting = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
const byLabel = <T extends Element = HTMLElement>(label: string) => document.querySelector<T>(`[aria-label="${label}"]`);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Wait for a condition instead of a fixed sleep: image reads finish on a timer whose length depends on machine load. */
const until = async (check: () => void) => { await act(async () => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); }); };
const idle = async (c: Controller) => { await act(async () => { for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 5)); await c.session.idle(); } }); };

// ---- fixtures
const user = (id: string, text: string, attachments?: { kind: string; label: string; mediaType?: string; data?: string }[]): ConvItem => ({ kind: "user", id, text, at: 1, ...(attachments ? { attachments } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes and tag them", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const chat = (items: ConvItem[], history: ModelMessage[], o: Partial<Conversation> = {}): Conversation => ({ id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5, items, history, ...o });
const assistant = (text: string): ModelMessage => ({ role: "assistant", content: [{ type: "text", text }] });

/** Put a chat and its runs in storage, as the loop would have left them. */
async function seed(c: Controller, conv: Conversation, runs: Run[] = []) {
  for (const r of runs) {
    await c.store.saveRun(r);
  }
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open(conv.id); });
}

const B64 = toBase64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]));
const png = (bytes = 64, name = "image.png", typ = "image/png") => new File([new Uint8Array(bytes).fill(7)], name, { type: typ });

async function interruptedChat() {
  const { c, mini } = await setup();
  const savedRun = run("run_interrupted", { status: "running", endedAt: undefined, segments: [{ type: "text", text: "Saved answer." }] });
  const conv = chat([user("u", "Work"), runItem("item", savedRun.id)], [{ role: "user", content: "Work" }, assistant("Saved answer.")], { lastRunId: savedRun.id, lastStatus: "running" });
  savedRun.resume = ExecutionCheckpoint.initial(savedRun, conv, { mode: "ask", research: false, maxSteps: 25 });
  savedRun.resume.heartbeatAt = Date.now() - 31_000;
  savedRun.resume.turn = { text: "Saved answer.", stopReason: "end_turn" };
  savedRun.resume.pendingTools = [];
  await seed(c, conv, [savedRun]);
  const restarted = new Controller(mini as never, init);
  controllers.push(restarted);
  await restarted.load({ conversationId: conv.id });
  return { c: restarted, runId: savedRun.id };
}

describe("reopening a saved chat draft", () => {
  it.each(["previous words only", "pending handoff"] as const)("keeps the stored draft safe when its first read fails: %s", async scenario => {
    const { c, mini, data } = await setup();
    const fixture = chat([], [], { id: "saved-draft-chat", title: "Saved draft" });
    const words = "My unfinished fixture notes.";
    await seed(c, fixture);
    await c.store.setDraft(fixture.id, words);
    if (scenario === "pending handoff") c.set({ prefill: { n: 1, text: "Read the example paragraph." } });
    const read = vi.spyOn(c.store, "getDraft").mockRejectedValueOnce(new Error("Temporary draft read failure"));
    const write = vi.spyOn(c.store, "setDraft");
    const send = vi.spyOn(mini, "capStream");
    const input = () => need(root.querySelector<HTMLTextAreaElement>("#ag-input"), "message box");
    await show(c);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await act(async () => { await c.flushDrafts(); });
    expect(data.get(K.draft(fixture.id))).toBe(words);
    expect(input().readOnly).toBe(true);
    expect(write).not.toHaveBeenCalled();
    const retry = need(btn("Retry saved draft"), "retry saved draft");
    await act(async () => { retry.click(); retry.click(); });
    const next = scenario === "pending handoff" ? `${words}\n\nRead the example paragraph.` : words;
    await vi.waitFor(() => { expect(input().value).toBe(next); expect(input().readOnly).toBe(false); });
    expect(send).not.toHaveBeenCalled();
    expect(btn("Retry saved draft")).toBeUndefined();
    expect(read.mock.calls.every(([id]) => id === fixture.id)).toBe(true);
    if (scenario === "previous words only") {
      expect(read).toHaveBeenCalledTimes(2);
      expect(write).not.toHaveBeenCalled();
      await act(() => { retry.click(); });
      expect(read).toHaveBeenCalledTimes(2);
    } else {
      await act(async () => { await c.flushDrafts(); });
      expect(write).toHaveBeenCalledExactlyOnceWith(fixture.id, next);
    }
  });
  it("does not carry an unresolved draft retry or handoff to a replacement chat", async () => {
    const { c, data, mini } = await setup();
    const original = chat([], [], { id: "draft-origin", title: "Original draft chat" });
    const next = chat([], [], { id: "draft-next", title: "Different draft chat" });
    await seed(c, next);
    await seed(c, original);
    await c.store.setDraft(original.id, "Original kept text.");
    await c.store.setDraft(next.id, "Different kept text.");
    c.set({ prefill: { n: 1, text: "Original-only handoff." } });
    let entered!: () => void, release!: () => void;
    const retrying = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const savedDraft = c.store.getDraft.bind(c.store);
    const read = vi.spyOn(c.store, "getDraft").mockRejectedValueOnce(new Error("Fixture temporarily unavailable"))
      .mockImplementation(async (id) => {
        if (id === original.id) { entered(); await held; }
        return savedDraft(id);
      });
    const write = vi.spyOn(c.store, "setDraft");
    const send = vi.spyOn(mini, "capStream");
    try {
      await show(c);
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(original.id));
      await act(async () => { await c.flushDrafts(); });
      expect(data.get(K.draft(original.id))).toBe("Original kept text.");
      const retry = need(btn("Retry saved draft"), "retry original saved draft");
      await act(() => retry.click());
      await retrying;
      await act(async () => { await c.open(next.id); });
      await act(async () => { release(); await held; });
      await vi.waitFor(() => {
        const input = need(root.querySelector<HTMLTextAreaElement>("#ag-input"), "next message box");
        expect(input.value).toBe("Different kept text.");
        expect(input.readOnly).toBe(false);
      });
      expect(c.state.prefill).toBeUndefined();
      expect(data.get(K.draft(original.id))).toBe("Original kept text.");
      expect(data.get(K.draft(next.id))).toBe("Different kept text.");
      expect(write).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    } finally { release(); }
  });
});

describe("interrupted runs in the chat", () => {
  it("detects an interrupted run on startup and resumes it from the card", async () => {
    const { c, runId } = await interruptedChat();
    expect(c.state.conv?.lastStatus).toBe("interrupted");
    await show(c);
    expect(root.textContent).toContain("Interrupted");
    expect(root.querySelector(".ag-status-dot.waiting")).not.toBeNull();
    await act(async () => { need(btn("Resume"), "Resume").click(); });
    await idle(c);
    expect((await c.store.getRun(runId))?.status).toBe("done");
    expect((await c.store.getConversation("conv_1"))?.items.filter((item) => item.kind === "user")).toHaveLength(1);
  });

  it("keeps the current chat when a recovered chat's read finishes after navigation", async () => {
    const { c, data } = await setup();
    const savedRun = run("run_interrupted_late", { status: "running", endedAt: undefined });
    const original = chat([user("u-old", "Original work"), runItem("old-item", savedRun.id)], [], { lastRunId: savedRun.id, lastStatus: "running" });
    const other = chat([user("u-new", "The chat I chose")], [], { id: "other-chat", title: "Other chat" });
    savedRun.resume = ExecutionCheckpoint.initial(savedRun, original, { mode: "ask", research: false, maxSteps: 25 });
    await seed(c, original, [savedRun]);
    await c.store.saveConversation(other);
    data.set(K.run(savedRun.id), { ...savedRun, resume: { ...savedRun.resume, heartbeatAt: Date.now() - 31_000 } });

    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { ready = resolve; });
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const get = c.store.getConversation.bind(c.store);
    const restore = vi.spyOn(c.store, "getConversation").mockImplementation(async id => {
      const current = await get(id);
      if (id === original.id && current?.lastStatus === "interrupted") { ready(); await blocked; }
      return current;
    });
    const recovery = c.refreshInterrupted();
    try {
      await entered;
      await act(async () => { await c.open(other.id); });
      expect(c.state.conv?.id).toBe(other.id);
      await act(async () => { release(); await recovery; });
      expect(c.state.conv?.id).toBe(other.id);
      expect(c.state.runs[savedRun.id]?.status).toBe("interrupted");
      expect(c.state.convs.find(row => row.id === original.id)?.lastStatus).toBe("interrupted");
    } finally { release(); await recovery; restore.mockRestore(); }
  });

  it("discards an interrupted run from the card", async () => {
    const { c, runId } = await interruptedChat();
    await show(c);
    await act(async () => { need(btn("Discard"), "Discard").click(); });
    await settle(40);
    expect(await c.store.getRun(runId)).toMatchObject({ status: "stopped", reason: "discarded" });
  });

  it("routes the /resume command to the interrupted run", async () => {
    const { c, runId } = await interruptedChat();
    await show(c);
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    const input = need(root.querySelector<HTMLTextAreaElement>("#ag-input"), "message box");
    await type(input, "/resume");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(resume).toHaveBeenCalledWith(runId);
  });
});

// ===========================================================================================================================

describe("1 · Tasks: loaded when it opens, refreshed by events, no timer while idle", () => {
  it("shows an interrupted run outside recent activity under Needs attention", async () => {
    const { c } = await setup();
    const old = run("older-interrupted", { status: "interrupted", title: "Older work to resume", endedAt: undefined });
    const conv = chat([user("what", "Earlier work"), runItem("answer", old.id)], [], { lastStatus: "interrupted", lastRunId: old.id });
    old.resume = ExecutionCheckpoint.initial(old, conv, { mode: "ask", research: false, maxSteps: 25 });
    await seed(c, conv, [old]);
    const recent = Array.from({ length: 25 }, (_, i) => runSummary(run(`recent-${i}`, { title: `Recent work ${i}`, startedAt: i + 10 })));
    await c.store.kv.set(K.runIndex, recent);
    const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    const attention = () => root.querySelector('[aria-labelledby="tasks-needs-attention"]');
    await vi.waitFor(() => expect(attention()?.textContent ?? "").toContain("Older work to resume"));
    expect(root.querySelector('[aria-labelledby="tasks-recent"]')?.querySelectorAll(".trow")).toHaveLength(20);
    expect(root.querySelector('[aria-labelledby="tasks-recent"]')?.textContent).not.toContain("Older work to resume");
    await act(() => { need([...need(attention(), "needs attention group").querySelectorAll("button")].find(button => button.textContent === "Resume"), "resume action").click(); });
    expect(resume).toHaveBeenCalledExactlyOnceWith(old.id);
    expect(await c.store.listRuns()).toHaveLength(25);
  });

  it("accepts only one action while an interrupted Tasks row is resuming", async () => {
    const { c } = await setup();
    const old = run("recover-once", { status: "interrupted", title: "Interrupted task", endedAt: undefined });
    const conv = chat([user("what", "Earlier work"), runItem("answer", old.id)], [], { lastStatus: "interrupted", lastRunId: old.id });
    old.resume = ExecutionCheckpoint.initial(old, conv, { mode: "ask", research: false, maxSteps: 25 });
    await seed(c, conv, [old]);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(pending);
    const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    const attention = () => root.querySelector('[aria-labelledby="tasks-needs-attention"]');
    await vi.waitFor(() => expect(attention()?.textContent ?? "").toContain("Interrupted task"));
    const button = (label: string) => need([...need(attention(), "needs attention").querySelectorAll("button")].find(x => x.textContent === label), label);
    await act(() => {
      button("Resume").click();
      button("Resume").click();
      button("Discard").click();
    });
    expect(resume).toHaveBeenCalledExactlyOnceWith(old.id);
    expect(discard).not.toHaveBeenCalled();
    expect(button("Resuming…").disabled).toBe(true);
    expect(button("Discard").disabled).toBe(true);
    await act(async () => { finish(); await pending; });
    expect(button("Resume").disabled).toBe(false);
    await act(() => { button("Discard").click(); });
    expect(discard).toHaveBeenCalledExactlyOnceWith(old.id);
  });

  it("keeps the last loaded Tasks when reading runs fails and safely retries", async () => {
    const { c } = await setup();
    const saved = run("saved-task", { title: "Previously loaded work", startedAt: Date.now() - 100 });
    const read = vi.spyOn(c.store, "listRuns").mockResolvedValue([runSummary(saved)]);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain(saved.title));
    read.mockRejectedValueOnce(new Error("Storage unavailable"));
    await act(async () => { await c.loadTasks(); });
    expect(root.textContent).toContain("Couldn’t load tasks");
    expect(root.textContent).toContain("Showing the last loaded list");
    expect(root.textContent).toContain(saved.title);
    const next = run("new-task", { title: "Current work", startedAt: Date.now() });
    read.mockResolvedValue([runSummary(next)]);
    await act(() => { need(btn("Retry"), "retry Tasks read").click(); });
    await vi.waitFor(() => expect(root.textContent).toContain(next.title));
    expect(root.textContent).not.toContain(saved.title);
    expect(root.textContent).not.toContain("Couldn’t load tasks");
  });

  it("keeps an older interrupted Tasks row when its details cannot be read", async () => {
    const { c } = await setup();
    const old = run("older-read-refused", { status: "interrupted", title: "Older recovery", endedAt: undefined });
    const conv = chat([user("what", "Earlier work"), runItem("answer", old.id)], [], { lastStatus: "interrupted", lastRunId: old.id });
    old.resume = ExecutionCheckpoint.initial(old, conv, { mode: "ask", research: false, maxSteps: 25 });
    await seed(c, conv, [old]);
    await c.store.kv.set(K.runIndex, []);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain(old.title));
    const getRun = c.store.getRun.bind(c.store);
    const read = vi.spyOn(c.store, "getRun").mockImplementation(async id => {
      if (id === old.id) throw new Error("Storage unavailable");
      return getRun(id);
    });
    await act(async () => { await c.loadTasks(); });
    expect(root.textContent).toContain("Couldn’t load tasks");
    expect(root.textContent).toContain(old.title);
    read.mockImplementation(async id => id === old.id ? undefined : getRun(id));
    await act(() => { need(btn("Retry"), "retry Tasks read").click(); });
    // While the retry reads, the status says "Checking task totals…" instead, so wait for the read itself to land.
    await vi.waitFor(() => expect(c.state.tasks.readError).toBeFalsy());
    expect(root.textContent).not.toContain("Couldn’t load tasks");
    expect(root.textContent).not.toContain("Checking task totals");
    expect(root.textContent).not.toContain(old.title);
  });

  it("refreshes once per burst of run events and leaves no timer behind; closed, it does nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const interval = vi.spyOn(globalThis, "setInterval");
    const { c } = await setup();
    const load = vi.spyOn(c, "loadTasks");
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(load).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Last 7 days");
    expect(vi.getTimerCount()).toBe(0);
    const ev = (c as unknown as { onEvent(e: unknown): void });
    for (let i = 0; i < 5; i++) ev.onEvent({ type: "run", run: run("run_live", { status: "running" }) });
    expect(vi.getTimerCount()).toBe(1); // one coalesced refresh, not five
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(load).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    ev.onEvent({ type: "conversation", conversation: chat([], []) });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(load).toHaveBeenCalledTimes(3);
    await act(() => render(null, root));
    ev.onEvent({ type: "run", run: run("run_live", { status: "done" }) });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(load).toHaveBeenCalledTimes(3);
    expect(interval).not.toHaveBeenCalled();
  });

  it("a run started here shows up in the open Tasks view without any polling interval", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    const { c } = await setup();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await settle(5);
    expect(root.textContent).toContain("Nothing is running");
    await act(async () => { await c.send("Write the weekly summary"); });
    await idle(c);
    await settle(400);
    expect(root.querySelector(".trow .t")?.textContent).toBe("Write the weekly summary");
    expect(interval).not.toHaveBeenCalled();
  });
});

describe("a context window the host learns only once a local model is loaded", () => {
  it("is asked for again after a run whose model had none, without touching the composer's choice", async () => {
    const { c, mini } = await setup();
    c.set({ model: "fake" });
    expect(c.window()).toBeUndefined();
    let asked = 0;
    mini.model.models = async () => {
      asked++;
      return [{ id: "fake", provider: "test", default: true, contextWindow: 65536 }, { id: "deep", name: "Deep", provider: "test" }];
    };
    await act(async () => { await c.send("First"); });
    await idle(c);
    await settle(5);
    expect(asked).toBe(1);
    expect(c.window()).toBe(65536);
    expect(c.state.model).toBe("fake");
    expect(c.state.models.map((m) => m.contextWindow)).toEqual([65536, undefined]);

    // The run's model now has a window: another model still without one is not a reason to ask after every run.
    await act(async () => { await c.send("Second"); });
    await idle(c);
    await settle(5);
    expect(asked).toBe(1);
  });

  it("leaves the list as it was when the host cannot answer", async () => {
    const { c, mini } = await setup();
    const before = c.state.models;
    mini.model.models = async () => { throw new Error("offline"); };
    await act(async () => { await c.send("First"); });
    await idle(c);
    await settle(5);
    expect(c.state.models).toBe(before);
    expect(c.state.modelsError).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("2 · Bot Studio: a suggested schedule turns on in one click", () => {
  it("scheduleArgsFromHint reads the plain schedules blueprints and bots suggest", () => {
    expect(scheduleArgsFromHint("Weekdays 09:00")).toEqual({ daily: "09:00", weekdays: true });
    expect(scheduleArgsFromHint("Weekdays at 08:30")).toEqual({ daily: "08:30", weekdays: true });
    expect(scheduleArgsFromHint("Daily 08:30")).toEqual({ daily: "08:30" });
    expect(scheduleArgsFromHint("Daily at 18:00")).toEqual({ daily: "18:00" });
    expect(scheduleArgsFromHint("Every 30m")).toEqual({ every: "30m" });
    expect(scheduleArgsFromHint("Every 2 hours")).toEqual({ every: "2h" });
    expect(scheduleArgsFromHint("Every 15 minutes")).toEqual({ every: 15 });
    expect(scheduleArgsFromHint("Mon 09:00")).toEqual({ daily: "09:00", days: [1] });
    expect(scheduleArgsFromHint("Every hour")).toEqual({ every: "1h" });
    expect(scheduleArgsFromHint("hourly")).toEqual({ every: "1h" });
    expect(scheduleArgsFromHint("Mon, Wed and Fri at 9")).toEqual({ daily: "09:00", days: [1, 3, 5] });
    expect(scheduleArgsFromHint("Tue Thu 7:05pm")).toEqual({ daily: "19:05", days: [2, 4] });
    expect(scheduleArgsFromHint("Every day at 6:30 am")).toEqual({ daily: "06:30" });
    expect(scheduleArgsFromHint("Mon-Fri 07:15")).toEqual({ daily: "07:15", weekdays: true });
    expect(scheduleArgsFromHint("Mon, Tue, Wed, Thu, Fri 10:00")).toEqual({ daily: "10:00", weekdays: true });
    expect(scheduleArgsFromHint("Weekends 10:00")).toEqual({ daily: "10:00", days: [0, 6] });
    for (const bad of ["Mon 9", "Daily 25:00", "Every 0 minutes", "When the build breaks", "Daily", "", undefined]) expect(scheduleArgsFromHint(bad)).toBeUndefined();
    // A time alone is every day (the Portal and bots write it so); a bare number still is not a time.
    expect(scheduleArgsFromHint("8:30am")).toEqual({ daily: "08:30" });
    expect(scheduleArgsFromHint("at 9")).toEqual({ daily: "09:00" });
    expect(scheduleArgsFromHint("18:00")).toEqual({ daily: "18:00" });
    expect(scheduleArgsFromHint("Every weekday at 9:00")).toEqual({ daily: "09:00", weekdays: true });
    expect(scheduleArgsFromHint("Mon, Wed at 9am")).toEqual({ daily: "09:00", days: [1, 3] });
    for (const bad of ["9", "at", "at noon"]) expect(scheduleArgsFromHint(bad)).toBeUndefined();
    // Every blueprint's check-in can be turned on in one click.
    for (const b of BLUEPRINTS) if (b.checkIn) expect(scheduleArgsFromHint(b.checkIn.when)).toBeDefined();
  });

  it("reads what comes round less often for a routine, which then runs on the days the bot itself would", () => {
    const now = new Date(2026, 11, 30, 12).getTime(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(scheduleArgsFromHint("First Monday of the month at 9:00", now)).toEqual({ monthly: "first monday", at: "09:00" });
    expect(scheduleArgsFromHint("Quarterly", now)).toEqual({ monthly: "1", months: 3, from: "2026-01-01", at: "09:00" });
    expect(scheduleArgsFromHint("Every 2 weeks on Monday", now)).toEqual({ weeks: 2, from: "2027-01-04", at: "09:00" });
    const hints = ["First Monday of the month at 9:00", "the 1st Monday of every month at 07:15", "monthly on the 15th", "On the 1st of every month at 6pm", "last Friday of every month at 16:00", "Last day of the month at 18:00", "Monthly", "every second Tuesday of the month at 10:00",
      "Quarterly", "quarterly on the 15th", "First Monday of the quarter at 09:00", "Every other month on the 5th at 18:00", "every 3 months", "every 6 months at 08:00", "every 12 months",
      "every 2 weeks on Monday", "Biweekly on Friday at 10:00", "every other Wed at 8am", "every second Sunday at 20:30", "fortnightly", "every three weeks on Thursday at 09:00", "every 5 weeks", "Weekly on Friday at 16:00", "Weekly", "each week"];
    for (const at of [now, new Date(2027, 0, 4, 12).getTime(), new Date(2027, 1, 28, 6).getTime()]) for (const hint of hints) {
      const args = scheduleArgsFromHint(hint, at);
      expect(args, hint).toBeDefined();
      const form = scheduleFromArgs(args as Record<string, unknown>);
      const bots = previewScheduleRuns(hint, zone, at, 6); // it looks a little over two years ahead
      expect(bots.length, hint).toBeGreaterThan(1);
      expect(nextRuns({ ...form, timeZone: zone }, 0, at, bots.length), hint).toEqual(bots);
      // Recipes reads the same words into its own sheet.
      expect(parseSchedulePreset(hint, at), hint).toEqual(form);
    }
    for (const bad of ["the 1st and 15th of each month", "every 2 weeks on Monday and Thursday", "every 4 months", "every 0 weeks", "monthly on the 31st", "monthly on Friday", "monthly on 15", "last day of the quarter", "every full moon"]) {
      expect(scheduleArgsFromHint(bad, now), bad).toBeUndefined();
      expect(parseSchedulePreset(bad, now), bad).toBeUndefined();
    }
    // The row of a bot's own schedule is five cron fields, which can't say these: read for that, they stay unread.
    for (const hint of ["Every 2 weeks on Monday", "First Monday of the month at 9:00", "Quarterly"]) expect(scheduleArgsFromHint(hint)).toBeUndefined();
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "", botScheduleHint: "Last Friday of the month at 16:00" })?.args).toEqual({ monthly: "last friday", at: "16:00" });
  });

  it("scheduleSuggestion: the blueprint's at creation, then the bot's own hint, then its unchanged blueprint", () => {
    const bp = need(BLUEPRINTS.find((b) => b.id === "research"), "research blueprint");
    expect(scheduleSuggestion({ id: "c1", botRole: bp.role, botInstructions: bp.instructions })).toEqual({ when: "Daily at 17:00", prompt: bp.checkIn!.prompt, args: { daily: "17:00" } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "", botScheduleHint: "Every 30m" })).toEqual({ when: "Every 30m", prompt: DEFAULT_CHECKIN_PROMPT, args: { every: "30m" } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "" }, { convId: "c1", when: "Weekdays 09:00", prompt: "Hi" })).toMatchObject({ args: { daily: "09:00", weekdays: true } });
    expect(scheduleSuggestion({ id: "c1", botRole: "Assistant", botInstructions: "" })).toBeUndefined();
    expect(scheduleSuggestion({ id: "c1", botScheduleHint: "When it rains" })).toEqual({ when: "When it rains", prompt: DEFAULT_CHECKIN_PROMPT });
  });

  it("a blueprint bot gets Turn on schedule: one click makes the Recipes routine, reloads the list and says so", async () => {
    let routines: unknown[] = [];
    const { c, invoked, toasts } = await setup({
      invoke: (a, input) => {
        if (a === "recipes.routine.list.v1") return { status: "ok", output: { routines } };
        if (a === "recipes.routine.create.v1") {
          routines = [{ id: "rt_new", label: input.label, enabled: true, heartbeat: { conversationId: input.conversationId, prompt: input.prompt }, schedule: { kind: "weekdays", at: "08:30" } }];
          return { status: "ok", output: { routine: routines[0] } };
        }
        return { status: "ok", output: {} };
      },
    });
    const bp = need(BLUEPRINTS.find((b) => b.id === "morning"), "morning blueprint");
    await act(async () => { await c.createBot("Daybreak", bp.role, bp.instructions, { mode: "read", scopes: bp.scopes, suggest: bp.checkIn }); });
    await show(c);
    await settle(10);
    const strip = need(root.querySelector<HTMLElement>(".bot-duties"), "duties strip");
    expect(strip.textContent).toContain("Weekdays at 08:30");
    expect(strip.querySelector('[aria-label="Suggested schedule"]')).not.toBeNull();
    const lists = invoked.filter((x) => x.action === "recipes.routine.list.v1").length;
    await act(async () => { need(btn("Turn on schedule"), "Turn on schedule").click(); await new Promise((r) => setTimeout(r, 20)); });
    const create = need(invoked.find((x) => x.action === "recipes.routine.create.v1"), "routine create call");
    expect(create.input).toEqual({ label: "Daybreak", conversationId: c.state.conv!.id, prompt: "Write this morning's briefing.", mode: "read", tzOffsetMinutes: -new Date().getTimezoneOffset(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, daily: "08:30", weekdays: true });
    expect(invoked.filter((x) => x.action === "recipes.routine.list.v1").length).toBeGreaterThan(lists);
    expect(need(root.querySelector(".bd-row .bd-t"), "duty title").textContent).toBe("Daybreak");
    expect(btn("Turn on schedule")).toBeUndefined();
    expect(toasts.join(" ")).toContain("Schedule on: Weekdays at 08:30");
    expect(need(root.querySelector(".bd-note"), "duty note").textContent).toContain("checks in on its own");
  });

  it("the bot's own botScheduleHint is offered too; Customise… hands everything to Recipes; Not now puts it off", async () => {
    const { c, data, invoked, views } = await setup({ invoke: (a) => (a === "recipes.routine.list.v1" ? { status: "ok", output: { routines: [] } } : { status: "ok", output: { routine: {} } }) });
    await act(async () => { await c.createBot("Watcher"); });
    const id = c.state.conv!.id;
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Every 30m" });
    await act(async () => { await c.open(id); });
    await show(c);
    await settle(10);
    expect(need(root.querySelector(".bot-duties"), "duties strip").textContent).toContain("Every 30m");
    await act(() => { need(btn("Customize…"), "Customize").click(); });
    expect(views).toContainEqual(expect.objectContaining({ app: "dev.mini.recipes", view: "main", params: expect.objectContaining({ conversationId: id, label: "Watcher", prompt: DEFAULT_CHECKIN_PROMPT, schedule: "Every 30m" }) }));
    await act(async () => { btn("Turn on schedule")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(invoked.find((x) => x.action === "recipes.routine.create.v1")!.input).toMatchObject({ conversationId: id, label: "Watcher", every: "30m", mode: "ask", prompt: DEFAULT_CHECKIN_PROMPT });
    // This Recipes stub never lists the new routine, so the suggestion stays until "Not now" puts it off for the session.
    expect(root.querySelector('[aria-label="Suggested schedule"]')).not.toBeNull();
    await act(() => { need(btn("Not now"), "Not now").click(); });
    expect(root.querySelector('[aria-label="Suggested schedule"]')).toBeNull();
    expect(c.scheduleSuggestion(c.state.conv!)).toBeUndefined();
  });

  it("a schedule in words Mini cannot set up alone offers only Customise…; a refusal is said in plain words", async () => {
    const { c, data } = await setup({ invoke: (a) => (a === "recipes.routine.list.v1" ? { status: "ok", output: { routines: [] } } : { status: "denied", error: { code: "forbidden", message: "Recipes may not do that here." } }) });
    await act(async () => { await c.createBot("Rain"); });
    const id = c.state.conv!.id;
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Whenever the build breaks" });
    await act(async () => { await c.open(id); });
    await show(c);
    await settle(10);
    expect(btn("Turn on schedule")).toBeUndefined();
    expect(btn("Customize…")).toBeTruthy();
    expect(await c.turnOnSchedule(id)).toBe(false);
    data.set(`conv:${id}`, { ...(data.get(`conv:${id}`) as object), botScheduleHint: "Daily at 07:00" });
    await act(async () => { await c.open(id); });
    await act(async () => { btn("Turn on schedule")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(root.querySelector('.bot-duties [role="alert"]')!.textContent).toBe("Recipes may not do that here.");
  });
});

// ===========================================================================================================================

describe("3 · Save as recipe goes to Recipes", () => {
  const steps = [
    { id: "s1", kind: "tool" as const, action: "notes.list.v1", title: "List notes", status: "ok" as const, startedAt: 1, endedAt: 2 },
    { id: "s2", kind: "tool" as const, action: "agent.ask_user.v1", virtual: "ask" as const, title: "Asked you", status: "ok" as const, startedAt: 2, endedAt: 3 },
  ];
  const open = async (c: Controller) => {
    await c.store.saveRun(run("run_1", { steps }));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
  };

  it("saves with recipes.save.v1 (title, prompt, apps, mode) and offers Open in Recipes", async () => {
    const { c, data, invoked, views } = await setup({ actions: [action("notes.list.v1")], invoke: (a, input) => (a === "recipes.save.v1" ? { status: "ok", output: { recipe: input.recipe } } : { status: "ok", output: {} }) });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    const save = invoked.find((x) => x.action === "recipes.save.v1")!;
    expect(save.input.recipe).toEqual({ id: recipeIdFor("run_1", "Tidy my notes"), title: "Tidy my notes", description: "Saved from Agent task", category: "mine", prompt: "Tidy my notes and tag them", apps: ["dev.mini.notes"], mode: "ask", steps: [] });
    expect(root.querySelector(".saved-recipe")!.textContent).toContain("Saved to Recipes");
    await act(() => { btn("Open in Recipes")!.click(); });
    expect(views).toContainEqual({ app: "dev.mini.recipes", view: "main", params: { recipeId: save.input.recipe.id } });
    expect(data.has("recipes")).toBe(false); // the Agent keeps no copy of its own
    expect(recipeIdFor("run_1", "Tidy my notes")).toMatch(/^tidy-my-notes-[a-z0-9]+$/);
    expect(recipeIdFor("run_2", "Tidy my notes")).not.toBe(recipeIdFor("run_1", "Tidy my notes"));
    expect(recipeIdFor("r", "Ünïcode & — !!")).toMatch(/^unicode-[a-z0-9]+$/);
  });

  it.each(["missing receipt", "different ID", "changed prompt", "changed mode"] as const)("does not claim Save as recipe succeeded with %s", async (shape) => {
    const { c, data, invoked, toasts, views } = await setup({
      invoke: (action, input) => {
        if (action !== "recipes.save.v1") return { status: "ok", output: {} };
        const recipe = input.recipe;
        if (shape === "missing receipt") return { status: "ok", output: {} };
        if (shape === "different ID") return { status: "ok", output: { recipe: { ...recipe, id: "unrelated-recipe" } } };
        if (shape === "changed mode") return { status: "ok", output: { recipe: { ...recipe, mode: "full" } } };
        return { status: "ok", output: { recipe: { ...recipe, prompt: "Different synthetic text" } } };
      },
    });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); });
    const msg = "Recipes didn’t confirm the save. Check Recipes before trying again.";
    await vi.waitFor(() => expect(root.querySelector(".saved-recipe")?.textContent ?? "").toContain(msg));
    expect(root.querySelector(".saved-recipe")?.getAttribute("role")).toBe("alert");
    expect(toasts).toContain(msg);
    expect(toasts.every(t => !t.startsWith("Saved “"))).toBe(true);
    expect(root.textContent).not.toContain("Saved to Recipes");
    expect(btn("Open in Recipes")).toBeUndefined();
    expect(data.has("recipes")).toBe(false);
    expect(invoked.filter(x => x.action === "recipes.save.v1")).toHaveLength(1);
    await act(() => { btn("Open Recipes")!.click(); });
    expect(views).toContainEqual({ app: "dev.mini.recipes", view: "main" });
  });

  it("keeps it in the Agent's own list only when Recipes is not installed", async () => {
    const { c, data } = await setup({ invoke: (a) => { if (a === "recipes.save.v1") throw Object.assign(new Error("No such action"), { code: "not_found" }); return { status: "ok", output: {} }; } });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect((data.get("recipes") as { title: string }[])[0]).toMatchObject({ prompt: "Tidy my notes and tag them", fromRun: "run_1" });
    expect(root.textContent).toContain("as a recipe.");
    expect(btn("Open in Recipes")).toBeUndefined();
  });

  it("does not fall back when Recipes refuses, and waits for an OK when Recipes asks", async () => {
    let answer: unknown = { status: "denied", error: { code: "forbidden", message: "Not allowed." } };
    const { c, data } = await setup({ invoke: () => answer });
    await open(c);
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector('[role="alert"]')!.textContent).toBe("Could not save the recipe: Not allowed.");
    expect(data.has("recipes")).toBe(false);
    answer = { status: "pending", request: "req_1", expiresAt: 1, invocation: "i" };
    await act(async () => { btn("Save as recipe")!.click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(root.querySelector(".saved-recipe")!.textContent).toContain("Waiting for your OK in Requests.");
  });
});

// ===========================================================================================================================

describe("4 · Images in the composer and in the thread", () => {
  const paste = (el: Element, files: File[], text = "") => {
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", { value: { files, items: [], getData: () => text } });
    el.dispatchEvent(ev);
    return ev;
  };
  const drag = (el: Element, name: "dragenter" | "dragover" | "drop" | "dragleave", files: File[]) => {
    const ev = new Event(name, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "dataTransfer", { value: { types: ["Files"], files, items: [], dropEffect: "none" } });
    el.dispatchEvent(ev);
    return ev;
  };
  /**
   * Do what attaches images, then wait for the attach it started to end. Images are read through a codec the app loads on
   * first use (images.ts imports it lazily), so a fixed wait is too short whenever this test is the first to need it.
   */
  const attaching = async (c: Controller, fire: () => void) => {
    const started = [vi.spyOn(c, "attachImageFiles"), vi.spyOn(c, "attach")];
    await act(async () => {
      fire();
      await Promise.all(started.flatMap((s) => s.mock.results.map((r) => r.value)));
    });
    for (const s of started) s.mockRestore();
  };

  it("a pasted picture becomes a thumbnail chip with ×; two get different names; text pastes still paste", async () => {
    const { c } = await setup();
    await show(c);
    const ta = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    let ev!: Event;
    await attaching(c, () => { ev = paste(ta, [png()]); });
    expect(ev.defaultPrevented).toBe(true);
    const a = c.state.attachments[0];
    expect(a).toMatchObject({ kind: "image", label: "Pasted image", mediaType: "image/png", text: "" });
    expect(a.data).toBe(toBase64(new Uint8Array(64).fill(7)));
    expect(root.querySelector(".img-chip img")!.getAttribute("src")).toBe(`data:image/png;base64,${a.data}`);
    await attaching(c, () => { ev = paste(ta, [png(10)], "copied words"); });
    expect(ev.defaultPrevented).toBe(false); // the words still land in the box
    expect(c.state.attachments.map((x) => x.label)).toEqual(["Pasted image", "Pasted image 2"]);
    await act(() => { byLabel<HTMLButtonElement>("Remove Pasted image")!.click(); });
    expect(c.state.attachments.map((x) => x.label)).toEqual(["Pasted image 2"]);
  });

  it.each(["paste", "screenshot"] as const)("keeps a late %s out of a different composer", async source => {
    vi.stubGlobal("createImageBitmap", undefined);
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>((resolve) => { entered = resolve; });
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const { c, mini } = await setup({
      actions: [action("browser.screenshot.v1", "none", "browser")],
      invoke: async (name) => {
        if (name === "browser.screenshot.v1") {
          entered();
          await hold;
          return { status: "ok", output: { mime: "image/png", data: B64 } };
        }
        return { status: "ok", output: {} };
      },
    });
    const model = vi.spyOn(mini, "capStream");
    const image = png(8, "old.png");
    const bytes = image.arrayBuffer.bind(image);
    vi.spyOn(image, "arrayBuffer").mockImplementation(async () => { entered(); await hold; return bytes(); });
    const ta = () => need(root.querySelector<HTMLTextAreaElement>("#ag-input"), "composer");
    const from = chat([], [], { id: "image-origin", title: "Image origin" });
    const next = chat([], [], { id: "next-chat", title: "Next chat" });
    const openScreenshot = async () => {
      await act(() => need(btn("Add"), "Add").click());
      await act(() => need(btnStarting("Add an image"), "image group").click());
      await act(() => need(btnStarting("Browser screenshot"), "screenshot").click());
    };
    try {
      await seed(c, next);
      await seed(c, from);
      await show(c);
      await type(ta(), "Draft about the original diagram.");
      const attach = [vi.spyOn(c, "attachImageFiles"), vi.spyOn(c, "attach")];
      if (source === "paste") await act(() => { paste(ta(), [image]); });
      else await openScreenshot();
      await reading;
      expect(c.state.conv?.id).toBe(from.id);
      await act(async () => { await c.open(next.id); });
      // The box takes typing only once the new chat's saved draft has been read.
      await vi.waitFor(() => expect(ta().readOnly).toBe(false));
      await type(ta(), "My new draft.");
      await act(async () => {
        release();
        await Promise.all(attach.flatMap(spy => spy.mock.results.map(r => r.value)));
      });
      expect(c.state.conv?.id).toBe(next.id);
      expect(ta().value).toBe("My new draft.");
      expect(c.state.attachments).toEqual([]);
      expect(root.querySelector(".img-chip")).toBeNull();
      expect(model).not.toHaveBeenCalled();
      const fresh = png(12, "fresh.png");
      await attaching(c, () => { paste(ta(), [fresh]); });
      expect(c.state.attachments.map(a => a.label)).toEqual(["fresh.png"]);
      expect(ta().value).toBe("My new draft.");
    } finally { release(); }
  });

  it("dropping images on the composer shows the drop target and attaches them; other files are refused in words", async () => {
    const { c } = await setup();
    await show(c);
    const box = root.querySelector<HTMLElement>(".composer")!;
    await act(() => { drag(box, "dragenter", [png(16, "shot.png")]); });
    expect(box.classList.contains("drag")).toBe(true);
    expect(root.querySelector(".drop-hint")!.textContent).toContain("Drop images");
    let ev!: Event;
    await attaching(c, () => { ev = drag(box, "drop", [png(16, "shot.png")]); });
    expect(ev.defaultPrevented).toBe(true);
    expect(box.classList.contains("drag")).toBe(false);
    expect(c.state.attachments.map((x) => x.label)).toEqual(["shot.png"]);
    await act(async () => { drag(box, "drop", [new File(["hello"], "song.mp3", { type: "audio/mpeg" })]); });
    expect(root.querySelector(".composer-inner")?.textContent).toContain(OFFICE_ATTACH.refused);
  });

  /** A real .docx with one paragraph: a zip with nothing packed (the reader checks no checksums). */
  const docxFile = (name: string, words: string) => {
    const te = new TextEncoder();
    const path = te.encode("word/document.xml");
    const data = te.encode(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${words}</w:t></w:r></w:p></w:body></w:document>`);
    const l = new DataView(new ArrayBuffer(30 + path.length));
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint32(18, data.length, true); l.setUint32(22, data.length, true); l.setUint16(26, path.length, true);
    new Uint8Array(l.buffer).set(path, 30);
    const k = new DataView(new ArrayBuffer(46 + path.length));
    k.setUint32(0, 0x02014b50, true); k.setUint16(4, 20, true); k.setUint16(6, 20, true); k.setUint32(20, data.length, true); k.setUint32(24, data.length, true); k.setUint16(28, path.length, true);
    new Uint8Array(k.buffer).set(path, 46);
    const end = new DataView(new ArrayBuffer(22));
    const at = 30 + path.length + data.length;
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true); end.setUint32(12, k.byteLength, true); end.setUint32(16, at, true);
    const out = new Uint8Array(at + k.byteLength + 22);
    out.set(new Uint8Array(l.buffer), 0); out.set(data, 30 + path.length); out.set(new Uint8Array(k.buffer), at); out.set(new Uint8Array(end.buffer), at + k.byteLength);
    return new File([out], name);
  };
  /** Drop files, then wait for the picture and document reads they started. */
  const dropping = async (c: Controller, box: Element, files: File[]) => {
    const started = [vi.spyOn(c, "attachImageFiles"), vi.spyOn(c, "attachDocumentFiles")];
    await act(async () => {
      drag(box, "drop", files);
      await Promise.all(started.flatMap((s) => s.mock.results.map((r) => r.value)));
    });
    for (const s of started) s.mockRestore();
  };

  it("dropping a .docx attaches it as a file chip, and the drop hint names Word, Excel and PowerPoint", async () => {
    const { c } = await setup();
    await show(c);
    const box = need(root.querySelector<HTMLElement>(".composer"), ".composer");
    await act(() => { drag(box, "dragenter", [docxFile("plan.docx", "Ship it")]); });
    expect(root.querySelector(".drop-hint")?.textContent).toContain("Word, Excel or PowerPoint");
    await dropping(c, box, [docxFile("plan.docx", "Ship it")]);
    expect(c.state.attachments).toMatchObject([{ kind: "file", label: "plan.docx", untrusted: true }]);
    expect(c.state.attachments[0]?.text).toContain("Ship it");
    expect(c.state.error).toBeUndefined();
  });

  it("dropping a picture and a .docx together attaches both", async () => {
    const { c } = await setup();
    await show(c);
    const box = need(root.querySelector<HTMLElement>(".composer"), ".composer");
    await dropping(c, box, [png(16, "shot.png"), docxFile("plan.docx", "Ship it")]);
    // The two reads run side by side, so which chip lands first is not fixed.
    expect(c.state.attachments.map((x) => `${x.kind}:${x.label}`).sort()).toEqual(["file:plan.docx", "image:shot.png"]);
  });

  it("dropping a picture that cannot be read with a good .docx attaches the .docx and still says why the picture failed", async () => {
    const { c } = await setup();
    await show(c);
    const box = need(root.querySelector<HTMLElement>(".composer"), ".composer");
    await dropping(c, box, [new File([new Uint8Array(5 * 1024 * 1024)], "big.gif", { type: "image/gif" }), docxFile("plan.docx", "Ship it")]);
    expect(c.state.attachments.map((x) => `${x.kind}:${x.label}`)).toEqual(["file:plan.docx"]);
    expect(c.state.error).toContain("big.gif:");
    expect(root.querySelector(".composer-inner")?.textContent).toContain("big.gif:");
    expect(c.state.attaching).toBeUndefined();
  });

  it("dropping a good picture with a .docx that cannot be read attaches the picture and says why the .docx failed", async () => {
    const { c } = await setup();
    await show(c);
    const box = need(root.querySelector<HTMLElement>(".composer"), ".composer");
    await dropping(c, box, [png(16, "shot.png"), new File(["not a zip"], "broken.docx")]);
    expect(c.state.attachments.map((x) => `${x.kind}:${x.label}`)).toEqual(["image:shot.png"]);
    expect(c.state.error).toContain(`broken.docx: ${OFFICE_ERRORS.type}`);
    expect(root.querySelector(".composer-inner")?.textContent).toContain("broken.docx:");
    expect(c.state.attaching).toBeUndefined();
  });

  it("dropping a .mov or .mp3 shows the refusal, starts no read and attaches nothing", async () => {
    const { c } = await setup();
    await show(c);
    const box = need(root.querySelector<HTMLElement>(".composer"), ".composer");
    const started = [vi.spyOn(c, "attachImageFiles"), vi.spyOn(c, "attachDocumentFiles")];
    await act(async () => { drag(box, "drop", [new File(["x"], "song.mp3", { type: "audio/mpeg" }), new File(["hi"], "clip.mov", { type: "video/quicktime" })]); });
    expect(root.querySelector(".composer-inner")?.textContent).toContain(OFFICE_ATTACH.refused);
    expect(started[0]).not.toHaveBeenCalled();
    expect(started[1]).not.toHaveBeenCalled();
    expect(c.state.attaching).toBeUndefined();
    expect(c.state.attachments).toEqual([]);
  });

  it("dropping a HEIC photo attaches it as a JPEG chip; one the system cannot open is refused in words", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 3000, height: 2000, close: () => {} }));
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
      async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(900)], { type: o.type }); }
    });
    const { c } = await setup();
    await show(c);
    const box = root.querySelector<HTMLElement>(".composer") as HTMLElement;
    await attaching(c, () => { drag(box, "drop", [png(2000, "IMG_0001.HEIC", "image/heic")]); });
    expect(c.state.attachments.map((x) => x.label)).toEqual(["IMG_0001.HEIC"]);
    expect(c.state.attachments[0]).toMatchObject({ kind: "image", mediaType: "image/jpeg" });
    vi.stubGlobal("createImageBitmap", undefined);
    await attaching(c, () => { drag(box, "drop", [png(2000, "IMG_0002.heic", "image/heic")]); });
    expect(c.state.attachments.length).toBe(1);
    expect(root.querySelector(".composer-inner")?.textContent).toContain(IMAGE_ERRORS.heic);
  });

  it("an image over 4 MB that cannot be made smaller is refused with a clear error; the limit on images holds", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const { c } = await setup();
    await show(c);
    const ta = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    await attaching(c, () => { paste(ta, [png(4 * 1024 * 1024 + 1, "huge.png")]); });
    expect(c.state.attachments).toEqual([]);
    expect(root.querySelector(".composer-inner")!.textContent).toContain("huge.png: This image is larger than 4 MB");
    await act(async () => { await c.attachImageFiles(Array.from({ length: MAX_IMAGES + 2 }, (_, i) => png(8, `p${i}.png`))); });
    expect(c.state.attachments.length).toBe(MAX_IMAGES);
    expect(c.state.error).toContain(IMAGE_ERRORS.tooMany);
  });

  it("the + menu picks images from disk and takes a Browser screenshot", async () => {
    const shot = toBase64(new Uint8Array(300).fill(9));
    const { c, invoked } = await setup({ actions: [action("browser.screenshot.v1", "none", "browser")], invoke: (a) => (a === "browser.screenshot.v1" ? { status: "ok", output: { ok: true, mime: "image/png", data: shot } } : { status: "ok", output: {} }) });
    await show(c);
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await act(() => { btn("Add")!.click(); });
    expect(root.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Add to this message");
    await act(() => { btnStarting("Add an image")?.click(); });
    await act(() => { btnStarting("Image or screenshot…")!.click(); });
    expect(click).toHaveBeenCalled();
    const input = root.querySelector<HTMLInputElement>("input[data-image-picker]")!;
    expect(input.accept).toBe("image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,.heic,.heif");
    expect(input.multiple).toBe(true);
    Object.defineProperty(input, "files", { value: [png(12, "diagram.png")], configurable: true });
    await attaching(c, () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(c.state.attachments.map((x) => x.label)).toEqual(["diagram.png"]);
    await act(() => { btn("Add")!.click(); });
    await act(() => { btnStarting("Add an image")?.click(); });
    await attaching(c, () => { btnStarting("Browser screenshot")!.click(); });
    expect(invoked.map((x) => x.action)).toContain("browser.screenshot.v1");
    expect(c.state.attachments[1]).toMatchObject({ kind: "image", label: "Browser screenshot", mediaType: "image/png", data: shot });
  });

  it("images on your messages show as thumbnails, other attachments as chips", async () => {
    const { c } = await setup();
    await seed(c, chat([user("m1", "What is in this chart?", [{ kind: "image", label: "chart.png", mediaType: "image/png", data: B64 }, { kind: "page", label: "Docs" }]), runItem("i1", "r1")], [{ role: "user", content: "What is in this chart?" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1")]);
    await show(c);
    const img = root.querySelector<HTMLImageElement>(".msg-user img.att-img")!;
    expect(img.getAttribute("src")).toBe(`data:image/png;base64,${B64}`);
    expect(img.alt).toBe("chart.png");
    expect(root.querySelector(".msg-user .att .mini-chip")!.textContent).toBe("Docs");
  });

  it("readImage keeps small images as they are, and scales big ones down until they are light", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 800, height: 600, close: vi.fn() }));
    const encoded: unknown[][] = [];
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillStyle: "", fillRect() {}, drawImage() {} }; }
      async convertToBlob(o: { type: string; quality?: number }) { encoded.push([this.width, this.height, o.type, o.quality]); return new Blob([new Uint8Array(o.type === "image/png" ? 900_000 : 120_000)], { type: o.type }); }
    }
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);
    const small = await readImage(png(2000));
    expect(small.mediaType).toBe("image/png");
    expect(base64Bytes(small.data)).toBe(2000);
    expect(encoded).toEqual([]); // nothing re-encoded
    vi.stubGlobal("createImageBitmap", async () => ({ width: 3136, height: 1960, close: vi.fn() }));
    const big = await readImage(png(2_000_000));
    expect(encoded[0]).toEqual([1568, 980, "image/png", undefined]);
    expect(encoded[1]).toEqual([1568, 980, "image/jpeg", 0.85]);
    expect(big.mediaType).toBe("image/jpeg");
    expect(base64Bytes(big.data)).toBe(120_000);
    expect(base64Bytes(big.data)).toBeLessThanOrEqual(COMPACT_IMAGE_BYTES);
    // GIFs keep their animation: sent as they are, and refused over 4 MB.
    expect((await readImage(png(100, "a.gif", "image/gif"))).mediaType).toBe("image/gif");
    await expect(readImage(png(4 * 1024 * 1024 + 1, "a.gif", "image/gif"))).rejects.toThrow(IMAGE_ERRORS.gifTooBig);
    await expect(readImage(new File(["x"], "a.svg", { type: "image/svg+xml" }))).rejects.toThrow(IMAGE_ERRORS.type);
  });

  it("reads images out of data URLs and action outputs, and nothing else", () => {
    expect(parseDataUrl(`data:image/png;base64,${B64}`)).toEqual({ mediaType: "image/png", data: B64 });
    expect(parseDataUrl(`data:image/jpg;base64,${B64}`)).toEqual({ mediaType: "image/jpeg", data: B64 });
    expect(parseDataUrl(`data:image/svg+xml;base64,${B64}`)).toBeUndefined();
    expect(parseDataUrl("data:image/png;base64,not base64!")).toBeUndefined();
    expect(imageFromOutput({ mime: "image/png", data: B64 })).toEqual({ mediaType: "image/png", data: B64 });
    expect(imageFromOutput({ screenshot: `data:image/webp;base64,${B64}` })).toEqual({ mediaType: "image/webp", data: B64 });
    expect(imageFromOutput({ mime: "text/plain", data: B64 })).toBeUndefined();
    expect(imageFromOutput("hello")).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("5 · Questions answered inline; requests reviewed over the pane", () => {
  const shellWindow = () => {
    const shell = { postMessage: vi.fn() };
    Object.defineProperty(window, "parent", { value: shell, configurable: true });
    return shell;
  };
  const reply = (shell: object, re: string, ok: boolean, error?: string) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "question.answer.result", re, ok, ...(error ? { error } : {}) }, source: shell as never }));
  const asking = (ask: NonNullable<Run["steps"][number]["ask"]>, extra: Partial<Run["steps"][number]> = {}) => run("run_ask", {
    status: "waiting",
    steps: [{ id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Which day?", status: "waiting", request: "req_1", requestExpiresAt: Date.now() + 9 * 60_000, ask, startedAt: 1, ...extra }],
    segments: [{ type: "step", stepId: "st1" }],
  });
  const choices = [{ id: "tue", label: "Tuesday" }, { id: "wed", label: "Wednesday" }];
  const sent = (shell: { postMessage: ReturnType<typeof vi.fn> }) => shell.postMessage.mock.calls.map((x) => x[0]);

  it("choices are chips: one click answers through the shell, and the card says it was answered", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".ask-choice")];
    expect(chips.map((b) => b.textContent)).toEqual(["Tuesday", "Wednesday"]);
    expect(root.textContent).toContain("Which day works?");
    await act(() => { chips[1].click(); });
    const msg = sent(shell)[0];
    expect(msg).toMatchObject({ mini: 1, type: "question.answer", requestId: "req_1", decision: "answer", choiceId: "wed" });
    expect(msg.text).toBeUndefined();
    expect(shell.postMessage.mock.calls[0][1]).toBe("*");
    expect(chips.every((b) => b.disabled)).toBe(true);
    await act(async () => { reply({ other: true }, msg.id, true); reply(shell, "someone-else", true); await Promise.resolve(); });
    expect(root.textContent).not.toContain("Answered."); // only the shell's answer to this very message counts
    await act(async () => { reply(shell, msg.id, true); await Promise.resolve(); });
    expect(root.textContent).toContain("Answered. The agent carries on");
    expect(root.querySelector(".ask-choice")).toBeNull();
  });

  it.each(["Send", "Tuesday"] as const)("waits for finished inline answer text before %s", async action => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const input = need(byLabel<HTMLInputElement>("Or write an answer"), "answer field");
    await type(input, "Old wording");
    const press = () => {
      if (action === "Send") input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      else need(root.querySelector<HTMLButtonElement>(".ask-choice"), "Tuesday choice").click();
    };
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "kakunin";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      press();
    });
    expect(sent(shell)).toEqual([]);
    await act(() => {
      input.value = "確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確認" }));
      if (action === "Send") press();
    });
    if (action === "Tuesday") await act(() => { press(); });
    expect(sent(shell)).toEqual([expect.objectContaining({
      requestId: "req_1", decision: "answer", text: "確認", ...(action === "Tuesday" ? { choiceId: "tue" } : {}),
    })]);
    await act(async () => { reply(shell, sent(shell)[0].id, true); });
  });

  it("waits for finished inline answer text and uses current picks in a grouped question", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    const grouped = asking({ prompt: "Plan the review", allowText: true, questions: [
      { id: "day", prompt: "Pick a day", choices },
      { id: "detail", prompt: "What note should we include?", allowText: true },
    ] });
    await act(() => render(<RunBody run={grouped} c={c} />, root));
    const input = need(byLabel<HTMLInputElement>("Your answer: What note should we include?"), "detail answer");
    const [tuesday, wednesday] = [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const submit = () => input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => { tuesday.click(); });
    await type(input, "Old wording");
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "kakunin";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      submit();
    });
    expect(sent(shell)).toEqual([]);
    await act(() => {
      wednesday.click();
      input.value = "確認";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確認" }));
      submit();
    });
    expect(sent(shell)).toEqual([expect.objectContaining({ requestId: "req_1", decision: "answer",
      text: "1. Pick a day: Wednesday\n2. What note should we include?: 確認",
    })]);
    await act(async () => { reply(shell, sent(shell)[0].id, true); });
  });

  it.each([false, true])("does not unanswer a checked radio in a grouped question, only one option: %s", async (onlyOne) => {
    const shell = shellWindow();
    const { c } = await setup();
    const grouped = asking({ prompt: "Plan the review", allowText: true, questions: [
      { id: "day", prompt: "Pick a day", choices: onlyOne ? choices.slice(0, 1) : choices, multiSelect: onlyOne },
      { id: "topics", prompt: "Pick topics", multiSelect: true, choices: [{ id: "docs", label: "Docs" }, { id: "tests", label: "Tests" }] },
    ] });
    await act(() => render(<RunBody run={grouped} c={c} />, root));
    const radios = [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios).toHaveLength(onlyOne ? 1 : 2);
    const tuesday = need(radios[0], "Tuesday");
    await act(() => { tuesday.click(); tuesday.click(); });
    expect(tuesday.getAttribute("aria-checked")).toBe("true");
    expect(radios.filter((button) => button.tabIndex === 0)).toEqual([tuesday]);

    const chosen = onlyOne ? tuesday : need(radios[1], "Wednesday");
    tuesday.focus();
    await act(() => { tuesday.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(document.activeElement === chosen).toBe(true);
    expect(chosen.getAttribute("aria-checked")).toBe("true");

    const checks = [...root.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
    const docs = need(checks[0], "Docs");
    const tests = need(checks[1], "Tests");
    await act(() => { docs.click(); docs.click(); tests.click(); });
    expect(docs.getAttribute("aria-checked")).toBe("false");
    expect(tests.getAttribute("aria-checked")).toBe("true");
    expect(sent(shell)).toEqual([]);
    await act(() => { need(btn("Send answers"), "Send answers").click(); });
    expect(sent(shell)).toEqual([expect.objectContaining({ requestId: "req_1", decision: "answer",
      text: `1. Pick a day: ${onlyOne ? "Tuesday" : "Wednesday"}\n2. Pick topics: Tests`,
    })]);
    await act(async () => { reply(shell, sent(shell)[0].id, true); });
  });

  it("labels each grouped question from its own request even when question IDs match", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    const first = asking({ prompt: "Plan this review", allowText: true, questions: [
      { id: "q1", prompt: "Which day should we review?", choices },
    ] });
    const second = { ...asking({ prompt: "Plan this handoff", allowText: true, questions: [
      { id: "q1", prompt: "Which topics should we send?", multiSelect: true, choices: [{ id: "docs", label: "Docs" }, { id: "tests", label: "Tests" }] },
    ] }, { request: "req_2" }), id: "run_ask_2" };
    await act(() => render(<><RunBody run={first} c={c} /><RunBody run={second} c={c} /></>, root));
    const groups = [...root.querySelectorAll(".ask-part .ask-choices")];
    expect(groups.map((group) => group.getAttribute("role"))).toEqual(["radiogroup", "group"]);
    const labels = groups.map((group) => need(root.ownerDocument.getElementById(group.getAttribute("aria-labelledby") ?? ""), "question label"));
    expect(labels.map((label) => label.textContent?.trim())).toEqual(["Which day should we review?", "Which topics should we send? (pick any)"]);
    expect(labels.every((label, i) => label.closest(".ask-card") === groups[i]?.closest(".ask-card"))).toBe(true);
    expect(sent(shell)).toEqual([]);
  });

  it("locks a question reply before paint and allows an explicit retry after refusal", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices })} c={c} />, root));
    const tuesday = need(root.querySelector<HTMLButtonElement>(".ask-choice"), "Tuesday choice");
    const cancel = need(btn("Cancel"), "Cancel button");
    await act(() => { tuesday.click(); cancel.click(); });
    expect(sent(shell)).toEqual([expect.objectContaining({ requestId: "req_1", decision: "answer", choiceId: "tue" })]);
    const first = need(sent(shell)[0], "first answer");
    await act(async () => { reply(shell, first.id, false, "Try again."); await Promise.resolve(); });
    expect(root.querySelector(".ask-error")?.textContent).toBe("Try again.");
    await act(() => { tuesday.click(); tuesday.click(); });
    expect(sent(shell)).toHaveLength(2);
    const retry = need(sent(shell)[1], "retried answer");
    expect(retry).toMatchObject({ requestId: "req_1", decision: "answer", choiceId: "tue" });
    await act(async () => { reply(shell, retry.id, true); await Promise.resolve(); });
    expect(root.textContent).toContain("Answered. The agent carries on");
  });

  it("a typed answer goes with Send, a choice can carry it; Cancel sends deny; a refusal shows in the card", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const input = byLabel<HTMLInputElement>("Or write an answer")!;
    await type(input, "Thursday after 3");
    await act(() => { btn("Send")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ type: "question.answer", decision: "answer", text: "Thursday after 3" });
    await act(async () => { reply(shell, sent(shell)[0].id, false, "This request is already allowed."); await Promise.resolve(); });
    expect(root.querySelector(".ask-error")!.textContent).toBe("This request is already allowed.");
    await act(() => { root.querySelectorAll<HTMLButtonElement>(".ask-choice")[0].click(); });
    expect(sent(shell)[1]).toMatchObject({ decision: "answer", choiceId: "tue", text: "Thursday after 3" });
    await act(async () => { reply(shell, sent(shell)[1].id, false, "Try again."); await Promise.resolve(); });
    await act(() => { btn("Cancel")!.click(); });
    expect(sent(shell)[2]).toEqual({ mini: 1, type: "question.answer", id: sent(shell)[2].id, requestId: "req_1", decision: "deny" });
  });

  it("a question without choices takes text; a hand-off (sign in) is answered with Done", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    // The loop always says whether text is taken (parseAsk): a question without choices takes it.
    await act(() => render(<RunBody run={asking({ prompt: "What should the title be?", allowText: true })} c={c} />, root));
    expect(byLabel("Your answer")).not.toBeNull();
    await act(() => render(null, root));
    await act(() => render(<RunBody run={asking({ prompt: "Sign in to your bank", allowText: false, waitFor: { kind: "sign-in" } })} c={c} />, root));
    expect(byLabel("Your answer")).toBeNull();
    expect(root.textContent).toContain("Sign in, then press Done.");
    await act(() => { btn("Done")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ type: "question.answer", decision: "answer", done: true });
  });

  it("offers a text box only when the question takes text (the shell refuses typed answers otherwise)", async () => {
    shellWindow();
    const { c } = await setup();
    for (const ask of [{ prompt: "Which day works?", choices }, { prompt: "Which day works?", choices, allowText: false }, { prompt: "Anything else?" }]) {
      await act(() => render(<RunBody run={asking(ask)} c={c} />, root));
      expect(root.querySelector(".ask-text")).toBeNull();
      expect(root.textContent).not.toContain("Never type passwords here.");
      await act(() => render(null, root));
    }
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    expect(byLabel("Or write an answer")).not.toBeNull();
  });

  it("warns, without blocking, when a typed answer looks like a key or password", async () => {
    const shell = shellWindow();
    const { c } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Paste the token", allowText: true })} c={c} />, root));
    const input = byLabel<HTMLInputElement>("Your answer")!;
    expect(root.querySelector(".ask-warn")).toBeNull();
    for (const secret of ["sk-proj-abcdefghijklmnop1234", "ghp_abcdefghijklmnopqrstuvwxyz0123", "AKIAIOSFODNN7EXAMPLE", "-----BEGIN OPENSSH PRIVATE KEY-----", "password: hunter2"]) {
      await type(input, secret);
      expect(root.querySelector(".ask-warn")?.textContent).toContain("looks like a key or password");
      expect(root.textContent).not.toContain("Never type passwords here.");
    }
    for (const plain of ["Thursday after 3", "skip the sk- prefix", "AKIA is a prefix"]) {
      await type(input, plain);
      expect(root.querySelector(".ask-warn")).toBeNull();
    }
    await type(input, "sk-proj-abcdefghijklmnop1234");
    await act(() => { btn("Send")!.click(); });
    expect(sent(shell)[0]).toMatchObject({ decision: "answer", text: "sk-proj-abcdefghijklmnop1234" });
    expect(looksLikeSecret("my api key = 1234")).toBe(true);
  });

  it("offers Requests deliberately outside the shell", async () => {
    const { c, views } = await setup();
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    expect(root.querySelector(".ask-choice")).toBeNull();
    await act(() => { need(btn("Answer"), "Answer").click(); });
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_1" } });
  });

  it("keeps the exact posted clarification in view when its reply goes missing", async () => {
    const { c, views, invoked } = await setup();
    const shell = shellWindow();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const input = need(byLabel<HTMLInputElement>("Or write an answer"), "answer field");
    await type(input, "After 3, please");
    const option = need(root.querySelector<HTMLButtonElement>(".ask-choice"), "Tuesday");
    await act(() => option.click());
    const first = need(sent(shell)[0], "posted answer");
    expect(first).toMatchObject({ requestId: "req_1", decision: "answer", choiceId: "tue", text: "After 3, please" });

    await act(async () => { await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS + 10); });
    expect(views.filter(v => v.view === "requests")).toEqual([]);
    expect(root.textContent).toContain("Mini could not confirm the answer.");
    expect(root.textContent).toContain("Choice: Tuesday");
    expect(root.textContent).not.toContain("Answered.");
    expect(input.value).toBe("After 3, please");
    expect(input.readOnly).toBe(true);
    const cancel = need(btn("Cancel"), "Cancel");
    expect(cancel.disabled).toBe(true);
    await act(() => {
      option.click();
      cancel.click();
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(sent(shell)).toEqual([first]);
    expect(invoked).toEqual([]);

    const request = need(btn("Open in Requests"), "explicit request view");
    await act(() => request.click());
    expect(views.filter(v => v.view === "requests")).toEqual([{ app: "core", view: "requests", params: { id: "req_1" } }]);
    expect(sent(shell)).toEqual([first]);
    expect(invoked).toEqual([]);
  });

  it("does not reuse an older clarification draft or receipt on the replacement request", async () => {
    const { c, views, invoked } = await setup();
    const shell = shellWindow();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const showQuestion = (request: string) =>
      act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true }, { request })} c={c} />, root));
    await showQuestion("req_1");
    const oldInput = need(byLabel<HTMLInputElement>("Or write an answer"), "original answer");
    await type(oldInput, "Private first draft");
    await act(() => need(btn("Send"), "Send first answer").click());
    const first = need(sent(shell)[0], "first answer");

    await showQuestion("req_2"); // Same visible prompt, step and run IDs, different authoritative request.
    await act(async () => { await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS + 10); });
    expect(views.filter(v => v.view === "requests")).toEqual([]);
    const input = need(byLabel<HTMLInputElement>("Or write an answer"), "replacement answer");
    expect(input.value).toBe("");
    expect(input.disabled).toBe(false);
    expect(root.textContent).not.toContain("Mini could not confirm");
    await type(input, "Friday morning");
    await act(() => need(btn("Send"), "Send replacement answer").click());
    const second = need(sent(shell)[1], "replacement answer");
    expect(second).toMatchObject({ requestId: "req_2", decision: "answer", text: "Friday morning" });
    await act(async () => { reply(shell, first.id, true); });
    expect(root.textContent).not.toContain("Answered.");
    await act(async () => { reply(shell, second.id, true); });
    expect(root.textContent).toContain("Answered. The agent carries on");
    expect(sent(shell)).toEqual([first, second]);
    expect(invoked).toEqual([]);
  });

  it("preserves the clarification fallback when the local post never dispatches", async () => {
    const { c, views, invoked } = await setup();
    const shell = shellWindow();
    shell.postMessage.mockImplementationOnce(() => { throw new Error("fixture: post rejected before dispatch"); });
    await act(() => render(<RunBody run={asking({ prompt: "Which day works?", choices, allowText: true })} c={c} />, root));
    const input = need(byLabel<HTMLInputElement>("Or write an answer"), "answer field");
    await type(input, "After 3, please");
    await act(async () => need(btn("Send"), "Send").click());
    expect(root.textContent).toContain("Could not reach Mini. Answer it in Requests.");
    expect(input.value).toBe("After 3, please");
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(false);
    expect(views.filter(v => v.view === "requests")).toEqual([{ app: "core", view: "requests", params: { id: "req_1" } }]);
    expect(invoked).toEqual([]);
  });

  it("Review on a request card opens the shell's review dialog over the pane (Requests outside the shell)", async () => {
    const { c, views } = await setup();
    const req = run("run_req", { status: "waiting", steps: [{ id: "st", kind: "tool", action: "notes.delete.v1", title: "Delete a note", status: "waiting", request: "req_9", startedAt: 1, input: { id: "n1" } }], segments: [{ type: "step", stepId: "st" }] });
    await act(() => render(<RunBody run={req} c={c} />, root));
    await act(() => { btn("Review to allow or deny")!.click(); });
    expect(views).toContainEqual({ app: "core", view: "requests", params: { id: "req_9" } });
    const shell = shellWindow();
    await act(() => { btn("Review to allow or deny")!.click(); });
    expect(sent(shell)).toEqual([{ mini: 1, type: "request.review", requestId: "req_9" }]);
    expect(views.filter((v) => v.view === "requests").length).toBe(1); // no navigation away
  });
});

// ===========================================================================================================================

describe("6 · Continue, Retry and Edit & resend", () => {
  describe("rewindTo", () => {
    const r = (id: string, o: Partial<Run> = {}) => run(id, o);
    it("cuts the items and the model's history back to just before a message", () => {
      const c1 = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("A1"), { role: "user", content: "second" }, assistant("A2")], { lastRunId: "r2", lastStatus: "done" });
      const runs = { r1: r("r1"), r2: r("r2", { status: "error" }) };
      const at2 = rewindTo(c1, "m2", runs);
      expect(at2.ok && at2.rewind.patch).toMatchObject({ items: c1.items.slice(0, 2), history: c1.history.slice(0, 2), lastRunId: "r1", lastStatus: "done" });
      const at1 = rewindTo(c1, "m1", runs);
      expect(at1.ok && at1.rewind.patch).toMatchObject({ items: [], history: [], lastRunId: undefined, lastStatus: undefined });
      expect(rewindTo(c1, "i1", runs)).toMatchObject({ ok: false });
      expect(rewindTo(c1, "nope", runs)).toMatchObject({ ok: false });
    });

    it("counts steering, skips a bot's quiet checks, and keeps tool results a message was merged into", () => {
      const history: ModelMessage[] = [
        { role: "user", content: "first" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "notes_list", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "[]" }, { type: "text", text: "also check the board" }, { type: "text", text: "and be brief" }] },
        assistant("A1"),
        { role: "user", content: "third" },
        assistant("A3"),
      ];
      const items = [user("m1", "first"), runItem("i1", "r1"), user("m2", "Check in"), runItem("i2", "r2"), user("m3", "third"), runItem("i3", "r3")];
      const runs = { r1: r("r1", { segments: [{ type: "steer", text: "also check the board" }, { type: "steer", text: "and be brief" }] }), r2: r("r2", { reason: "quiet_check" }), r3: r("r3") };
      const c1 = chat(items, history);
      const at3 = rewindTo(c1, "m3", runs);
      expect(at3.ok && at3.rewind.patch.history).toEqual(history.slice(0, 4));
      const quiet = rewindTo(c1, "m2", runs);
      expect(quiet.ok && quiet.rewind.patch.history).toEqual(history.slice(0, 4));
      expect(quiet.ok && quiet.rewind.patch.items.map((i) => i.id)).toEqual(["m1", "i1"]);
      const at1 = rewindTo(c1, "m1", runs);
      expect(at1.ok && at1.rewind.patch.history).toEqual([]);
      // A stopped run's tool results stay; the message merged after them goes.
      const merged = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second", [{ kind: "image", label: "shot", mediaType: "image/png" }, { kind: "page", label: "Docs" }]), runItem("i2", "r2")], [
        { role: "user", content: "first" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "x", input: {} }] },
        { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }, { type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: `<context kind="page" label="Docs">\nPage <\\/context> body\n</context>\n\nsecond` }] },
      ]);
      const m = rewindTo(merged, "m2", { r1: r("r1", { status: "stopped" }), r2: r("r2") });
      expect(m.ok && m.rewind.patch.history).toEqual([merged.history[0], merged.history[1], { role: "user", content: [{ type: "tool_result", toolUseId: "t1", content: "ok" }] }]);
      expect(m.ok && m.rewind.attachments).toEqual([{ kind: "image", label: "shot", text: "", mediaType: "image/png", data: B64 }, { kind: "page", label: "Docs", text: "Page </context> body" }]);
      expect(m.ok && m.rewind.literal).toBe(false);
    });

    it("refuses when the history no longer ends the way the chat shows (summarized away, or changed)", () => {
      const items = [user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")];
      const runs = { r1: run("r1"), r2: run("r2") };
      expect(rewindTo(chat(items, [{ role: "user", content: "second" }, assistant("A2")]), "m1", runs)).toMatchObject({ ok: false, reason: expect.stringContaining("summarised") });
      expect(rewindTo(chat(items, [{ role: "user", content: "first" }, assistant("A1"), { role: "user", content: "something else" }]), "m1", runs)).toMatchObject({ ok: false });
      // The summary merged in front of the message stays when the message is taken back.
      const summarized = chat(items.slice(2), [{ role: "user", content: [{ type: "text", text: "[Summary]" }, { type: "text", text: "second" }] }, assistant("A2")]);
      const s = rewindTo(summarized, "m2", runs);
      expect(s.ok && s.rewind.patch.history).toEqual([{ role: "user", content: [{ type: "text", text: "[Summary]" }] }]);
    });

    it("(a) a message whose own image storage let go of: the placeholder goes with it, and only images still kept are sent again", () => {
      const PRUNED = { type: "text" as const, text: "[earlier image]" };
      const runs = { r1: run("r1"), r2: run("r2") };
      // The thread's thumbnail and the model's copy are both gone: nothing is left of the image, not even "[earlier image]".
      const gone = chat([user("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1")], [{ role: "user", content: [PRUNED, { type: "text", text: "Look at this" }] }, assistant("Seen.")]);
      const a = rewindTo(gone, "m1", runs);
      expect(a.ok && a.rewind.patch.history).toEqual([]);
      expect(a.ok && a.rewind.attachments).toEqual([]);
      // Two images: the first is gone everywhere, the second is only in the model's copy. Each keeps its own slot.
      const half = chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "Compare", [{ kind: "image", label: "old.png" }, { kind: "image", label: "new.png" }]), runItem("i2", "r2")], [
        { role: "user", content: "first" }, assistant("A1."),
        { role: "user", content: [PRUNED, { type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: "Compare" }] }, assistant("A2."),
      ]);
      const b = rewindTo(half, "m2", runs);
      expect(b.ok && b.rewind.patch.history).toEqual(half.history.slice(0, 2));
      expect(b.ok && b.rewind.attachments).toEqual([{ kind: "image", label: "new.png", text: "", mediaType: "image/png", data: B64 }]);
      // A summary merged in front of it stays; its images and their placeholders do not.
      const merged = chat([user("m2", "Compare", [{ kind: "image", label: "old.png" }]), runItem("i2", "r2")], [{ role: "user", content: [{ type: "text", text: "[Summary]" }, PRUNED, { type: "text", text: "Compare" }] }]);
      const m = rewindTo(merged, "m2", runs);
      expect(m.ok && m.rewind.patch.history).toEqual([{ role: "user", content: [{ type: "text", text: "[Summary]" }] }]);
    });

    it("(b) an earlier message before a turn whose image was let go of can still be edited", () => {
      const PRUNED = { type: "text" as const, text: "[earlier image]" };
      const c1 = chat([user("m1", "Plan the trip"), runItem("i1", "r1"), user("m2", "What about this map?", [{ kind: "image", label: "map.png" }]), runItem("i2", "r2")], [
        { role: "user", content: "Plan the trip" }, assistant("Plan."),
        { role: "user", content: [PRUNED, { type: "text", text: "What about this map?" }] }, assistant("A map."),
      ], { lastRunId: "r2", lastStatus: "done" });
      const at1 = rewindTo(c1, "m1", { r1: run("r1"), r2: run("r2") });
      expect(at1).toMatchObject({ ok: true });
      expect(at1.ok && at1.rewind.patch).toMatchObject({ items: [], history: [], lastRunId: undefined });
      // What the person typed is still read as theirs, even when it is the same words.
      const typed = chat([user("m1", "[earlier image]", [{ kind: "image", label: "x.png", mediaType: "image/png", data: B64 }]), runItem("i1", "r1")], [{ role: "user", content: [{ type: "image", mediaType: "image/png", data: B64 }, { type: "text", text: "[earlier image]" }] }]);
      const t = rewindTo(typed, "m1", { r1: run("r1") });
      expect(t.ok && t.rewind.patch.history).toEqual([]);
      expect(t.ok && t.rewind.attachments).toHaveLength(1);
    });

    it("a skill message goes again through its /name; other '/' text stays plain; context comes back from what the model saw", () => {
      expect(contextsOf(`Follow the instructions…\n\n<context kind="skill" label="triage">\nSteps\n</context>\n\n/triage now`, "/triage now")).toEqual({ attachments: [], skill: true });
      const skill = rewindTo(chat([user("m1", "/triage now"), runItem("i1", "r1")], [{ role: "user", content: `<context kind="skill" label="triage">\nSteps\n</context>\n\n/triage now` }]), "m1", { r1: run("r1") });
      expect(skill.ok && skill.rewind.literal).toBe(false);
      const plain = rewindTo(chat([user("m1", "/etc/hosts?"), runItem("i1", "r1")], [{ role: "user", content: "/etc/hosts?" }]), "m1", { r1: run("r1") });
      expect(plain.ok && plain.rewind.literal).toBe(true);
      expect(contextsOf(`<context kind="terminal" label="output">\nerror: x\n</context>\n\nWhy?`, "Why?").attachments).toEqual([{ kind: "terminal", label: "output", text: "error: x" }]);
    });
  });

  it("Retry on a failed last turn takes it out and asks again: the thread stays clean", async () => {
    const { c, data } = await setup();
    const failed = run("r1", { conversationId: "conv_1", status: "error", error: "Model unavailable", prompt: "Summarize my week", title: "Summarize my week", segments: [] });
    await seed(c, chat([user("m1", "Summarize my week"), runItem("i1", "r1")], [{ role: "user", content: "Summarize my week" }], { lastRunId: "r1", lastStatus: "error" }), [failed]);
    await show(c);
    expect(root.textContent).toContain("The AI service is busy right now. Your message is fine.");
    await act(async () => { btn("Retry")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Summarize my week"]);
    expect(saved.items.some((i) => i.kind === "run" && i.runId === "r1")).toBe(false);
    expect(saved.history.filter((m) => m.role === "user")).toEqual([{ role: "user", content: "Summarize my week" }]);
    expect(root.textContent).toContain("On it.");
    expect(root.textContent).not.toContain("Model unavailable");
  });

  it("Retry on an earlier stopped turn asks it again at the end; the last finished reply has a Retry action", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "Plan the trip"), runItem("i1", "r1"), user("m2", "Thanks"), runItem("i2", "r2")], [{ role: "user", content: "Plan the trip" }, assistant("…"), { role: "user", content: "Thanks" }, assistant("You're welcome.")], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { status: "stopped", prompt: "Plan the trip", segments: [] }), run("r2", { prompt: "Thanks", segments: [{ type: "text", text: "You're welcome." }] })]);
    await show(c);
    expect(root.querySelectorAll('button[aria-label^="Ask again for a new answer"]').length).toBe(1); // on the last reply only
    await act(async () => { (root.querySelector(".halted-card button") as HTMLElement).click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Plan the trip", "Thanks", "Plan the trip"]);
  });

  it("Edit & resend replaces the message and everything after it, then sends the new words", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("Reply of r1."), { role: "user", content: "second" }, assistant("Reply of r2.")], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "first" }), run("r2", { prompt: "second" })]);
    await show(c);
    const edits = root.querySelectorAll<HTMLButtonElement>('button[aria-label="Edit and resend this message"]');
    expect(edits.length).toBe(2);
    await act(() => { edits[0].click(); });
    const box = byLabel<HTMLTextAreaElement>("Edit your message")!.querySelector?.("textarea") ?? root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!;
    expect(box.value).toBe("first");
    expect(box.getAttribute("autocorrect")).toBe("off");
    await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".msg-user-edit")).toBeNull();
    await act(() => { root.querySelectorAll<HTMLButtonElement>('button[aria-label="Edit and resend this message"]')[0].click(); });
    await type(root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!, "first, but shorter");
    await act(async () => { btn("Save & resend")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["first, but shorter"]);
    expect(saved.items.filter((i) => i.kind === "run").length).toBe(1);
    expect(saved.history[0]).toEqual({ role: "user", content: "first, but shorter" });
    expect(saved.history.length).toBe(2);
    expect(root.textContent).not.toContain("Reply of r2.");
    expect(root.textContent).toContain("On it.");
  });

  it("does not close or resend an edited message while the input method is composing", async () => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    await show(c);
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Edit and resend this message"]')!.click(); });
    const box = root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!;
    await type(box, "候補を確認");
    const press = async (options: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
      await act(() => { box.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    await act(() => { box.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    expect(await press({ key: "Escape", isComposing: true })).toBe(false);
    await act(() => { box.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: box.value })); });
    expect(await press({ key: "Enter", metaKey: true, isComposing: false, keyCode: 229 })).toBe(false);
    expect(await press({ key: "Enter", ctrlKey: true, repeat: true })).toBe(true);
    expect(root.querySelector(".msg-user-edit textarea")).toBe(box);
    expect(box.value).toBe("候補を確認");
    expect((data.get("conv:conv_1") as Conversation).items).toEqual(original.items);
    expect(await press({ key: "Enter", ctrlKey: true })).toBe(true);
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["候補を確認"]);
  });

  it.each([false, true])("leaves both transcripts intact after navigation during Edit & resend (return: %s)", async back => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other" });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    const actual = AgentStore.prototype.getConversation;
    let entered!: () => void, release!: () => void;
    const loading = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    vi.spyOn(AgentStore.prototype, "getConversation").mockImplementation(async function (this: AgentStore, id) {
      if (first && this !== c.store && id === original.id) {
        first = false;
        entered();
        await hold;
      }
      return actual.call(this, id);
    });
    const sent = vi.spyOn(c, "send");
    const editing = c.editAndResend("m1", "Attempted revised text");
    await loading;
    expect(await c.open(other.id)).toBe(true);
    if (back) expect(await c.open(original.id)).toBe(true);
    release();
    expect(await editing).toBe(false);
    expect(c.state.conv?.id).toBe(back ? original.id : other.id);
    expect(sent).not.toHaveBeenCalled();
    expect((data.get("conv:conv_1") as Conversation).items).toEqual(original.items);
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
  });

  it.each(["switch", "changed history"])("does not replace chat history at the Edit & resend write boundary (%s)", async change => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other" });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    const actual = AgentStore.prototype.saveConversation;
    let entered!: () => void, release!: () => void;
    const aboutToSave = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, value, opts) {
      if (first && value.id === original.id && value.items.some(item => item.kind === "user" && item.text === "Attempted revised text")) {
        first = false;
        entered();
        await hold;
      }
      return actual.call(this, value, opts);
    });
    const sent = vi.spyOn(c, "send");
    const editing = c.editAndResend("m1", "Attempted revised text");
    await aboutToSave;
    const newerHistory = [original.history[0], assistant("Another view compacted this reply.")];
    if (change === "switch") expect(await c.open(other.id)).toBe(true);
    else await actual.call(c.store, { ...original, history: newerHistory });
    release();
    expect(await editing).toBe(false);
    expect(c.state.conv?.id).toBe(change === "switch" ? other.id : original.id);
    expect(sent).not.toHaveBeenCalled();
    const stored = data.get("conv:conv_1") as Conversation;
    expect(stored.items).toEqual(original.items);
    expect(stored.history).toEqual(change === "switch" ? original.history : newerHistory);
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
  });

  it.each([
    { kind: "ordinary", meta: {} },
    { kind: "bot", meta: { bot: true, botMode: "read" } },
    { kind: "work", meta: { bot: true, workOf: "fixture-task" } },
    { kind: "mail", meta: { bot: true, mailOf: "fixture-thread" } },
  ] as const)("keeps the newly opened chat selected while a $kind Edit & resend reply is delayed", async ({ meta }) => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done", ...meta });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other" });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    const originalSession = c.session;
    const actual = AgentStore.prototype.saveConversation;
    let entered!: () => void, release!: () => void;
    const written = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv, opts) {
      const saved = await actual.call(this, conv, opts);
      if (first && conv.id === original.id && conv.items.some(item => item.kind === "user" && item.text === "Accepted replacement")) {
        first = false;
        entered();
        await hold;
      }
      return saved;
    });
    const editing = c.editAndResend("m1", "Accepted replacement");
    await Promise.race([written, editing]);
    try {
      expect((data.get("conv:conv_1") as Conversation).items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["Accepted replacement"]);
      expect(await c.open(other.id)).toBe(true);
    } finally { release(); }
    expect(await editing).toBe(true);
    await originalSession.idle();
    expect(c.state.conv?.id).toBe(other.id);
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["Accepted replacement"]);
    expect(saved.items.filter(i => i.kind === "run")).toHaveLength(1);
    expect(saved).toMatchObject(meta);
    if ("bot" in meta) {
      expect(data.get(K.lock(original.id))).toBeUndefined();
      expect(data.get(K.outbox(original.id))).toBeUndefined();
    }
  });

  it("retains the ordinary Edit & resend draft after storage refuses the write", async () => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    await show(c);
    const actual = AgentStore.prototype.saveConversation;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, value, options) {
      if (value.id === original.id && value.items.some(item => item.kind === "user" && item.text === "Keep this edit")) {
        throw new Error("Fixture refused the first write");
      }
      return actual.call(this, value, options);
    });
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Edit and resend this message"]')!.click(); });
    await type(root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")!, "Keep this edit");
    await act(() => { btn("Save & resend")!.click(); });
    await idle(c);
    expect(root.querySelector<HTMLTextAreaElement>(".msg-user-edit textarea")?.value).toBe("Keep this edit");
    expect(btn("Save & resend")).toBeDefined();
    expect((data.get("conv:conv_1") as Conversation).items).toEqual(original.items);
    expect(c.state.failedSend).toBeUndefined();
  });

  it.each(["changed", "switch", "accepted"])("prepares a slash skill before changing an Edit & resend transcript (%s)", async scenario => {
    const skill = { id: "team:acme:project:p_alpha:report", name: "report", description: "", source: "team:acme", version: 1,
      hash: "h1", scope: "project", scopeId: "p_alpha" };
    const { c, mini, data } = await setup({ skills: [skill] });
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")],
      { lastRunId: "r1", lastStatus: "done", projectId: "p_alpha", projectWorkspace: "acct/ws_alpha" });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other" });
    await mini.kv.set("skill-choices", { v: 1, off: [], read: { [skill.id]: "h1" } });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    await c.loadSkills();
    const originalSession = c.session;
    const cap = mini.cap;
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    mini.cap = async (name, op, arg) => {
      if (name !== "actions.invoke" || op !== "skill") return cap(name, op, arg);
      expect(arg).toMatchObject({ id: skill.id, context: { workspace: "acct/ws_alpha", project: "p_alpha" } });
      entered();
      await hold;
      return { ...skill, version: scenario === "changed" ? 2 : 1, body: "Read the board without editing it." };
    };
    const editing = c.editAndResend("m1", "/report Q3");
    await Promise.race([reading, editing]);
    const before = (data.get("conv:conv_1") as Conversation).items;
    if (scenario === "switch") expect(await c.open(other.id)).toBe(true);
    release();
    expect(await editing).toBe(scenario === "accepted");
    await originalSession.idle();
    expect(before).toEqual(original.items);
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
    expect(c.state.conv?.id).toBe(scenario === "switch" ? other.id : original.id);
    const saved = data.get("conv:conv_1") as Conversation;
    if (scenario === "accepted") {
      expect(saved.items.filter(i => i.kind === "user")).toEqual([expect.objectContaining({ text: "/report Q3",
        attachments: [{ kind: "skill", label: "report" }] })]);
      const result = saved.items.find(i => i.kind === "run");
      expect(result?.kind === "run" && (await c.store.getRun(result.runId))?.skills).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: skill.id, version: 1, uses: expect.arrayContaining(["invoked"]) }),
      ]));
    } else expect(saved.items).toEqual(original.items);
  });

  it("uses template choices only for the replaced turn when Edit & resend is acknowledged late", async () => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    const other = chat([user("other-message", "Second chat")],
      [{ role: "user", content: "Second chat" }], { id: "conv_other", title: "Other", permission: "full" });
    await seed(c, other);
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    c.set({ mode: "full", model: "fake", templates: [{ id: "fixture-template", name: "digest", description: "",
      createdAt: 1, mode: "read", model: "deep", body: "Summarize the fixture board." }] });
    const originalSession = c.session;
    const actual = AgentStore.prototype.saveConversation;
    let entered!: () => void, release!: () => void;
    const written = new Promise<void>(resolve => { entered = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv, opts) {
      const saved = await actual.call(this, conv, opts);
      if (first && conv.id === original.id && conv.items.some(item => item.kind === "user" && item.text.startsWith("Summarize the fixture board."))) {
        first = false; entered(); await hold;
      }
      return saved;
    });
    const editing = c.editAndResend("m1", "/digest current");
    await Promise.race([written, editing]);
    try {
      expect((data.get("conv:conv_1") as Conversation).items.some(i => i.kind === "user" && i.text.startsWith("Summarize the fixture board."))).toBe(true);
      expect(await c.open(other.id)).toBe(true);
    } finally { release(); }
    expect(await editing).toBe(true);
    await originalSession.idle();
    expect(c.state.conv?.id).toBe(other.id);
    expect(c.state.mode).toBe("full");
    expect(c.state.model).toBe("fake");
    expect((data.get("conv:conv_other") as Conversation).items).toEqual(other.items);
    const saved = (data.get("conv:conv_1") as Conversation).items.find(i => i.kind === "run");
    expect(saved?.kind === "run" && await c.store.getRun(saved.runId)).toMatchObject({ mode: "read", model: "deep" });
  });

  it("leaves both chat and model choice intact if a resend template's model is unavailable", async () => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    c.set({ model: "fake", templates: [{ id: "fixture-template", name: "digest", description: "",
      createdAt: 1, model: "missing::model", body: "Summarize the fixture board." }] });
    expect(await c.editAndResend("m1", "/digest")).toBe(false);
    expect(c.state.error).toContain("model is not available");
    expect(c.state.model).toBe("fake");
    expect((data.get("conv:conv_1") as Conversation).items).toEqual(original.items);
  });

  it.each(["team:", "team: Compare the fixture notes"])("validates a team Edit & resend before touching the original (%s)", async prompt => {
    const { c, data } = await setup();
    const original = chat([user("m1", "Original"), runItem("i1", "r1")],
      [{ role: "user", content: "Original" }, assistant("Reply of r1.")], { lastRunId: "r1", lastStatus: "done" });
    await seed(c, original, [run("r1", { prompt: "Original" })]);
    const sess = c.session;
    const result = await c.editAndResend("m1", prompt);
    await sess.idle();
    const saved = data.get("conv:conv_1") as Conversation;
    if (prompt === "team:") {
      expect(result).toBe(false);
      expect(saved.items).toEqual(original.items);
    } else {
      expect(result).toBe(true);
      expect(saved.items.filter(i => i.kind === "user").map(i => i.text)).toEqual([prompt]);
      const item = saved.items.find(i => i.kind === "run");
      expect(item?.kind === "run" && await c.store.getRun(item.runId)).toMatchObject({ mode: "read", status: "done" });
    }
  });

  it("Edit & resend works on a chat whose images storage let go of, and leaves no placeholder behind", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "Look at this", [{ kind: "image", label: "shot.png" }]), runItem("i1", "r1"), user("m2", "And now?"), runItem("i2", "r2")], [
      { role: "user", content: [{ type: "text", text: "[earlier image]" }, { type: "text", text: "Look at this" }] }, assistant("Seen."),
      { role: "user", content: "And now?" }, assistant("Still seen."),
    ], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "Look at this" }), run("r2", { prompt: "And now?" })]);
    expect(await c.editAndResend("m1", "Look again")).toBe(true);
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Look again"]);
    expect(saved.history[0]).toEqual({ role: "user", content: "Look again" });
    expect(JSON.stringify(saved.history)).not.toContain("[earlier image]");
  });

  it("Edit is offered only while the chat is idle, and a bad command is refused before anything is taken out", async () => {
    const { c, data } = await setup();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    await show(c);
    // A lone "/word" is a command or skill that does not exist (as in the composer); "/word more" is plain text.
    expect(await c.editAndResend("m1", "/nonsense")).toBe(false);
    expect(c.state.error).toContain("/nonsense");
    expect(await c.editAndResend("m1", "/compact")).toBe(false);
    expect(c.state.error).toContain("can't be sent as an edit");
    expect((data.get("conv:conv_1") as Conversation).items.length).toBe(2);
    await act(() => { c.set({ sessions: { conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
    expect(root.querySelector('button[aria-label="Edit and resend this message"]')).toBeNull();
    expect(await c.editAndResend("m1", "again")).toBe(false);
    expect(c.state.error).toContain("Wait for the agent");
  });

  it("a run that reached its step limit offers Continue, which carries on in the same chat", async () => {
    const { c, data } = await setup();
    const limited = run("r1", { status: "stopped", reason: "max_steps", maxSteps: 3, prompt: "Clean up the board", segments: [{ type: "text", text: "Stopped after 3 steps. Ask me to continue if you want me to keep going." }] });
    await seed(c, chat([user("m1", "Clean up the board"), runItem("i1", "r1")], [{ role: "user", content: "Clean up the board" }, assistant("…")], { lastRunId: "r1", lastStatus: "stopped" }), [limited]);
    await show(c);
    expect((root.querySelector(".halted-card") as HTMLElement).textContent).toContain("Reached the step limit (3 steps).");
    await act(async () => { btn("Continue")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Clean up the board", "Continue from where you left off."]);
    // An older step-limit run says so, without Continue.
    expect((root.querySelector(".halted-card") as HTMLElement).textContent).toContain("Reached the step limit");
    expect(btn("Continue")).toBeUndefined();
  });

  it("a run the person stopped offers Continue, which carries on in the same chat and keeps what it did", async () => {
    const { c, data } = await setup();
    const stopped = run("r1", { status: "stopped", reason: "stopped", prompt: "Clean up the board" });
    const partial = assistant("Half an answ");
    await seed(c, chat([user("m1", "Clean up the board"), runItem("i1", "r1")], [{ role: "user", content: "Clean up the board" }, partial], { lastRunId: "r1", lastStatus: "stopped" }), [stopped]);
    await show(c);
    expect(btn("Continue")).toBeDefined();
    expect(btn("Retry")).toBeDefined();
    await act(async () => { btn("Continue")!.click(); });
    await idle(c);
    const saved = data.get("conv:conv_1") as Conversation;
    expect(saved.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Clean up the board", "Continue from where you left off."]);
    // Unlike Retry, nothing is cut: the stopped attempt stays in the thread, ahead of the new message.
    const at = (pred: (i: ConvItem) => boolean) => saved.items.findIndex(pred);
    expect(at((i) => i.kind === "run" && i.runId === "r1")).toBeGreaterThanOrEqual(0);
    expect(at((i) => i.kind === "run" && i.runId === "r1")).toBeLessThan(at((i) => i.kind === "user" && i.text === "Continue from where you left off."));
    expect(saved.history.slice(0, 3)).toEqual([{ role: "user", content: "Clean up the board" }, partial, { role: "user", content: "Continue from where you left off." }]);
  });
});

// ===========================================================================================================================

describe("7 · Check-in model, app scopes and the bot's working state", () => {
  it("availableBotScopes names known apps kindly, lists the other installed apps, keeps old picks, never offers the Agent's own", () => {
    const acts = [
      action("notes.create.v1"), action("terminal.read.v1", "none", "terminal"), action("editor.open.v1", "none", "editor"), action("vault.get.v1", "none", "vault"),
      { ...action("agent.ask.v1"), appId: "dev.mini.agent", appName: "Agent" }, { ...action("mcp.github.search.v1", "none", "mcp"), appName: "GitHub (MCP)" },
    ];
    const scopes = availableBotScopes(acts, ["legacy.*", "notes.*"]);
    expect(scopes.map((s) => s.id)).toEqual(["notes.*", "teamboard.*", "files.*", "browser.*", "editor.*", "mcp.*", "terminal.*", "vault.*", "legacy.*"]);
    expect(scopes.find((s) => s.id === "editor.*")!.label).toBe("Editor");
    expect(scopes.find((s) => s.id === "mcp.*")!.label).toBe("GitHub (MCP)");
    expect(scopes.find((s) => s.id === "terminal.*")!.label).toBe("Terminal");
    expect(scopes.find((s) => s.id === "legacy.*")!.sub).toBe("Not installed right now");
    expect(availableBotScopes([]).map((s) => s.id)).toEqual(["notes.*", "teamboard.*", "files.*", "browser.*"]);
  });

  it("New bot and Bot settings save a check-in model; installed apps are scopes; the working state shows and clears", async () => {
    const { c, data } = await setup({ actions: [action("terminal.read.v1", "none", "terminal")] });
    await show(c);
    await makeFromList("New bot");
    const step = async (name: string) => { await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === name)!.click(); }); };
    const pick = (label: string) => {
      const l = [...document.querySelectorAll<HTMLLabelElement>(".mini-sheet label.lbl")].find((x) => x.textContent === label)!;
      return document.getElementById(l.htmlFor) as HTMLSelectElement;
    };
    await step("Behaviour");
    expect(document.querySelector(".mini-sheet")!.textContent).toContain(TRIAGE_HINT);
    await act(() => { const s = pick("Check-in model"); s.value = "test::fake"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await step("Identity");
    await type(byLabel<HTMLInputElement>("Bot name")!, "Scout");
    await act(async () => { btn("Create bot")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    const id = c.state.conv!.id;
    expect(data.get(`conv:${id}`)).toMatchObject({ bot: true, title: "Scout", botTriageModel: "test::fake" });
    data.set(`bot-state:${id}`, { cursor: "2026-11-10", seen: ["card_1"] });
    await act(() => { document.querySelector<HTMLButtonElement>('.bot-presence button[aria-haspopup="menu"]')?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Edit profile")?.click(); });
    const sheet = document.querySelector<HTMLElement>('.mini-sheet[aria-label="Bot settings"]')!;
    await settle(5);
    expect(pick("Check-in model (optional)").value).toBe("test::fake");
    const term = [...sheet.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.closest("label")!.textContent.includes("terminal.*"))!;
    expect(term.closest("label")!.textContent).toContain("Terminal");
    await act(() => { term.click(); });
    await act(() => { const s = pick("Check-in model (optional)"); s.value = "test::deep"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.get(`conv:${id}`)).toMatchObject({ botTriageModel: "test::deep", botAllowedActions: ["terminal.*"] });
    // <bot_state>: what it keeps between check-ins, shown and cleared in one click, under Activity.
    await act(() => { [...sheet.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === "Activity")?.click(); });
    await settle(5);
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("What it keeps between runs");
    expect(sheet.querySelector(".bs-state-json")!.textContent).toContain('"cursor": "2026-11-10"');
    await act(async () => { btn("Clear state")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    // It asks first: nothing is cleared until the dialog's own button is pressed.
    expect(data.has(`bot-state:${id}`)).toBe(true);
    await act(async () => { btn("Clear what it keeps")?.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.has(`bot-state:${id}`)).toBe(false);
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("No saved check-in state yet");
    expect(sheet.querySelector(".bs-state")!.textContent).toContain("starts fresh");
    // Clearing the check-in model goes back to the bot's own model.
    await act(() => { const s = pick("Check-in model (optional)"); s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect((data.get(`conv:${id}`) as Conversation).botTriageModel).toBeUndefined();
  });

  it("the working state cannot be cleared while the bot runs", async () => {
    const { c, data } = await setup();
    await act(async () => { await c.createBot("Scout"); });
    const id = c.state.conv!.id;
    data.set(`bot-state:${id}`, { cursor: 1 });
    expect(await c.getBotState(id)).toEqual({ cursor: 1 });
    c.set({ sessions: { [id]: { conversationId: id, running: true, queue: [] } } });
    await expect(c.clearBotState(id)).rejects.toThrow(/finish/);
    expect(data.has(`bot-state:${id}`)).toBe(true);
    data.set(`bot-state:${id}`, {});
    expect(await c.getBotState(id)).toBeUndefined();
  });
});

// ===========================================================================================================================

describe("7a · A bot message a failed run already admitted", () => {
  const admitted: Queued = { id: "out_1", text: "Archive the board", admitted: "run_gone" };
  async function openBot(o: { held?: boolean } = {}) {
    const ctx = await setup();
    ctx.data.set("send-outbox:conv_bot", [admitted]);
    if (o.held) ctx.data.set("conv-lock:conv_bot", { id: "run_gone", at: 1 });
    await seed(ctx.c, chat([], [], { id: "conv_bot", title: "Scout", bot: true }));
    await act(async () => { await ctx.c.refreshBotStatus("conv_bot"); });
    await show(ctx.c);
    return ctx;
  }
  const notSentBox = () => [...document.querySelectorAll<HTMLLabelElement>(".br-check")].find((l) => l.textContent?.includes("it was not sent"))!.querySelector("input")!;

  it("is shown as possibly sent, never as an ordinary unsent message to restore", async () => {
    await openBot();
    expect(document.body.textContent).toContain("may already have been sent");
    expect(document.body.textContent).not.toContain("wasn't confirmed");
    expect(btn("Restore to composer")).toBeUndefined();
    expect(btn("Not sent: restore to composer")!.disabled).toBe(true);
  });

  it("restores only after the person checks it was not sent, taking it out of the journal", async () => {
    const { c, data } = await openBot();
    await act(() => { notSentBox().click(); });
    expect(btn("Not sent: restore to composer")!.disabled).toBe(false);
    await act(async () => { btn("Not sent: restore to composer")!.click(); });
    await settle(5);
    await settle(20); // the composer reads the chat's saved draft before it puts the hand-off's words after it
    expect(c.state.error).toBeUndefined();
    // The composer took it (and consumed the prefill); nothing was sent.
    expect(document.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("Archive the board");
    expect(c.state.sessions.conv_bot?.running ?? false).toBe(false);
    expect(data.get("send-outbox:conv_bot")).toEqual([]);
    expect(document.body.textContent).not.toContain("may already have been sent");
  });

  it("clears it when the person says it was sent", async () => {
    const { c, data } = await openBot();
    await act(async () => { btn("It was sent: clear copy")!.click(); });
    await settle(5);
    expect(data.get("send-outbox:conv_bot")).toEqual([]);
    expect(c.state.prefill).toBeUndefined();
  });

  it("offers neither answer while an earlier run still holds the bot", async () => {
    const { data } = await openBot({ held: true });
    expect(btn("It was sent: clear copy")!.disabled).toBe(true);
    expect(btn("Not sent: restore to composer")!.disabled).toBe(true);
    expect(notSentBox().disabled).toBe(true);
    expect(document.body.textContent).toContain("may still be working on it");
    expect(data.get("send-outbox:conv_bot")).toEqual([admitted]);
  });
});

describe("7b · Bots made elsewhere (Portal, Recipes, other apps) keep what they were given", () => {
  const portalScopes = ["*", "mcp:github.search", "notes.*", "teamboard.task.create.v1", "a.b-c_d:e*"];

  it("the Studio keeps every pattern the Portal and the worker accept, up to 64 of 100 characters", () => {
    expect(botExtras({ scopes: [...portalScopes, "bad action", "", "x".repeat(101), "notes.*"] }).botAllowedActions).toEqual(portalScopes);
    const many = Array.from({ length: 70 }, (_, i) => `app${i}.*`);
    expect(botExtras({ scopes: many }).botAllowedActions).toEqual(many.slice(0, 64));
    expect(botExtras({ scopes: ["p".repeat(100)] }).botAllowedActions).toEqual(["p".repeat(100)]);
    expect(availableBotScopes([], ["*"]).find((s) => s.id === "*")).toMatchObject({ label: "Any action" });
    expect(accessLine({ mode: "read", scopes: ["*", "notes.*"] })).toBe("Look only · Any action, Notes");
  });

  it("saving Bot settings of a Portal bot keeps its * and : scopes and its whole role", async () => {
    const { c, data } = await setup();
    const role = "Release manager. ".repeat(17).trim(); // 288 characters: more than the Portal's old 120
    await seed(c, chat([], [], { id: "conv_portal", title: "Release bot", bot: true, botRole: role, botInstructions: "Check the board.", botMode: "ask", botAllowedActions: portalScopes }));
    await show(c);
    await act(() => { document.querySelector<HTMLButtonElement>('.bot-presence button[aria-haspopup="menu"]')?.click(); });
    await act(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Edit profile")?.click(); });
    await settle(5);
    expect((document.querySelector<HTMLInputElement>('input[aria-label="Edit bot role"]'))!.value).toBe(role);
    await act(async () => { btn("Save bot settings")!.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(data.get("conv:conv_portal")).toMatchObject({ botRole: role, botAllowedActions: portalScopes });
  });

  it("botActivity: a run here that is not queued, paused or waiting is going, and so is a run elsewhere the chat says is going", () => {
    const s = (sessions: Record<string, unknown>, runs: Record<string, Partial<Run>> = {}) => ({ sessions, runs } as never);
    expect(botActivity(s({}), { id: "b", lastStatus: "running" })).toBe("working"); // a routine or the CLI runs it
    expect(botActivity(s({}), { id: "b", lastStatus: "done" })).toBe("idle");
    // a run whose record carries no steps yet is still a run that is going
    expect(botActivity(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "running" } }), { id: "b" })).toBe("thinking");
    expect(botActivity(s({ b: { running: true, waiting: true, queue: [] } }), { id: "b", lastStatus: "running" })).toBe("idle");
    expect(botActivity(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "waiting" } }), { id: "b", lastStatus: "running" })).toBe("needs-you");
    expect(botActivity(s({ b: { running: true, runId: "r", queue: [] } }, { r: { status: "running", paused: true } }), { id: "b" })).toBe("needs-you");
  });

  it("a bot made by another app shows up when it is opened, when a hand-off names it, and when the view comes back", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    const made = (id: string) => c.store.saveConversation(chat([], [], { id, title: id, bot: true, updatedAt: Date.now() }));
    await made("bot_opened");
    expect(c.state.convs.some((x) => x.id === "bot_opened")).toBe(false);
    await act(async () => { await c.open("bot_opened"); });
    expect(c.state.conv?.id).toBe("bot_opened");
    expect(c.state.convs.some((x) => x.id === "bot_opened")).toBe(true);
    // Portal's "Open in Agent" on a view that is already open.
    await made("bot_portal");
    await act(async () => { emit("command", { name: "view.params", args: { params: { conversationId: "bot_portal" } } }); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.conv?.id).toBe("bot_portal");
    expect(c.state.convs.some((x) => x.id === "bot_portal")).toBe(true);
    // Made while the view was in the background: back in sight, the list has it, even with no run to poll for.
    await made("bot_recipes");
    await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.convs.some((x) => x.id === "bot_recipes")).toBe(true);
    await made("bot_later");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 10)); });
    expect(c.state.convs.some((x) => x.id === "bot_later")).toBe(true);
  });

  it("settings saved here are not undone by a run's older copy of the chat; the newest quiet-check count is kept", async () => {
    const { c } = await setup();
    const old = chat([], [], { id: "conv_bot", title: "Scout", bot: true, botRole: "Old role", botInstructions: "Old", botModel: "test::deep", botTriageModel: "test::fake", quietChecks: { count: 5, lastAt: 500 } });
    await seed(c, old);
    await c.configureBot("conv_bot", "New role", "New", { model: "", triageModel: "", scopes: ["notes.*"] });
    const event = (conversation: Conversation) => (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "conversation", conversation });
    // A run that started before the edit saves its copy: the edit stays, and so does the newer count.
    event({ ...old, quietChecks: { count: 3, lastAt: 100 } });
    expect(c.state.conv).toMatchObject({ botRole: "New role", botInstructions: "New", botAllowedActions: ["notes.*"], quietChecks: { count: 5, lastAt: 500 } });
    expect(c.state.conv?.botModel).toBeUndefined();
    expect(c.state.conv?.botTriageModel).toBeUndefined();
    expect(c.state.convs.find((x) => x.id === "conv_bot")).toMatchObject({ botRole: "New role", botAllowedActions: ["notes.*"] });
    // A copy that has the edit (the next run's) is shown as it is, with its newer quiet checks.
    event({ ...old, botRole: "New role", botInstructions: "New", botModel: undefined, botTriageModel: undefined, botAllowedActions: ["notes.*"], quietChecks: { count: 6, lastAt: 900 } });
    expect(c.state.conv).toMatchObject({ botRole: "New role", quietChecks: { count: 6, lastAt: 900 } });
    expect(c.state.conv?.bot).toBe(true);
  });

  it("clearing the check-in model or the schedule hint removes them from the saved chat", async () => {
    const { c, data } = await setup();
    await seed(c, chat([], [], { id: "conv_bot", title: "Scout", bot: true, botTriageModel: "test::fake", botScheduleHint: "Every hour" }));
    await c.store.updateConversation("conv_bot", { botTriageModel: "", botScheduleHint: "" });
    const saved = data.get("conv:conv_bot") as Conversation;
    expect("botTriageModel" in saved).toBe(false);
    expect("botScheduleHint" in saved).toBe(false);
  });

  it("a bot message with large images is sent with them; its unsent copy keeps them only while it is small", async () => {
    const { c, data } = await setup();
    await seed(c, chat([], [], { id: "conv_bot", title: "Scout", bot: true }));
    const big = toBase64(new Uint8Array(400_000).fill(9)); // ~533 KB of base64 each
    const image = (label: string) => ({ kind: "image" as const, label, text: "", mediaType: "image/png", data: big });
    const outbox = vi.spyOn(c.store, "updateOutbox");
    await act(async () => { await c.send("Compare these", { attachments: [image("a.png"), image("b.png"), { kind: "page", label: "Docs", text: "Spec" }] }); });
    await idle(c);
    const journal = structuredClone(await outbox.mock.results[0].value) as Queued[]; // what the admission stored
    // The journal entry: its images without their data, the rest as sent.
    expect(JSON.stringify(journal).length).toBeLessThan(700_000);
    expect(journal).toMatchObject([{ text: "Compare these", attachments: [{ kind: "image", label: "a.png" }, { kind: "image", label: "b.png" }, { kind: "page", label: "Docs", text: "Spec" }] }]);
    expect(journal[0].interactionMode).toBe(c.state.interactionMode);
    expect(journal[0].attachments!.every((a) => a.data === undefined)).toBe(true);
    // The run got both images.
    const conv = data.get("conv:conv_bot") as Conversation;
    expect(conv.items.find((i) => i.kind === "user")).toMatchObject({ attachments: [{ label: "a.png" }, { label: "b.png" }, { label: "Docs" }] });
    // Restoring such a copy (still in the journal, never admitted) says which images have to be attached again.
    data.set("send-outbox:conv_bot", journal);
    c.set({ failedSend: journal[0] });
    await c.restoreFailedSend("");
    expect(c.state.attachments.map((a) => a.label)).toEqual(["Docs"]);
    expect(c.state.imageLoss).toBe(2);
  });
});

// ===========================================================================================================================

describe("8 · Side panel: switch between bots and chats", () => {
  it("lists bots (in the Bots page's order, a pin does not lift one) and recent chats, opens one, and shows the bot it talks to", async () => {
    const { c } = await setup();
    await act(async () => { await c.createBot("Orion"); });
    await act(async () => { await c.createBot("Atlas"); });
    await act(async () => { await c.pin(c.state.convs.find((x) => x.title === "Orion")!.id, true); });
    await c.store.saveConversation(chat([user("m1", "Plan the launch"), runItem("i1", "r1")], [{ role: "user", content: "Plan the launch" }], { id: "conv_plain", title: "Plan the launch", updatedAt: Date.now() }));
    c.set({ convs: await c.store.listConversations() });
    const opened = vi.spyOn(c, "open");
    await act(() => render(<Panel c={c} />, root));
    const trigger = root.querySelector<HTMLButtonElement>(".ag-switch-btn")!;
    const hueOf = (title: string) => String(botLook(c.state.convs.find((x) => x.title === title)?.id ?? "").hue);
    const drawn = (el: Element | undefined) => el?.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h");
    expect(hueOf("Atlas")).not.toBe(hueOf("Orion"));
    expect(drawn(trigger)).toBe(hueOf("Atlas")); // talking to Atlas
    expect(trigger.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    expect(trigger.getAttribute("aria-label")).toContain("bot Atlas");
    await act(() => { trigger.click(); });
    const menu = root.querySelector<HTMLElement>('[role="menu"][aria-label="Chats and bots"]')!;
    expect([...menu.querySelectorAll(".menu-head")].map((h) => h.textContent)).toEqual(["Bots", "Today"]);
    const rows = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    // The Bots page's order (bots/roster.ts): Orion's pin does not lift it above Atlas.
    expect(rows.map((r) => r.querySelector(".t")!.textContent)).toEqual(["Atlas", "Orion", "Plan the launch"]);
    expect(drawn(rows[1])).toBe(hueOf("Orion"));
    expect(rows[0].getAttribute("aria-checked")).toBe("true");
    await act(async () => { rows[2].click(); await new Promise((r) => setTimeout(r, 10)); });
    expect(opened).toHaveBeenCalledWith("conv_plain");
    expect(c.state.conv?.id).toBe("conv_plain");
    expect(root.querySelector(".ag-switch-btn .mini-bot")).toBeNull();
    expect(root.querySelector(".ag-switch-btn")!.textContent).toContain("Plan the launch");
    await act(() => { root.querySelector<HTMLButtonElement>(".ag-switch-btn")!.click(); });
    expect(root.querySelector('[role="menu"][aria-label="Chats and bots"]')).not.toBeNull();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector('[role="menu"][aria-label="Chats and bots"]')).toBeNull();
    // Every button in the panel is named.
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed).toEqual([]);
  });
});

// ===========================================================================================================================

describe("accessibility of the new pieces", () => {
  it("every button in a chat with images, an inline question and edit actions is named", async () => {
    Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });
    const { c } = await setup();
    const ask = run("r2", { status: "waiting", prompt: "second", steps: [{ id: "st1", kind: "tool", action: "agent.ask_user.v1", virtual: "ask", title: "Q", status: "waiting", request: "req_1", ask: { prompt: "Pick", choices: [{ id: "a", label: "A" }], allowText: true }, startedAt: 1 }], segments: [{ type: "step", stepId: "st1" }] });
    await seed(c, chat([user("m1", "first", [{ kind: "image", label: "chart.png", mediaType: "image/png", data: B64 }]), runItem("i1", "r1"), user("m2", "second"), runItem("i2", "r2")], [{ role: "user", content: "first" }, assistant("A"), { role: "user", content: "second" }], { lastRunId: "r2", lastStatus: "done" }), [run("r1", { prompt: "first" }), ask]);
    await act(async () => { await c.attachImageFiles([png(8, "x.png")]); });
    await show(c);
    expect(root.querySelector(".ask-choice")).not.toBeNull();
    const unnamed = [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !(b.getAttribute("aria-label") || b.textContent?.trim()));
    expect(unnamed.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
    expect([...root.querySelectorAll("img")].every((i) => i.getAttribute("alt"))).toBe(true);
  });
});

describe("a view drawn before its controller has loaded", () => {
  it("draws what loaded between the first render and the subscription", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    // The order main.tsx uses: render, then load. Here the load settles before the view's effects have run.
    await act(async () => { render(<Chat c={c} />, root); await c.load(); });
    expect(root.querySelector(".composer.hero")).not.toBeNull();
    expect(root.querySelector("main")!.className).toContain("ag-hero");
  });
});

describe("the hero card of a new chat", () => {
  // The artwork is a choice now (settings `lookBackdrop`); these cover it switched on.
  beforeEach(() => { applyLook({ lookBackdrop: "forest" }); });
  afterEach(() => { applyLook({}); });

  it("draws a new chat and its thread on the plain ground unless the forest backdrop is chosen", async () => {
    applyLook({});
    const { c } = await setup({ actions: [action("notes.list.v1")] });
    await show(c);
    expect((root.querySelector("main") as HTMLElement).className).toContain("ag-hero ag-plain");
    expect(root.querySelector(".ag-dither")).toBeNull();
    expect(document.documentElement.dataset.agBackdrop).toBe("plain");
  });
  const skill = (name: string, shadowed = false) => ({ id: `profile:${name}`, name, description: `Runs ${name}`, source: "profile", shadowed });

  const chipTexts = () => [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")].map((b) => b.textContent);

  it("offers the person's skills as /name chips, then starters for the workspace in plain words, and no built-in commands", async () => {
    const { c } = await setup({ actions: [action("notes.list.v1"), action("notes.create.v1", "local")] });
    await act(() => c.set({ skills: [skill("standup"), skill("hidden", true), skill("review-pr")] }));
    await show(c);
    expect(root.querySelector("main")!.className).toContain("ag-hero");
    expect(root.querySelector(".ag-dither.hero")).not.toBeNull();
    expect(root.querySelector(".composer-id")!.textContent).toBe("Agent: works through 1 app");
    expect(root.querySelector(".composer-id .hero-orb canvas")).not.toBeNull();
    expect(root.querySelector(".hero-skills-h")?.textContent).toBe("Try one of these, or type your own");
    expect(chipTexts()).toEqual(["/standup", "/review-pr", "Make a note", "Make a plan", "Sum up my notes"]);
    // Only skill chips carry the skill mark, and nothing is written under them.
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")];
    expect(chips.filter((b) => b.querySelector("svg")).map((b) => b.dataset.slug)).toEqual(["standup", "review-pr"]);
    expect(root.querySelector(".hero-skills")!.textContent).not.toContain("Mini asks you");
    await act(() => btn("/review-pr")!.click());
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("/review-pr ");
    expect(btn("/compact")).toBeUndefined();
  });

  it("names a skill an app brought in plain words, after the starters", async () => {
    const { c } = await setup();
    await act(() => c.set({ skills: [{ ...skill("build-full-app"), source: "app:dev.mini.platform" }, skill("standup")] }));
    await show(c);
    expect(chipTexts()).toEqual(["/standup", "Make a plan", "What's going on here?", "Build full app"]);
    await act(() => btn("Build full app")!.click());
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("/build-full-app ");
  });

  it("shows starter chips in a workspace with no skills and no apps, and at most three of the person's own skills", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".hero-skills-h")?.textContent).toBe("Try one of these, or type your own");
    expect(chipTexts()).toEqual(["Make a plan", "What's going on here?"]);
    await act(() => c.set({ skills: Array.from({ length: 12 }, (_, i) => skill(`skill-${i}`)) }));
    expect(chipTexts()).toEqual(["/skill-0", "/skill-1", "/skill-2", "Make a plan", "What's going on here?"]);
  });

  it("puts a starter that needs finishing in the composer, and does not send it", async () => {
    const { c } = await setup({ actions: [action("notes.create.v1", "local")] });
    await show(c);
    const send = vi.spyOn(c, "send");
    await clickStarter("Make a note");
    const input = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input.value).toBe("Make a note: ");
    expect(document.activeElement).toBe(input);
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector("main")!.className).toContain("ag-hero");
  });

  it("sends a complete starter as it is, and the thread that follows is not a hero", async () => {
    const { c } = await setup();
    await show(c);
    await clickStarter("What's going on here?");
    await settle(30);
    expect(c.state.conv?.items[0]).toMatchObject({ kind: "user", text: "Give me a brief of this workspace and open apps" });
    expect(root.querySelector("main")!.className).not.toContain("ag-hero");
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(root.querySelector(".ag-dither.thread")).not.toBeNull();
  });

  it("sends a starter without taking a cross-app hand-off's draft: its text and its attachment stay for the person to send", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await show(c);
    const handed = { kind: "terminal", label: "Terminal: npm test", text: "Error: cannot find module 'x'" };
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: "Why did this fail?", attachments: [handed], source: "terminal" } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    await settle(20); // the composer reads the chat's saved draft before it puts the hand-off's words after it
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input().value).toBe("Why did this fail?");
    expect(c.state.attachments).toMatchObject([handed]);
    const send = vi.spyOn(c, "send");
    await clickStarter("What's going on here?");
    await settle(30);
    const first = c.state.conv!.items[0] as { kind: string; text: string; attachments?: unknown[] };
    expect(first).toMatchObject({ kind: "user", text: "Give me a brief of this workspace and open apps" });
    expect(first.attachments ?? []).toEqual([]);
    // The hand-off is still the person's to send: the chip stays, and the typed message takes it along.
    expect(c.state.attachments).toMatchObject([handed]);
    expect(root.querySelector(".composer")!.textContent).toContain("Terminal: npm test");
    expect(send).toHaveBeenCalledWith("Give me a brief of this workspace and open apps", { attachments: [] });
    await idle(c);
    // The starter opened a new chat; the hand-off's words moved into its composer with it.
    expect(input().value).toBe("Why did this fail?");
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(30);
    expect(send).toHaveBeenLastCalledWith("Why did this fail?", { fromDraft: true });
    const users = c.state.conv!.items.filter((i) => i.kind === "user") as { text: string; attachments?: { label: string }[] }[];
    expect(users.at(-1)).toMatchObject({ text: "Why did this fail?", attachments: [{ label: "Terminal: npm test" }] });
    expect(c.state.attachments).toEqual([]);
  });

  it("keeps a hand-off's draft in the new chat even when its words are exactly the starter that went out", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await show(c);
    const words = "Give me a brief of this workspace and open apps";
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: words, source: "terminal" } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    await settle(20); // the composer reads the chat's saved draft before it puts the hand-off's words after it
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input().value).toBe(words);
    await clickStarter("What's going on here?");
    await settle(30);
    await idle(c);
    const id = c.state.conv!.id;
    expect(c.state.conv!.items.filter((i) => i.kind === "user")).toHaveLength(1);
    // The starter sent the same words, but the composer's draft never left: it is still there to send.
    expect(input().value).toBe(words);
    expect(await c.draftOf(id)).toBe(words);
  });

  it("does not show a typed first message again once its new chat exists", async () => {
    const { c } = await setup();
    await show(c);
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    await type(input(), "Tidy my notes");
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle(30);
    await idle(c);
    const id = c.state.conv!.id;
    expect(c.state.conv!.items[0]).toMatchObject({ kind: "user", text: "Tidy my notes" });
    expect(input().value).toBe("");
    expect(await c.draftOf(id)).toBe("");
  });

  it("drops a typed message the chat claims before its composer clears, but keeps an edit made while the chat was created", async () => {
    // Sent from the draft, and the chat appears before the composer clears it: the words are that message, not a draft.
    const a = await setup();
    a.c.saveDraft(undefined, "Tidy my notes");
    await act(async () => { await a.c.send("Tidy my notes", { fromDraft: true }); });
    await idle(a.c);
    expect(a.c.state.conv!.items[0]).toMatchObject({ kind: "user", text: "Tidy my notes" });
    expect(await a.c.draftOf(a.c.state.conv!.id)).toBe("");
    // The same send, but the person retyped the very same words before the chat existed: that is a new, unsent draft.
    const b = await setup();
    b.c.saveDraft(undefined, "Tidy my notes");
    const sending = b.c.send("Tidy my notes", { fromDraft: true });
    b.c.saveDraft(undefined, "");
    b.c.saveDraft(undefined, "Tidy my notes");
    await act(async () => { await sending; });
    await idle(b.c);
    expect(b.c.state.conv!.items.filter((i) => i.kind === "user")).toHaveLength(1);
    expect(await b.c.draftOf(b.c.state.conv!.id)).toBe("Tidy my notes");
    expect(await b.c.draftOf(undefined)).toBe("");
  });

  it("keeps the send button in place but marks it empty until something is typed", async () => {
    const { c } = await setup();
    await show(c);
    const send = byLabel<HTMLButtonElement>("Send")!;
    expect(send.disabled).toBe(true);
    expect(send.className).toContain("empty");
    await type(root.querySelector<HTMLTextAreaElement>("#ag-input")!, "hello");
    expect(send.disabled).toBe(false);
    expect(send.className).not.toContain("empty");
  });

  it("spells the model the same way on the hero card and in a thread", async () => {
    const { c, mini } = await setup();
    mini.model.models = async () => [{ id: "claude-fable-5-2", name: "Fable-5.2", provider: "test", default: true }] as never;
    await act(async () => { await c.load(); });
    await show(c);
    const pick = () => [...root.querySelectorAll<HTMLButtonElement>("button.pick")].find((b) => b.getAttribute("aria-label")?.startsWith("Model:"))!;
    expect(pick().textContent).toContain("Fable 5.2");
    expect(pick().getAttribute("aria-label")).toMatch(/^Model: Fable 5\.2, effort /);
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(pick().textContent).toContain("Fable 5.2");
    expect(pick().textContent).not.toContain("Fable-5.2");
  });

  it("gives Tasks and the run inspector different icons where they sit in the header's More menu", async () => {
    const { c } = await setup();
    await show(c);
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    await act(() => byLabel<HTMLButtonElement>("Hide chats")!.click());
    // Both are rows of the header's More menu, the inspector behind its "More…".
    const glyph = async (label: string) => (await moreRow(label))?.querySelector("svg")?.innerHTML;
    const tasks = await glyph("Tasks");
    expect(tasks).toBeTruthy();
    expect(tasks).not.toBe(await glyph("See steps"));
    await closeMore();
  });

  it("reads a hyphenated model name as words and leaves ids alone", () => {
    expect(displayModelName("Fable-5.2")).toBe("Fable 5.2");
    expect(displayModelName("Claude-Sonnet-4.5")).toBe("Claude Sonnet 4.5");
    expect(displayModelName("gpt-4o-mini")).toBe("gpt-4o-mini");
    expect(displayModelName("claude-fable-5-2")).toBe("claude-fable-5-2");
    expect(displayModelName("Deep")).toBe("Deep");
  });

  it("paints the orb as a dithered disc: clear corners, an opaque centre, a handful of ocean tones", () => {
    const px = new Uint8ClampedArray(ORB_SIZE * ORB_SIZE * 4);
    paintOrb(px, ORB_SIZE);
    const at = (x: number, y: number) => (y * ORB_SIZE + x) * 4;
    expect(px[at(0, 0) + 3]).toBe(0);
    expect(px[at(ORB_SIZE - 1, ORB_SIZE - 1) + 3]).toBe(0);
    expect(px[at(ORB_SIZE >> 1, ORB_SIZE >> 1) + 3]).toBe(255);
    const tones = new Set<string>();
    for (let o = 0; o < px.length; o += 4) if (px[o + 3]) tones.add(`${px[o]},${px[o + 1]},${px[o + 2]}`);
    expect(tones.size).toBeGreaterThan(4);
    expect(tones.size).toBeLessThanOrEqual(11);
    // Blue throughout: no pixel is redder than it is blue.
    for (let o = 0; o < px.length; o += 4) if (px[o + 3]) expect(px[o]).toBeLessThanOrEqual(px[o + 2]);
  });

  it("keeps research and ensemble as pressed buttons with names above the card", async () => {
    const { c } = await setup();
    await show(c);
    const tools = [...root.querySelectorAll<HTMLButtonElement>(".hero-tools button.hero-ib")];
    expect(tools).toHaveLength(3);
    for (const b of tools) expect((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()).not.toBe("");
    const research = tools.find((b) => b.textContent?.includes("Research"))!;
    expect(research.getAttribute("aria-pressed")).toBe("false");
    await act(() => research.click());
    expect(c.state.research).toBe(true);
    expect(research.getAttribute("aria-pressed")).toBe("true");
    const ensemble = byLabel<HTMLButtonElement>("Double-check")!;
    await act(() => ensemble.click());
    expect(c.state.ensemble).toBe(true);
    expect(ensemble.getAttribute("aria-pressed")).toBe("true");
  });

  it("is not shown without a model", async () => {
    const s = stub();
    s.mini.model.models = async () => [];
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    await show(c);
    expect(root.querySelector(".composer.hero")).toBeNull();
    expect(root.querySelector(".hero-chip")).toBeNull();
    // The box is open: a message written now waits there for a model (no-model.ui.test.tsx).
    expect(root.querySelector<HTMLTextAreaElement>("#ag-input")!.disabled).toBe(false);
  });
});


describe("the chat hosted in Mini's shell", () => {
  const hosted = () => Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });

  it("standalone: the chat list is open and the header names the app and the view", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-list")).not.toBeNull();
    expect(root.querySelector(".ag-head .crumb")!.textContent).toBe("Agent");
    expect(root.querySelector(".ag-head .title")!.textContent).toBe("New chat");
  });

  it("starts with the chat list closed and no second title; the list still opens on request", async () => {
    hosted();
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-list")).toBeNull();
    expect(root.querySelector(".ag-head .crumb")).toBeNull();
    expect(root.querySelector(".ag-head .crumb-sep")).toBeNull();
    expect(root.querySelector(".ag-head .title")).toBeNull();
    // A new chat is already open: the header does not offer another.
    expect(root.querySelector('.ag-head [aria-label="New chat"]')).toBeNull();
    await act(() => byLabel<HTMLButtonElement>("Show chats")!.click());
    expect(root.querySelector(".ag-list")).not.toBeNull();
    expect(byLabel("Search chats")).not.toBeNull();
    await act(() => byLabel<HTMLButtonElement>("Hide chats")!.click());
    expect(root.querySelector(".ag-list")).toBeNull();
  });

  it("tells the shell the title of a new chat, of Tasks, and of the chat that is open", async () => {
    hosted();
    const { c, mini } = await setup();
    const titles = vi.spyOn(mini.ui, "setTitle");
    await show(c);
    expect(titles).toHaveBeenLastCalledWith("New chat", "Agent");
    await pickMore("Tasks");
    expect(titles).toHaveBeenLastCalledWith("Tasks", "Agent");
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(titles).toHaveBeenLastCalledWith("Notes", "Agent");
    expect(root.querySelector(".ag-head .title")).toBeNull();
    expect(root.querySelector('.ag-head [aria-label="New chat"]')).not.toBeNull();
  });
});

describe("new chats, hand-offs and chips stay with the chat they belong to", () => {
  it("gives each new chat its own session when their first saves finish out of order", async () => {
    const { c } = await setup();
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      const first = conv.items.find((i) => i.kind === "user") as { text: string } | undefined;
      if (!held && first?.text === "Alpha task") { held = true; await gate; }
      return save.call(this, conv, o);
    });
    await act(async () => { await c.send("Alpha task", { literal: true }); });
    await act(async () => { c.newChat(); });
    await act(async () => { await c.send("Beta task", { literal: true }); });
    await settle(30);
    await act(async () => { release(); });
    await settle(30);
    await idle(c);
    // The open new chat is the one sent from it, not the one whose save happened to be held up.
    expect((c.state.conv!.items[0] as { text: string }).text).toBe("Beta task");
    const beta = c.state.conv!.id;
    const alpha = c.state.convs.find((x) => x.id !== beta && x.title.startsWith("Alpha"))!.id;
    // A follow-up typed in Beta goes to Beta's chat.
    await act(async () => { await c.send("Beta follow-up", { literal: true }); });
    await idle(c);
    const users = async (id: string) => ((await c.store.getConversation(id))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((i) => i.text);
    expect(await users(beta)).toEqual(["Beta task", "Beta follow-up"]);
    expect(await users(alpha)).toEqual(["Alpha task"]);
  });

  it("does not apply or send a hand-off into another chat when the chat it names cannot be opened", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await seed(c, chat([user("m1", "Earlier")], []));
    const send = vi.spyOn(c, "send");
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { conversationId: "conv_missing", prefill: "Run the report", send: true, attachments: [{ kind: "terminal", label: "Terminal: x", text: "x" }] } } });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(send).not.toHaveBeenCalled();
    expect(c.state.conv!.id).toBe("conv_1");
    expect(c.state.attachments).toEqual([]);
    expect(c.state.prefill).toBeUndefined();
    expect(c.state.error).toBeTruthy();
  });

  it("does not send a hand-off into the chat the person moved to while its own chat was still opening", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await seed(c, chat([user("m1", "Earlier")], [], { id: "conv_target", title: "Target" }));
    await act(async () => { c.newChat(); });
    const get = AgentStore.prototype.getConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.spyOn(AgentStore.prototype, "getConversation").mockImplementation(async function (this: AgentStore, id: string) {
      if (id === "conv_target") await gate;
      return get.call(this, id);
    });
    const send = vi.spyOn(c, "send");
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { conversationId: "conv_target", prefill: "Run the report", send: true } } });
      await new Promise((r) => setTimeout(r, 5));
    });
    // The person starts something else before the target chat has loaded.
    await act(async () => { c.newChat(); });
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(send).not.toHaveBeenCalled();
    expect(c.state.conv).toBeUndefined();
  });

  it("keeps a hand-off's chips with its chat when the person opens another chat", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await seed(c, chat([user("m1", "Earlier")], []));
    await act(async () => { c.newChat(); });
    const handed = { kind: "terminal", label: "Terminal: npm test", text: "Error" };
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: "Why did this fail?", attachments: [handed] } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(c.state.attachments).toMatchObject([handed]);
    await act(async () => { await c.open("conv_1"); });
    expect(c.state.attachments).toEqual([]);
    await act(async () => { c.newChat(); });
    expect(c.state.attachments).toMatchObject([handed]);
  });

  it("leaves a starter's held-back chips with its new chat, not with the next chat opened", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await seed(c, chat([user("m1", "Earlier")], []));
    await act(async () => { c.newChat(); });
    await show(c);
    const handed = { kind: "terminal", label: "Terminal: npm test", text: "Error" };
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: "Why did this fail?", attachments: [handed] } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    await clickStarter("What's going on here?");
    await settle(30);
    await idle(c);
    const started = c.state.conv!.id;
    expect(c.state.attachments).toMatchObject([handed]);
    await act(async () => { await c.open("conv_1"); });
    expect(c.state.attachments).toEqual([]);
    await act(async () => { await c.open(started); });
    expect(c.state.attachments).toMatchObject([handed]);
  });

  it.each(["changed", "missing", "unchanged"] as const)("keeps a slash skill pinned to the composer’s project and version: %s", async scenario => {
    const skill = { id: "team:acme:project:p_alpha:report", name: "report", description: "", source: "team:acme", version: 1,
      hash: "h1", scope: "project", scopeId: "p_alpha" };
    const { c, mini, skillCalls } = await setup({ skills: [skill] });
    await seed(c, chat([user("m1", "Earlier")], [], { projectId: "p_alpha", projectWorkspace: "acct/ws_alpha" }));
    await mini.kv.set("skill-choices", { v: 1, off: [], read: { [skill.id]: "h1" } });
    await c.loadSkills();
    const cap = mini.cap;
    const reads: unknown[] = [];
    mini.cap = async (name, op, arg) => {
      if (name === "actions.invoke" && op === "skill") {
        reads.push(arg);
        if (scenario === "missing") return {};
        return { ...skill, version: scenario === "changed" ? 2 : 1,
          body: scenario === "changed" ? "Replacement guidance" : "Original guidance" };
      }
      return cap(name, op, arg);
    };
    await show(c);
    const input = need(root.querySelector<HTMLTextAreaElement>("#ag-input"), "#ag-input");
    const draft = "/report Q3 numbers";
    await type(input, draft);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await idle(c);
    const saved = need(await c.store.getConversation("conv_1"), "saved conversation");
    const sent = saved.items.filter(i => i.kind === "user");
    if (scenario === "unchanged") {
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({ text: draft, attachments: [{ kind: "skill", label: "report" }] });
      const item = saved.items.find(i => i.kind === "run");
      expect(item?.kind === "run" && (await c.store.getRun(item.runId))?.skills).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: skill.id, version: 1, uses: expect.arrayContaining(["invoked"]) })]),
      );
      expect(await c.draftOf("conv_1")).toBe("");
    } else {
      expect(sent).toHaveLength(1);
      expect(await c.draftOf("conv_1")).toBe(draft);
      expect(input.value).toBe(draft);
      expect(c.state.error).toMatch(/skill.*(?:changed|no longer available)/i);
      expect(JSON.stringify(saved)).not.toContain("Replacement guidance");
    }
    expect(skillCalls.at(-1)).toEqual({ workspace: "acct/ws_alpha", project: "p_alpha" });
    expect(reads).toEqual([{ id: skill.id, context: { workspace: "acct/ws_alpha", project: "p_alpha" } }]);
  });

  it("keeps a team slash draft unsent if its chat moves projects during the skill read", async () => {
    const skill = { id: "team:acme:project:p_alpha:report", name: "report", description: "", source: "team:acme", version: 1,
      hash: "h1", scope: "project", scopeId: "p_alpha" };
    const { c, mini } = await setup({ skills: [skill] });
    await seed(c, chat([user("m1", "Earlier")], [], { projectId: "p_alpha", projectWorkspace: "acct/ws" }));
    await mini.kv.set("skill-choices", { v: 1, off: [], read: { [skill.id]: "h1" } });
    await c.loadSkills();
    const cap = mini.cap;
    let started!: () => void;
    const arrived = new Promise<void>(r => { started = r; });
    let release!: () => void;
    const hold = new Promise<void>(r => { release = r; });
    mini.cap = async (name, op, arg) => {
      if (name !== "actions.invoke" || op !== "skill") return cap(name, op, arg);
      started();
      await hold;
      return { ...skill, body: "Original guidance" };
    };
    const draft = "/report Q3 numbers";
    c.saveDraft("conv_1", draft);
    const send = c.send(draft, { fromDraft: true });
    await arrived;
    await c.setProject("conv_1", { workspace: "acct/ws", project: "p_beta", name: "Beta" });
    release();
    await send;
    await idle(c);
    expect(c.state.error).toContain("chat or project changed");
    const saved = need(await c.store.getConversation("conv_1"), "saved conversation");
    expect(saved.projectId).toBe("p_beta");
    expect(saved.items).toHaveLength(1);
    expect(await c.draftOf("conv_1")).toBe(draft);
  });

  it("ignores a late starter skill list from the project the composer left", async () => {
    const { c, mini } = await setup();
    await seed(c, chat([user("m1", "Alpha chat")], [], { projectId: "p_alpha", projectWorkspace: "acct/ws" }));
    await seed(c, chat([user("m1", "Beta chat")], [], { id: "conv_beta", projectId: "p_beta", projectWorkspace: "acct/ws" }));
    const cap = mini.cap;
    let release!: () => void;
    const hold = new Promise<void>(r => { release = r; });
    mini.cap = async (name, op, arg) => {
      if (name !== "actions.invoke" || op !== "skills") return cap(name, op, arg);
      const project = arg?.context?.project;
      if (project === "p_alpha") await hold;
      return { skills: [{ id: `team:acme:project:${project}:report`, name: "report", source: "team:acme",
        description: project, version: 1, scope: "project", scopeId: project }] };
    };
    await act(async () => { await c.open("conv_1"); });
    const pending = c.loadSkills();
    await act(async () => { await c.open("conv_beta"); });
    await vi.waitFor(() => expect(c.state.skills.map(s => s.scopeId)).toEqual(["p_beta"]));
    await act(async () => { release(); await pending; });
    expect(c.state.skills.map(s => s.scopeId)).toEqual(["p_beta"]);
  });

  it("sends to the chat it was sent from when the person opens another while a skill is still being read", async () => {
    const { c } = await setup();
    await seed(c, chat([user("m1", "Other")], [], { id: "conv_other", title: "Other" }));
    await seed(c, chat([user("m1", "Earlier")], []));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => { await gate; return { name: "report", body: "Write a report." }; };
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const chip = { kind: "terminal", label: "Terminal: npm test", text: "Error" } as never;
    c.set({ attachments: [chip] });
    const sending = c.send("/report Q3 numbers");
    // The person moves to another chat while the skill loads.
    await act(async () => { await c.open("conv_other"); });
    await act(async () => { release(); await sending; });
    await idle(c);
    const users = async (id: string) => (await c.store.getConversation(id))!.items.filter((i) => i.kind === "user") as { text: string; attachments?: { label: string }[] }[];
    expect((await users("conv_other")).map((u) => u.text)).toEqual(["Other"]);
    const sent = (await users("conv_1")).at(-1)!;
    expect(sent.text).toBe("/report Q3 numbers");
    expect(sent.attachments?.map((a) => a.label)).toEqual(["Terminal: npm test", "report"]);
    // The chat shown is the one moved to, with its own (no) chips; the sent chip left the chat it went out from.
    expect(c.state.conv!.id).toBe("conv_other");
    expect(c.state.attachments).toEqual([]);
    await act(async () => { await c.open("conv_1"); });
    expect(c.state.attachments).toEqual([]);
  });

  it("starts the new chat it was sent from, and its sent chips stay gone, when the person opens another chat meanwhile", async () => {
    const { c } = await setup();
    await seed(c, chat([user("m1", "Earlier")], []));
    await act(async () => { c.newChat(); });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => { await gate; return { name: "report", body: "Write a report." }; };
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never, attachments: [{ kind: "terminal", label: "Terminal: npm test", text: "Error" } as never] });
    const sending = c.send("/report Q3 numbers");
    await act(async () => { await c.open("conv_1"); });
    await act(async () => { release(); await sending; });
    await idle(c);
    expect(c.state.conv!.id).toBe("conv_1");
    expect((await c.store.getConversation("conv_1"))!.items.filter((i) => i.kind === "user")).toHaveLength(1);
    const started = c.state.convs.find((x) => x.id !== "conv_1")!;
    const first = (await c.store.getConversation(started.id))!.items[0] as { text: string; attachments?: { label: string }[] };
    expect(first.text).toBe("/report Q3 numbers");
    expect(first.attachments?.map((a) => a.label)).toEqual(["Terminal: npm test", "report"]);
    // The chip that went out does not come back, neither in the chat it started nor in the next new chat.
    await act(async () => { await c.open(started.id); });
    expect(c.state.attachments).toEqual([]);
    await act(async () => { c.newChat(); });
    expect(c.state.attachments).toEqual([]);
  });

  it("opens a new chat's first save from the list without a second session: it waits for the session running it", async () => {
    const { c } = await setup();
    const saveConv = AgentStore.prototype.saveConversation;
    const saveRun = AgentStore.prototype.saveRun;
    const gates = new Map<string, () => void>();
    const hold = (key: string) => new Promise<void>((r) => gates.set(key, r));
    const alphaSaved = hold("alpha-conv");
    const alphaRun = hold("alpha-run");
    const betaRun = hold("beta-run");
    const heldOnce = new Set<string>();
    const once = (key: string) => !heldOnce.has(key) && !!heldOnce.add(key);
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      const first = conv.items.find((i) => i.kind === "user") as { text: string } | undefined;
      if (first?.text === "Alpha task" && once("alpha-conv")) await alphaSaved;
      return saveConv.call(this, conv, o);
    });
    vi.spyOn(AgentStore.prototype, "saveRun").mockImplementation(async function (this: AgentStore, r: Run, index?: boolean) {
      // Each new chat's first save is announced, then its run is held: the chat is listed, but no session has said it is theirs.
      if (r.prompt === "Alpha task" && once("alpha-run")) await alphaRun;
      if (r.prompt === "Beta task" && once("beta-run")) await betaRun;
      return saveRun.call(this, r, index);
    });
    const made = vi.spyOn(c as unknown as { makeSession(id?: string): unknown }, "makeSession");
    await act(async () => { await c.send("Alpha task", { literal: true }); });
    await act(async () => { c.newChat(); });
    await act(async () => { await c.send("Beta task", { literal: true }); });
    await settle(20);
    await act(async () => { gates.get("alpha-conv")!(); });
    await settle(20);
    const alpha = c.state.convs.find((x) => x.title.startsWith("Alpha"))!.id;
    // The person opens Alpha from the list while neither new chat's session has claimed its chat yet.
    let opened: boolean | undefined;
    const opening = c.open(alpha).then((v) => { opened = v; });
    await settle(20);
    // Its session claimed it from its first save (the chat's identity is known from there, before its run is saved):
    // opening it waits for nothing more, and goes through that session (checked below).
    expect(opened).toBe(true);
    await act(async () => { gates.get("alpha-run")!(); await opening; });
    expect(opened).toBe(true);
    expect(c.state.conv!.id).toBe(alpha);
    // A follow-up goes through the session that ran Alpha's first turn, not a new one made for the chat.
    await act(async () => { await c.send("Alpha follow-up", { literal: true }); });
    await act(async () => { gates.get("beta-run")!(); });
    await idle(c);
    expect(made.mock.calls.filter(([id]) => id === alpha)).toEqual([]);
    const users = async (id: string) => ((await c.store.getConversation(id))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((i) => i.text);
    expect(await users(alpha)).toEqual(["Alpha task", "Alpha follow-up"]);
    const beta = c.state.convs.find((x) => x.title.startsWith("Beta"))!.id;
    expect(await users(beta)).toEqual(["Beta task"]);
  });

  it("keeps a started new chat's unsent draft and chips for its own chat, not for the next new chat started before it saves", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await seed(c, chat([user("m1", "Earlier")], []));
    await act(async () => { c.newChat(); });
    await show(c);
    const handed = { kind: "terminal", label: "Terminal: npm test", text: "Error" };
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: "Why did this fail?", attachments: [handed] } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    // The starter's chat is slow to save: it is still a pending new chat when the person moves on.
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!held && conv.id !== "conv_1") { held = true; await gate; }
      return save.call(this, conv, o);
    });
    await clickStarter("What's going on here?");
    await settle(10);
    expect(c.state.conv).toBeUndefined();
    await act(async () => { await c.open("conv_1"); });
    await act(async () => { c.newChat(); });
    await settle(10);
    // The second new chat starts empty: the hand-off's text and chip are the first new chat's.
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input().value).toBe("");
    expect(await c.draftOf(undefined)).toBe("");
    expect(c.state.attachments).toEqual([]);
    await act(async () => { release(); });
    await idle(c);
    // The first chat exists now, while the second new chat is still the one shown and still empty.
    expect(c.state.conv).toBeUndefined();
    expect(c.state.attachments).toEqual([]);
    const started = c.state.convs.find((x) => x.id !== "conv_1")!.id;
    expect(await c.draftOf(started)).toBe("Why did this fail?");
    await act(async () => { await c.open(started); });
    expect(c.state.attachments).toMatchObject([handed]);
    await settle(10);
    expect(input().value).toBe("Why did this fail?");
  });

  it("clears a typed message's saved draft once its delayed send goes through after the person left the chat, but keeps a newer edit", async () => {
    const { c } = await setup();
    await seed(c, chat([user("m1", "Other")], [], { id: "conv_other", title: "Other" }));
    await seed(c, chat([user("m1", "Earlier")], []));
    const gates: (() => void)[] = [];
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => {
      await new Promise<void>((r) => gates.push(r));
      return { name: "report", body: "Write a report." };
    };
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    await show(c);
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
    // Sent, then the person opens another chat (the composer is a new one there) before the skill has loaded.
    await type(input(), "/report Q3 numbers");
    await enter();
    await act(async () => { await c.open("conv_other"); });
    await act(async () => { gates.shift()!(); });
    await idle(c);
    await act(async () => { await c.open("conv_1"); });
    await settle(10);
    expect(((await c.store.getConversation("conv_1"))!.items.filter((i) => i.kind === "user").at(-1) as { text: string }).text).toBe("/report Q3 numbers");
    expect(await c.draftOf("conv_1")).toBe("");
    expect(input().value).toBe("");
    // The same, but the person kept typing before leaving: that newer text is an unsent draft and stays.
    await type(input(), "/report Q4 numbers");
    await enter();
    await type(input(), "/report Q4 numbers, and Q1 next");
    await act(async () => { await c.open("conv_other"); });
    await act(async () => { gates.shift()!(); });
    await idle(c);
    await act(async () => { await c.open("conv_1"); });
    await settle(10);
    expect(((await c.store.getConversation("conv_1"))!.items.filter((i) => i.kind === "user").at(-1) as { text: string }).text).toBe("/report Q4 numbers");
    expect(await c.draftOf("conv_1")).toBe("/report Q4 numbers, and Q1 next");
    expect(input().value).toBe("/report Q4 numbers, and Q1 next");
  });

  it("starts an empty new chat when New is pressed in a started new chat that has not saved yet, and keeps its draft and chips for it", async () => {
    const { c, emit } = await setup();
    c.watchHandoffs();
    await act(async () => { c.newChat(); });
    await show(c);
    const handed = { kind: "terminal", label: "Terminal: npm test", text: "Error" };
    await act(async () => {
      emit("command", { name: "view.params", args: { params: { prefill: "Why did this fail?", attachments: [handed] } } });
      await new Promise((r) => setTimeout(r, 10));
    });
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!held) { held = true; await gate; }
      return save.call(this, conv, o);
    });
    await clickStarter("What's going on here?");
    await settle(10);
    expect(c.state.conv).toBeUndefined();
    // Still in that new chat, the person presses New straight away.
    await act(async () => { byLabel<HTMLButtonElement>("New chat")!.click(); });
    await settle(10);
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    expect(input().value).toBe("");
    expect(await c.draftOf(undefined)).toBe("");
    expect(c.state.attachments).toEqual([]);
    await act(async () => { release(); });
    await idle(c);
    expect(c.state.conv).toBeUndefined();
    expect(input().value).toBe("");
    const started = c.state.convs[0].id;
    expect(await c.draftOf(started)).toBe("Why did this fail?");
    await act(async () => { await c.open(started); });
    expect(c.state.attachments).toMatchObject([handed]);
    await settle(10);
    expect(input().value).toBe("Why did this fail?");
  });

  it("flow AGT-04: a message sent while a run is going is asked about, and each answer goes to the run that way", async () => {
    const { c, mini } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (mini as { capStream: unknown }).capStream = async function* () {
      await gate;
      yield { type: "text", text: "On it." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    const send = vi.spyOn(c, "send");
    await show(c);
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input") ?? document.createElement("textarea");
    const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
    const pick = async (label: string) => {
      const b = [...root.querySelectorAll<HTMLButtonElement>(".ag-steer-ask-pick")].find((x) => x.textContent === label);
      expect(b, label).toBeDefined();
      await act(async () => { b?.click(); });
    };
    await type(input(), "Compare the invoices");
    await enter();
    await until(() => expect(c.state.session.running).toBe(true));
    await type(input(), "then tag them");
    await enter();
    expect(send).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".ag-steer-ask")).not.toBeNull();
    await pick("Queue for next");
    expect(send).toHaveBeenLastCalledWith("then tag them", { how: "queue", fromDraft: true });
    await until(() => expect(c.state.session.queue).toMatchObject([{ text: "then tag them", how: "queue" }]));
    await settle();
    expect(root.querySelector(".ag-queue-chip")?.textContent).toContain("Queued:");
    await type(input(), "ignore the cab expenses");
    await enter();
    await pick("Steer now");
    expect(send).toHaveBeenLastCalledWith("ignore the cab expenses", { how: "steer", fromDraft: true });
    expect(await send.mock.results[2]?.value).toBeTruthy();
    await settle();
    expect(input().value).toBe("");
    // It went to the run as a steer: waiting for the run's next step, or already taken in by it.
    const st = c.state.session;
    expect(st.queue.some((q) => q.text === "ignore the cab expenses" && q.how === "steer") || !!st.steered?.length).toBe(true);
    await act(async () => { release(); });
    await idle(c);
  });

  it("clears a /skill follow-up's draft and chips from the chat its new chat became while the skill was read, without re-queueing the session", async () => {
    const { c } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((r) => { releaseSave = r; });
    let held = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!held) { held = true; await saveGate; }
      return save.call(this, conv, o);
    });
    let releaseSkill!: () => void;
    const skillGate = new Promise<void>((r) => { releaseSkill = r; });
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => { await skillGate; return { name: "report", body: "Write a report." }; };
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
    await type(input(), "First task");
    await enter();
    await settle(10);
    expect(c.state.conv).toBeUndefined();
    // A follow-up with a chip, sent while the first run is going and its chat is not saved yet; the skill is slow.
    c.set({ attachments: [{ kind: "terminal", label: "Terminal: npm test", text: "Error" } as never] });
    await type(input(), "/report Q3 numbers");
    await enter();
    // Sent while the first run is going, the Agent asks steer or queue (flow AGT-04, its default): queue it.
    const queue = [...root.querySelectorAll<HTMLButtonElement>(".ag-steer-ask-pick")].find((b) => b.textContent === "Queue for next");
    expect(queue).toBeDefined();
    await act(async () => { queue?.click(); });
    // The chat is created while the skill is still being read: the new chat becomes that chat.
    await act(async () => { releaseSave(); });
    await settle(20);
    const started = c.state.conv?.id;
    expect(started).toBeTruthy();
    await act(async () => { releaseSkill(); });
    await idle(c);
    expect((c as unknown as { pending: unknown[] }).pending).toEqual([]);
    expect(c.state.conv!.id).toBe(started);
    expect(await c.draftOf(started)).toBe("");
    expect(c.state.attachments).toEqual([]);
    await settle(10);
    expect(input().value).toBe("");
    const texts = ((await c.store.getConversation(started!))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((u) => u.text);
    expect(texts).toEqual(["First task", "/report Q3 numbers"]);
  });

  it("treats a new chat whose first /skill message is still loading as started when New is pressed, and gives its draft back if it never goes", async () => {
    const { c } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    const gates: { ok: () => void; fail: () => void }[] = [];
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = () => new Promise((ok, fail) => {
      gates.push({ ok: () => ok({ name: "report", body: "Write a report." }), fail: () => fail(new Error("gone")) });
    });
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
    const chip = { kind: "terminal", label: "Terminal: npm test", text: "Error" } as never;
    const kept = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    // It goes: the next new chat is empty, and the started chat has neither the sent words nor the sent chip.
    c.set({ attachments: [chip] });
    await type(input(), "/report Q3 numbers");
    await enter();
    await act(async () => { c.newChat(); });
    await settle(10);
    expect(input().value).toBe("");
    expect(c.state.attachments).toEqual([]);
    await act(async () => { gates.shift()!.ok(); });
    await idle(c);
    expect(c.state.conv).toBeUndefined();
    expect(input().value).toBe("");
    const started = c.state.convs[0].id;
    expect(await c.draftOf(started)).toBe("");
    await act(async () => { await c.open(started); });
    expect(c.state.attachments).toEqual([]);
    // It does not go (the skill cannot be read): its words and its unsent chip come back to the new chat.
    await act(async () => { c.newChat(); });
    c.set({ attachments: [chip, kept] });
    await type(input(), "/report Q4 numbers");
    await enter();
    await act(async () => { c.newChat(); });
    await settle(10);
    expect(input().value).toBe("");
    await act(async () => { gates.shift()!.fail(); });
    await settle(10);
    expect(c.state.error).toContain("Could not read the skill");
    expect(await c.draftOf(undefined)).toBe("/report Q4 numbers");
    expect(input().value).toBe("/report Q4 numbers");
    expect(c.state.attachments).toEqual([chip, kept]);
  });

  it("keeps a held draft and its chips together, apart from a newer new chat's draft, when its delayed /skill send fails", async () => {
    const { c } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    const gates: { fail: () => void }[] = [];
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = () => new Promise((_ok, fail) => {
      gates.push({ fail: () => fail(new Error("gone")) });
    });
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
    const secret = { kind: "terminal", label: "Terminal: env", text: "TOKEN=private" } as never;
    const other = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    c.set({ attachments: [secret] });
    await type(input(), "/report Q4 numbers");
    await enter();
    await act(async () => { c.newChat(); });
    // The person starts a different new chat and drafts something else in it, with its own chip.
    c.set({ attachments: [other] });
    await type(input(), "Unrelated draft");
    await act(async () => { gates.shift()!.fail(); });
    await settle(10);
    // The newer draft is untouched and the failed chat's private chip does not leak into it.
    expect(input().value).toBe("Unrelated draft");
    expect(await c.draftOf(undefined)).toBe("Unrelated draft");
    expect(c.state.attachments).toEqual([other]);
    expect(c.state.error).toContain("kept");
    // The failed draft is not lost: once a new chat is empty again, it comes back with its own chip.
    await enter();
    await idle(c);
    await act(async () => { c.newChat(); });
    await settle(10);
    expect(await c.draftOf(undefined)).toBe("/report Q4 numbers");
    expect(input().value).toBe("/report Q4 numbers");
    expect(c.state.attachments).toEqual([secret]);
  });

  it("does not let a draft reset erase what was typed between the controller's check and the composer applying it", async () => {
    const { c } = await setup();
    await seed(c, chat([user("i1", "Hi"), runItem("i2", "run_a")], [{ role: "user", content: [{ type: "text", text: "Hi" }] }, assistant("Hello")]), [run("run_a")]);
    await show(c);
    let releaseSkill!: () => void;
    const skillGate = new Promise<void>((r) => { releaseSkill = r; });
    (c as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => { await skillGate; return { name: "report", body: "Write a report." }; };
    c.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
    await type(input(), "/report Q3 numbers");
    await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const before = c.state.draftReset?.n;
    // One act: renders and effects are held until it ends, so the typing lands after the reset was issued, before it applies.
    await act(async () => {
      releaseSkill();
      for (let i = 0; i < 50 && c.state.draftReset?.n === before; i++) await new Promise((r) => setTimeout(r, 1));
      expect(c.state.draftReset?.n).not.toBe(before);
      input().value = "Newer words";
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle(10);
    expect(input().value).toBe("Newer words");
    expect(await c.draftOf("conv_1")).toBe("Newer words");
  });

  it("does not bind a pending new chat's session to an existing chat's conversation event", async () => {
    const { c } = await setup();
    const existing = chat([user("i1", "Hi"), runItem("i2", "run_a")], [{ role: "user", content: [{ type: "text", text: "Hi" }] }, assistant("Hello")]);
    await seed(c, existing, [run("run_a")]);
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!held && conv.id !== "conv_1") { held = true; await gate; }
      return save.call(this, conv, o);
    });
    await act(async () => { await c.send("Gamma task", { literal: true }); });
    const sess = c.session;
    // Another source (a summary, another pane's run) saves the existing chat while the new chat's own save is pending.
    await act(async () => { (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "conversation", conversation: { ...existing, title: "Notes (summarised)" } }); });
    expect(c.state.conv).toBeUndefined();
    expect((c as unknown as { sessionMap: Map<string, unknown> }).sessionMap.get("conv_1")).not.toBe(sess);
    await act(async () => { release(); });
    await idle(c);
    expect(c.state.conv?.id).not.toBe("conv_1");
    expect((c.state.conv!.items[0] as { text: string }).text).toBe("Gamma task");
    expect((c as unknown as { sessionMap: Map<string, unknown> }).sessionMap.get(c.state.conv!.id)).toBe(sess);
    const users = ((await c.store.getConversation("conv_1"))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((u) => u.text);
    expect(users).toEqual(["Hi"]);
  });
});

describe("unsent messages of new chats that never became chats are kept, durably, and stay with what they belong to", () => {
  const RECOVERED = "ui:recoveredDrafts";
  type Rec = { id: string; text: string; attachments: unknown[]; owner?: string; leaseUntil?: number; convId?: string };
  const stored = (data: Map<string, unknown>) => (data.get(RECOVERED) ?? []) as Rec[];
  const me = (c: Controller) => (c as unknown as { unsent: { me: string } }).unsent.me;
  const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
  const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
  const usersOf = async (c: Controller, id: string) => ((await c.store.getConversation(id))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((u) => u.text);
  /** The first chat save fails (after `gate`, if given): the run ends before its session ever reports a chat. */
  const failFirstSave = (gate?: Promise<void>) => {
    const save = AgentStore.prototype.saveConversation;
    let failed = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!failed) { failed = true; await gate; throw new Error("disk full"); }
      return save.call(this, conv, o);
    });
  };

  it("puts a new chat's failed first message back in its composer with its chip, and the next send starts a fresh session", async () => {
    const { c, data } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    failFirstSave();
    const chip = { kind: "terminal", label: "Terminal: npm test", text: "Error" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Plan the launch");
    await enter();
    await idle(c);
    await settle(10);
    expect(c.state.conv).toBeUndefined();
    expect(c.state.error).toContain("disk full");
    expect(c.state.error).toContain("back in the composer");
    expect(input().value).toBe("Plan the launch");
    expect(c.state.attachments).toEqual([chip]);
    expect(c.state.recovered).toEqual([]);
    // Back in the composer, its saved copy is the new chat's own, held by this view (offered to no other).
    expect(stored(data).map((r) => [r.text, r.attachments, r.owner === me(c)])).toEqual([["Plan the launch", [chip], true]]);
    expect((c as unknown as { pending: unknown[] }).pending).toEqual([]);
    // The failed session is let go: sending again is not stuck behind its failure.
    await enter();
    await idle(c);
    await settle(10);
    expect(c.state.conv).toBeTruthy();
    expect(await usersOf(c, c.state.conv!.id)).toEqual(["Plan the launch"]);
    // Sent: nothing of it is kept any more.
    await settle(10);
    expect(stored(data)).toEqual([]);
  });

  it("keeps a held draft and a failed first message, each with its own chips, in storage across a reload, to restore or discard", async () => {
    const s = await setup();
    const { c, data } = s;
    await act(async () => { c.newChat(); });
    await show(c);
    let release!: () => void;
    failFirstSave(new Promise<void>((r) => { release = r; }));
    const sent = { kind: "terminal", label: "Terminal: env", text: "TOKEN=private" } as never;
    const held = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    const other = { kind: "terminal", label: "Terminal: pwd", text: "/tmp" } as never;
    c.set({ attachments: [sent] });
    await type(input(), "First ask");
    await enter();
    // Unsent words and a chip in that new chat, then New before its chat exists: they are held for it, and saved.
    c.set({ attachments: [held] });
    await type(input(), "Follow-up draft");
    await act(async () => { byLabel<HTMLButtonElement>("New chat")!.click(); });
    await settle(10);
    expect(input().value).toBe("");
    expect(c.state.recovered).toEqual([]);
    // The message on its way is saved too, held by this view, until its chat holds it (here: its run fails first).
    expect(stored(data).map((r) => [r.text, r.owner === me(c)]).sort()).toEqual([["First ask", true], ["Follow-up draft", true]]);
    expect((stored(data).find((r) => r.text === "First ask") as { kind?: string }).kind).toBe("sending");
    // The newer new chat has words and a chip of its own, so nothing is merged into it when the first run fails.
    c.set({ attachments: [other] });
    await type(input(), "Unrelated");
    await act(async () => { release(); });
    await idle(c);
    await settle(10);
    expect(input().value).toBe("Unrelated");
    expect(c.state.attachments).toEqual([other]);
    expect(c.state.error).toContain("Unsent messages");
    expect(c.state.recovered.map((r) => [r.kind, r.text, r.attachments])).toEqual([["draft", "Follow-up draft", [held]], ["failed", "First ask", [sent]]]);
    expect(byLabel("Unsent messages")!.textContent).toContain("Follow-up draft");
    expect(byLabel("Unsent messages")!.textContent).toContain("1 more");
    // Reload: the view and its controller go (letting go of what it held, the open new chat's words too), and a new one
    // reads what was kept.
    await act(() => render(null, root));
    await c.dispose();
    const c2 = new Controller(s.mini as never, init);
    controllers.push(c2);
    await c2.load();
    await show(c2);
    // (The failed message keeps the record it was saved under when it was sent, and so its place, oldest first.)
    expect(c2.state.recovered.map((r) => [r.text, r.attachments])).toEqual([["Follow-up draft", [held]], ["First ask", [sent]], ["Unrelated", [other]]]);
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(input().value).toBe("Follow-up draft");
    expect(c2.state.attachments).toEqual([held]);
    // Restored, it is still in storage (held by this view) until it is sent or discarded.
    expect(stored(data).find((r) => r.text === "Follow-up draft")!.owner).toBe(me(c2));
    expect(byLabel("Unsent messages")!.textContent).toContain("First ask");
    await act(async () => { btn("Delete")!.click(); });
    await settle(10);
    expect(byLabel("Unsent messages")!.textContent).toContain("Unrelated");
    await act(async () => { btn("Delete")!.click(); });
    await settle(10);
    expect(byLabel("Unsent messages")).toBeNull();
    expect(stored(data).map((r) => r.text)).toEqual(["Follow-up draft"]);
    // Restoring needs an empty new chat: it never merges into words already there.
    expect(c2.state.attachments).toEqual([held]);
  });

  it("keeps a held draft and its chip, and the first message on its way, when the view is closed before its new chat is saved", async () => {
    const s = await setup();
    const { c } = s;
    await act(async () => { c.newChat(); });
    await show(c);
    // The first save never finishes in this view: it is closed (a reload) with the chat still unsaved.
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(() => new Promise(() => {}));
    await type(input(), "Long task");
    await enter();
    const chip = { kind: "terminal", label: "Terminal: git status", text: "clean" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Then tidy up");
    await act(async () => { c.newChat(); });
    await settle(10);
    await act(() => render(null, root));
    await c.dispose();
    const c2 = new Controller(s.mini as never, init);
    controllers.push(c2);
    await c2.load();
    await show(c2);
    // The first message left its composer and its turn is still going in the closed view (its chat save never
    // returns): that view keeps holding it, so it is not offered as if no run had it.
    expect(c2.state.recovered.map((r) => [r.kind, r.text, r.attachments])).toEqual([["draft", "Then tidy up", [chip]]]);
    const long = stored(s.data).find((r) => r.text === "Long task")!;
    expect(long.owner).toBeTruthy();
    // Once that hold lapses (the page and its run are gone), it is kept too, said as such.
    s.data.set(RECOVERED, stored(s.data).map((r) => (r.id === long.id ? { ...r, leaseUntil: Date.now() - 1 } : r)));
    await act(async () => { await c2.refreshUnsent(); });
    await settle(10);
    expect(c2.state.recovered.map((r) => [r.kind, r.text, r.attachments])).toEqual([["sending", "Long task", []], ["draft", "Then tidy up", [chip]]]);
    expect(byLabel("Unsent messages")!.textContent).toContain("This may already have been sent: check your chats first.");
    const tidy = c2.state.recovered[1].id;
    await act(async () => { await c2.restoreRecovered(tidy); });
    await settle(10);
    expect(input().value).toBe("Then tidy up");
    expect(c2.state.attachments).toEqual([chip]);
    expect(c2.state.recovered.map((r) => r.text)).toEqual(["Long task"]);
    // A reload right now still has it: restoring did not take the only saved copy out of storage.
    await act(() => render(null, root));
    await c2.dispose();
    const c3 = new Controller(s.mini as never, init);
    controllers.push(c3);
    await c3.load();
    expect(c3.state.recovered.map((r) => [r.text, r.attachments])).toEqual([["Long task", []], ["Then tidy up", [chip]]]);
  });

  it("sends and keeps edits made while a listed new chat is still being read to be shown in that chat, not in an empty new-chat slot", async () => {
    const { c } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let created: string | undefined;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      // The chat is already in the list (another view refreshed it) when its first save is announced.
      const out = await save.call(this, conv, o);
      if (!created) { created = conv.id; c.set({ convs: [convSummary(conv), ...c.state.convs.filter((x) => x.id !== conv.id)] }); }
      return out;
    });
    const get = c.store.getConversation.bind(c.store);
    let releaseGet!: () => void;
    const getGate = new Promise<void>((r) => { releaseGet = r; });
    vi.spyOn(c.store, "getConversation").mockImplementation(async (id: string) => { if (id === created) await getGate; return get(id); });
    const made = vi.spyOn(c as unknown as { makeSession(id?: string): unknown }, "makeSession");
    await type(input(), "Start the report");
    await enter();
    await settle(20);
    // Its session has its chat, which is still being read: the new chat's composer is still the one on screen.
    expect(created).toBeTruthy();
    expect(c.state.conv).toBeUndefined();
    await type(input(), "Also this");
    await enter();
    await settle(10);
    expect(input().value).toBe("");
    const chip = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Next: add charts");
    expect(await c.draftOf(undefined)).toBe("Next: add charts");
    await act(async () => { releaseGet(); });
    await idle(c);
    await settle(10);
    expect(c.state.conv!.id).toBe(created);
    expect(input().value).toBe("Next: add charts");
    expect(await c.draftOf(created)).toBe("Next: add charts");
    expect(c.state.attachments).toEqual([chip]);
    expect(await usersOf(c, created!)).toEqual(["Start the report", "Also this"]);
    // One session ran both: none was made for the chat, nor a second one for the new chat.
    expect(made.mock.calls.map(([id]) => id)).toEqual([undefined]);
    // The new-chat slot did not get the bound chat's words or chip.
    await act(async () => { c.newChat(); });
    await settle(10);
    expect(input().value).toBe("");
    expect(c.state.attachments).toEqual([]);
    expect(await c.draftOf(undefined)).toBe("");
  });

  it("takes the bound chat's edits and chips with it when the person leaves before it is shown", async () => {
    const { c } = await setup();
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let created: string | undefined;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      const out = await save.call(this, conv, o);
      if (!created) { created = conv.id; c.set({ convs: [convSummary(conv), ...c.state.convs.filter((x) => x.id !== conv.id)] }); }
      return out;
    });
    const get = c.store.getConversation.bind(c.store);
    let releaseGet!: () => void;
    const getGate = new Promise<void>((r) => { releaseGet = r; });
    let gated = true;
    vi.spyOn(c.store, "getConversation").mockImplementation(async (id: string) => { if (id === created && gated) await getGate; return get(id); });
    await type(input(), "Start the report");
    await enter();
    await settle(20);
    expect(c.state.conv).toBeUndefined();
    const chip = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Draft for the report");
    await act(async () => { c.newChat(); });
    await settle(10);
    expect(input().value).toBe("");
    expect(c.state.attachments).toEqual([]);
    await act(async () => { releaseGet(); });
    await idle(c);
    // Its late read does not pull the person back into it.
    expect(c.state.conv).toBeUndefined();
    gated = false;
    await act(async () => { await c.open(created!); });
    await settle(10);
    expect(input().value).toBe("Draft for the report");
    expect(c.state.attachments).toEqual([chip]);
  });
});

describe("unsent messages: one durable owner at a time, across reloads, competing views and storage failures", () => {
  const RECOVERED = "ui:recoveredDrafts";
  type Rec = { id: string; text: string; attachments: unknown[]; owner?: string; leaseUntil?: number; convId?: string };
  const stored = (data: Map<string, unknown>) => (data.get(RECOVERED) ?? []) as Rec[];
  const me = (c: Controller) => (c as unknown as { unsent: { me: string } }).unsent.me;
  const flush = async (c: Controller) => { await act(async () => { await (c as unknown as { unsent: { flush(): Promise<void> } }).unsent.flush(); }); };
  const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input")!;
  const enter = async () => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
  const usersOf = async (c: Controller, id: string) => ((await c.store.getConversation(id))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((u) => u.text);
  const view = async (s: ReturnType<typeof stub>) => {
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    return c;
  };
  /** The compare-and-swap of the unsent list behaves as `how` says; every other key is untouched. */
  const casOfUnsent = (s: ReturnType<typeof stub>, how: () => "ok" | "throw" | "unsupported") => {
    const cap = s.mini.cap;
    s.mini.cap = (async (c: string, op: string, arg: any) => {
      if (c === "storage.kv" && op === "compareExchange" && arg.key === RECOVERED) {
        const h = how();
        if (h === "throw") throw new Error("storage offline");
        if (h === "unsupported") return {};
      }
      return cap(c, op, arg);
    }) as typeof cap;
  };
  /** The stored records other than a first message on its way (`kind: "sending"`, held until its chat is saved). */
  const drafts = (data: Map<string, unknown>) => stored(data).filter((r) => (r as { kind?: string }).kind !== "sending");
  /** The stored record `id` stops being renewed (its view stopped): its lease lapses; every other record is left alone. */
  const lapse = (s: ReturnType<typeof stub>, id: string) => s.data.set(RECOVERED, stored(s.data).map((r) => (r.id === id ? { ...r, leaseUntil: Date.now() - 1 } : r)));
  /** A new chat whose first message never saves its chat, then New with an unsent draft and chip: held for it. */
  const holdDraft = async (c: Controller, chip: unknown) => {
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(() => new Promise(() => {}));
    await act(async () => { c.newChat(); });
    c.saveDraft(undefined, "Long task");
    await act(async () => { await c.send("Long task", { fromDraft: true }); });
    c.set({ attachments: [chip as never] });
    c.saveDraft(undefined, "Then tidy up");
    await act(async () => { c.newChat(); });
    await flush(c);
  };

  it("a restored message stays saved, held by its view, until it is sent; a reload before that still has it", async () => {
    const s = stub();
    const chip = { kind: "terminal", label: "Terminal: ls", text: "a b" };
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "Pick this up", attachments: [chip], at: 1 }]);
    const c = await view(s);
    await show(c);
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(input().value).toBe("Pick this up");
    expect(c.state.attachments).toEqual([chip]);
    expect(stored(s.data).map((r) => [r.id, r.owner])).toEqual([["kept_1", me(c)]]);
    // Edited and a chip removed: the saved copy follows the composer.
    await type(input(), "Pick this up, then ship");
    c.set({ attachments: [] });
    await settle(450);
    await flush(c);
    expect(stored(s.data).map((r) => [r.text, r.attachments])).toEqual([["Pick this up, then ship", []]]);
    // Sent: gone from storage.
    await enter();
    await idle(c);
    await settle(10);
    await flush(c);
    expect(stored(s.data)).toEqual([]);
  });

  it("a bound chat's chips stay saved after its new chat's record moves to it, and come back with the chat after a reload", async () => {
    const s = stub();
    const c = await view(s);
    await act(async () => { c.newChat(); });
    await show(c);
    const chip = { kind: "terminal", label: "Terminal: git log", text: "abc" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Kick off");
    await flush(c);
    const recId = stored(s.data)[0].id;
    // A starter goes out without the composer's chip or words: they stay in the new chat, and move with it to its chat.
    await act(async () => { await c.send("Summarize the repo", { attachments: [] }); });
    await idle(c);
    await settle(10);
    await flush(c);
    const id = c.state.conv!.id;
    expect(input().value).toBe("Kick off");
    expect(c.state.attachments).toEqual([chip]);
    // The same record now belongs to the chat (never removed and written again): its chip is still saved.
    expect(stored(s.data).map((r) => [r.id, r.convId, r.attachments])).toEqual([[recId, id, [chip]]]);
    await act(() => render(null, root));
    await c.dispose();
    const c2 = await view(s);
    await act(async () => { await c2.open(id); });
    await show(c2);
    await settle(10);
    expect(c2.state.attachments).toEqual([chip]);
    expect(input().value).toBe("Kick off");
    expect(c2.state.recovered).toEqual([]);
    expect(stored(s.data).map((r) => r.owner)).toEqual([me(c2)]);
    // Deleting the chat takes its kept chips with it.
    await act(async () => { await c2.remove(id); });
    await flush(c2);
    // Nothing kept for the deleted chat: only its fence (a digest, never its id) is left in the shared list.
    expect(stored(s.data).filter((r) => !(r as { tomb?: string }).tomb)).toEqual([]);
    expect(JSON.stringify(stored(s.data))).not.toContain(id);
  });

  it("a held draft is neither offered to nor restorable by a second view while the first lives; once its lease lapses it is", async () => {
    const s = stub();
    const a = await view(s);
    const chip = { kind: "terminal", label: "Terminal: git status", text: "clean" };
    await holdDraft(a, chip);
    const [rec] = drafts(s.data);
    expect(rec).toMatchObject({ text: "Then tidy up", attachments: [chip], owner: me(a) });
    const b = await view(s);
    await show(b);
    expect(b.state.recovered).toEqual([]);
    expect(byLabel("Unsent messages")).toBeNull();
    await act(async () => { await b.discardRecovered(rec.id); });
    expect(b.state.error).toContain("not discarded");
    expect(drafts(s.data)).toEqual([rec]);

    // B briefly sees the expired draft. A wakes and renews before B's still-visible Restore reaches storage.
    lapse(s, rec.id);
    await act(async () => { await b.refreshUnsent(); });
    expect(byLabel("Unsent messages")?.textContent).toContain("Then tidy up");
    const restore = need(btn("Put it back"), "expired draft's Restore button");
    const restoreRecovered = vi.spyOn(b, "restoreRecovered");
    let renewed: Rec | undefined;
    await act(async () => {
      await a.flushDrafts();
      [renewed] = drafts(s.data);
      expect(renewed).toMatchObject({ id: rec.id, owner: me(a), text: "Then tidy up", attachments: [chip] });
      expect(renewed?.leaseUntil).toBeGreaterThan(Date.now());
      expect(restore.isConnected).toBe(true);
      restore.click();
      expect(restoreRecovered).toHaveBeenCalledExactlyOnceWith(rec.id);
      await restoreRecovered.mock.results[0].value;
    });
    expect(b.state.error).toBe("That message is open in another view.");
    expect(byLabel("Unsent messages")).toBeNull();
    expect(input().value).toBe("");
    expect(b.state.attachments).toEqual([]);
    expect(drafts(s.data)).toEqual([renewed]);

    // A stops renewing again: after its lease, B's next new chat takes the text and attachment over together.
    lapse(s, rec.id);
    await act(async () => { b.newChat(); });
    await vi.waitFor(() => { expect(input().value).toBe("Then tidy up"); }, { timeout: 1000 });
    expect(await b.draftOf(undefined)).toBe("Then tidy up");
    expect(b.state.attachments).toEqual([chip]);
    expect(drafts(s.data).map((r) => r.owner)).toEqual([me(b)]);
    // The first view comes back: fenced off by the newer generation, it neither writes over the record nor keeps a
    // second copy of a message that is the other view's now.
    await flush(a);
    expect(a.state.error).toContain("removed here");
    expect(drafts(s.data).map((r) => [r.text, r.owner])).toEqual([["Then tidy up", me(b)]]);
  });

  /** `a` holds a draft whose lease then lapses (it stopped renewing), and `b` takes it over in its next new chat. */
  const takeOver = async (s: ReturnType<typeof stub>) => {
    const a = await view(s);
    await holdDraft(a, { kind: "terminal", label: "Terminal: git status", text: "clean" });
    const b = await view(s);
    const [rec] = drafts(s.data);
    lapse(s, rec.id);
    await act(async () => { b.newChat(); });
    await settle(10);
    expect(await b.draftOf(undefined)).toBe("Then tidy up");
    return { a, b, id: rec.id };
  };

  it("a stale owner whose message was taken over and sent elsewhere never brings it back", async () => {
    const s = stub();
    const { a, b } = await takeOver(s);
    // (Chats save again: the held chat of the first view never started, and this send makes a chat of its own.)
    vi.mocked(AgentStore.prototype.saveConversation).mockRestore();
    await show(b);
    await enter();
    await idle(b);
    await settle(10);
    await flush(b);
    expect(drafts(s.data)).toEqual([]);
    // The first view wakes up and renews: the record it held is gone (sent), so nothing is written again.
    await flush(a);
    expect(drafts(s.data)).toEqual([]);
    expect(a.state.error).toContain("removed here");
    // Its own renewals stay quiet afterwards: it holds nothing of that message any more.
    await flush(a);
    expect(drafts(s.data)).toEqual([]);
  });

  it("a stale owner never writes over a newer draft the new owner made of its message", async () => {
    const s = stub();
    const { a, b } = await takeOver(s);
    b.saveDraft(undefined, "Then tidy up, and ship it");
    await flush(b);
    await flush(a);
    expect(drafts(s.data).map((r) => [r.text, r.owner])).toEqual([["Then tidy up, and ship it", me(b)]]);
  });

  it("a stale owner never brings back a message another view discarded once its lease lapsed", async () => {
    const s = stub();
    const a = await view(s);
    await holdDraft(a, { kind: "terminal", label: "Terminal: ls", text: "x" });
    const [rec] = drafts(s.data);
    lapse(s, rec.id);
    const b = await view(s);
    expect(b.state.recovered.map((r) => r.id)).toEqual([rec.id]);
    await act(async () => { await b.discardRecovered(rec.id); });
    expect(drafts(s.data)).toEqual([]);
    await flush(a);
    expect(drafts(s.data)).toEqual([]);
    // Closing the stale view does not let it go "back" into storage either (only its message on its way is let go).
    await a.dispose();
    expect(drafts(s.data)).toEqual([]);
  });

  it("edits a stale owner made after it last saved are kept as a copy of their own, beside the new owner's", async () => {
    const s = stub();
    const a = await view(s);
    await act(async () => { a.newChat(); });
    a.saveDraft(undefined, "Draft in view A");
    await flush(a);
    const [rec] = stored(s.data);
    s.data.set(RECOVERED, [{ ...rec, leaseUntil: Date.now() - 1 }]);
    const b = await view(s);
    await act(async () => { await b.restoreRecovered(rec.id); });
    expect(await b.draftOf(undefined)).toBe("Draft in view A");
    // A keeps typing (it never saw the take-over), then saves: B's record is untouched, A's newer words get their own.
    a.saveDraft(undefined, "Draft in view A, edited later");
    await flush(a);
    await flush(a);
    expect(a.state.error).toContain("kept as a separate copy");
    expect(stored(s.data).map((r) => [r.text, r.owner === me(a) ? "a" : r.owner === me(b) ? "b" : "?"]).sort((x, y) => x[1].localeCompare(y[1]))).toEqual([["Draft in view A, edited later", "a"], ["Draft in view A", "b"]]);
    expect(stored(s.data).find((r) => r.owner === me(a))!.id).not.toBe(rec.id);
  });

  it("a claimed or discarded message leaves every other view's Unsent messages at once, and a crashed view's lease is noticed when it lapses", async () => {
    const s = stub();
    s.data.set(RECOVERED, [
      { id: "kept_1", kind: "draft", text: "Private plan", attachments: [], at: 1 },
      { id: "kept_2", kind: "draft", text: "Other note", attachments: [], at: 2 },
    ]);
    const a = await view(s);
    const b = await view(s);
    expect(b.state.recovered.map((r) => r.id)).toEqual(["kept_1", "kept_2"]);
    await act(async () => { await a.restoreRecovered("kept_1"); });
    await settle(30);
    expect(b.state.recovered.map((r) => r.id)).toEqual(["kept_2"]);
    await act(async () => { await a.discardRecovered("kept_2"); });
    await settle(30);
    expect(b.state.recovered).toEqual([]);
    // A view that crashed holding a message: the others offer it as soon as its lease lapses, with nothing else happening.
    s.data.set(RECOVERED, [{ id: "kept_3", kind: "draft", text: "Crashed view's", attachments: [], at: 3, owner: "view_gone", leaseUntil: Date.now() + 150 }]);
    const c = await view(s);
    expect(c.state.recovered).toEqual([]);
    await settle(500);
    expect(c.state.recovered.map((r) => r.id)).toEqual(["kept_3"]);
  });

  it("a stale owner never sends a message another view took over while the send was being prepared: it is fenced at send time", async () => {
    const s = stub();
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "/report Q3 numbers", attachments: [], at: 1 }]);
    const a = await view(s);
    await act(async () => { await a.restoreRecovered("kept_1"); });
    expect(await a.draftOf(undefined)).toBe("/report Q3 numbers");
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    (a as unknown as { platform: { readSkill(id: string): Promise<unknown> } }).platform.readSkill = async () => { await gate; return { name: "report", body: "Write a report." }; };
    a.set({ skills: [{ id: "profile:report", name: "report", description: "", source: "profile" }] as never });
    const sending = a.send("/report Q3 numbers", { fromDraft: true });
    // While the skill is read, the first view's lease lapses (it stopped renewing) and a second view takes the message over.
    lapse(s, "kept_1");
    const b = await view(s);
    await act(async () => { await b.restoreRecovered("kept_1"); });
    expect(await b.draftOf(undefined)).toBe("/report Q3 numbers");
    await act(async () => { release(); await sending; });
    await idle(a);
    await settle(10);
    // Not sent from the stale view, and not left there either: it is the second view's message now.
    expect(await a.store.listConversations()).toEqual([]);
    expect(a.state.error).toContain("was not sent");
    expect(await a.draftOf(undefined)).toBe("");
    expect(stored(s.data).map((r) => [r.id, r.owner])).toEqual([["kept_1", me(b)]]);
    // Its owner sends it, once.
    await act(async () => { await b.send("/report Q3 numbers", { fromDraft: true, literal: true }); });
    await idle(b);
    await settle(10);
    await flush(b);
    const convs = await b.store.listConversations();
    expect(convs).toHaveLength(1);
    expect(await usersOf(b, convs[0].id)).toEqual(["/report Q3 numbers"]);
    expect(stored(s.data)).toEqual([]);
  });

  it("a send that cannot confirm its hold (storage unreachable) does not go out, and the draft stays", async () => {
    const s = stub();
    let mode: "ok" | "throw" = "ok";
    casOfUnsent(s, () => mode);
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "Ship it", attachments: [], at: 1 }]);
    const c = await view(s);
    await act(async () => { await c.restoreRecovered("kept_1"); });
    await flush(c);
    // (Later than the claim's write, so the renewal at send time is a write, which storage refuses.)
    await settle(5);
    mode = "throw";
    await act(async () => { await c.send("Ship it", { fromDraft: true }); });
    expect(c.state.error).toContain("could not confirm");
    expect(await c.store.listConversations()).toEqual([]);
    expect(await c.draftOf(undefined)).toBe("Ship it");
    mode = "ok";
    await act(async () => { await c.send("Ship it", { fromDraft: true }); });
    await idle(c);
    expect(await c.store.listConversations()).toHaveLength(1);
  });

  it("a new chat's first message stays saved from the moment it leaves the composer until its chat is saved with it; a crash meanwhile leaves it to restore", async () => {
    const s = stub();
    const a = await view(s);
    await act(async () => { a.newChat(); });
    await show(a);
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      await gate;
      return save.call(this, conv, o);
    });
    const chip = { kind: "terminal", label: "Terminal: git log", text: "abc" } as never;
    a.set({ attachments: [chip] });
    await type(input(), "Draft the launch plan");
    await enter();
    await flush(a);
    // Out of the composer, but no chat holds it yet: its own record (held by this view) does, in the same write.
    expect(input().value).toBe("");
    expect(a.state.attachments).toEqual([]);
    expect(stored(s.data).map((r) => [(r as { kind?: string }).kind, r.text, r.attachments, r.owner === me(a)])).toEqual([["sending", "Draft the launch plan", [chip], true]]);
    // The view crashes right now (it never lets go): the storage it leaves, once its lease lapses, offers the message.
    const after = stub();
    after.data.set(RECOVERED, stored(s.data).map((r) => ({ ...r, leaseUntil: Date.now() - 1 })));
    const next = await view(after);
    expect(next.state.recovered.map((r) => [r.kind, r.text, r.attachments])).toEqual([["sending", "Draft the launch plan", [chip]]]);
    // Without a crash, its chat is saved with it and the record goes: kept exactly once, never twice.
    await act(async () => { release(); });
    await idle(a);
    await settle(10);
    await flush(a);
    expect(stored(s.data)).toEqual([]);
    expect(await usersOf(a, a.state.conv!.id)).toEqual(["Draft the launch plan"]);
  });

  it("a message queued behind a new chat's first one stays saved until its own turn saves it with the chat", async () => {
    const s = stub();
    const c = await view(s);
    await act(async () => { c.newChat(); });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const save = AgentStore.prototype.saveConversation;
    let first = true;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (first) { first = false; await gate; }
      return save.call(this, conv, o);
    });
    await act(async () => { await c.send("First"); });
    await act(async () => { await c.send("Second", { how: "queue" }); });
    await flush(c);
    expect(stored(s.data).map((r) => r.text).sort()).toEqual(["First", "Second"]);
    await act(async () => { release(); });
    await idle(c);
    await settle(10);
    await flush(c);
    expect(stored(s.data)).toEqual([]);
    expect(await usersOf(c, c.state.conv!.id)).toEqual(["First", "Second"]);
  });

  it("a record left with only its notice of images to attach again is kept, across a reload, until the notice is dismissed", async () => {
    const s = stub();
    const stripped = { kind: "image", label: "screenshot.png", text: "", mediaType: "image/png" };
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "", attachments: [stripped], lostImages: 1, at: 1 }]);
    const c = await view(s);
    await show(c);
    expect(byLabel("Unsent messages")!.textContent).toContain("1 image to attach again");
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(input().value).toBe("");
    expect(c.state.attachments).toEqual([]);
    expect(byLabel("Images not kept")).not.toBeNull();
    // No words and no chips left, but the notice is still something to keep: it is not dropped as empty.
    await flush(c);
    expect(stored(s.data).map((r) => [r.id, r.text, r.attachments, (r as { lostImages?: number }).lostImages, r.owner === me(c)])).toEqual([["kept_1", "", [], 1, true]]);
    await act(() => render(null, root));
    await c.dispose();
    expect(stored(s.data).map((r) => [r.id, (r as { lostImages?: number }).lostImages, r.owner])).toEqual([["kept_1", 1, undefined]]);
    const c2 = await view(s);
    await show(c2);
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(byLabel("Images not kept")).not.toBeNull();
    await act(async () => { btn("Dismiss")!.click(); });
    await flush(c2);
    expect(stored(s.data)).toEqual([]);
  });

  it("views in sandboxed frames (no shared BroadcastChannel) still drop a claimed message at once, through the host's app event", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const s = stub();
    const posted: unknown[] = [];
    // The host: `POST /api/v1/app-events` comes back to every view of the app as `app.event` on its event socket.
    (s.mini as Record<string, unknown>).request = async (method: string, path: string, body: { name: string }) => {
      if (method === "POST" && path === "/api/v1/app-events") { posted.push(body); s.emit("app.event", { type: "app.event", at: Date.now(), name: body.name }); }
      return { sent: true };
    };
    s.data.set(RECOVERED, [
      { id: "kept_1", kind: "draft", text: "Private plan", attachments: [], at: 1 },
      { id: "kept_2", kind: "draft", text: "Other note", attachments: [], at: 2 },
    ]);
    const a = await view(s);
    const b = await view(s);
    await act(async () => { await a.restoreRecovered("kept_1"); });
    await settle(30);
    expect(posted).toContainEqual({ name: UNSENT_EVENT });
    expect(b.state.recovered.map((r) => r.id)).toEqual(["kept_2"]);
    // Without the host's event (and no channel), nothing else tells the other view within that time: the host carried it.
    (s.mini as Record<string, unknown>).request = async () => ({ sent: true });
    await act(async () => { await a.discardRecovered("kept_2"); });
    await settle(30);
    expect(b.state.recovered.map((r) => r.id)).toEqual(["kept_2"]);
  });

  it("restores a draft without the image chips storage could not keep, and says so until dismissed, across a reload", async () => {
    const s = stub();
    const text = { kind: "terminal", label: "Terminal: ls", text: "a b" };
    const stripped = { kind: "image", label: "screenshot.png", text: "", mediaType: "image/png" };
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "See the screenshot", attachments: [text, stripped], lostImages: 1, at: 1 }]);
    const c = await view(s);
    await show(c);
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(input().value).toBe("See the screenshot");
    // The image chip without its data is not put back as if it were attached.
    expect(c.state.attachments).toEqual([text]);
    expect(byLabel("Images not kept")!.textContent).toContain("Attach it again");
    // Other messages and errors do not hide it: it stays until the person dismisses it.
    c.set({ error: undefined, info: "Something else" });
    expect(byLabel("Images not kept")).not.toBeNull();
    await flush(c);
    expect(stored(s.data).map((r) => [r.attachments, (r as { lostImages?: number }).lostImages])).toEqual([[[text], 1]]);
    // A reload keeps the notice with the draft.
    await act(() => render(null, root));
    await c.dispose();
    const c2 = await view(s);
    await show(c2);
    await act(async () => { btn("Put it back")!.click(); });
    await settle(10);
    expect(c2.state.attachments).toEqual([text]);
    expect(byLabel("Images not kept")).not.toBeNull();
    await act(async () => { btn("Dismiss")!.click(); });
    expect(byLabel("Images not kept")).toBeNull();
    await flush(c2);
    expect((stored(s.data)[0] as { lostImages?: number }).lostImages).toBeUndefined();
  });

  it("stores a bound chat's words and the edits after them in order, even when the first write is slow", async () => {
    const s = stub();
    const c = await view(s);
    await act(async () => { c.newChat(); });
    await show(c);
    const setDraft = c.store.setDraft.bind(c.store);
    let open = 0;
    let most = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const order: string[] = [];
    vi.spyOn(c.store, "setDraft").mockImplementation(async (id: string, text: string) => {
      most = Math.max(most, ++open);
      if (text === "Kick off") await gate;
      await setDraft(id, text);
      order.push(text);
      open--;
    });
    await type(input(), "Kick off");
    // A starter goes out: the new chat becomes a chat, and its unsent words are stored as that chat's draft (slowly).
    await act(async () => { await c.send("Summarize the repo", { attachments: [] }); });
    await idle(c);
    await settle(10);
    const id = c.state.conv!.id;
    // Edited meanwhile, and the debounce passes while the slow write is still going.
    await type(input(), "Kick off, then deploy");
    await settle(700);
    release();
    await settle(20);
    await act(async () => { await c.flushDrafts(); });
    expect(most).toBe(1);
    expect(order.at(-1)).toBe("Kick off, then deploy");
    expect(await c.store.getDraft(id)).toBe("Kick off, then deploy");
    // The chat's record no longer carries the older words.
    expect(stored(s.data).filter((r) => r.text === "Kick off")).toEqual([]);
  });

  it("two views restoring the same kept message at once: exactly one gets it", async () => {
    const s = stub();
    s.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "Only once", attachments: [], at: 1 }]);
    const a = await view(s);
    const b = await view(s);
    await act(async () => { await Promise.all([a.restoreRecovered("kept_1"), b.restoreRecovered("kept_1")]); });
    const drafts = [await a.draftOf(undefined), await b.draftOf(undefined)];
    expect(drafts.filter((d) => d === "Only once")).toHaveLength(1);
    expect(stored(s.data)).toHaveLength(1);
    expect([me(a), me(b)]).toContain(stored(s.data)[0].owner);
  });

  it("discarding a message whose newer copy only this view has also removes the older saved copy, and it never comes back", async () => {
    const s = stub();
    let mode: "ok" | "throw" = "ok";
    casOfUnsent(s, () => mode);
    const c = await view(s);
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let failed = false;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      if (!failed) { failed = true; await gate; throw new Error("disk full"); }
      return save.call(this, conv, o);
    });
    const held = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    await type(input(), "First ask");
    await enter();
    // Held for that new chat and saved (the older copy), then a newer new chat with words of its own.
    c.set({ attachments: [held] });
    await type(input(), "Follow-up draft");
    await act(async () => { byLabel<HTMLButtonElement>("New chat")!.click(); });
    await type(input(), "Unrelated");
    await flush(c);
    expect(stored(s.data).find((r) => r.text === "Follow-up draft")?.owner).toBe(me(c));
    // Storage goes away just as the first run fails: what is let go is only in this view now, and the person is told.
    mode = "throw";
    await act(async () => { release(); });
    await idle(c);
    await settle(10);
    await flush(c);
    expect(c.state.error).toContain("kept only while this view is open");
    expect(c.state.recovered.map((r) => r.text).sort()).toEqual(["First ask", "Follow-up draft"]);
    // Discard while storage is still down: refused, and still offered (nothing pretends it is gone).
    const id = c.state.recovered.find((r) => r.text === "Follow-up draft")!.id;
    await act(async () => { await c.discardRecovered(id); });
    expect(c.state.error).toContain("Could not discard");
    expect(c.state.recovered.map((r) => r.text).sort()).toEqual(["First ask", "Follow-up draft"]);
    mode = "ok";
    await act(async () => { await c.discardRecovered(id); });
    await flush(c);
    expect(c.state.recovered.map((r) => r.text)).toEqual(["First ask"]);
    expect(stored(s.data).map((r) => r.text)).not.toContain("Follow-up draft");
    // After a reload it stays gone; what was only in memory reached storage once it could.
    await act(() => render(null, root));
    await c.dispose();
    const c2 = await view(s);
    expect(c2.state.recovered.map((r) => r.text).sort()).toEqual(["First ask", "Unrelated"]);
  });

  it("without atomic storage nothing is written to the shared list, the person is told, and kept messages are not handed over", async () => {
    const s = stub();
    casOfUnsent(s, () => "unsupported");
    const set = vi.spyOn(s.mini.kv, "set");
    s.data.set(RECOVERED, [{ id: "kept_other", kind: "draft", text: "From before", attachments: [], at: 1 }]);
    const c = await view(s);
    await holdDraft(c, { kind: "terminal", label: "Terminal: ls", text: "x" });
    expect(c.state.error).toContain("no atomic writes");
    expect(set.mock.calls.filter(([k]) => k === RECOVERED)).toEqual([]);
    expect(stored(s.data).map((r) => r.id)).toEqual(["kept_other"]);
    await act(async () => { await c.restoreRecovered("kept_other"); });
    expect(c.state.error).toContain("cannot hand kept messages between views safely");
    expect(stored(s.data).map((r) => r.id)).toEqual(["kept_other"]);
    expect(await c.draftOf(undefined)).toBe("");
  });

  it("a failed read of the chat its new chat became keeps the composer on that chat: edits and sends go to it, then it shows", async () => {
    const s = stub();
    const c = await view(s);
    await act(async () => { c.newChat(); });
    await show(c);
    const save = AgentStore.prototype.saveConversation;
    let created: string | undefined;
    vi.spyOn(AgentStore.prototype, "saveConversation").mockImplementation(async function (this: AgentStore, conv: Conversation, o?: { raw?: boolean }) {
      const out = await save.call(this, conv, o);
      if (!created) { created = conv.id; c.set({ convs: [convSummary(conv), ...c.state.convs.filter((x) => x.id !== conv.id)] }); }
      return out;
    });
    const get = c.store.getConversation.bind(c.store);
    let failing = true;
    vi.spyOn(c.store, "getConversation").mockImplementation(async (id: string) => { if (id === created && failing) throw new Error("read failed"); return get(id); });
    const made = vi.spyOn(c as unknown as { makeSession(id?: string): unknown }, "makeSession");
    await type(input(), "Start the report");
    await enter();
    await settle(20);
    expect(created).toBeTruthy();
    expect(c.state.conv).toBeUndefined();
    // Still that chat's composer: a new edit is its draft, and a send runs in its session.
    await type(input(), "Also this");
    expect(await c.draftOf(created)).toBe("Also this");
    await enter();
    await idle(c);
    await settle(10);
    expect(((await get(created!))!.items.filter((i) => i.kind === "user") as { text: string }[]).map((u) => u.text)).toEqual(["Start the report", "Also this"]);
    expect(made.mock.calls.map(([id]) => id)).toEqual([undefined]);
    const chip = { kind: "terminal", label: "Terminal: ls", text: "a b" } as never;
    c.set({ attachments: [chip] });
    await type(input(), "Next: charts");
    expect(await c.draftOf(undefined)).toBe("Next: charts");
    await flush(c);
    expect(stored(s.data).map((r) => [r.convId, r.attachments])).toEqual([[created, [chip]]]);
    // The read works again: the chat shows, with what was typed and attached meanwhile.
    failing = false;
    // (Retried on a backoff: shown by the next attempt.)
    for (let waited = 0; c.state.conv?.id !== created && waited < 5_000; waited += 50) await settle(50);
    await settle(10);
    expect(c.state.conv?.id).toBe(created);
    expect(input().value).toBe("Next: charts");
    expect(c.state.attachments).toEqual([chip]);
    expect(await c.draftOf(created)).toBe("Next: charts");
  });
});

describe("the production view's lifecycle: unsent work is written when hidden, let go of when the page goes, and read again when it is back", () => {
  const RECOVERED = "ui:recoveredDrafts";
  type Rec = { id: string; text: string; owner?: string };
  const stored = (data: Map<string, unknown>) => (data.get(RECOVERED) ?? []) as Rec[];
  const pageEvent = (type: string, persisted: boolean) => Object.assign(new Event(type), { persisted });
  const visibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  afterEach(() => { delete (document as { visibilityState?: unknown }).visibilityState; });

  it("a page going away disposes the controller: pending drafts are stored and its unsent records let go of at once", async () => {
    const { c, data, mini } = await setup();
    await seed(c, chat([], []));
    const off = bindViewLifecycle(c);
    c.saveDraft("conv_1", "Half a thought");
    await act(async () => { c.newChat(); });
    c.saveDraft(undefined, "New chat words");
    // Gone before either debounce ran (a reload or a closed pane).
    await act(async () => { window.dispatchEvent(pageEvent("pagehide", false)); });
    await settle(20);
    expect((c as unknown as { disposed: boolean }).disposed).toBe(true);
    expect(await c.store.getDraft("conv_1")).toBe("Half a thought");
    expect(stored(data).map((r) => [r.text, r.owner])).toEqual([["New chat words", undefined]]);
    // The next view offers it right away (no lease to wait out).
    const next = new Controller(mini as never, init);
    controllers.push(next);
    await next.load();
    expect(next.state.recovered.map((r) => r.text)).toEqual(["New chat words"]);
    off();
  });

  it("a page kept for back/forward is only flushed, and is read again when it comes back", async () => {
    const { c, data } = await setup();
    const off = bindViewLifecycle(c);
    await act(async () => { c.newChat(); });
    c.saveDraft(undefined, "Still mine");
    await act(async () => { window.dispatchEvent(pageEvent("pagehide", true)); });
    await settle(20);
    expect((c as unknown as { disposed: boolean }).disposed).toBe(false);
    expect(stored(data)[0].owner).toBe((c as unknown as { unsent: { me: string } }).unsent.me);
    data.set(RECOVERED, [...stored(data), { id: "kept_other", kind: "draft", text: "Elsewhere", attachments: [], at: 9 }]);
    await act(async () => { window.dispatchEvent(pageEvent("pageshow", true)); });
    await settle(20);
    expect(c.state.recovered.map((r) => r.text)).toEqual(["Elsewhere"]);
    off();
  });

  it("hidden, the new chat's words are saved without waiting for the debounce; shown or focused, the shared list is read again", async () => {
    const { c, data } = await setup();
    const off = bindViewLifecycle(c);
    await act(async () => { c.newChat(); });
    c.saveDraft(undefined, "Typed just now");
    await act(async () => { visibility("hidden"); });
    await settle(5);
    expect(stored(data).map((r) => r.text)).toEqual(["Typed just now"]);
    // Another browser (no BroadcastChannel reaches it) kept a message meanwhile: seen when this view is back.
    data.set(RECOVERED, [...stored(data), { id: "kept_far", kind: "draft", text: "From another browser", attachments: [], at: 9 }]);
    await act(async () => { visibility("visible"); });
    await settle(5);
    expect(c.state.recovered.map((r) => r.text)).toEqual(["From another browser"]);
    data.set(RECOVERED, stored(data).filter((r) => r.id !== "kept_far"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle(5);
    expect(c.state.recovered).toEqual([]);
    // Unwired, it does nothing more.
    off();
    await act(async () => { window.dispatchEvent(pageEvent("pagehide", false)); });
    expect((c as unknown as { disposed: boolean }).disposed).toBe(false);
  });
});

describe("the unsent list's bounded refresh (no announcement reaches the view)", () => {
  const KEY = "ui:recoveredDrafts";
  const make = (data: Map<string, unknown>) => {
    const get = vi.fn(async (k: string) => structuredClone(data.get(k)));
    const host = { owned: () => new Map(), changed: vi.fn(), failed: vi.fn(), lost: vi.fn() };
    return { store: new UnsentStore({ get, set: async () => undefined } as never, host), get, host };
  };

  it("reads again while other views' records are listed, soon after a change and backing off while nothing changes; none listed, no timer", async () => {
    vi.useFakeTimers();
    const data = new Map<string, unknown>([[KEY, [{ id: "kept_1", kind: "draft", text: "Plan", attachments: [], at: 1 }]]]);
    const { store, get } = make(data);
    await store.load();
    expect(store.offered().map((r) => r.id)).toEqual(["kept_1"]);
    // Another view claims it, and its announcement never arrives: the next refresh shows it.
    data.set(KEY, [{ id: "kept_1", kind: "draft", text: "Plan", attachments: [], at: 1, owner: "view_other", leaseUntil: Date.now() + 3_600_000, gen: 1 }]);
    await vi.advanceTimersByTimeAsync(REFRESH_MIN_MS);
    expect(store.offered()).toEqual([]);
    // Nothing changes after that: the wait doubles each time (5 s after the change, then 10 s).
    const reads = get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(REFRESH_MIN_MS);
    expect(get.mock.calls.length).toBe(reads + 1);
    await vi.advanceTimersByTimeAsync(REFRESH_MIN_MS);
    expect(get.mock.calls.length).toBe(reads + 1);
    await vi.advanceTimersByTimeAsync(REFRESH_MIN_MS);
    expect(get.mock.calls.length).toBe(reads + 2);
    // Gone from the list: no timer is left running.
    data.set(KEY, []);
    await vi.advanceTimersByTimeAsync(4 * REFRESH_MIN_MS);
    expect(vi.getTimerCount()).toBe(0);
    await store.close();
  });

  it("a burst of announcements costs at most two reads", async () => {
    const data = new Map<string, unknown>([[KEY, []]]);
    const { store, get } = make(data);
    await Promise.all([store.load(), store.load(), store.load(), store.load()]);
    expect(get.mock.calls.length).toBeLessThanOrEqual(2);
    await store.close();
  });
});

describe("the Night Shift backdrop behind a new chat and an open thread", () => {
  // The artwork is a choice now (settings `lookBackdrop`); these cover it switched on.
  beforeEach(() => { applyLook({ lookBackdrop: "forest" }); });
  afterEach(() => { applyLook({}); });
  /** Paint a variant and read it back: alpha at a point, the palette colours in use, and the mean painted brightness. */
  function painted(variant: "hero" | "thread", cols = 360, rows = 300) {
    const px = new Uint8ClampedArray(cols * rows * 4);
    paintDither(px, cols, rows, variant);
    const alpha = (nx: number, ny: number) => px[(Math.floor(ny * rows) * cols + Math.floor(nx * cols)) * 4 + 3];
    const counts = new Map<string, number>();
    let lum = 0;
    for (let o = 0; o < px.length; o += 4) {
      const k = `${px[o]},${px[o + 1]},${px[o + 2]}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      lum += (0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]) / 255;
    }
    // Tones that cover a real share of the picture, not a stray pixel or two.
    const tones = [...counts.values()].filter((n) => n > cols * rows * 0.005).length;
    return { px, alpha, tones, meanLum: lum / (cols * rows) };
  }

  it("hero: the full, opaque scene in many dithered moss and olive tones", () => {
    const hero = painted("hero");
    for (let o = 3; o < hero.px.length; o += 4) expect(hero.px[o]).toBe(255);
    expect(hero.tones).toBeGreaterThanOrEqual(12);
  });

  it("thread: as rich in tone as the hero, not crushed into the darkest moss", () => {
    const hero = painted("hero"), thread = painted("thread");
    expect(thread.tones).toBeGreaterThanOrEqual(12);
    expect(thread.tones).toBeGreaterThanOrEqual(hero.tones - 3);
    // The old thread scaled brightness by 0.62; the streaks now keep (about) the hero's light.
    expect(thread.meanLum).toBeGreaterThan(hero.meanLum * 0.85);
  });

  it("thread: clear at the canopy, the sunbeam's entry, the undergrowth and the margins, quiet behind the reading lane", () => {
    const { alpha } = painted("thread");
    const open = [alpha(0.5, 0.08), alpha(0.5, 0.2), alpha(0.75, 0.04), alpha(0.04, 0.96), alpha(0.08, 0.5), alpha(0.92, 0.5), alpha(0.15, 0.7), alpha(0.85, 0.7)];
    for (const a of open) expect(a).toBeGreaterThan(160);
    const lane = alpha(0.5, 0.55);
    // A crisp ambient presence, never a hole: between 0.22 and 0.30 opacity.
    expect(lane).toBeGreaterThanOrEqual(Math.round(255 * 0.22));
    expect(lane).toBeLessThanOrEqual(Math.round(255 * 0.3));
    expect(Math.min(...open)).toBeGreaterThan(lane * 2);
  });

  it("thread: the mask has no hard edge and stays within its two opacities", () => {
    let last = threadAlpha(0, 0.6);
    for (let i = 1; i <= 200; i++) {
      const a = threadAlpha(i / 200, 0.6);
      expect(Math.abs(a - last)).toBeLessThan(0.05);
      last = a;
    }
    for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) {
      const a = threadAlpha(x / 10, y / 10);
      expect(a).toBeGreaterThanOrEqual(THREAD_ALPHA_LANE - 1e-9);
      expect(a).toBeLessThanOrEqual(THREAD_ALPHA_OPEN + 1e-9);
    }
  });

  it("marks an open thread for its reading cushions; a new chat stays the hero", async () => {
    const { c } = await setup();
    await show(c);
    expect(root.querySelector(".ag-main.ag-hero")).not.toBeNull();
    expect(root.querySelector(".ag-main.ag-art-thread")).toBeNull();
    expect(root.querySelector(".ag-dither.hero")).not.toBeNull();
    await seed(c, chat([user("m1", "first"), runItem("i1", "r1")], [{ role: "user", content: "first" }, assistant("A")], { lastRunId: "r1", lastStatus: "done" }), [run("r1", { prompt: "first" })]);
    expect(root.querySelector(".ag-main.ag-art-thread")).not.toBeNull();
    expect(root.querySelector(".ag-dither.thread")).not.toBeNull();
    // Tasks has no backdrop, so no cushions either.
    await act(() => byLabel<HTMLButtonElement>("Tasks")!.click());
    expect(root.querySelector(".ag-dither")).toBeNull();
    expect(root.querySelector(".ag-main.ag-art-thread")).toBeNull();
  });

  // happy-dom has no 2D canvas, so no earlier test loads the painters: this is the first mount that does.
  it("loads the painters once a 2D canvas exists and paints only canvases still mounted, in the variant shown by then", async () => {
    const puts: ImageData[] = [];
    const pen = {
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (image: ImageData) => { puts.push(image); },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => pen) as unknown as HTMLCanvasElement["getContext"]);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const observed: Element[] = [];
    let disconnects = 0;
    vi.stubGlobal("ResizeObserver", class {
      observe(el: Element) { observed.push(el); }
      disconnect() { disconnects++; }
    });
    const live = document.createElement("div"), gone = document.createElement("div");
    root.append(live, gone);
    // Mounted, changed and unmounted synchronously, before the painters' import can settle.
    act(() => { render(<DitherBackdrop variant="hero" />, live); });
    act(() => { render(<><DitherBackdrop variant="hero" /><HeroOrb /></>, gone); });
    act(() => { render(<DitherBackdrop variant="thread" />, live); });
    act(() => { render(null, gone); });
    expect(puts).toHaveLength(0);
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    // One paint and one size watcher, both for the backdrop still mounted; the thread it shows by then is what it painted.
    expect(puts).toHaveLength(1);
    expect(observed).toEqual([live.querySelector(".ag-dither")]);
    const thread = new Uint8ClampedArray(100 * 75 * 4);
    paintDither(thread, 100, 75, "thread");
    expect([puts[0].width, puts[0].height]).toEqual([100, 75]);
    expect(puts[0].data).toEqual(thread);
    // Once loaded, a new canvas paints straight away.
    act(() => { render(<HeroOrb />, gone); });
    expect(puts).toHaveLength(2);
    const orb = new Uint8ClampedArray(ORB_SIZE * ORB_SIZE * 4);
    paintOrb(orb, ORB_SIZE);
    expect(puts[1].data).toEqual(orb);
    await act(() => render(null, live));
    expect(disconnects).toBe(1);
  });
});

describe("other views hosted in Mini's shell repeat none of its chrome", () => {
  const hosted = () => Object.defineProperty(window, "parent", { value: { postMessage: vi.fn() }, configurable: true });

  it("side panel: standalone names the app; hosted leaves that to the shell and titles the pane", async () => {
    const { c } = await setup();
    await act(() => render(<Panel c={c} />, root));
    expect(root.querySelector(".ag-head .crumb")!.textContent).toBe("Agent");
    await act(() => render(null, root));
    hosted();
    const titles = vi.spyOn(c.mini.ui, "setTitle");
    await act(() => render(<Panel c={c} />, root));
    expect(root.querySelector(".ag-head .crumb")).toBeNull();
    expect(root.querySelector(".ag-head .crumb-sep")).toBeNull();
    expect(root.querySelector(".ag-switch-btn")).not.toBeNull();
    expect(titles).toHaveBeenLastCalledWith("Agent", "Agent");
  });

  it("Tasks: hosted, the heading stays for screen readers but is not drawn a second time", async () => {
    const { c } = await setup();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    expect(root.querySelector("h1")!.className).toBe("t-head");
    await act(() => render(null, root));
    hosted();
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    const h = root.querySelector("h1")!;
    expect(h.textContent).toBe("Tasks");
    expect(h.className).toBe("visually-hidden");
  });

  it("run inspector: titles the pane with the run, without the app's name", async () => {
    const { c } = await setup();
    const titles = vi.spyOn(c.mini.ui, "setTitle");
    await c.store.saveRun(run("run_1"));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
    expect(titles).toHaveBeenLastCalledWith("Run", "Tidy my notes");
  });

  it("run inspector: a delayed stored run cannot reopen the already-decided change set", async () => {
    const { c, mini } = await setup();
    const id = "finished-change-view";
    const proposal: NonNullable<Run["changeSet"]>["proposal"] = {
      id: "fixture-change-set", runId: id, createdAt: 1,
      files: [{ path: "friendly-greeting.md", existed: true, before: "Hello", after: "Hi", beforeSha: "before", afterSha: "after",
        diff: { path: "friendly-greeting.md", unified: "", additions: 1, deletions: 1, complete: true } }],
    };
    const waiting = run(id, { dryRun: true, changeSet: { proposal } });
    const refused: Run = { ...waiting, changeSet: { proposal, record: {
      id: proposal.id, runId: id, status: "rejected", atomic: false,
      files: [{ path: "friendly-greeting.md", outcome: "untouched" }], written: [],
      summary: "Declined the reviewed wording.", at: 12,
    } } };
    let finish!: (value: Run) => void;
    const held = new Promise<Run>((resolve) => { finish = resolve; });
    const read = vi.spyOn(c.store, "getRun").mockReturnValueOnce(held);
    const decide = vi.spyOn(c, "decideRunChangeSet");
    const invoke = vi.spyOn(mini, "invoke");
    c.set({ runs: { ...c.state.runs, [id]: waiting } });
    const card = () => need(root.querySelector('section[aria-label="Change set"]'), "change set");
    try {
      await act(() => render(<RunView c={c} runId={id} />, root));
      await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith(id));
      expect(card().textContent).toContain("Not written yet");
      await act(() => { c.set({ runs: { ...c.state.runs, [id]: refused } }); });
      expect(card().textContent).toContain("Declined the reviewed wording.");
      await act(async () => { finish(waiting); await held; });
      expect(card().textContent).toContain("Declined the reviewed wording.");
      expect(card().textContent).toContain("Untouched");
      expect(card().textContent).not.toContain("Approve and write");
      expect(read).toHaveBeenCalledExactlyOnceWith(id);
      expect(decide).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    } finally { finish(waiting); }
  });

  it("run inspector: a change set decided in this window shows on the open, finished run without a reload (Prompt 27)", async () => {
    const { c } = await setup();
    // the controller already holds this finished run (it ran here, or the view's card was used before)
    await c.store.saveRun(run("run_1", { dryRun: true }));
    c.set({ runs: { ...c.state.runs, run_1: run("run_1", { dryRun: true }) } });
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
    const proposal = { id: "cs_run_1", runId: "run_1", createdAt: 1, files: [{ path: "a.md", existed: true, before: "a\n", after: "b\n", beforeSha: "sha-a", afterSha: "sha-b", diff: { path: "a.md", unified: "", additions: 1, deletions: 1, complete: true, isNew: false } }] };
    const record = { id: "cs_run_1", runId: "run_1", status: "applied", atomic: false, files: [{ path: "a.md", outcome: "applied" }], written: [], summary: "Applied 1 file.", at: 2 };
    // what the controller does with an action's result: the finished run is not polled, so only this can update the view
    const decided = run("run_1", { dryRun: true, changeSet: { proposal, record } } as Partial<Run>);
    await c.store.saveRun(decided);
    await act(() => { c.set({ runs: { ...c.state.runs, run_1: decided } }); });
    await settle(10);
    const card = root.querySelector('section[aria-label="Change set"]')!;
    expect(card.textContent).toContain("Applied");
    expect(card.textContent).toContain("Not atomic");
  });
});

// ===========================================================================================================================

describe("Prompt 18 · a run shows the skills that governed it, at the version it used", () => {
  const live = (name: string, version: number, scope = "org", scopeId?: string) => ({
    id: scope === "org" ? `team:acme:${name}` : `team:acme:${scope}:${scopeId}:${name}`,
    name, description: "", source: "team:acme", version, scope, ...(scopeId ? { scopeId } : {}),
  });
  const recorded = [
    { id: "team:acme:triage", name: "triage", source: "team:acme", version: 2, scope: "org" as const, uses: ["listed" as const] },
    { id: "team:acme:project:p_a:weekly", name: "weekly", source: "team:acme", version: 1, scope: "project" as const, scopeId: "p_a", uses: ["listed" as const, "read" as const] },
    { id: "team:acme:workspace:ws_1:style", name: "style", source: "team:acme", version: 4, scope: "workspace" as const, scopeId: "ws_1", uses: ["invoked" as const] },
    { id: "profile:notes", name: "notes", source: "profile", uses: ["listed" as const] },
  ];

  it("lists name, scope, version and how it was used, and flags superseded and retracted ones", async () => {
    // since the run: triage republished as v3, weekly v1 retracted (no live version), style unchanged
    const { c, skillCalls } = await setup({ skills: [live("triage", 3), live("style", 4, "workspace", "ws_1"), { id: "profile:notes", name: "notes", description: "", source: "profile" }] });
    await c.store.saveRun(run("run_1", { skills: recorded, skillsContext: { workspace: "ws_1", project: "p_a" } }));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
    // the comparison is made in the run's own workspace and project, not wherever the person is now
    expect(skillCalls).toContainEqual({ workspace: "ws_1", project: "p_a" });
    // the live check is async: wait until its result is drawn
    for (let i = 0; i < 20 && !root.querySelector('[aria-label="Skills used"]')?.textContent?.includes("Superseded"); i++) await settle(10);
    const list = root.querySelector('[aria-label="Skills used"]')!;
    const rows = [...list.querySelectorAll("li")];
    // invoked first, then read, then only offered (by name within each)
    expect(rows.map((r) => r.getAttribute("data-skill"))).toEqual(["team:acme:workspace:ws_1:style", "team:acme:project:p_a:weekly", "profile:notes", "team:acme:triage"]);
    const row = (id: string) => list.querySelector(`[data-skill="${id}"]`)!.textContent;
    expect(row("team:acme:triage")).toContain("v2");
    expect(row("team:acme:triage")).toContain("Superseded");
    expect(row("team:acme:triage")).not.toContain("v3");
    expect(row("team:acme:project:p_a:weekly")).toContain("v1");
    expect(row("team:acme:project:p_a:weekly")).toMatch(/project/);
    expect(row("team:acme:project:p_a:weekly")).toContain("Retracted");
    expect(row("team:acme:workspace:ws_1:style")).toMatch(/workspace/);
    expect(row("team:acme:workspace:ws_1:style")).toContain("invoked");
    expect(row("team:acme:workspace:ws_1:style")).not.toMatch(/Superseded|Retracted/);
    expect(row("profile:notes")).not.toMatch(/Superseded|Retracted|v\d/);
  });

  it("leaves only the exact versionless saved skill row unconfirmed", async () => {
    const { version: _version, ...versionless } = live("triage", 2);
    const earlier = { ...recorded[0], id: "team:acme:agenda", name: "agenda" };
    const newer = { ...recorded[0], id: "team:acme:brief", name: "brief" };
    const { c, mini, skillCalls, invoked } = await setup({
      skills: [versionless, live("style", 4, "workspace", "ws_1"), live("agenda", 1), live("brief", 3)],
    });
    const model = vi.spyOn(mini, "capStream");
    const before = skillCalls.length;
    const original = { workspace: "ws_1", project: "p_a" };
    await c.store.saveRun(run("versionless_skill", { skills: [...recorded, earlier, newer], skillsContext: original }));
    await act(() => render(<RunView c={c} runId="versionless_skill" />, root));
    const list = () => need(root.querySelector('[aria-label="Skills used"]'), "skill receipt");
    const row = (id: string) => need(list().querySelector(`[data-skill="${id}"]`), id).textContent;
    // Wait for both the saved receipt and its latest metadata to be presented.
    await vi.waitFor(() => expect(row(newer.id)).toContain("Superseded"));
    expect(skillCalls.slice(before)).toEqual([original]);
    expect(invoked).toEqual([]);
    expect(model).not.toHaveBeenCalled();
    expect(btn("Retry skill versions")).toBeUndefined();
    expect(row(recorded[1].id)).toContain("Retracted"); // exact ID absent
    expect(row(earlier.id)).toContain("Retracted"); // exact ID known, but at an earlier version
    expect(row(recorded[2].id)).toContain("v4");
    expect(row(recorded[2].id)).not.toMatch(/Can't check|Retracted|Superseded/);
    expect(row(newer.id)).toContain("v2");
    expect(row(newer.id)).not.toContain("v3");
    expect(row(recorded[0].id)).toContain("v2");
    expect(row(recorded[0].id)).toContain("Can't check");
    expect(row(recorded[0].id)).not.toContain("Retracted");
    expect(list().textContent?.match(/Can't check/g)).toEqual(["Can't check"]);
  });

  it.each(["unavailable", "malformed"] as const)("does not mark a skill retracted when the saved run list is %s", async (fault) => {
    const { c, mini } = await setup();
    const original = { workspace: "ws_1", project: "p_a" };
    const inspect = mini.cap.bind(mini);
    const contexts: unknown[] = [];
    vi.spyOn(mini, "cap").mockImplementation(async (cap, op, arg) => {
      if (cap !== "actions.invoke" || op !== "skills") return inspect(cap, op, arg);
      contexts.push(arg.context);
      if (contexts.length === 1) {
        if (fault === "unavailable") throw new Error("Fixture skill list read unavailable");
        return { skills: null };
      }
      return { skills: [live("triage", 3)] };
    });
    await c.store.saveRun(run("run_skill_read", { skills: [recorded[0]], skillsContext: original }));
    await act(() => render(<RunView c={c} runId="run_skill_read" />, root));
    const text = () => root.querySelector('[aria-label="Skills used"]')?.textContent ?? "";
    await vi.waitFor(() => expect(text()).toMatch(/Can't check|Retracted/));
    expect(text()).toContain("Can't check");
    expect(text()).toContain("v2");
    expect(text()).not.toContain("Retracted");
    const retry = need(btn("Retry skill versions"), "read-only skill retry");
    await act(async () => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(text()).toContain("Superseded"));
    expect(text()).toContain("v2");
    expect(text()).not.toContain("v3");
    expect(contexts).toEqual([original, original]);
  });

  it("keeps Retry focused and announces the pending saved skill read without starting another", async () => {
    const { c } = await setup();
    const original = { workspace: "ws_1", project: "p_a" };
    let finish!: (saved: Awaited<ReturnType<Controller["readSavedRunSkills"]>>) => void;
    const pending = new Promise<Awaited<ReturnType<Controller["readSavedRunSkills"]>>>((resolve) => { finish = resolve; });
    const read = vi.spyOn(c, "readSavedRunSkills").mockResolvedValueOnce(undefined).mockReturnValueOnce(pending);
    await c.store.saveRun(run("run_skill_read", { skills: [recorded[0]], skillsContext: original }));
    await act(() => render(<RunView c={c} runId="run_skill_read" />, root));
    const retry = await vi.waitFor(() => need(btn("Retry skill versions"), "saved skill read retry"));
    retry.focus();
    await act(() => retry.click());
    expect(btn("Retry skill versions")).toBe(retry);
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.closest("div")?.querySelector('[role="status"]')?.textContent).toContain("Checking saved skill versions");
    expect(root.querySelector('[aria-label="Skills used"]')?.textContent).toContain("v2");
    await act(() => retry.click());
    expect(read.mock.calls).toEqual([[original], [original]]);
    await act(async () => { finish(undefined); await pending; });
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute("aria-busy")).toBeNull();
    expect(retry.closest("div")?.querySelector('[role="status"]')?.textContent).toContain("Could not read the saved skill list");
  });

  it("does not compare a saved skill against the current workspace if the original run scope is missing", async () => {
    const { c, skillCalls } = await setup();
    const prior = skillCalls.length;
    await c.store.saveRun(run("run_legacy_skill", { skills: [recorded[0]] }));
    await act(() => render(<RunView c={c} runId="run_legacy_skill" />, root));
    const text = () => root.querySelector('[aria-label="Skills used"]')?.textContent ?? "";
    await vi.waitFor(() => expect(text()).toMatch(/Can't check|Retracted/));
    expect(text()).toContain("Can't check");
    expect(text()).toContain("v2");
    expect(skillCalls).toHaveLength(prior);
    expect(btn("Retry skill versions")).toBeUndefined();
  });

  it("shows nothing when the run used no skills", async () => {
    const { c } = await setup();
    await c.store.saveRun(run("run_1"));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle(10);
    expect(root.querySelector('[aria-label="Skills used"]')).toBeNull();
  });
});
