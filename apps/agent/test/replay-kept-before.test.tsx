// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): letting go of everything before a turn in one press, and an Undo that outlasts
// the view. The check says first what every earlier run's copies cost and which runs stay (Undo rewind needs them); the
// copies go only on a second press, in one change of the chat, and only for the runs the person was shown. Undo puts all
// of them back or none, and stays offered after Replay is closed and opened again, until another message is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptCopies, letGoBeforeScope, letGoCopiesBefore, undoLetGoAll, type CopyHost } from "../src/core/replay-copies";
import type { Conversation, ConvItem, FileSnapshot, KvStore, ModelMessage, Run, Step } from "../src/core/types";
import { ReplayKept, type KeptSource } from "../src/ui/ReplayKept";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { pickMore } from "./headerMore";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });

// Turn 1 rewrites src/a.ts; turn 2 rewrites it again (copies out of band) and makes src/new.ts; turn 3 rewrites src/b.ts.
const SNAPS: Record<string, string> = { "snap:r2:1:before": "v1\n", "snap:r2:1:after": "v2\n", "snap:r2:2:after": "made\n", "snap:r3:1:before": "b0\n" };
const cp1 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v0\n", afterContent: "v1\n", afterSha256: "h1", at: 10 }];
const cp2 = (): FileSnapshot[] => [
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after", sha256: "h1", afterSha256: "h2", size: 3, at: 20 },
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/new.ts", existed: false, afterRef: "snap:r2:2:after", afterContent: "made\n", afterSha256: "h3", at: 21 },
];
const cp3 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, contentRef: "snap:r3:1:before", afterContent: "b1\n", sha256: "hb0", afterSha256: "hb1", at: 30 }];
const runs = (): Run[] => [run("r1", [write("w0", "src/a.ts")]), run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts")]), run("r3", [write("w3", "src/b.ts")])];
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  { role: "user", content: "Fix b" }, { role: "assistant", content: [{ type: "text", text: "Fixed." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Fix b"), runItem("i3", "r3")],
  history, lastRunId: "r3", lastStatus: "done",
  checkpoints: [
    { id: "cp_1", runId: "r1", label: "Before “Start the doc”", itemCount: 1, historyLength: 0, createdAt: 1, files: cp1() },
    { id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: cp2() },
    { id: "cp_3", runId: "r3", label: "Before “Fix b”", itemCount: 5, historyLength: 4, createdAt: 3, files: cp3() },
  ],
  ...o,
});
const undoR2 = { itemId: "m2", branchId: "b2", parentBranchId: "b1", hadBranches: false, itemCount: 2, runIds: ["r2"], text: "Rewrite it", at: 3 };

function memStore(seed: Record<string, string> = SNAPS) {
  const data = new Map<string, unknown>(Object.entries(seed));
  const store: KvStore = { get: async <T,>(k: string) => data.get(k) as T | undefined, set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
  return { data, store };
}
function host(conv: Conversation, store: KvStore): CopyHost & { conv: () => Conversation } {
  let cur = structuredClone(conv);
  return {
    store,
    conv: () => cur,
    edit: async (fn) => {
      const next = structuredClone(cur);
      if (fn(next) === false) return cur;
      cur = next;
      return cur;
    },
  };
}

describe("Replay: let go of everything before a turn", () => {
  it("says first what every earlier run's copies cost, reading only", async () => {
    const { data, store } = memStore();
    const r = await letGoBeforeScope(store, chat(), 3);
    if (!r.ok) throw new Error(r.reason);
    expect(r.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1", "cp_2"]);
    expect(r.scope).toMatchObject({ before: 3, copies: 5, lost: ["src/a.ts"], made: ["src/new.ts"], kept: [] });
    expect(Object.fromEntries(data)).toEqual(SNAPS);
    expect(await letGoBeforeScope(store, chat(), 1)).toEqual({ ok: false, reason: "Pick a turn after the first." });
    expect(await letGoBeforeScope(store, chat(), 4)).toEqual({ ok: false, reason: "Pick a turn after the first." });
    const two = await letGoBeforeScope(store, chat(), 2);
    expect(two.ok && two.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1"]);
  });

  it("leaves out and names a run Undo rewind still needs", async () => {
    const { store } = memStore();
    const r = await letGoBeforeScope(store, chat({ replayUndo: undoR2 }), 3);
    if (!r.ok) throw new Error(r.reason);
    expect(r.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1"]);
    expect(r.scope.kept).toEqual([{ turn: 2, reason: "Undo rewind still needs these copies." }]);
    const h = host(chat({ replayUndo: { ...undoR2, runIds: ["r1", "r2"] } }), store);
    expect(await letGoBeforeScope(store, h.conv(), 3)).toEqual({ ok: false, reason: "Nothing can be let go from before turn 3: Undo rewind still needs those copies." });
  });

  it("lets go of every earlier run's copies in one change, keeps the later turn's, and Undo puts all of them back", async () => {
    const { data, store } = memStore();
    const h = host(chat(), store);
    const r = await letGoCopiesBefore(h, chat(), 3, ["cp_2", "cp_1"], 99);
    if (!r.ok) throw new Error(r.reason);
    expect(r.done).toMatchObject({ before: 3, copies: 5 });
    expect(r.done.undos.map((u) => [u.checkpointId, u.turn])).toEqual([["cp_1", 1], ["cp_2", 2]]);
    const cps = must(h.conv().checkpoints);
    expect(cps.slice(0, 2).every((cp) => cp.files.every((f) => f.letGoAt === 99 && !f.contentRef && !f.afterRef && f.beforeContent === undefined && f.afterContent === undefined))).toBe(true);
    expect(cps[2]?.files).toEqual(cp3());
    expect([...data.keys()]).toEqual(["snap:r3:1:before"]);
    expect(h.conv().items.length).toBe(6);
    const k = await keptCopies(store, h.conv());
    expect(k.runs.map((x) => [x.checkpointId, x.copies])).toEqual([["cp_1", 0], ["cp_2", 0], ["cp_3", 2]]);

    expect(await undoLetGoAll(h, r.done.undos)).toEqual({ ok: true });
    expect(h.conv().checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
    expect(Object.fromEntries(data)).toEqual(SNAPS);
  });

  it("refuses when the runs are not the ones the person was shown", async () => {
    const { data, store } = memStore();
    const h = host(chat(), store);
    expect(await letGoCopiesBefore(h, chat(), 3, ["cp_1"], 99)).toEqual({ ok: false, reason: "What is kept changed since it was checked. Look again." });
    expect(Object.fromEntries(data)).toEqual(SNAPS);
    expect(h.conv().checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
  });

  it("is all or nothing: a stale run lets nothing go, and an Undo with one checkpoint gone puts nothing back", async () => {
    const { data, store } = memStore();
    const h = host(chat(), store);
    const stale = chat();
    must(must(stale.checkpoints?.[1]).files[0]).at = 19;
    expect(await letGoCopiesBefore(h, stale, 3, ["cp_1", "cp_2"], 99)).toEqual({ ok: false, reason: "Some of these copies changed since they were read. Look again." });
    expect(Object.fromEntries(data)).toEqual(SNAPS);
    expect(h.conv().checkpoints?.[0]?.files).toEqual(cp1());

    const r = await letGoCopiesBefore(h, chat(), 3, ["cp_1", "cp_2"], 99);
    if (!r.ok) throw new Error(r.reason);
    await h.edit((c) => { c.checkpoints = must(c.checkpoints).filter((x) => x.id !== "cp_2"); });
    expect(await undoLetGoAll(h, r.done.undos)).toEqual({ ok: false, reason: "A run's checkpoint is no longer kept, so these copies can't come back." });
    // cp_1 was not put back either, and the texts written back were taken out again.
    expect(h.conv().checkpoints?.[0]?.files.every((f) => f.letGoAt === 99)).toBe(true);
    expect([...data.keys()]).toEqual(["snap:r3:1:before"]);
  });
});

// ---------------------------------------------------------------- end to end, through the controller and the Chat

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];
interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  const calls: string[] = [];
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const invoke = async (action: string) => { calls.push(action); return { status: "ok", output: {} }; };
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
      if (cap === "actions.invoke" && op === "invoke") return invoke((raw as { action: string }).action);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  return { mini, data, calls };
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

async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  for (const [k, v] of Object.entries(SNAPS)) s.data.set(k, v);
  await c.store.saveConversation(chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const kept = () => root.querySelector<HTMLElement>(".ag-replay-kept");
const keptText = () => kept()?.textContent ?? "";
const snapsLeft = (data: Map<string, unknown>) => [...data.keys()].filter((k) => k.startsWith("snap:")).sort();

async function openKept(c: Controller) {
  await act(() => render(<Chat c={c} />, root));
  await pickMore("Replay");
  await settleUntil(() => !!btn("Show what this chat keeps"));
}

describe("Replay: everything before a turn, in the world view", () => {
  it("checks on a press, lets go on a second, and Undo outlasts closing Replay until another message", async () => {
    const { c, data, calls } = await setup();
    await openKept(c);
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of everything before turn 3…"));
    // The picker offers turn 2 on and turn 3, the last.
    const sel = must(kept()?.querySelector<HTMLSelectElement>(".ag-replay-kept-before select"));
    expect([...sel.options].map((o) => o.textContent)).toEqual(["turn 2 on", "turn 3, the last"]);
    expect(sel.value).toBe("3");

    await click(btn("Let go of everything before turn 3…"));
    await settleUntil(() => keptText().includes("Let go of every copy from before turn 3?"));
    expect(keptText()).toContain("from 2 runs. Copies from turn 3 on stay.");
    expect(keptText()).toContain("src/a.ts: a rewind to before turn 3 could no longer put it back.");
    expect(keptText()).toContain("src/new.ts: a rewind still removes it, since a run made it.");
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

    await click(btn("Let go of 5 copies"));
    await settleUntil(() => keptText().includes("freed"));
    expect(keptText()).toContain("Let go of 5 copies from before turn 3,");
    expect(keptText()).toContain("Undo keeps them again until you send another message or close the Agent.");
    expect(snapsLeft(data)).toEqual(["snap:r3:1:before"]);
    expect(must(c.state.conv).checkpoints?.[2]?.files).toEqual(cp3());

    // Close the view entirely and open it again: Undo is still offered.
    await act(() => render(null, root));
    await openKept(c);
    await settleUntil(() => keptText().includes("freed"));
    expect(keptText()).toContain("Let go of 5 copies from before turn 3,");
    await click(btn("Undo"));
    await settleUntil(() => keptText().includes("kept again"));
    expect(keptText()).toContain("The copies from before turn 3 are kept again.");
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
    expect(must(c.state.conv).checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
    expect(c.replayLetGoHeld(must(c.state.conv))).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("drops the held Undo once another message is in the chat or for another chat", async () => {
    const { c } = await setup();
    const r = await c.replayLetGoBefore(must(c.state.conv), 2, ["cp_1"]);
    if (!r.ok) throw new Error(r.reason);
    const conv = must(c.state.conv);
    expect(c.replayLetGoHeld(conv)?.before).toBe(2);
    expect(c.replayLetGoHeld({ ...conv, items: [...conv.items, user("m4", "More")] })).toBeUndefined();
    expect(c.replayLetGoHeld({ ...conv, id: "conv_2" })).toBeUndefined();
  });

  it("Cancel lets nothing go, and a one-run let-go's Undo also outlasts the view", async () => {
    const { c, data } = await setup();
    await openKept(c);
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of everything before turn 3…"));
    await click(btn("Let go of everything before turn 3…"));
    await settleUntil(() => !!btn("Cancel"));
    await click(btn("Cancel"));
    expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeFalsy();
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

    await click(btn("Let go of the copies from turn 2…"));
    await settleUntil(() => !!btn("Let go of 3 copies"));
    await click(btn("Let go of 3 copies"));
    await settleUntil(() => keptText().includes("freed"));
    await act(() => render(null, root));
    await openKept(c);
    await settleUntil(() => keptText().includes("freed"));
    expect(keptText()).toContain("Let go of 3 copies from turn 2,");
    await click(btn("Undo"));
    await settleUntil(() => keptText().includes("kept again"));
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
  });

  it("refuses with the lab off and while a run is going", async () => {
    const off = await setup({ labsReplay: false });
    expect(await off.c.replayLetGoBefore(must(off.c.state.conv), 3, ["cp_1", "cp_2"])).toEqual({ ok: false, reason: "Replay is off." });
    expect(await off.c.replayLetGoBeforeCheck(must(off.c.state.conv), 3)).toEqual({ ok: false, reason: "Replay is off." });
    const on = await setup();
    on.c.set({ conv: { ...must(on.c.state.conv), lastStatus: "running" } });
    expect(await on.c.replayLetGoBefore(must(on.c.state.conv), 3, ["cp_1", "cp_2"])).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(snapsLeft(on.data)).toEqual(Object.keys(SNAPS).sort());
  });
});

it.each(["held", "rejected", "shown"] as const)(
  "reopens bulk Replay with no old preview or notice (%s)",
  async oldState => {
    const conv = chat();
    const { store, data } = memStore();
    const inventory = await keptCopies(store, conv);
    const previous = await letGoBeforeScope(store, conv, 3);
    const fresh = await letGoBeforeScope(store, conv, 2);
    let finish!: () => void;
    const preview = vi.fn<NonNullable<KeptSource["replayLetGoBeforeCheck"]>>()
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        finish = () => oldState === "rejected" ? reject(new Error("Old review failed")) : resolve(previous);
      }))
      .mockResolvedValueOnce(fresh);
    const release = vi.fn<NonNullable<KeptSource["replayLetGoBefore"]>>();
    const undo = vi.fn<KeptSource["replayUndoLetGo"]>();
    const c: KeptSource = {
      replayKept: async () => inventory,
      replayLetGoCheck: vi.fn(), replayLetGo: vi.fn(), replayUndoLetGo: undo,
      replayLetGoBeforeCheck: preview, replayLetGoBefore: release,
    };
    await act(() => render(<ReplayKept c={c} conv={conv} />, root));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of everything before turn 3…"));
    await click(btn("Let go of everything before turn 3…"));
    if (oldState === "shown") {
      await act(async () => { finish(); });
      expect(keptText()).toContain("Let go of every copy from before turn 3?");
    }
    await click(btn("Hide what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!kept()?.querySelector(".ag-replay-kept-before select"));
    if (oldState !== "shown") await act(async () => { finish(); });
    expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeNull();
    expect(keptText()).not.toContain("Old review failed");
    const picker = must(kept()?.querySelector<HTMLSelectElement>(".ag-replay-kept-before select"));
    await act(() => { picker.value = "2"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(btn("Let go of everything before turn 2…"));
    expect(keptText()).toContain("Let go of every copy from before turn 2?");
    expect(preview.mock.calls).toEqual([[conv, 3], [conv, 2]]);
    expect(release).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(Object.fromEntries(data)).toEqual(SNAPS);
  },
);
