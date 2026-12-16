// @vitest-environment happy-dom
// A run started in one view (the side panel) and then opened in another (the full view, "Open in full view"): the second
// view has no session of its own there, yet the chat is running. Its composer and toolbar show the run as running, with a
// Stop that reaches the owner through the cross-view stop flag (`requestStop`, which the owner's live sync acts on), and
// a new message waits instead of starting a second run the store would refuse.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { K } from "../src/core/store";
import type { Conversation, Run, RunOptions } from "../src/core/types";
import { Controller, foreignLiveRun, foreignRunWords, runOwnerView, type ForeignRun } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";
import { Chat } from "../src/ui/Chat";

// ---- the pure rule

const conv = (patch: Partial<Conversation> = {}): Conversation => ({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history: [], lastRunId: "r1", lastStatus: "running", ...patch });
const run = (patch: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "c1", status: "running", startedAt: 1, ...patch }) as Run;
const idle = { running: false, queue: [] } as never;

describe("foreignLiveRun", () => {
  it("is the open chat's going run when this view has no session running there", () => {
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run() }, session: idle, sessions: {} }, 10)).toEqual({ runId: "r1", status: "running", stale: false });
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run({ status: "waiting" }) }, session: idle }, 10)?.status).toBe("waiting");
    // Not read yet: the chat's own status says it goes.
    expect(foreignLiveRun({ conv: conv({ lastStatus: "waiting" }), runs: {}, session: idle }, 10)?.status).toBe("waiting");
  });

  it("is nothing for this view's own run, a finished run, or no chat", () => {
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run() }, session: { running: true, queue: [] } as never }, 10)).toBeUndefined();
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run() }, session: idle, sessions: { c1: { running: true, queue: [] } as never } }, 10)).toBeUndefined();
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run({ status: "interrupted" }) }, session: idle }, 10)).toBeUndefined();
    expect(foreignLiveRun({ conv: conv({ lastStatus: "done" }), runs: {}, session: idle }, 10)).toBeUndefined();
    expect(foreignLiveRun({ conv: undefined, runs: {}, session: idle }, 10)).toBeUndefined();
  });

  it("is stale once its owner has not reported for longer than an owner is given", () => {
    const beat = (heartbeatAt: number) => run({ resume: { heartbeatAt } as Run["resume"] });
    expect(foreignLiveRun({ conv: conv(), runs: { r1: beat(1_000) }, session: idle }, 20_000)?.stale).toBe(false);
    expect(foreignLiveRun({ conv: conv(), runs: { r1: beat(1_000) }, session: idle }, 40_000)?.stale).toBe(true);
  });
});

// ---- which view owns it, and how that is said

describe("runOwnerView", () => {
  type Point = NonNullable<Run["resume"]>;
  const point = (patch: Partial<Omit<Point, "options">> & { options?: Partial<RunOptions> }) => ({ heartbeatAt: 1, generation: 0, ...patch }) as Point;
  it("reads the first owner's view from the options it saved on the checkpoint", () => {
    expect(runOwnerView(run({ origin: "ui", resume: point({ options: { ownerView: "panel" } }) }))).toBe("panel");
    expect(runOwnerView(run({ origin: "ui", resume: point({ options: { ownerView: "main" } }) }))).toBe("main");
  });

  it("is the background for Remote's headless worker, with or without a checkpoint", () => {
    expect(runOwnerView(run({ origin: "worker", resume: point({ options: { origin: "worker" } }) }))).toBe("worker");
    expect(runOwnerView(run({ origin: "worker" }))).toBe("worker");
  });

  it("prefers what the current owner wrote beside its heartbeat", () => {
    expect(runOwnerView(run({ origin: "ui", resume: point({ generation: 2, ownerView: "main", options: { ownerView: "panel" } }) }))).toBe("main");
  });

  it("is not known for older records, other writers, or a later owner that did not say", () => {
    expect(runOwnerView(undefined)).toBeUndefined();
    expect(runOwnerView(run({ origin: "ui" }))).toBeUndefined();
    expect(runOwnerView(run({ origin: "ui", resume: point({ options: {} }) }))).toBeUndefined();
    // Taken over since (a higher generation): the first owner's word is not taken for the view that runs it now.
    expect(runOwnerView(run({ origin: "ui", resume: point({ generation: 1, options: { ownerView: "panel" } }) }))).toBeUndefined();
  });

  it("goes on the foreign run, only when known", () => {
    const r = run({ origin: "ui", resume: point({ heartbeatAt: 5, options: { ownerView: "panel" } }) });
    expect(foreignLiveRun({ conv: conv(), runs: { r1: r }, session: idle }, 10)).toEqual({ runId: "r1", status: "running", stale: false, ownerView: "panel" });
    expect(foreignLiveRun({ conv: conv(), runs: { r1: run() }, session: idle }, 10)).not.toHaveProperty("ownerView");
  });
});

