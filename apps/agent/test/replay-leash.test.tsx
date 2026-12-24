// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): a rewind tells Trust. When the person takes a step back, the Agent names the
// steps that actually went back to the host (`actions.invoke/rewound`, one call per run), so a lasting yes that let one of
// them run without asking asks every time again (TRUST-HOST.md Part 4). Each confirm says so before the press; a note under
// the chat says so after, only when Trust shortened a line. Nothing is told for a step that did not go back, for the
// checkpoint picker's rewinds, or with the lab off, and a host that can't answer changes nothing about the take-back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LeashRewoundBody } from "@mini/types";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { snapshotLabel } from "../src/core/replay";
import { LEASH_BEFORE, LEASH_TASKS_MAX, leashHeadline, leashLedgerParams, leashOpenLabel, leashSub, reportRewound, rewoundBodies, stepsOfApps, stepsOfFiles } from "../src/core/replay-leash";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { ReplayPanel } from "../src/ui/Replay";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

/** The parts of a capability call's argument this stub reads. */
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
interface EditorInput { path: string; content: string }
interface InvokeArg { action: string; input: EditorInput }

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
/** What the host answers to `actions.invoke/rewound`: set per test. */
let trustAnswer: (body: LeashRewoundBody) => unknown = () => ({ shortened: [], touched: [] });

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const files = new Map<string, string>();
  const writes: [string, unknown][] = [];
  const rewound: LeashRewoundBody[] = [];
  const opened: unknown[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string, input: EditorInput) => {
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(cb);
      return () => must(listeners.get(ev), "listeners").delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, raw: unknown) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const arg = raw as KvSwap;
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
      if (cap === "actions.invoke" && op === "rewound") { rewound.push(raw as LeashRewoundBody); return trustAnswer(raw as LeashRewoundBody); }
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(spec: unknown) { opened.push(spec); } },
    invoke,
  };
  return { mini, files, writes, rewound, opened };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
// r2 rewrote src/a.ts ("v1" → "v2") in w1, then src/b.ts ("b1" → "b2") in w2.
const snapA = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const snapB = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, beforeContent: "b1", afterContent: "b2", at: 20 };
const runs = () => [
  run("r1"),
  run("r2", [
    tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
    tool("w2", "editor.write.v1", { title: "Edit b.ts", risk: "write_local", input: { path: "src/b.ts" }, startedAt: 2000, endedAt: 2500 }),
  ]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapA, snapB] }],
  ...o,
});

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
  const s = stub(settings);
  s.files.set("src/a.ts", "v2");
  s.files.set("src/b.ts", "b2");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };


const toasts = () => document.querySelector<HTMLElement>(".mini-toasts");
beforeEach(() => { trustAnswer = () => ({ shortened: [], touched: [] }); });

