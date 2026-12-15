// @vitest-environment happy-dom
// The run page says who started the run (the person, another app, a trigger of the bot by name, the bot that handed
// the work over) and whose run it is; its activity list never shows another run's events (audit P10); and the mail
// address's Copy button goes back to rest and says when copying failed (audit P9).
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotTrigger, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { setStainClipSource } from "../src/ui/copy";
import { BotMailAddress } from "../src/ui/MailView";
import { RunView } from "../src/ui/RunView";

function stub() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  const contextListeners = new Set<() => void>();
  const mini = {
    context: { workspace: "test" }, settings: {},
    on: (event: string, listener: () => void) => {
      if (event === "context") contextListeners.add(listener);
      return () => { contextListeners.delete(listener); };
    },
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
    activity: { list: async (_q: { actor?: string }): Promise<unknown[]> => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, toasts, announceContext: () => contextListeners.forEach((listener) => { listener(); }) };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

const TRIGGER: BotTrigger = { id: "trg_1", kind: "schedule", label: "Daily digest", enabled: true, scheduleHint: "every day at 9" };

/** A controller with two bots: Relay, then Scout (the open chat, with one schedule). */
async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  const relay = c.state.conv?.id ?? "";
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  const id = c.state.conv?.id ?? "";
  await c.store.updateConversation(id, { botTriggers: [TRIGGER] });
  return { c, ...s, id, relay };
}

const run = (id: string, conversationId: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});

/** Save a run and open its page; the line under its title that says who started it. */
async function started(c: Controller, r: Run): Promise<string> {
  await c.store.saveRun(r);
  await act(() => render(<RunView c={c} runId={r.id} />, root));
  await settle(); // the run is read
  await settle(); // then what it names (its bot's triggers)
  return root.querySelector(".run-started")?.textContent ?? "";
}

describe("Run Details run-level timing", () => {
  const at = 1_700_000_000_000;
  const traceHeader = () => [...root.querySelectorAll(".run-main .cap")]
    .find((node) => node.textContent === "Trace")?.parentElement?.textContent;
  const receipt = () => Object.fromEntries([...root.querySelectorAll(".run-receipt dt")]
    .map((node) => [node.textContent, node.nextElementSibling?.textContent]));
  const receiptSummary = () => root.querySelector(".run-receipt")?.previousElementSibling?.textContent;
  const readStep = { id: "read", kind: "tool", title: "Read the brief", action: "notes.get.v1", risk: "read",
    status: "ok", startedAt: at + 1_000, endedAt: at + 2_000 } as const;

  it.each(["done", "interrupted"] as const)("does not make the saved %s run's duration grow after reopening", async (status) => {
    const { c, id } = await setup();
    const now = vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
    const stored = run("old-run", id, { status, startedAt: at, endedAt: undefined, steps: [readStep] });
    const reads = vi.spyOn(c.store, "getRun");
    await started(c, stored);

    expect(traceHeader()).toContain("Duration unavailable · 1 tokens in · 1 out");
    expect(receiptSummary()).toContain("1 action. Duration unavailable.");
    expect(receipt().Started).not.toContain("finished");
    expect(receipt().Steps).toBe("1");
    const before = { trace: traceHeader(), summary: receiptSummary(), reads: reads.mock.calls.length };
    now.mockReturnValue(at + 60 * 60_000);
    await act(() => render(<RunView c={c} runId={stored.id} />, root));
    expect({ trace: traceHeader(), summary: receiptSummary(), reads: reads.mock.calls.length }).toEqual(before);
  });

  it("labels an interrupted run's supported observation as last recorded, not finished", async () => {
    const { c, id } = await setup();
    const end = at + 12_000;
    await started(c, run("interrupted-timing", id, {
      status: "interrupted", startedAt: at, endedAt: end, steps: [readStep],
    }));

    expect(receipt()["Last recorded"]).toBe(new Date(end).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }));
    expect(receipt().Started).not.toContain("finished");
    expect(traceHeader()).toContain("Duration unavailable");
    expect(receiptSummary()).toContain("1 action. Duration unavailable.");
  });

  it.each(["running", "done"] as const)("keeps the %s timing when current or completed elapsed time is supported", async (status) => {
    const { c, id } = await setup();
    vi.spyOn(Date, "now").mockReturnValue(at + 4_000);
    await started(c, run("timed-run", id, {
      status, startedAt: at, endedAt: status === "done" ? at + 4_000 : undefined, steps: [readStep],
    }));
    expect(traceHeader()).toContain("4s · 1 tokens in · 1 out");
    if (status === "done") {
      expect(receipt().Started).toContain("finished");
      expect(receipt()["Last recorded"]).toBeUndefined();
      expect(receiptSummary()).toContain("1 action in 4s.");
    } else expect(root.querySelector(".run-receipt")).toBeNull();
  });
});