describe("foreignRunWords", () => {
  it("names the side panel, the full view, the background, or another view", () => {
    expect(foreignRunWords("panel").running).toBe("This task is running in the side panel. Send once it ends, or stop it.");
    expect(foreignRunWords("main").running).toBe("This task is running in the full view. Send once it ends, or stop it.");
    expect(foreignRunWords("worker").running).toBe("This task is running in the background. Send once it ends, or stop it.");
    expect(foreignRunWords(undefined).running).toBe("This task is running in another view. Send once it ends, or stop it.");
  });

  it("keeps each state's meaning, with only the place changed", () => {
    // Waiting for the person: every view shows the request card in its thread, so the words never send them elsewhere.
    for (const v of ["panel", "main", "worker", undefined] as const) {
      expect(foreignRunWords(v).waiting).toBe("This task is waiting for your answer above. Send once it ends, or stop it.");
    }
    expect(foreignRunWords("main").stopping).toBe("Asked the full view to stop this task. It ends at that view’s next look.");
    expect(foreignRunWords(undefined).stopping).toBe("Asked the other view to stop this task. It ends at that view’s next look.");
    expect(foreignRunWords("panel").stale).toMatch(/^The side panel that ran this task stopped responding\. Mini marks it interrupted shortly/);
    expect(foreignRunWords(undefined).stale).toMatch(/^The view that ran this task stopped responding\./);
    expect(foreignRunWords("main").sendTitle).toBe("This task is running in the full view. Send once it ends, or stop it first");
    expect(foreignRunWords(undefined).sendTitle).toBe("This task is running in another view. Send once it ends, or stop it first");
  });

  it("never names the viewer's own kind of view: a run of another side panel runs in another window", () => {
    expect(foreignRunWords("panel", "panel").running).toBe("This task is running in another window. Send once it ends, or stop it.");
    expect(foreignRunWords("main", "main").stopTitle).toBe("Stop the task running in another window");
    expect(foreignRunWords("panel", "panel").stopping).toBe("Asked the other window to stop this task. It ends at that view’s next look.");
    expect(foreignRunWords("panel", "main").running).toBe("This task is running in the side panel. Send once it ends, or stop it.");
    expect(foreignRunWords("main", "panel").running).toBe("This task is running in the full view. Send once it ends, or stop it.");
    expect(foreignRunWords("worker", "panel").running).toBe("This task is running in the background. Send once it ends, or stop it.");
    for (const here of ["panel", "main"] as const) {
      for (const w of Object.values(foreignRunWords(here, here))) expect(w).not.toMatch(here === "panel" ? /side panel/ : /full view/);
    }
  });

  it("is plain sentence case: no exclamation marks", () => {
    for (const v of ["panel", "main", "worker", undefined] as const) {
      for (const w of Object.values(foreignRunWords(v))) {
        expect(w).not.toMatch(/!/);
        expect(w.charAt(0)).toBe(w.charAt(0).toUpperCase());
      }
    }
  });
});