describe("Replay tells Trust: the pure parts", () => {
  it("groups the steps by run, names each action once, and leaves out what is not a plain action", () => {
    const bodies = rewoundBodies([
      { task: "r2", action: "editor.write.v1" }, { task: "r2", action: "editor.write.v1" }, { task: "r2", action: "notes.create.v1" },
      { task: "r1", action: "notes.delete.v1" }, { task: "r1", action: "local_agent.edit" }, { task: "", action: "x.y.v1" },
      { task: "r3", action: "bad action id" }, { task: "x".repeat(201), action: "a.b.v1" },
    ]);
    expect(bodies).toEqual([{ task: "r2", actions: ["editor.write.v1", "notes.create.v1"] }, { task: "r1", actions: ["notes.delete.v1"] }]);
    const many = rewoundBodies(Array.from({ length: LEASH_TASKS_MAX + 5 }, (_, i) => ({ task: `r${i}`, action: "a.b.v1" })));
    expect(many).toHaveLength(LEASH_TASKS_MAX);
  });

  it("finds the run of each copy that went back from the chat's checkpoints, and never guesses one", () => {
    const conv = chat();
    const stray = { ...snapA, at: 99 };
    expect(stepsOfFiles(conv, [snapA, snapB, stray], ["src/a.ts"], snapshotLabel)).toEqual([{ task: "r2", action: "editor.write.v1" }]);
    expect(stepsOfFiles(conv, [snapA, snapB], [], snapshotLabel)).toEqual([]);
    expect(stepsOfFiles(conv, [stray], ["src/a.ts"], snapshotLabel)).toEqual([]);
  });

  it("names a step taken back through its app by the action it called, never a dry run", () => {
    const rs = { r2: run("r2", [tool("n1", "notes.create.v1"), tool("n2", "notes.create.v1", { simulated: true })]) };
    expect(stepsOfApps(rs, [{ scope: { step: { runId: "r2", stepId: "n1" } } }, { scope: { step: { runId: "r2", stepId: "n2" } } }, { scope: { step: { runId: "rX", stepId: "n1" } } }]))
      .toEqual([{ task: "r2", action: "notes.create.v1" }]);
  });

  it("counts each line once, and says nothing when every call failed or there was nothing to tell", async () => {
    const calls: LeashRewoundBody[] = [];
    const r = await reportRewound(async (b) => { calls.push(b); return b.task === "r1" ? { shortened: ["rule:a"], touched: ["req:t"] } : { shortened: ["rule:a"], touched: ["rule:b"] }; },
      [{ task: "r1", action: "a.b.v1" }, { task: "r2", action: "a.b.v1" }]);
    expect(calls.map((c) => c.task)).toEqual(["r1", "r2"]);
    expect(r).toEqual({ shortened: 1, touched: 2, lines: ["rule:a"] });
    expect(await reportRewound(async () => { throw new Error("no such op"); }, [{ task: "r1", action: "a.b.v1" }])).toBeUndefined();
    expect(await reportRewound(async () => ({}), [])).toBeUndefined();
    // One run failing does not lose what another run's call said.
    expect(await reportRewound(async (b) => { if (b.task === "r1") throw new Error("x"); return { shortened: ["rule:z"] }; }, [{ task: "r1", action: "a.b.v1" }, { task: "r2", action: "a.b.v1" }]))
      .toEqual({ shortened: 1, touched: 0, lines: ["rule:z"] });
  });

  it("speaks plainly, in sentence case, without dashes", () => {
    expect(leashHeadline({ shortened: 0, touched: 3, lines: [] })).toBeUndefined();
    expect(leashHeadline({ shortened: 1, touched: 0, lines: [] })).toBe("A lasting yes now asks every time again");
    expect(leashHeadline({ shortened: 2, touched: 0, lines: [] })).toBe("2 lasting yeses now ask every time again");
    const texts = [LEASH_BEFORE, leashSub({ shortened: 1 }), leashSub({ shortened: 2 }), leashSub({ shortened: 1, lines: ["rule:a"] }), leashOpenLabel({ shortened: 1 }), leashOpenLabel({ shortened: 2 })];
    for (const t of texts) expect(t).not.toMatch(/[—–]/);
    // With a line to open, the note's button leads there; without one, the words say where to look.
    expect(leashSub({ shortened: 1, lines: ["rule:a"] })).toBe("It let a step you took back run without asking. Undo does not change this.");
    expect(leashSub({ shortened: 2, lines: [] })).toContain("you can see them in What you've allowed in Settings");
  });

  it("keeps only the host's own line ids for the link, and opens the first in What you've allowed", async () => {
    const r = await reportRewound(async () => ({ shortened: ["rule:a", "bad id", "req:t_1", "http://x", 7], touched: [] }), [{ task: "r1", action: "a.b.v1" }]);
    // Every line the host named counts in the headline; only well-formed ids are kept to open.
    expect(r).toEqual({ shortened: 4, touched: 0, lines: ["rule:a", "req:t_1"] });
    expect(leashLedgerParams(r)).toEqual({ section: "agent", row: "trust", line: "rule:a" });
    expect(leashLedgerParams({ lines: ["javascript:x", ""] })).toBeUndefined();
    expect(leashLedgerParams(undefined)).toBeUndefined();
    expect(leashOpenLabel({ shortened: 1 })).toBe("Show it in What you've allowed");
    expect(leashOpenLabel({ shortened: 3 })).toBe("Show them in What you've allowed");
  });
});