describe("Run Details individual Trace timing", () => {
  const at = 1_700_000_000_000;
  const recorded = { id: "recorded", kind: "tool", title: "Read the brief", action: "notes.get.v1", risk: "read",
    status: "ok", startedAt: at + 1_000, endedAt: at + 2_000 } as const;
  const noEnd = { id: "unrecorded-end", kind: "tool", title: "List the briefs", action: "notes.list.v1", risk: "read",
    status: "ok", startedAt: at + 4_000, tokens: { inputTokens: 3, outputTokens: 2 } } as const;
  const row = (label: string) => {
    const found = [...root.querySelectorAll<HTMLElement>('.trace [role="row"]')].find((item) => item.querySelector(".lab")?.textContent?.includes(label));
    if (!found) throw new Error(`Missing Trace row: ${label}`);
    return found;
  };
  const timeCell = (label: string) => row(label).querySelector(".num")?.textContent;
  const geometry = (label: string) => {
    const bar = row(label).querySelector<HTMLElement>(".bar");
    return bar ? { left: bar.style.left, width: bar.style.width } : undefined;
  };

  it.each([
    ["done", undefined],
    ["interrupted", at + 12_000],
  ] as const)("does not invent the step duration in a saved %s run", async (status, endedAt) => {
    const { c, id, mini } = await setup();
    const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
    vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
    await started(c, run("trace-without-end", id, { status, startedAt: at, endedAt, steps: [recorded, noEnd] }));
    expect(timeCell("notes.list")).toBe("Duration unavailable · 3 in / 2 out");
    expect(geometry("notes.list")).toBeUndefined();
    expect(row("notes.list").querySelector(".lane")?.textContent).toContain("starts 4.0 s in");
    expect(timeCell("notes.get")).toBe("1.0 s");
    expect(geometry("notes.get")).toBeDefined();
    expect(calledTool).not.toHaveBeenCalled();
    expect(calledModel).not.toHaveBeenCalled();
  });

  it("keeps the measured archive bar stable as the wall clock advances", async () => {
    const { c, id, mini } = await setup();
    const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
    const now = vi.spyOn(Date, "now").mockReturnValue(at + 30 * 60_000);
    const stored = run("trace-archive-bar", id, { startedAt: at, endedAt: undefined, steps: [recorded, noEnd] });
    const reads = vi.spyOn(c.store, "getRun");
    await started(c, stored);
    const before = { geometry: geometry("notes.get"), time: timeCell("notes.get"), reads: reads.mock.calls.length };
    now.mockReturnValue(at + 60 * 60_000);
    await act(() => render(<RunView c={c} runId={stored.id} />, root));
    expect({ geometry: geometry("notes.get"), time: timeCell("notes.get"), reads: reads.mock.calls.length }).toEqual(before);
    expect(before.geometry).toEqual({ left: "25%", width: "25%" });
    expect(calledTool).not.toHaveBeenCalled();
    expect(calledModel).not.toHaveBeenCalled();
  });

  it("keeps live elapsed and recorded step durations in the live Trace", async () => {
    const { c, id, mini } = await setup();
    const calledTool = vi.spyOn(mini, "invoke"), calledModel = vi.spyOn(mini, "capStream");
    vi.spyOn(Date, "now").mockReturnValue(at + 6_000);
    await started(c, run("trace-current", id, {
      status: "running", startedAt: at, endedAt: undefined,
      steps: [recorded, { ...noEnd, status: "running" }],
    }));
    expect(timeCell("notes.list")).toBe("2.0 s · 3 in / 2 out");
    expect(geometry("notes.list")).toBeDefined();
    expect(timeCell("notes.get")).toBe("1.0 s");
    expect(geometry("notes.get")).toBeDefined();
    expect(calledTool).not.toHaveBeenCalled();
    expect(calledModel).not.toHaveBeenCalled();
  });
});

describe("Run Details Attempts", () => {
  const at = 1_700_000_000_000;
  const previous = { attempt: 1, model: "fixture-primary", startedAt: at, endedAt: at + 2_000,
    errorClass: "transient", error: "Temporary fixture failure." } as const;
  const next = { attempt: 2, model: "fixture-backup", startedAt: at + 2_000, fallback: true } as const;
  const attempts = () => [...root.querySelectorAll('[aria-label="Attempts"] li')];
  const timing = (row: Element) => row.querySelector(".muted.num")?.textContent;

  it.each(["interrupted", "stopped"] as const)("does not call an unrecorded attempt ongoing in a saved %s run", async (status) => {
    const { c, id, mini } = await setup();
    const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
    // The run's last observed time is not evidence of when this attempt ended.
    await started(c, run("unrecorded-attempt", id, {
      status, startedAt: at, endedAt: at + 6_000, attempts: [previous, next],
    }));
    const rows = attempts();
    expect(rows).toHaveLength(2);
    expect(timing(must(rows[0]))).toBe("fixture-primary · 2s");
    expect(must(rows[0]).textContent).toContain("Temporary error");
    expect(must(rows[1]).textContent).toContain("Fallback model");
    expect(must(rows[1]).textContent).not.toMatch(/\b(?:OK|Error|failed)\b/i);
    expect(tool).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(timing(must(rows[1]))).toBe("fixture-backup · No end recorded");
  });

  it.each(["running", "done"] as const)("keeps the recorded or ongoing attempt's existing display in a %s run", async (status) => {
    const { c, id, mini } = await setup();
    const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
    const end = status === "done" ? at + 7_000 : undefined;
    await started(c, run("known-attempt", id, {
      status, startedAt: at, endedAt: end, attempts: [previous, { ...next, endedAt: end }],
    }));
    const rows = attempts();
    expect(rows).toHaveLength(2);
    expect(timing(must(rows[1]))).toBe(status === "done" ? "fixture-backup · 5s" : "fixture-backup · going");
    expect(must(rows[1]).textContent).toContain("Fallback model");
    expect(must(rows[1]).textContent?.includes("OK")).toBe(status === "done");
    expect(tool).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });
});

it("keeps the Run Details outside-effect receipt consistent with the verdict after a failed share", async () => {
  const { c, id, mini } = await setup();
  const tool = vi.spyOn(mini, "invoke");
  const model = vi.spyOn(mini, "capStream");
  await started(c, run("failed-share-receipt", id, {
    status: "error", startedAt: 1000, endedAt: 3000,
    steps: [{ id: "step", kind: "tool", title: "Share the brief", action: "fixture.share.v1", risk: "send_publish",
      status: "error", startedAt: 1500, endedAt: 2500 }],
  }));
  const receipt = root.querySelector(".run-receipt");
  const leftMini = [...(receipt?.querySelectorAll("dt") ?? [])].find(label => label.textContent === "Left Mini");
  expect(receipt?.previousElementSibling?.textContent).toContain("whether it took effect is not known");
  expect(leftMini?.nextElementSibling?.textContent).toBe("Not confirmed");
  expect(tool).not.toHaveBeenCalled();
  expect(model).not.toHaveBeenCalled();
});