// ---- the composer

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

function stub(foreign: ForeignRun | undefined) {
  return {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, consumePrefill: () => {},
    reviewContext: vi.fn(async () => {}), set: vi.fn(), mini: { ui: { toast: () => {} } },
    foreignRun: () => foreign, stopOpenRun: vi.fn(async () => {}), stop: vi.fn(), send: vi.fn(async () => true),
  };
}
const state = (o: Record<string, unknown> = {}) => ({ conv: { id: "c1", items: [] }, session: { running: false, queue: [] }, skills: [], models: [{ id: "m" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", runs: {}, convs: [], ...o });
async function show(foreign: ForeignRun | undefined, s = state(), compact = false) {
  const c = stub(foreign);
  await act(async () => { render(<Composer c={c as never} s={s as never} compact={compact} />, root); });
  return c;
}
async function type(v: string) {
  const ta = root.querySelector("textarea");
  if (!ta) throw new Error("no textarea");
  await act(() => { ta.value = v; ta.dispatchEvent(new Event("input", { bubbles: true })); });
}
const button = (name: string) => root.querySelector<HTMLButtonElement>(`.bar button[aria-label="${name}"]`);

describe("the composer on a run another view owns", () => {
  it("shows the run as running: a note, Stop beside Send, and no idle placeholder", async () => {
    const c = await show({ runId: "r1", status: "running", stale: false });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toBe("This task is running in another view. Send once it ends, or stop it.");
    const stop = button("Stop");
    expect(stop?.classList.contains("stop")).toBe(true);
    expect(stop?.nextElementSibling?.getAttribute("aria-label")).toBe("Send");
    expect(root.querySelector("textarea")?.placeholder).toBe("Write your next message; it can go once this task ends");
    await act(() => { stop?.click(); });
    expect(c.stopOpenRun).toHaveBeenCalledTimes(1);
    expect(c.stop).not.toHaveBeenCalled();
  });

  it("keeps a typed draft but does not send it, and offers no Review context, while the other view's run goes", async () => {
    const c = await show({ runId: "r1", status: "running", stale: false });
    await type("And the recipes?");
    const send = button("Send");
    expect(send?.disabled).toBe(true);
    expect(send?.title).toBe("This task is running in another view. Send once it ends, or stop it first");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Review context")).toBe(false);
    expect(root.querySelector("textarea")?.value).toBe("And the recipes?");
    expect(c.send).not.toHaveBeenCalled();
  });

  it("says when it waits for the person, and reads Stopping once a stop was asked", async () => {
    await show({ runId: "r1", status: "waiting", stale: false });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toMatch(/is waiting for you/);
    await show({ runId: "r1", status: "running", stale: false }, state({ foreignStop: "r1" }));
    const stopping = button("Stopping");
    expect(stopping?.disabled).toBe(true);
    expect(root.querySelector("[data-foreign-run]")?.getAttribute("data-foreign-run")).toBe("stopping");
  });

  it("names the view that runs it in the note, Send's title and Stop's title", async () => {
    await show({ runId: "r1", status: "running", stale: false, ownerView: "panel" });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toBe("This task is running in the side panel. Send once it ends, or stop it.");
    expect(button("Stop")?.title).toBe("Stop the task running in the side panel");
    await type("And the recipes?");
    expect(button("Send")?.title).toBe("This task is running in the side panel. Send once it ends, or stop it first");
    await show({ runId: "r1", status: "waiting", stale: false, ownerView: "main" });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toBe("This task is waiting for your answer above. Send once it ends, or stop it.");
    await show({ runId: "r1", status: "running", stale: false, ownerView: "worker" });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toBe("This task is running in the background. Send once it ends, or stop it.");
    await show({ runId: "r1", status: "running", stale: true, ownerView: "panel" });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toMatch(/^The side panel that ran this task stopped responding/);
  });

  it("in a side panel, says a run of another side panel runs in another window, never in the side panel", async () => {
    const c = { ...stub({ runId: "r1", status: "running", stale: false, ownerView: "panel" }), init: { view: { id: "panel" } } };
    await act(async () => { render(<Composer c={c as never} s={state() as never} compact placeholder="Ask the agent" />, root); });
    expect(root.querySelector("[data-foreign-run]")?.textContent).toBe("This task is running in another window. Send once it ends, or stop it.");
    expect(button("Stop")?.title).toBe("Stop the task running in another window");
  });

  it("offers no Stop when the owning view is gone (nobody would act on it), and says so", async () => {
    await show({ runId: "r1", status: "running", stale: true });
    expect(button("Stop")).toBeNull();
    expect(root.querySelector("[data-foreign-run]")?.textContent).toMatch(/stopped responding/);
  });

  it("the compact composer (the side panel) shows the same, over its own placeholder", async () => {
    const c = stub({ runId: "r1", status: "running", stale: false });
    await act(async () => { render(<Composer c={c as never} s={state() as never} compact placeholder="Ask the agent" />, root); });
    expect(button("Stop")).not.toBeNull();
    expect(root.querySelector("textarea")?.placeholder).toBe("Write your next message; it can go once this task ends");
  });

  it("is the usual idle composer when nothing runs, and the usual Stop for this view's own run", async () => {
    await show(undefined);
    expect(button("Stop")).toBeNull();
    expect(root.querySelector("[data-foreign-run]")).toBeNull();
    const c = await show(undefined, state({ session: { running: true, queue: [] } }));
    await act(() => { button("Stop")?.click(); });
    expect(c.stop).toHaveBeenCalledTimes(1);
    expect(c.stopOpenRun).not.toHaveBeenCalled();
  });
});

// ---- two controllers on one storage: the panel runs, the full view stops it

function host(kv: Map<string, unknown>, gate: Promise<void>) {
  return {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (c === "storage.kv" && op === "compareExchange" && arg) {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* () {
      await gate;
      yield { type: "text", text: "Done." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = (view: string) => ({ settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: view, instance: view, slot: "pane" }, context: { workspace: "local:w" }, theme: "light" }) as never;
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!ok()) throw new Error(`timed out waiting for ${what}`);
};

describe("Controller: a run owned by another view", () => {
  it("is foreign in the full view, refuses a new message there, and its Stop reaches the panel that runs it", async () => {
    const kv = new Map<string, unknown>();
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const panel = new Controller(host(kv, gate) as never, init("panel"));
    await panel.load({ openLast: false });
    await panel.send("Which recipes have never run?");
    await until(() => panel.state.session.running && !!panel.state.session.runId && !!panel.state.conv, "the panel's run");
    const id = panel.state.conv?.id;
    if (!id) throw new Error("no chat");
    const runId = panel.state.session.runId;
    if (!runId) throw new Error("no run id");
    expect(panel.foreignRun()).toBeUndefined(); // its own run

    const full = new Controller(host(kv, gate) as never, init("main"));
    await full.load({ openLast: false });
    expect(await full.open(id)).toBe(true);
    expect(full.state.session.running).toBe(false);
    // The panel said on its run's checkpoint which view runs it, so the full view can name it.
    const stored = kv.get(K.run(runId)) as Run | undefined;
    expect(stored?.resume?.options?.ownerView).toBe("panel");
    expect(full.foreignRun()).toMatchObject({ runId, stale: false, ownerView: "panel" });

    // A new message is not sent into the running chat; nothing new is started there.
    const runsBefore = Object.keys(full.state.runs).length;
    expect(await full.send("And the notes?")).toBe(false);
    expect(full.state.error).toBe("This task is running in the side panel. Wait for it to finish, or stop it, then send.");
    expect(full.state.session.running).toBe(false);
    expect(Object.keys(full.state.runs).length).toBe(runsBefore);

    // Stop: the flag the owner's live sync reads, and the full view says it asked.
    await full.stopOpenRun();
    expect(kv.get(K.stop(runId))).toBeTruthy();
    expect(full.state.foreignStop).toBe(runId);
    // The panel's sync acts on it: its run stops.
    await panel.sync_forTest();
    await until(() => !panel.state.session.running, "the panel's run to stop");
    expect(kv.has(K.stop(runId))).toBe(false);
    release();
    panel.dispose();
    full.dispose();
  });

  it("stops this view's own run through its own session, never through the flag", async () => {
    const kv = new Map<string, unknown>();
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const c = new Controller(host(kv, gate) as never, init("main"));
    await c.load({ openLast: false });
    await c.send("A task");
    await until(() => c.state.session.running && !!c.state.session.runId, "the run");
    const runId = c.state.session.runId;
    if (!runId) throw new Error("no run id");
    expect((kv.get(K.run(runId)) as Run | undefined)?.resume?.options?.ownerView).toBe("main");
    const req = vi.spyOn(c, "requestStop");
    await c.stopOpenRun();
    expect(req).not.toHaveBeenCalled();
    await until(() => !c.state.session.running, "the run to stop");
    expect(kv.has(K.stop(runId))).toBe(false);
    release();
    c.dispose();
  });
});

// A different view's run is already saved. No model or session is started to simulate its progress.
it.each(["reply tail", "reply before thinking", "owner heartbeat"] as const)(
  "refreshes a saved foreign run when only its %s changes", async change => {
    const kv = new Map<string, unknown>();
    const mini = host(kv, Promise.resolve());
    const stream = vi.fn(mini.capStream);
    mini.capStream = stream;
    const c = new Controller(mini as never, init("main"));
    const savedChat = conv({ items: [{ id: "fixture-item", kind: "run", runId: "r1", at: 1 }] });
    const now = Date.now();
    const tokens = { inputTokens: 0, outputTokens: 0 };
    const initial = run({
      title: "Fixture task", prompt: "Read the fixture", origin: "ui", mode: "read", research: false,
      maxSteps: 1, steps: [], tokens, sources: [], grantsUsed: [],
      segments: [{ type: "text", text: "Fixture first words." },
        ...(change === "reply before thinking" ? [{ type: "thinking" as const, text: "Fixture notes" }] : [])],
      resume: { runId: "r1", conversationId: "c1", ownerId: "panel-fixture", generation: 0, ownerView: "panel",
        heartbeatAt: change === "owner heartbeat" ? now - 60_000 : now,
        historyLength: 0, stepIndex: 0, segmentIndex: 0, tokens },
    });
    const savedRun = structuredClone(initial);
    if (change === "owner heartbeat") {
      if (!savedRun.resume) throw new Error("missing resume");
      savedRun.resume.heartbeatAt = now;
    } else savedRun.segments[0] = { type: "text", text: "Fixture first words. New saved reply." };
    const reopen = vi.spyOn(c, "open");
    try {
      await c.store.saveConversation(savedChat);
      kv.set(K.run("r1"), structuredClone(initial));
      c.set({ ready: true, chatListRead: undefined, conv: savedChat, convs: await c.store.listConversations(), runs: { r1: initial } });
      await act(() => render(<Chat c={c} />, root));
      expect(root.textContent).toContain("Fixture first words.");
      expect(c.foreignRun()?.stale).toBe(change === "owner heartbeat");
      await act(async () => {
        kv.set(K.run("r1"), structuredClone(savedRun));
        expect(await c.sync_forTest()).toBe(true);
      });
      if (change === "owner heartbeat") expect(c.foreignRun()?.stale).toBe(false);
      else await vi.waitFor(() => expect(root.textContent).toContain("New saved reply."));
      expect(c.state.runs.r1).toEqual(savedRun);
      const current = c.state.runs.r1;
      expect(await c.sync_forTest()).toBe(false);
      expect(c.state.runs.r1).toBe(current);
      expect(reopen).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      c.dispose();
    }
  },
);