describe("Replay tells Trust: in the Agent", () => {
  it("Take back this step names the step's run and action, and the note under the chat says a lasting yes asks again", async () => {
    trustAnswer = (b) => (b.task === "r2" ? { shortened: ["rule:edit"], touched: [] } : { shortened: [], touched: [] });
    const { c, rewound, files } = await setup();
    await act(() => render(<Chat c={c} />, root));
    const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
    expect(r.ok).toBe(true);
    expect(files.get("src/a.ts")).toBe("v1");
    await settleUntil(() => !!c.state.replayLeash);
    expect(rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
    expect(c.state.replayLeash).toMatchObject({ convId: "conv_1", shortened: 1 });
    await settleUntil(() => !!toasts()?.textContent?.includes("A lasting yes now asks every time again"));
    expect(toasts()?.textContent).toContain("Undo does not change this");
    // Dismissing puts the note away; Trust keeps the change.
    c.dismissReplayLeash();
    await settle();
    expect(toasts()?.textContent ?? "").not.toContain("A lasting yes now asks every time again");
  });

  it("the note's button opens the Trust ledger at the yes the take-back shortened, and changes nothing in Trust", async () => {
    trustAnswer = () => ({ shortened: ["rule:edit"], touched: [] });
    const { c, rewound, opened } = await setup();
    await act(() => render(<Chat c={c} />, root));
    expect((await c.replayTakeBackStep(must(c.state.conv), "r2:w1")).ok).toBe(true);
    await settleUntil(() => !!c.state.replayLeash);
    expect(c.state.replayLeash?.lines).toEqual(["rule:edit"]);
    const btn = () => [...(toasts()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Show it in What you've allowed");
    await settleUntil(() => !!btn());
    expect(toasts()?.textContent).toContain("Undo does not change this.");
    await act(async () => { must(btn(), "the ledger button").click(); });
    await settle();
    expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "agent", row: "trust", line: "rule:edit" } }]);
    // Only a page opened: Trust was told once, by the take-back, and the note stays until dismissed.
    expect(rewound).toHaveLength(1);
    expect(toasts()?.textContent).toContain("A lasting yes now asks every time again");
  });

  it("offers no button when the host named no line the ledger could find, and opens nothing for another chat", async () => {
    trustAnswer = () => ({ shortened: ["not a line"], touched: [] });
    const { c, opened } = await setup();
    await act(() => render(<Chat c={c} />, root));
    expect((await c.replayTakeBackStep(must(c.state.conv), "r2:w1")).ok).toBe(true);
    await settleUntil(() => !!toasts()?.textContent?.includes("A lasting yes now asks every time again"));
    expect(toasts()?.textContent).toContain("you can see it in What you've allowed in Settings");
    expect([...(toasts()?.querySelectorAll("button") ?? [])].some((b) => /Trust ledger/.test(b.textContent ?? ""))).toBe(false);
    expect(c.openReplayLeash()).toBe(false);
    c.set({ replayLeash: { convId: "conv_other", shortened: 1, touched: 0, lines: ["rule:x"], n: 9 } });
    expect(c.openReplayLeash()).toBe(false);
    expect(opened).toEqual([]);
  });

  it("says nothing when Trust only ended a streak, or the host has no such op, and the take-back stands either way", async () => {
    trustAnswer = () => ({ shortened: [], touched: ["rule:ask"] });
    const a = await setup();
    expect((await a.c.replayTakeBackStep(must(a.c.state.conv), "r2:w1")).ok).toBe(true);
    await settleUntil(() => a.rewound.length > 0);
    await settle();
    expect(a.c.state.replayLeash).toBeUndefined();

    trustAnswer = () => { throw new Error("not_found"); };
    const b = await setup();
    expect((await b.c.replayTakeBackStep(must(b.c.state.conv), "r2:w2")).ok).toBe(true);
    expect(b.files.get("src/b.ts")).toBe("b1");
    await settleUntil(() => b.rewound.length > 0);
    await settle();
    expect(b.c.state.replayLeash).toBeUndefined();
  });

  it("names nothing when nothing went back: a file changed since is left alone and its step is not told", async () => {
    const { c, files, rewound } = await setup();
    files.set("src/a.ts", "edited by hand");
    const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
    expect(r.ok && r.result.changed).toEqual([]);
    await settle(40);
    expect(rewound).toEqual([]);
  });

  it("Rewind to here tells Trust about the set-aside run's files that went back; the checkpoint picker's rewind tells nothing", async () => {
    trustAnswer = () => ({ shortened: ["rule:edit", "req:task"], touched: [] });
    const a = await setup();
    const r = await a.c.rewindToMessage("m2");
    expect(r.ok).toBe(true);
    await settleUntil(() => !!a.c.state.replayLeash);
    expect(a.rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
    expect(a.c.state.replayLeash?.shortened).toBe(2);

    const b = await setup();
    expect((await b.c.rewindToTurn("m2")).ok).toBe(true);
    await settle(40);
    expect(b.files.get("src/a.ts")).toBe("v1");
    expect(b.rewound).toEqual([]);
    expect(b.c.state.replayLeash).toBeUndefined();
  });

  it("Rewind files to here tells Trust about the later steps that went back", async () => {
    trustAnswer = () => ({ shortened: ["rule:edit"], touched: [] });
    const { c, rewound } = await setup();
    const r = await c.replayToStep(must(c.state.conv), "r2:w1");
    expect(r.ok).toBe(true);
    await settleUntil(() => rewound.length > 0);
    expect(rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
  });

  it("tells nothing with the lab off, where every take-back is refused", async () => {
    const { c, rewound } = await setup({ labsReplay: false });
    const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
    expect(r.ok).toBe(false);
    await settle(40);
    expect(rewound).toEqual([]);
  });

  it("the Rewind to here check says before the press that a lasting yes will ask again; the checkpoint picker's does not", async () => {
    const { c } = await setup();
    await act(() => render(<ReplayPanel c={c} itemId="m2" locked={false} current={() => true} onDone={() => {}} />, root));
    await settleUntil(() => !!root.querySelector("[data-leash-before]"));
    expect(root.querySelector("[data-leash-before]")?.textContent).toBe(LEASH_BEFORE);
    await act(() => render(null, root));
    await act(() => render(<ReplayPanel c={c} itemId="m2" locked={false} current={() => true} onDone={() => {}} turn={{ kept: 1 }} />, root));
    await settleUntil(() => !!root.textContent?.includes("Restore"));
    expect(root.querySelector("[data-leash-before]")).toBeNull();
  });
});