describe("the run page says who started the run", () => {
  it("is the person for a run they asked for in this app", async () => {
    const { c, id } = await setup();
    expect(await started(c, run("run_1", id))).toBe("Asked by you");
  });

  it("is another app for a run that came through agent.ask", async () => {
    const { c, id } = await setup();
    expect(await started(c, run("run_1", id, { origin: "worker" }))).toBe("Asked by another app");
  });

  it("names the bot's trigger, read from the bot the run belongs to", async () => {
    const { c, id } = await setup();
    expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }))).toBe("Started by its schedule “Daily digest”");
    expect(root.textContent).not.toContain("trigger:trg_1");
    expect(root.textContent).not.toContain("Asked by you");
  });

  const retryTrigger = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry trigger details");
  const namedTrigger = () => root.querySelector(".run-started")?.textContent;

  it.each(["retry", "outside"] as const)("retries only the original trigger lookup and respects %s focus", async focus => {
    const { c, id, mini } = await setup();
    const conv = await c.store.getConversation(id);
    await c.store.saveRun(run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }));
    let release = () => {};
    const pending = new Promise<typeof conv>(resolve => { release = () => resolve(conv); });
    const lookup = vi.spyOn(c.store, "getConversation").mockRejectedValueOnce(new MiniApiError("network_error", "Fixture read failed")).mockReturnValueOnce(pending);
    const stop = vi.spyOn(c, "requestStop");
    const writes = vi.spyOn(mini.kv, "set");
    const provider = vi.spyOn(mini, "capStream");
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await vi.waitFor(() => expect(namedTrigger()).toBe("Started by a trigger"));
    await settle();
    expect(retryTrigger(), "a failed lookup must be distinct from a removed trigger").toBeDefined();
    expect(root.textContent).toContain("Could not read trigger details.");
    const retry = must(retryTrigger());
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      retry.focus();
      await act(() => { retry.click(); retry.click(); });
      expect(lookup.mock.calls).toEqual([[id], [id]]);
      if (focus === "outside") outside.focus();
      else {
        expect(retry.isConnected).toBe(true);
        expect(retry.getAttribute("aria-busy")).toBe("true");
        expect(root.textContent).toContain("Checking trigger details…");
        expect(document.activeElement).toBe(retry);
      }
      await act(async () => { release(); await pending; });
      await vi.waitFor(() => expect(namedTrigger()).toBe("Started by its schedule “Daily digest”"));
      expect(document.activeElement).toBe(focus === "retry" ? root.querySelector(".run-started") : outside);
    } finally { release(); outside.remove(); }
    expect(lookup.mock.calls).toEqual([[id], [id]]);
    expect(root.textContent).not.toContain("Could not read trigger details");
    expect(retryTrigger()).toBeUndefined();
    expect(stop).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it.each(["unavailable bot", "wrong bot"] as const)(
    "keeps the exact run trigger retry available after an %s lookup",
    async kind => {
      const { c, id, mini } = await setup();
      const expected = await c.store.getConversation(id);
      if (!expected) throw new Error("Missing exact test bot");
      const other = {
        ...expected, id: "other-bot",
        botTriggers: expected.botTriggers?.map(trigger => ({ ...trigger, label: "Decoy trigger" })),
      };
      await c.store.saveRun(run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }));
      const lookup = vi.spyOn(c.store, "getConversation")
        .mockResolvedValueOnce(kind === "wrong bot" ? other : undefined)
        .mockResolvedValueOnce(expected);
      const stop = vi.spyOn(c, "requestStop");
      const writes = vi.spyOn(mini.kv, "set");
      const provider = vi.spyOn(mini, "capStream");
      await act(() => render(<RunView c={c} runId="run_1" />, root));
      await vi.waitFor(() => expect(lookup.mock.calls).toEqual([[id]]));
      await settle();
      expect(namedTrigger()).toBe("Started by a trigger");
      expect(root.textContent).not.toContain("Decoy trigger");
      expect(retryTrigger()).toBeDefined();
      const retry = retryTrigger()!;
      await act(async () => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(namedTrigger()).toBe("Started by its schedule “Daily digest”"));
      expect(retryTrigger()).toBeUndefined();
      expect(lookup.mock.calls).toEqual([[id], [id]]);
      expect(stop).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
      expect(provider).not.toHaveBeenCalled();
    },
  );

  it("keeps a run's known trigger origin when the named trigger is truly missing", async () => {
    const { c, id } = await setup();
    expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:removed" }))).toBe("Started by a trigger");
    expect(retryTrigger()).toBeUndefined();
    expect(root.textContent).not.toContain("Could not read trigger details");
  });

  it("does not show a run trigger read that was still pending when the workspace changed", async () => {
    const { c, id, mini } = await setup();
    const original = await c.store.getConversation(id);
    if (!original) throw new Error("Missing bot fixture");
    let finish!: (value: NonNullable<typeof original>) => void;
    const pending = new Promise<NonNullable<typeof original>>((resolve) => { finish = resolve; });
    const lookup = vi.spyOn(c.store, "getConversation").mockReturnValueOnce(pending).mockResolvedValue(original);
    try {
      expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "trigger:trg_1" }))).toBe("Started by a trigger");
      expect(lookup.mock.calls).toEqual([[id]]);
      await act(() => { mini.context.workspace = "other"; render(<RunView c={c} runId="run_1" />, root); });
      await act(async () => { finish(original); await pending; });
      await settle();
      expect(root.textContent).not.toContain(TRIGGER.label);
      expect(namedTrigger()).toBe("Started by a trigger");
      expect(lookup.mock.calls).toEqual([[id]]);
    } finally { finish(original); }
  });

  it("names the bot that handed the work over", async () => {
    const { c, id, relay } = await setup();
    expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: `handoff:${relay}` }))).toBe("Handed over by Relay");
  });

  it("shows a source it does not know as it is, never as the person's", async () => {
    const { c, id } = await setup();
    expect(await started(c, run("run_1", id, { origin: "worker", triggerSource: "something-new:1" }))).toBe("Started by something-new:1");
  });

  it("shows whose run it is: the bot's avatar and name, and nothing for a plain chat's run", async () => {
    const { c, id } = await setup();
    await started(c, run("run_1", id));
    expect(root.querySelector(".run-main .mini-bot")).not.toBeNull();
    expect(root.querySelector(".run-bot")?.textContent).toBe("Scout");
    await started(c, run("run_2", "conv_plain"));
    expect(root.querySelector(".run-main .mini-bot")).toBeNull();
    expect(root.querySelector(".run-bot")).toBeNull();
  });
});

