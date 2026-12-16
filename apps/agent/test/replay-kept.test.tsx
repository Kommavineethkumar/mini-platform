// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): what this chat keeps. The world view lists each run's kept copies of files and
// their size, read only; "Let go of the copies from turn N…" says first what a rewind could no longer do, lets go only
// on a second press (nothing on disk changes, the chat keeps every message), and Undo keeps them again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keptCopies, letGoCopies, letGoScope, sizeText, undoLetGo, type CopyHost } from "../src/core/replay-copies";
import { worldSteps } from "../src/core/replay-world";
import { rewindFiles } from "../src/core/rewind-files";
import { contentHash } from "../src/core/snapshots";
import type { Conversation, ConvItem, FileSnapshot, KvStore, ModelMessage, Run, Step } from "../src/core/types";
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

// Turn 1 rewrites src/a.ts ("v0" → "v1"); turn 2 rewrites it again ("v1" → "v2", the before copy kept out of band) and
// makes src/new.ts.
const SNAPS: Record<string, string> = { "snap:r2:1:before": "v1\n", "snap:r2:1:after": "v2\n", "snap:r2:2:after": "made\n" };
const cp1 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v0\n", afterContent: "v1\n", afterSha256: "h1", at: 10 }];
const cp2 = (): FileSnapshot[] => [
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after", sha256: "h1", afterSha256: "h2", size: 3, at: 20 },
  { action: "editor.write.v1", app: "dev.mini.editor", path: "src/new.ts", existed: false, afterRef: "snap:r2:2:after", afterContent: "made\n", afterSha256: "h3", at: 21 },
];
const runs = (): Run[] => [run("r1", [write("w0", "src/a.ts")]), run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts")])];
const runMap = () => Object.fromEntries(runs().map((r) => [r.id, r]));
const history: ModelMessage[] = [
  { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
  { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [
    { id: "cp_1", runId: "r1", label: "Before “Start the doc”", itemCount: 1, historyLength: 0, createdAt: 1, files: cp1() },
    { id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: cp2() },
  ],
  ...o,
});

function memStore(seed: Record<string, string> = SNAPS) {
  const data = new Map<string, unknown>(Object.entries(seed));
  const store: KvStore = { get: async <T,>(k: string) => data.get(k) as T | undefined, set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
  return { data, store };
}
/** A host whose chat lives in memory: `edit` applies the change to a copy and keeps it, as the store would. */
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

describe("Replay: what this chat keeps", () => {
  it("counts each run's copies and their size, reading only", async () => {
    const { store } = memStore();
    const k = await keptCopies(store, chat());
    expect(k.runs.map((r) => [r.checkpointId, r.turn, r.copies, r.labels])).toEqual([
      ["cp_1", 1, 2, ["src/a.ts"]],
      ["cp_2", 2, 3, ["src/a.ts", "src/new.ts"]],
    ]);
    // The made file's inline preview is the same text as its full copy: counted once as a copy, both in the size.
    expect(must(k.runs[1]).bytes).toBe(3 + 3 + 5 + 5);
    expect(k.copies).toBe(5);
    expect(k.runs.every((r) => !r.held)).toBe(true);
    expect(sizeText(10)).toBe("10 bytes");
    expect(sizeText(120 * 1024)).toBe("120 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  it("holds a run's copies while Undo rewind needs them", async () => {
    const { store } = memStore();
    const conv = chat({ replayUndo: { itemId: "m2", branchId: "b2", parentBranchId: "b1", hadBranches: false, itemCount: 2, runIds: ["r2"], text: "Rewrite it", at: 3 } });
    const k = await keptCopies(store, conv);
    expect(must(k.runs[1]).held).toBe("Undo rewind still needs these copies.");
    expect(await letGoScope(store, conv, "cp_2")).toEqual({ ok: false, reason: "Undo rewind still needs these copies." });
    const h = host(conv, store);
    expect(await letGoCopies(h, conv, "cp_2", 99)).toEqual({ ok: false, reason: "Undo rewind still needs these copies." });
    expect(h.conv().checkpoints?.[1]?.files).toEqual(cp2());
  });

  it("says first what letting go would cost", async () => {
    const { store } = memStore();
    const r = await letGoScope(store, chat(), "cp_2");
    if (!r.ok) throw new Error(r.reason);
    expect(r.scope).toMatchObject({ checkpointId: "cp_2", runId: "r2", turn: 2, copies: 3, lost: ["src/a.ts"], made: ["src/new.ts"] });
    expect((await letGoScope(store, chat(), "cp_9")).ok).toBe(false);
  });

  it("lets go of the texts only: a rewind can't put a changed file back but still removes a made one, and Undo keeps them again", async () => {
    const { data, store } = memStore();
    const h = host(chat(), store);
    const r = await letGoCopies(h, chat(), "cp_2", 99);
    if (!r.ok) throw new Error(r.reason);
    expect(r.copies).toBe(3);
    const files = must(h.conv().checkpoints?.[1]).files;
    expect(files.map((f) => [f.path, f.existed, f.letGoAt, f.contentRef, f.afterRef, f.afterContent, f.afterSha256])).toEqual([
      ["src/a.ts", true, 99, undefined, undefined, undefined, "h2"],
      ["src/new.ts", false, 99, undefined, undefined, undefined, "h3"],
    ]);
    expect([...data.keys()]).toEqual([]);
    // The other run's copies are untouched.
    expect(h.conv().checkpoints?.[0]?.files).toEqual(cp1());

    // A rewind of turn 2 now skips src/a.ts with a plain reason and still plans to remove src/new.ts.
    const p = { store, invoke: async () => ({ status: "ok", output: { content: "v2\n" } }) as never };
    const plan = await rewindFiles(p, h.conv(), "cp_2", { dryRun: true, reviewed: [{ path: "src/new.ts", action: "editor.delete.v1", sha256: await contentHash("v2\n") }] });
    expect(plan.plan.map((s) => [s.path, s.op, s.reason])).toEqual([
      ["src/new.ts", "delete", undefined],
      ["src/a.ts", "skip", "No copy of the file from before the run was kept."],
    ]);
    // Its step is marked as having no copy; the step that made a file can still go back.
    const marks = worldSteps(h.conv(), runMap()).map((s) => [s.stepId, s.undo]);
    expect(marks).toEqual([["w0", "back"], ["w1", "uncopied"], ["w2", "back"]]);
    const k = await keptCopies(store, h.conv());
    expect(must(k.runs[1])).toMatchObject({ copies: 0, letGo: 2, held: "Nothing is kept from this run." });

    const u = await undoLetGo(h, r.undo);
    expect(u).toEqual({ ok: true });
    expect(h.conv().checkpoints?.[1]?.files).toEqual(cp2());
    expect(Object.fromEntries(data)).toEqual(SNAPS);
  });

  it("leaves a key another checkpoint still names", async () => {
    const { data, store } = memStore();
    // A resumed run's later checkpoint names the same out-of-band copy.
    const conv = chat();
    must(conv.checkpoints).push({ id: "cp_3", runId: "r3", label: "Later", itemCount: 4, historyLength: 4, createdAt: 3, files: [{ ...must(cp2()[0]), at: 30 }] });
    const h = host(conv, store);
    const r = await letGoCopies(h, conv, "cp_2", 99);
    expect(r.ok).toBe(true);
    expect([...data.keys()].sort()).toEqual(["snap:r2:1:after", "snap:r2:1:before"]);
    if (!r.ok) return;
    expect(await undoLetGo(h, r.undo)).toEqual({ ok: true });
    expect(Object.fromEntries(data)).toEqual(SNAPS);
  });

  it("refuses when the copies changed since they were read, and Undo writes nothing once the checkpoint is gone", async () => {
    const { data, store } = memStore();
    const h = host(chat(), store);
    const stale = chat();
    must(must(stale.checkpoints?.[1]).files[0]).at = 19;
    expect(await letGoCopies(h, stale, "cp_2", 99)).toEqual({ ok: false, reason: "This run's copies changed since they were read. Look again." });
    expect(data.size).toBe(3);

    const r = await letGoCopies(h, chat(), "cp_2", 99);
    if (!r.ok) throw new Error(r.reason);
    await h.edit((c) => { c.checkpoints = must(c.checkpoints).filter((x) => x.id !== "cp_2"); });
    expect(await undoLetGo(h, r.undo)).toEqual({ ok: false, reason: "This run's checkpoint is no longer kept, so its copies can't come back." });
    expect(data.size).toBe(0);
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

async function setup(settings: Record<string, unknown> = { labsReplay: true }, conversation = chat()) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of runs()) await c.store.saveRun(r);
  for (const [k, v] of Object.entries(SNAPS)) s.data.set(k, v);
  await c.store.saveConversation(conversation, { raw: true });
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

describe("Replay: What this chat keeps, in the world view", () => {

  it.each(["Cancel", "Hide what this chat keeps"])("retires the single-run confirmation immediately on %s", async retire => {
    const { c, data, calls } = await setup();
    const release = vi.spyOn(c, "replayLetGo");
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
    await click(btn("Show what this chat keeps"));
    await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
    await click(btn("Let go of the copies from turn 2…"));
    await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
    const stale = must(btn("Let go of 3 copies"), "stale confirmation");
    const pendingDismissal = must(btn(retire), retire);
    const before = structuredClone(c.state.conv?.checkpoints);

    await act(() => { pendingDismissal.click(); stale.click(); });
    expect(release).not.toHaveBeenCalled();
    expect(c.state.conv?.checkpoints).toEqual(before);
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

    if (retire !== "Cancel") await click(btn("Show what this chat keeps"));
    await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
    expect(btn("Let go of 3 copies")).toBeUndefined();
    await click(btn("Let go of the copies from turn 2…"));
    await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
    const fresh = must(btn("Let go of 3 copies"), "fresh confirmation");
    await act(() => { fresh.click(); fresh.click(); });
    await vi.waitFor(() => expect(keptText()).toContain("about 16 bytes freed"));
    expect(release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "conv_1" }), "cp_2");
    expect(snapsLeft(data)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("drops a single-run check still pending when the copy list is hidden and reopened", async () => {
    const { c, data, calls } = await setup();
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const check = c.replayLetGoCheck.bind(c);
    const hold = vi.spyOn(c, "replayLetGoCheck").mockImplementationOnce(async (conv, id) => {
      const outcome = await check(conv, id);
      await gate;
      return outcome;
    });
    const release = vi.spyOn(c, "replayLetGo");
    try {
      await act(() => render(<Chat c={c} />, root));
      await pickMore("Replay");
      await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
      await click(btn("Let go of the copies from turn 2…"));
      expect(hold).toHaveBeenCalledTimes(1);
      await click(btn("Hide what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(keptText()).toContain("from 2 runs."));
      await act(async () => { finish(); await hold.mock.results[0].value; });
      expect(btn("Let go of 3 copies")).toBeUndefined();
      expect(release).not.toHaveBeenCalled();
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(calls).toEqual([]);

      await click(btn("Let go of the copies from turn 2…"));
      await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
      expect(hold).toHaveBeenCalledTimes(2);
      expect(release).not.toHaveBeenCalled();
    } finally {
      finish();
      hold.mockRestore();
    }
  });

  it("keeps the confirmed single-run Undo if the copy list is hidden during its release", async () => {
    const { c, data, calls } = await setup();
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const release = c.replayLetGo.bind(c);
    const hold = vi.spyOn(c, "replayLetGo").mockImplementationOnce(async (conv, id) => {
      await gate;
      return release(conv, id);
    });
    try {
      await act(() => render(<Chat c={c} />, root));
      await pickMore("Replay");
      await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
      await click(btn("Let go of the copies from turn 2…"));
      await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
      await click(btn("Let go of 3 copies"));
      await click(btn("Hide what this chat keeps"));
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

      await act(async () => { finish(); await hold.mock.results[0].value; });
      await vi.waitFor(() => expect(keptText()).toContain("about 16 bytes freed"));
      expect(hold).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "conv_1" }), "cp_2");
      expect(snapsLeft(data)).toEqual([]);
      await click(btn("Undo"));
      await vi.waitFor(() => expect(keptText()).toContain("kept again"));
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(calls).toEqual([]);
    } finally {
      finish();
      hold.mockRestore();
    }
  });

  it("lists the copies on a press, lets go of one run's only on a second press, and Undo keeps them again", async () => {
    const { c, data, calls } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => keptText().includes("from 2 runs"));
    expect(keptText()).toContain("5 copies, about 22 bytes, from 2 runs.");
    expect(keptText()).toContain("Turn 2");

    await click(btn("Let go of the copies from turn 2…"));
    await settleUntil(() => !!kept()?.querySelector(".ag-replay-kept-ask"));
    const ask = must(kept()?.querySelector(".ag-replay-kept-ask")).textContent ?? "";
    expect(ask).toContain("src/a.ts: a rewind to turn 2 or earlier could no longer put it back.");
    expect(ask).toContain("src/new.ts: a rewind still removes it, since this run made it.");
    // The check changed nothing.
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

    await click(btn("Let go of 3 copies"));
    await settleUntil(() => keptText().includes("freed"));
    expect(keptText()).toContain("Let go of 3 copies from turn 2, about 16 bytes freed.");
    expect(snapsLeft(data)).toEqual([]);
    expect(must(c.state.conv).checkpoints?.[1]?.files.every((f) => f.letGoAt !== undefined && !f.afterRef && !f.contentRef)).toBe(true);
    expect(must(c.state.conv).items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    await settleUntil(() => keptText().includes("already let go"));
    expect(keptText()).toContain("2 changes already let go");

    await click(btn("Undo"));
    await settleUntil(() => keptText().includes("kept again"));
    expect(keptText()).toContain("The copies from turn 2 are kept again.");
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
    expect(must(c.state.conv).checkpoints?.[1]?.files).toEqual(cp2());
    // Nothing on disk was touched at any point.
    expect(calls).toEqual([]);
  });

  it.each([
    { name: "every copy", all: true, total: "2 copies, about 6 bytes, from 1 run." },
    { name: "one copy", all: false, total: "5 copies, about 22 bytes, from 2 runs." },
  ])("shows a failed inventory for $name and checks it again without letting go", async ({ all, total }) => {
    const source = chat();
    if (all) {
      const cp = must(source.checkpoints?.[1]);
      source.checkpoints = [{ ...cp, files: [must(cp.files[0])] }];
    }
    const { c, data, calls, mini } = await setup(undefined, source);
    const readInventory = c.replayKept.bind(c);
    const inventory = vi.spyOn(c, "replayKept");
    let releaseRetry!: () => void;
    const heldRetry = new Promise<void>(resolve => { releaseRetry = resolve; });
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));

    const snapshots = Object.fromEntries(data);
    const read = mini.kv.get.bind(mini.kv);
    let unavailable = true;
    const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (unavailable && (key === "snap:r2:1:before" || (all && key === "snap:r2:1:after"))) {
        throw new Error("Fixture copy read unavailable");
      }
      return read(key);
    });
    const set = vi.spyOn(mini.kv, "set");
    const del = vi.spyOn(mini.kv, "delete");
    try {
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => {
        expect(inventory).toHaveBeenCalledTimes(1);
        expect(kept()?.getAttribute("aria-busy")).toBe("false");
      });
      expect(keptText()).toContain("Mini could not read what this chat keeps.");
      expect(keptText()).not.toContain("No copies are kept");
      expect(kept()?.querySelector(".ag-replay-kept-run")).toBeNull();

      unavailable = false;
      inventory.mockImplementationOnce(async conv => { await heldRetry; return readInventory(conv); });
      const retry = must(btn("Retry reading copies"), "retry copies");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(kept()?.getAttribute("aria-busy")).toBe("true"));
      expect(keptText()).toContain("Checking what this chat keeps…");
      expect(kept()?.querySelector('[role="alert"]')).toBeNull();
      expect(keptText()).not.toContain("No copies are kept");
      expect(kept()?.querySelector(".ag-replay-kept-run")).toBeNull();
      expect(inventory).toHaveBeenCalledTimes(2);
      await act(async () => { releaseRetry(); await heldRetry; });
      await vi.waitFor(() => expect(keptText()).toContain(total));
      expect(inventory).toHaveBeenCalledTimes(2);
      expect(kept()?.querySelector('[role="alert"]')).toBeNull();
      expect(c.state.conv?.checkpoints).toEqual(source.checkpoints);
      expect(Object.fromEntries(data)).toEqual(snapshots);
      expect(set).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    } finally {
      releaseRetry();
      readSpy.mockRestore(); inventory.mockRestore(); set.mockRestore(); del.mockRestore();
    }
  });

  it("still reports an empty inventory when reads confirm the copies are missing", async () => {
    const source = chat();
    const cp = must(source.checkpoints?.[1]);
    source.checkpoints = [{ ...cp, files: [must(cp.files[0])] }];
    const { c, data, calls } = await setup(undefined, source);
    for (const key of snapsLeft(data)) data.delete(key);
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await vi.waitFor(() => expect(keptText()).toContain("No copies are kept in this chat."));
    expect(kept()?.querySelector('[role="alert"]')).toBeNull();
    expect(btn("Retry reading copies")).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("refuses to let go of a copy it cannot keep for Undo", async () => {
    const { c, data, calls, mini } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of the copies from turn 2…"));
    await click(btn("Let go of the copies from turn 2…"));
    await settleUntil(() => !!btn("Let go of 3 copies"));

    const undoCopies = () => [...(kept()?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === "Undo");
    const ref = "snap:r2:1:before";
    const before = structuredClone(c.state.conv?.checkpoints);
    const read = mini.kv.get.bind(mini.kv);
    let reads = 0;
    const failure = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (key === ref && ++reads === 2) throw new Error("Fixture copy read unavailable while preparing Undo");
      return read(key);
    });
    try {
      await click(btn("Let go of 3 copies"));
      await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
      await settleUntil(() => keptText().includes("Nothing was let go.") || keptText().includes("freed"), 30);
      // The earlier read measured this copy. The failed read was the one needed to keep Undo complete.
      expect(c.state.conv?.checkpoints).toEqual(before);
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(keptText()).toContain("Nothing was let go.");
      expect(undoCopies()).toBeUndefined();
      expect(calls).toEqual([]);

      failure.mockRestore();
      await click(btn("Let go of 3 copies"));
      await settleUntil(() => !!undoCopies());
      expect(snapsLeft(data)).toEqual([]);
      await click(undoCopies());
      await settleUntil(() => keptText().includes("kept again"));
      expect(c.state.conv?.checkpoints).toEqual(before);
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(calls).toEqual([]);
    } finally { failure.mockRestore(); }
  });

  it.each(["unreadable", "different"] as const)("Undo preserves a still-named Replay copy when its saved bytes are %s", async (fault) => {
    const source = chat();
    const shared = "snap:r2:1:before";
    const cp = must(cp2()[0]);
    must(source.checkpoints).push({
      id: "cp_retained", runId: "r_retained", label: "Retained copy", itemCount: 4, historyLength: 4,
      createdAt: 7, files: [{ ...cp, afterRef: undefined }],
    });
    const { c, data, calls, mini } = await setup(undefined, source);
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of the copies from turn 2…"));
    await click(btn("Let go of the copies from turn 2…"));
    await settleUntil(() => !!btn("Let go of 3 copies"));
    const list = c.replayKept.bind(c);
    let releaseInventory!: () => void;
    const inventoryBarrier = new Promise<void>((resolve) => { releaseInventory = resolve; });
    const inventoryRead = vi.spyOn(c, "replayKept").mockImplementationOnce(async (conv) => {
      await inventoryBarrier;
      return list(conv);
    });
    await click(btn("Let go of 3 copies"));
    const undoCopies = () => [...(kept()?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === "Undo");
    await settleUntil(() => !!undoCopies());
    expect(snapsLeft(data)).toEqual([shared]);
    const released = structuredClone(c.state.conv?.checkpoints);
    const existing = fault === "different" ? "bytes retained by the other checkpoint" : SNAPS[shared];
    data.set(shared, existing);

    const read = mini.kv.get.bind(mini.kv);
    const write = mini.kv.set.bind(mini.kv);
    const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (fault === "unreadable" && key === shared) throw new Error("Fixture read unavailable");
      return read(key);
    });
    const writeSpy = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => {
      if (fault === "unreadable" && key === "snap:r2:1:after") throw new Error("Fixture second write unavailable");
      return write(key, value);
    });
    const deleteSpy = vi.spyOn(mini.kv, "delete");
    try {
      await click(undoCopies());
      await settleUntil(() => !!kept()?.querySelector('[role="alert"]') || keptText().includes("kept again"), 30);
      expect(data.get(shared)).toBe(existing);
      expect(c.state.conv?.checkpoints).toEqual(released);
      expect(keptText()).toContain("Nothing was restored.");
      expect(writeSpy.mock.calls.filter(([key]) => key.startsWith("snap:"))).toEqual([]);
      expect(deleteSpy.mock.calls.filter(([key]) => key.startsWith("snap:"))).toEqual([]);
      expect(calls).toEqual([]);
      await act(async () => { releaseInventory(); });
      if (fault === "unreadable") {
        // A failed inventory and the refused Undo are separate; refresh only the list without retrying Undo.
        await vi.waitFor(() => expect(keptText()).toContain("Mini could not read what this chat keeps."));
        expect(keptText()).toContain("Nothing was restored.");
        expect(undoCopies()).toBeTruthy();
        readSpy.mockRestore();
        await click(btn("Retry reading copies"));
      }
      await vi.waitFor(() => expect(keptText()).toContain("changes already let go"));
      expect(keptText()).toContain("Nothing was restored.");
      expect(c.state.conv?.checkpoints).toEqual(released);

      readSpy.mockRestore();
      writeSpy.mockRestore();
      data.set(shared, SNAPS[shared]); // Later the original bytes are readable again in the fixture.
      await click(undoCopies());
      await settleUntil(() => keptText().includes("kept again"));
      expect(c.state.conv?.checkpoints).toEqual(source.checkpoints);
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(calls).toEqual([]);
    } finally {
      releaseInventory(); inventoryRead.mockRestore();
      readSpy.mockRestore(); writeSpy.mockRestore(); deleteSpy.mockRestore();
    }
  });

  it("Cancel lets nothing go", async () => {
    const { c, data } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
    await click(btn("Show what this chat keeps"));
    await settleUntil(() => !!btn("Let go of the copies from turn 1…"));
    await click(btn("Let go of the copies from turn 1…"));
    await settleUntil(() => !!btn("Cancel"));
    await click(btn("Cancel"));
    expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeFalsy();
    expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
    expect(must(c.state.conv).checkpoints?.[0]?.files).toEqual(cp1());
  });

  it("refuses with the lab off and while a run is going", async () => {
    const off = await setup({ labsReplay: false });
    expect(await off.c.replayLetGo(must(off.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Replay is off." });
    expect(await off.c.replayLetGoCheck(must(off.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Replay is off." });
    const on = await setup();
    const conv = must(on.c.state.conv);
    on.c.set({ conv: { ...conv, lastStatus: "running" } });
    expect(await on.c.replayLetGo(must(on.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
    expect(snapsLeft(on.data)).toEqual(Object.keys(SNAPS).sort());
  });
});