describe("the run page's activity (audit P10)", () => {
  const event = (summary: string) => ({ id: summary, at: 5, summary, result: "ok" });

  it("never shows an earlier run's events when their answer arrives after the page moved on", async () => {
    const { c, id } = await setup();
    let late: (evs: unknown[]) => void = () => {};
    const slow = new Promise<unknown[]>((r) => { late = r; });
    vi.spyOn(c.mini.activity, "list").mockImplementation(((q: { actor?: string }) => (q.actor === "agent:run_1" ? slow : Promise.resolve([event("New event")]))) as never);
    await c.store.saveRun(run("run_1", id));
    await c.store.saveRun(run("run_2", id));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle();
    await act(() => render(<RunView c={c} runId="run_2" />, root));
    await settle();
    expect(root.textContent).toContain("New event");
    await act(async () => { late([event("Old event")]); });
    await settle();
    expect(root.textContent).not.toContain("Old event");
    expect(root.textContent).toContain("New event");
  });

  it("does not leave one run's events under the next run while that run's are still on their way", async () => {
    const { c, id } = await setup();
    const never = new Promise<unknown[]>(() => {});
    vi.spyOn(c.mini.activity, "list").mockImplementation(((q: { actor?: string }) => (q.actor === "agent:run_1" ? Promise.resolve([event("First run's event")]) : never)) as never);
    await c.store.saveRun(run("run_1", id));
    await c.store.saveRun(run("run_2", id));
    await act(() => render(<RunView c={c} runId="run_1" />, root));
    await settle();
    expect(root.textContent).toContain("First run's event");
    await act(() => render(<RunView c={c} runId="run_2" />, root));
    await settle();
    expect(root.textContent).not.toContain("First run's event");
  });
});

describe("Run Details Copy reply", () => {
  const clipboardBefore = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const commandBefore = Object.getOwnPropertyDescriptor(document, "execCommand");
  afterEach(() => {
    if (clipboardBefore) Object.defineProperty(navigator, "clipboard", clipboardBefore);
    else Reflect.deleteProperty(navigator, "clipboard");
    if (commandBefore) Object.defineProperty(document, "execCommand", commandBefore);
    else Reflect.deleteProperty(document, "execCommand");
    vi.unstubAllGlobals();
  });

  function clipboard() {
    const writeText = vi.fn(async (_text: string) => {});
    const write = vi.fn(async (_items: ClipboardItem[]) => {});
    const copiedByCommand: string[] = [];
    const fallback = vi.fn((_command: string) => {
      copiedByCommand.push(document.querySelector<HTMLTextAreaElement>("body > textarea[readonly]")?.value ?? "");
      return true;
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, write } });
    Object.defineProperty(document, "execCommand", { configurable: true, value: fallback });
    return { writeText, write, copiedByCommand, fallback };
  }
  const button = () => root.querySelector<HTMLButtonElement>('button[title="Copy reply"]');
  const deferredCopy = () => {
    let accept!: () => void, refuse!: () => void;
    const pending = new Promise<void>((resolve, reject) => {
      accept = resolve;
      refuse = () => reject(new Error("Fixture clipboard refused"));
    });
    return { pending, accept, refuse: async () => { refuse(); await pending.catch(() => {}); } };
  };

  it.each(["interrupted", "done"] as const)("identifies the exact saved reply before copying a %s run", async status => {
    const { c, id } = await setup();
    const { writeText } = clipboard();
    await started(c, run("received-reply", id, { status }));
    const warning = "This run was interrupted. The saved reply may be incomplete.";
    if (status === "interrupted") expect(root.textContent).toContain(warning);
    else expect(root.textContent).not.toContain(warning);
    const label = status === "interrupted" ? "Copy saved reply" : "Copy reply";
    const copy = root.querySelector<HTMLButtonElement>(`button[title="${label}"]`);
    expect(copy?.getAttribute("aria-label")).toBe(label);
    await act(() => must(copy).click());
    expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of received-reply.");
  });

  it("does not fall back for a closed run after a different reply was copied", async () => {
    const { c, id } = await setup();
    const { writeText, fallback } = clipboard();
    const old = deferredCopy();
    writeText.mockReturnValueOnce(old.pending);
    try {
      await started(c, run("old-note", id));
      await act(() => must(button()).click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of old-note.");
      await started(c, run("next-note", id));
      await act(() => must(button()).click());
      await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
      await act(old.refuse);
      expect(fallback).not.toHaveBeenCalled();
      expect(writeText.mock.calls).toEqual([["Reply of old-note."], ["Reply of next-note."]]);
    } finally { old.accept(); }
  });

  it("retires a painted reply and its late success when the project leaves and returns before repaint", async () => {
    const { c, id, announceContext } = await setup();
    const { writeText, fallback } = clipboard();
    const old = deferredCopy();
    writeText.mockReturnValueOnce(old.pending);
    const original = run("return-note", id);
    try {
      Object.assign(c.mini.context, { project: "original-project" });
      await started(c, original);
      const previous = must(button());
      await act(() => previous.click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of return-note.");
      await act(async () => {
        Object.assign(c.mini.context, { project: "other-project" });
        announceContext();
        Object.assign(c.mini.context, { project: "original-project" });
        announceContext();
        previous.click();
        old.accept();
        await old.pending;
      });
      expect(fallback).not.toHaveBeenCalled();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(root.querySelector('button[aria-label="Copied"]')).toBeNull();
      expect(button()).toBeNull();
      await act(() => render(null, root));
      await started(c, original);
      await act(() => must(button()).click());
      expect(writeText).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
    } finally { old.accept(); }
  });

  it("checks the exact reply known by the controller before a retained control can copy", async () => {
    const { c, id } = await setup();
    const { writeText, fallback } = clipboard();
    const old = deferredCopy();
    writeText.mockReturnValueOnce(old.pending);
    const original = run("revised-note", id);
    try {
      await started(c, original);
      const previous = must(button());
      await act(() => previous.click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith("Reply of revised-note.");
      await act(async () => {
        c.set({ runs: { ...c.state.runs, [original.id]: { ...original, segments: [{ type: "text", text: "Revised note text." }] } } });
        previous.click();
        await old.refuse();
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(fallback).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(button()).not.toBe(previous);
        expect(button()?.getAttribute("aria-label")).toBe("Copy reply");
      });
      await act(() => must(button()).click());
      expect(writeText.mock.calls).toEqual([["Reply of revised-note."], ["Revised note text."]]);
    } finally { old.accept(); }
  });

  it("uses the same fallback and feedback for a current reply", async () => {
    const { c, id } = await setup();
    const { writeText, copiedByCommand, fallback } = clipboard();
    writeText.mockRejectedValueOnce(new Error("Fixture clipboard refused"));
    await started(c, run("current-note", id));
    await act(() => must(button()).click());
    expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
    expect(copiedByCommand).toEqual(["Reply of current-note."]);
    await vi.waitFor(() => expect(button()?.getAttribute("aria-label")).toBe("Copied"));
  });

  it("does not start a plain copy after a custom clipboard write was refused in an old opening", async () => {
    const { c, id } = await setup();
    const { writeText, write, fallback } = clipboard();
    const old = deferredCopy();
    write.mockReturnValueOnce(old.pending);
    vi.stubGlobal("ClipboardItem", class {});
    const restore = setStainClipSource(async () => "fixture-format-marker");
    try {
      await started(c, run("custom-note", id));
      await act(() => must(button()).click());
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(fallback).toHaveBeenCalledTimes(1); // The pre-dispatch format attempt is still current.
      await act(() => render(null, root));
      await act(old.refuse);
      expect(writeText).not.toHaveBeenCalled();
      expect(fallback).toHaveBeenCalledTimes(1);
      expect(root.textContent).not.toContain("Copied");
    } finally { restore(); old.accept(); }
  });
});

describe("a bot's mail address: Copy (audit P9)", () => {
  const clipboard = (writeText: (t: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  const button = () => root.querySelector<HTMLButtonElement>(".ag-mail-addr button");

  async function address() {
    const { c, id, toasts } = await setup();
    vi.spyOn(c, "mailStatus").mockReturnValue({ address: "scout@test.mini" } as never);
    await act(() => render(<BotMailAddress c={c} botId={id} title="Scout" />, root));
    return { c, toasts };
  }

  it("says Copied, then goes back to rest", async () => {
    const copied: string[] = [];
    clipboard(async (t) => void copied.push(t));
    await address();
    expect(button()?.getAttribute("aria-label")).toBe("Copy address");
    expect(button()?.textContent).toContain("Copy");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => { button()?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(copied).toEqual(["scout@test.mini"]);
    expect(button()?.getAttribute("aria-label")).toBe("Copied");
    expect(button()?.getAttribute("data-state")).toBe("active");
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(button()?.getAttribute("aria-label")).toBe("Copy address");
    expect(button()?.getAttribute("data-state")).toBe("idle");
  });

  it("says so when the address could not be copied, and does not claim it was", async () => {
    clipboard(async () => { throw new Error("blocked"); });
    const { toasts } = await address();
    await act(async () => { button()?.click(); });
    await settle();
    expect(button()?.getAttribute("data-state")).toBe("idle");
    expect(toasts.at(-1)).toBe("Could not copy the address. Select it and copy it yourself.");
  });
});
it("keeps one Agent recipe save with the run that started it", async () => {
  const { c, id, toasts } = await setup();
  const first = run("run_first", id, { title: "Original fixture run" });
  const second = run("run_second", id, { title: "Next fixture run" });
  await c.store.saveRun(first);
  await c.store.saveRun(second);
  type Saved = Awaited<ReturnType<typeof c.saveRecipe>>;
  let finish!: (value: Saved) => void;
  const pending = new Promise<Saved>(resolve => { finish = resolve; });
  const save = vi.spyOn(c, "saveRecipe").mockReturnValueOnce(pending).mockResolvedValue({ where: "recipes", title: "Next fixture recipe", recipeId: "new" });
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save as recipe") as HTMLButtonElement;
  try {
    await act(() => render(<RunView c={c} runId={first.id} />, root));
    await vi.waitFor(() => expect(button()).toBeTruthy());
    const action = button();
    await act(() => { action.click(); action.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: first.id }));
    await act(() => render(<RunView c={c} runId={second.id} />, root));
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe(second.title));
    await act(async () => { finish({ where: "recipes", title: "Original fixture recipe", recipeId: "old" }); await pending; });
    expect(toasts).not.toContain("Saved “Original fixture recipe” to Recipes");
    expect(root.textContent).not.toContain("Saved to Recipes");
    await act(() => { button().click(); });
    await vi.waitFor(() => expect(toasts).toContain("Saved “Next fixture recipe” to Recipes"));
    expect(save.mock.calls.map(([entry]) => entry.id)).toEqual([first.id, second.id]);
  } finally {
    finish({ where: "recipes", title: "Original fixture recipe", recipeId: "old" });
    await pending;
  }
});

it.each([{ recovered: true, move: false }, { recovered: true, move: true }, { recovered: false, move: true }])(
  "announces a pending Run Details retry without saying the run is deleted ($recovered, focus moves: $move)", async ({ recovered, move }) => {
  const { c, id, mini } = await setup();
  const fixture = run("run_retry", id, { title: "Recovered Agent run" });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const get = vi.spyOn(c.store, "getRun").mockRejectedValueOnce(new Error("Synthetic run read unavailable"))
    .mockImplementationOnce(async () => {
      await held;
      if (!recovered) throw new Error("Synthetic retry unavailable");
      return fixture;
    }).mockResolvedValue(undefined);
  const resume = vi.spyOn(c, "resumeInterrupted");
  const stop = vi.spyOn(c, "requestStop");
  const tool = vi.spyOn(mini, "invoke"), model = vi.spyOn(mini, "capStream");
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    await act(() => render(<RunView c={c} runId={fixture.id} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not read this run"));
    expect(root.textContent).not.toContain("This run is gone");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run details");
    if (!retry) throw new Error("Missing read-only Retry");
    const region = retry.parentElement;
    await act(() => { retry.focus(); retry.click(); retry.click(); });
    expect(document.activeElement).toBe(region);
    expect(get.mock.calls).toEqual([[fixture.id], [fixture.id]]);
    expect(root.querySelector('[role="status"]')?.textContent ?? "").toBe("Checking saved run details…");
    expect(root.textContent).not.toContain("Could not read this run");
    expect(retry.disabled).toBe(true);
    expect(retry.getAttribute("aria-busy")).toBe("true");
    if (move) outside.focus();
    await act(async () => { finish(); await held; });

    if (recovered) {
      await vi.waitFor(() => expect(root.textContent).toContain(fixture.title));
      expect(retry.isConnected).toBe(false);
      expect(document.activeElement).toBe(move ? outside : root.querySelector("h1"));
    } else {
      await vi.waitFor(() => expect(root.textContent).toContain("Could not read this run"));
      expect(retry.disabled).toBe(false);
      expect(document.activeElement).toBe(outside);
    }
    expect(get.mock.calls).toEqual([[fixture.id], [fixture.id]]);
    expect(resume).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(tool).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    await act(() => render(<RunView c={c} runId="really-missing" />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("This run is gone"));
    expect(root.textContent).not.toContain("Could not read this run");
  } finally { outside.remove();
    if (move) outside.focus();
    await act(async () => { finish(); await held; });
  }
});

it("retries only the exact Agent run Activity read when its receipt is unavailable", async () => {
  const { c, id } = await setup();
  const activity = vi.spyOn(c.mini.activity, "list");
  activity.mockRejectedValueOnce(new Error("Synthetic Activity read unavailable"));
  let release = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  activity.mockImplementation(async () => {
    await pending;
    return [
      { id: "this-event", task: "activity-retry", at: 5, summary: "Recovered fixture event", result: "ok" },
      { id: "other-event", task: "other-run", at: 6, summary: "Other run must stay hidden", result: "ok" },
    ] as never;
  });
  await started(c, run("activity-retry", id));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not load this run’s activity"));
  expect(root.textContent).toContain("Tidy my notes");
  const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run activity");
  if (!retry) throw new Error("Missing Activity Retry");
  retry.focus();
  try {
    await act(() => { retry.click(); retry.click(); });
    expect(activity).toHaveBeenCalledTimes(2);
    expect([...root.querySelectorAll('[role="status"]')].map(el => el.textContent)).toContain("Checking this run’s activity…");
    expect(root.textContent).not.toContain("Could not load this run’s activity");
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
  } finally {
    await act(async () => { release(); await pending; });
  }
  await vi.waitFor(() => expect(root.textContent).toContain("Recovered fixture event"));
  expect(root.textContent).not.toContain("Other run must stay hidden");
  expect(root.textContent).not.toContain("Checking this run’s activity");
  expect(activity.mock.calls).toEqual([[{ actor: "agent:activity-retry", limit: 100 }], [{ actor: "agent:activity-retry", limit: 100 }]]);
});

it.each(["network_error", "forbidden"] as const)("qualifies earlier Activity evidence when a refresh returns %s", async (code) => {
  const { c, id } = await setup();
  const original = run("activity-retained", id);
  const event = (summary: string, task = original.id) => ({ id: summary, summary, task, at: 5, result: "ok" as const });
  const activity = vi.spyOn(c.mini.activity, "list")
    .mockResolvedValueOnce([event("Earlier confirmed activity")] as never)
    .mockRejectedValueOnce(new MiniApiError(code, "Fixture read failed", code === "forbidden" ? 403 : 0))
    .mockResolvedValue([event("Latest confirmed activity"), event("Unrelated activity", "another-run")] as never);
  await started(c, original);
  await vi.waitFor(() => expect(root.textContent).toContain("Earlier confirmed activity"));

  // The open run receives a new recorded step, so its existing activity reader refreshes.
  const later: Run = { ...original, steps: [{ kind: "model", id: "new-step", title: "Observed step", status: "ok", startedAt: 2 }] };
  await c.store.saveRun(later);
  await act(() => { c.set({ runs: { ...c.state.runs, [later.id]: later } }); });
  const retry = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry run activity");
  await vi.waitFor(() => expect(retry()).toBeTruthy());
  if (code === "forbidden") {
    expect(root.textContent).not.toContain("Earlier confirmed activity");
    expect(root.textContent).toContain("Could not load this run’s activity");
    return;
  }
  expect(root.textContent).toContain("Earlier confirmed activity");
  expect(root.textContent).toContain("Showing the last confirmed activity.");
  await act(async () => { const retryButton = must(retry()); retryButton.click(); retryButton.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Latest confirmed activity"));
  expect(root.textContent).not.toContain("Earlier confirmed activity");
  expect(root.textContent).not.toContain("Unrelated activity");
  expect(retry()).toBeUndefined();
  expect(activity.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ actor: "agent:activity-retained", limit: 100 }]));
});

it("serializes competing recovery choices in the Agent Run details", async () => {
  const { c, id } = await setup();
  const original = run("interrupted-original", id, { title: "First interrupted run", status: "interrupted" });
  const next = run("interrupted-next", id, { title: "Next interrupted run", status: "interrupted" });
  await c.store.saveRun(next);
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(held);
  const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
  const button = (label: string) => {
    const el = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!el) throw new Error(`Missing ${label}`);
    return el;
  };
  try {
    await started(c, original);
    const retry = button("Resume");
    const forget = button("Discard");
    await act(() => { retry.click(); forget.click(); retry.click(); });
    expect(resume).toHaveBeenCalledExactlyOnceWith(original.id);
    expect(discard).not.toHaveBeenCalled();
    expect(button("Resuming…").disabled).toBe(true);
    expect(button("Discard").disabled).toBe(true);
    await act(() => render(<RunView c={c} runId={next.id} />, root));
    await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe(next.title));
    await act(() => button("Discard").click());
    expect(discard).toHaveBeenCalledExactlyOnceWith(next.id);
    await act(async () => { finish(); await held; });
    expect(resume).toHaveBeenCalledTimes(1);
  } finally { finish(); }
});

const recoveryButton = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);

it.each([
  ["Resume", "Could not confirm that this run resumed."],
  ["Discard", "Could not confirm that this run was discarded."],
] as const)("reports unconfirmed interrupted recovery for %s in the current Run Details", async (choice, message) => {
  const { c, id } = await setup();
  const r = run("unconfirmed-recovery", id, { status: "interrupted" });
  await started(c, r);
  const read = vi.spyOn(c.store, "getRun").mockRejectedValueOnce(new Error("Synthetic recovery preflight read unavailable"));
  const resume = vi.spyOn(c, "resumeInterrupted");
  const discard = vi.spyOn(c, "discardInterrupted");
  const save = vi.spyOn(c.store, "saveRun");
  const model = vi.spyOn(c.mini, "capStream");
  const invoke = vi.spyOn(c.mini, "invoke");
  await act(async () => must(recoveryButton(choice)).click());
  await vi.waitFor(() => expect(c.state.error).toContain("Synthetic recovery preflight read unavailable"));
  await vi.waitFor(() => expect(recoveryButton(choice)?.disabled).toBe(false));
  expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain(message);
  expect(root.textContent).not.toContain("Synthetic recovery preflight read unavailable");
  expect(read.mock.calls[0]).toEqual([r.id]);
  expect(choice === "Resume" ? resume : discard).toHaveBeenCalledExactlyOnceWith(r.id);
  expect(choice === "Resume" ? discard : resume).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(model).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it("does not show an unconfirmed interrupted recovery from a replaced run", async () => {
  const { c, id } = await setup();
  const old = run("old-unconfirmed", id, { title: "Original interrupted run", status: "interrupted" });
  const next = run("next-interrupted", id, { title: "Replacement interrupted run", status: "interrupted" });
  await c.store.saveRun(next);
  let finish!: (result: "unconfirmed") => void;
  const pending = new Promise<"unconfirmed">(resolve => { finish = resolve; });
  const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(pending);
  await started(c, old);
  await act(() => must(recoveryButton("Resume")).click());
  await act(() => render(<RunView c={c} runId={next.id} />, root));
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe(next.title));
  await act(async () => { finish("unconfirmed"); await pending; });
  expect(root.textContent).not.toContain("Could not confirm that this run resumed.");
  expect(recoveryButton("Resume")?.disabled).toBe(false);
  expect(resume).toHaveBeenCalledExactlyOnceWith(old.id);
});

it("does not treat an unrelated chat error as an unconfirmed interrupted recovery", async () => {
  const { c, id } = await setup();
  const r = run("settled-recovery", id, { status: "interrupted" });
  const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
  await started(c, r);
  await act(() => c.set({ error: "Unrelated synthetic chat error" }));
  await act(async () => must(recoveryButton("Discard")).click());
  expect(root.textContent).not.toContain("Could not confirm that this run was discarded.");
  expect(root.textContent).not.toContain("Unrelated synthetic chat error");
  expect(discard).toHaveBeenCalledExactlyOnceWith(r.id);
});

it.each([
  { field: "account", control: "Pause" },
  { field: "project", control: "Hand back" },
] as const)("retires live Run Details controls after $field changes and a repaint", async ({ field, control }) => {
  const { c, id, announceContext } = await setup();
  const scope = { account: "fixture-account", org: "fixture-org", project: "fixture-project" };
  Object.assign(c.mini.context, scope);
  const r = run("live-scope-retirement", id, { status: "running", startedAt: Date.now(), endedAt: undefined,
    ...(control === "Hand back" ? { paused: true, takenOver: true } : {}) });
  const liveControl = control === "Pause" ? vi.spyOn(c, "requestPause").mockResolvedValue()
    : vi.spyOn(c, "handBack").mockResolvedValue();
  const stop = vi.spyOn(c, "requestStop").mockResolvedValue();
  const model = vi.spyOn(c.mini, "capStream"), invoke = vi.spyOn(c.mini, "invoke");
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  await started(c, r);
  const old = must(button(control));
  const oldStop = must(button("Stop"));
  await act(() => {
    Object.assign(c.mini.context, { [field]: "other-" + field });
    announceContext();
    old.click(); oldStop.click();
  });
  // A repaint must not make fresh handlers for the old run in the newly selected scope.
  await act(() => { button(control)?.click(); button("Stop")?.click(); });
  expect(liveControl).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Reopen this run before controlling it.");
  expect(button(control)).toBeUndefined();
  expect(button("Stop")).toBeUndefined();

  await act(() => { Object.assign(c.mini.context, scope); announceContext(); old.click(); oldStop.click(); });
  expect(liveControl).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  expect(button(control)).toBeUndefined();
  expect(button("Stop")).toBeUndefined();

  await act(() => render(null, root));
  await started(c, r);
  await act(async () => { must(button(control)).click(); });
  await act(async () => { must(button("Stop")).click(); });
  expect(liveControl).toHaveBeenCalledExactlyOnceWith(r.id);
  expect(stop).toHaveBeenCalledExactlyOnceWith(r.id);
  expect(root.textContent).not.toContain("Reopen this run before controlling it.");
  expect(model).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it("does not carry an already sent Stop result into a retired live Run Details opening", async () => {
  const { c, id, announceContext } = await setup();
  const scope = { account: "fixture-account", org: "fixture-org", project: "fixture-project" };
  Object.assign(c.mini.context, scope);
  const r = run("known-stop-request", id, { status: "waiting", startedAt: Date.now(), endedAt: undefined });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const stop = vi.spyOn(c, "requestStop").mockReturnValueOnce(held);
  try {
    await started(c, r);
    const button = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Stop"));
    await act(() => button.click());
    expect(root.textContent).toContain("Requesting stop…");
    await act(() => {
      Object.assign(c.mini.context, { project: "other-project" }); announceContext();
      Object.assign(c.mini.context, scope); announceContext();
    });
    await act(async () => { finish(); await held; });
    expect(root.textContent).not.toContain("Stop requested.");
    expect(stop).toHaveBeenCalledExactlyOnceWith(r.id);
  } finally { finish(); }
});

it.each(["account", "project"] as const)("does not dispatch an old recovery control after %s changes before repaint", async (field) => {
  const { c, id, announceContext } = await setup();
  Object.assign(c.mini.context, { account: "fixture-account", org: "fixture-org", project: "fixture-project" });
  const r = run("scope-interrupted", id, { status: "interrupted" });
  const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
  const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
  await started(c, r);
  const oldResume = must(recoveryButton("Resume"));
  const oldDiscard = must(recoveryButton("Discard"));
  expect(oldResume).toBeDefined();
  expect(oldDiscard).toBeDefined();
  await act(async () => {
    Object.assign(c.mini.context, { [field]: `other-${field}` });
    oldResume.click(); oldDiscard.click();
    announceContext();
  });
  expect(resume).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  expect(root.textContent).toContain("Reopen this run before resuming or discarding it.");
});

it("keeps an interrupted recovery view retired when the same project is restored without reopening", async () => {
  const { c, id, announceContext } = await setup();
  Object.assign(c.mini.context, { account: "fixture-account", org: "fixture-org", project: "fixture-project" });
  const r = run("returned-interrupted", id, { status: "interrupted" });
  const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
  const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
  await started(c, r);
  const oldResume = must(recoveryButton("Resume"));
  const oldDiscard = must(recoveryButton("Discard"));
  await act(async () => {
    Object.assign(c.mini.context, { project: "other-project" });
    announceContext();
    Object.assign(c.mini.context, { project: "fixture-project" });
    announceContext();
    oldResume.click(); oldDiscard.click();
  });
  expect(resume).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  expect(recoveryButton("Resume")).toBeUndefined();
  expect(recoveryButton("Discard")).toBeUndefined();
  await act(() => render(null, root));
  await started(c, r);
  await act(async () => { must(recoveryButton("Discard")).click(); });
  expect(discard).toHaveBeenCalledExactlyOnceWith(r.id);
});

it("does not dispatch an old recovery control when the same run is no longer interrupted", async () => {
  const { c, id } = await setup();
  const r = run("observed-completed", id, { status: "interrupted" });
  const resume = vi.spyOn(c, "resumeInterrupted").mockResolvedValue();
  const discard = vi.spyOn(c, "discardInterrupted").mockResolvedValue();
  await started(c, r);
  const oldResume = must(recoveryButton("Resume"));
  const oldDiscard = must(recoveryButton("Discard"));
  await act(async () => {
    c.set({ runs: { ...c.state.runs, [r.id]: { ...r, status: "done" } } });
    oldResume.click(); oldDiscard.click();
  });
  expect(resume).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
});
