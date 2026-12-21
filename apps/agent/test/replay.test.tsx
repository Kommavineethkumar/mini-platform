// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Rewind to here" on a message sets the later turns aside as a kept branch and
// puts back the files their runs changed (through the checked restore of core/rewind-files.ts); "Undo rewind" brings the
// turns back and writes the files again as the runs left them, until the next message is sent. Off: nothing changes.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepFiles, replayAt, replayScope, replayTurns } from "../src/core/replay";
import { readSettings } from "../src/core/settings";
import type { Conversation, ConvItem, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { branchFromItem, MAIN_BRANCH_ID } from "../src/core/branch";
import { undoable, undoState } from "../src/ui/replayModel";
import { closeMore, moreOn, moreRow, pickMore } from "./headerMore";

const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

/** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
interface ReplayFiles {
  has(path: string): boolean;
  get(path: string): string | undefined;
  set(path: string, content: string): unknown;
  delete(path: string): unknown;
}
function stub(settings: Record<string, unknown>, files: ReplayFiles = new Map<string, string>()) {
  const data = new Map<string, unknown>();
  const writes: [string, unknown][] = [];
  const failWrite = new Set<string>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const invoke = async (action: string, input: any) => {
    if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
    if (action === "editor.write.v1" && failWrite.has(input.path)) return { status: "error", error: { code: "io", message: "disk is read-only" } };
    if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
    return { status: "ok", output: {} };
  };
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "invoke") return invoke(arg.action, arg.input);
      return { actions: ACTIONS };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => ACTIONS },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke,
  };
  /** The shell telling the app a setting changed (it also keeps the new values on `mini.settings`, as the SDK does). */
  const emit = (next: Record<string, unknown>) => { mini.settings = next; for (const cb of listeners.get("settings") ?? []) cb(next); };
  return { mini, files, writes, failWrite, emit };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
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
// r2 rewrote src/a.ts ("v1" → "v2") and sent a mail, which no rewind can take back.
const snapshot = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
const runs = () => [
  run("r1"),
  run("r2", [tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done",
  checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot] }],
  ...o,
});

async function withReplayFiles(run: (storage: ReplayFiles, a: string, b: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "mini-agent-rewind-"));
  try {
    const a = join(dir, "selected.txt"), b = join(dir, "excluded.txt");
    const file = (path: string) => {
      if (path === "src/a.ts") return a;
      if (path === "src/b.ts") return b;
      throw new Error("Unexpected path outside the two fixture files");
    };
    const storage: ReplayFiles = {
      has: path => existsSync(file(path)),
      get: path => readFileSync(file(path), "utf8"),
      set: (path, content) => writeFileSync(file(path), content, "utf8"),
      delete: path => rmSync(file(path), { force: true }),
    };
    await run(storage, a, b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation; files?: ReplayFiles } = {}) {
  const s = stub(settings, opts.files);
  s.files.set("src/a.ts", "v2");
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
  await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  return { c, ...s };
}
const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, root)); };
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const rewindButtons = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.getAttribute("aria-label")?.startsWith("Rewind to here"));
const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const userIds = (c: Controller) => c.state.conv!.items.map((i) => i.id);

describe("Replay: the switch", () => {
  it("is the app setting labsReplay, off by default", () => {
    expect(readSettings({}).labsReplay).toBe(false);
    expect(readSettings({ labsReplay: "true" }).labsReplay).toBe(false);
    expect(readSettings({ labsReplay: true }).labsReplay).toBe(true);
  });

  it("off: no Rewind to here, no toast, and the controller refuses", async () => {
    const { c, files } = await setup({});
    await show(c);
    expect(rewindButtons()).toHaveLength(0);
    expect(root.querySelector(".mini-toasts")).toBeNull();
    expect(await c.rewindToMessage("m2")).toEqual({ ok: false, error: "Replay is off." });
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });
});

describe("Replay: rewind to here", () => {
  it("scopes the message and later turns, their kept file changes, and what was done outside Mini", () => {
    const all = Object.fromEntries(runs().map((r) => [r.id, r]));
    const r = replayScope(chat(), "m2", all);
    expect(r.ok && r.scope).toMatchObject({ hiddenItems: 2, laterMessages: 0, runIds: ["r2"], untracked: 0, outside: ["Send mail to Dana"] });
    const first = replayScope(chat(), "m1", all);
    expect(first.ok && first.scope).toMatchObject({ hiddenItems: 4, laterMessages: 1, runIds: ["r1", "r2"] });
    expect(replayScope(chat(), "i1", all)).toEqual({ ok: false, reason: "That message is no longer in this chat." });
  });

  it("shows what it takes back, then reverts the files and sets the later turns aside; Undo brings both back", async () => {
    const { c, files } = await setup();
    await show(c);
    const buttons = rewindButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => !b.disabled)).toBe(true);
    await click(buttons[1]);
    await settleUntil(() => !!document.querySelector('.ag-replay [aria-label="Files this takes back"] li'));
    const panel = document.querySelector<HTMLElement>(".ag-replay")!;
    expect([...panel.querySelectorAll('[aria-label="Files this takes back"] li')].map((li) => li.textContent)).toEqual(["Restoresrc/a.ts"]);
    expect(panel.textContent).toContain("This message and its reply are set aside");
    expect(panel.querySelector('[role="note"]')!.textContent).toBe("Can't be taken back: Send mail to Dana.");
    // The check changed nothing.
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);

    await click(btn("Rewind and restore 1 file"));
    await settleUntil(() => files.get("src/a.ts") === "v1" && !!document.querySelector(".mini-toasts .mini-toast"));
    expect(files.get("src/a.ts")).toBe("v1");
    expect(userIds(c)).toEqual(["m1", "i1"]);
    // Set aside, not destroyed: the thread it left is a kept branch.
    const stored = await c.store.getConversation("conv_1");
    expect(stored!.branches!.find((b) => b.id !== stored!.activeBranchId)!.items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(document.querySelector(".ag-replay")).toBeNull();
    const toast = document.querySelector<HTMLElement>(".mini-toasts .mini-toast")!;
    expect(toast.textContent).toContain("Rewound to before “Rewrite it”");

    await click(btn("Undo rewind"));
    await settleUntil(() => files.get("src/a.ts") === "v2" && !!document.querySelector(".mini-toasts")?.textContent?.includes("Rewind undone"));
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(files.get("src/a.ts")).toBe("v2");
    const back = await c.store.getConversation("conv_1");
    expect(back!.branches).toBeUndefined();
    expect(back!.replayUndo).toBeUndefined();
    expect(document.querySelector(".mini-toasts")!.textContent).toContain("Rewind undone; 1 file written again.");
    // The agent hears of both, with its next message.
    expect(back?.fileNotes).toHaveLength(2);
    expect(back?.fileNotes?.[0]).toContain("src/a.ts");
    expect(back?.fileNotes?.[1]).toContain("written again as you left them: src/a.ts");
  });

  it("leaves a file changed since alone, and Undo does not overwrite one changed after the rewind", async () => {
    const { c, files, writes } = await setup();
    files.set("src/a.ts", "mine");
    const r = await c.rewindToMessage("m2");
    expect(r.ok && r.files.conflicts).toEqual([{ path: "src/a.ts", action: "editor.write.v1", reason: "modified_since_run" }]);
    expect(files.get("src/a.ts")).toBe("mine");
    expect(writes).toEqual([]);
    expect(userIds(c)).toEqual(["m1", "i1"]);
    const u = await c.undoRewind();
    expect(u.ok && u.files.changed).toEqual([]);
    expect(files.get("src/a.ts")).toBe("mine");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("Undo that cannot save the chat says why and leaves the rewind, the files and the agent's note as they were", async () => {
    const { c, files, writes } = await setup();
    await c.rewindToMessage("m2");
    const notes = c.state.conv?.fileNotes;
    const writesBefore = writes.length;
    const modify = vi.spyOn(c.store, "modifyConversation").mockRejectedValueOnce(new Error("The chat could not be saved."));
    expect(await c.undoRewind()).toEqual({ ok: false, error: "The chat could not be saved." });
    modify.mockRestore();
    expect(userIds(c)).toEqual(["m1", "i1"]);
    expect(writes).toHaveLength(writesBefore);
    expect(c.state.conv?.fileNotes).toEqual(notes);
    expect(undoable(c.state)).toBeDefined();
    const retry = await c.undoRewind();
    expect(retry.ok).toBe(true);
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(files.get("src/a.ts")).toBe("v2");
  });

  it("Undo still reports the files written again when only the agent's note cannot be saved", async () => {
    const { c, files } = await setup();
    await c.rewindToMessage("m2");
    const real = c.store.modifyConversation.bind(c.store);
    let calls = 0;
    const modify = vi.spyOn(c.store, "modifyConversation").mockImplementation((...args) => {
      if (++calls === 2) return Promise.reject(new Error("The chat could not be saved."));
      return real(...args);
    });
    const u = await c.undoRewind();
    modify.mockRestore();
    expect(u.ok && u.files.changed).toEqual(["src/a.ts"]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("Undo is gone once a message is sent, and the toast says so until it is closed", async () => {
    const { c } = await setup();
    await c.rewindToMessage("m2");
    expect(undoable(c.state)).toBeDefined();
    const conv = c.state.conv!;
    await act(() => { c.set({ conv: { ...conv, items: [...conv.items, user("m3", "Something else")] } }); });
    expect(undoable(c.state)).toBeUndefined();
    expect(undoState(c.state)).toMatchObject({ kind: "gone", reason: expect.stringContaining("A message was sent after the rewind") });
    expect(await c.undoRewind()).toEqual({ ok: false, error: "There is no rewind to undo." });
    await show(c);
    const toast = document.querySelector<HTMLElement>(".mini-toasts .mini-toast")!;
    expect(toast.textContent).toContain("Undo rewind is no longer possible for “Rewrite it”");
    expect(toast.textContent).toContain("so it can no longer be undone");
    expect(btn("Undo rewind")).toBeUndefined();
    // Closing the note forgets the record kept with the chat.
    await click(toast.querySelector('button[aria-label="Dismiss"]'));
    await settleUntil(() => !c.state.conv!.replayUndo);
    expect((await c.store.getConversation("conv_1"))!.replayUndo).toBeUndefined();
  });

  it("keeps the undo record with the chat, so Undo still works after a reload", async () => {
    const s = await setup();
    const r = await s.c.rewindToMessage("m2");
    expect(r.ok).toBe(true);
    expect(s.files.get("src/a.ts")).toBe("v1");
    const stored = (await s.c.store.getConversation("conv_1"))!;
    expect(stored.replayUndo).toMatchObject({ itemId: "m2", runIds: ["r2"], changed: ["src/a.ts"], itemCount: 2, text: "Rewrite it", parentBranchId: MAIN_BRANCH_ID });
    // A new view over the same storage: nothing held in memory survives.
    s.c.dispose();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load();
    await act(async () => { await c.open("conv_1"); });
    expect(userIds(c)).toEqual(["m1", "i1"]);
    await show(c);
    await settleUntil(() => !!btn("Undo rewind"));
    const toast = document.querySelector<HTMLElement>(".mini-toasts .mini-toast")!;
    expect(toast.textContent).toContain("Rewound to before “Rewrite it”");
    expect(toast.textContent).toContain("Undo stays here until you send a message, also after a reload.");
    await click(btn("Undo rewind"));
    await settleUntil(() => s.files.get("src/a.ts") === "v2" && !!document.querySelector(".mini-toasts")?.textContent?.includes("Rewind undone"));
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    const back = (await c.store.getConversation("conv_1"))!;
    expect(back.replayUndo).toBeUndefined();
    expect(back.branches).toBeUndefined();
    expect(document.querySelector(".mini-toasts")!.textContent).toContain("Rewind undone; 1 file written again.");
  });

  it("says Undo is gone when the turns it set aside were dropped or shortened, and clears it when a branch is pruned", async () => {
    const { c } = await setup();
    await c.rewindToMessage("m2");
    const conv = c.state.conv!;
    const u = conv.replayUndo!;
    const without = { ...conv, branches: conv.branches!.filter((b) => b.id !== u.parentBranchId) };
    expect(undoState({ ...c.state, conv: without })).toMatchObject({ kind: "gone", reason: expect.stringContaining("no longer kept") });
    const trimmed = { ...conv, branches: conv.branches!.map((b) => (b.id === u.parentBranchId ? { ...b, history: [] } : b)) };
    expect(undoState({ ...c.state, conv: trimmed })).toMatchObject({ kind: "gone", reason: expect.stringContaining("shortened to save space") });
    // On another branch it says nothing (switching back makes Undo possible again); while a run goes, the same.
    expect(undoState({ ...c.state, conv: { ...conv, activeBranchId: MAIN_BRANCH_ID } })).toBeUndefined();
    expect(undoState({ ...c.state, sessions: { conv_1: { conversationId: "conv_1", running: true, queue: [] } } })).toBeUndefined();
    // When pruning drops a branch the record names, the record goes with it.
    const pruned = structuredClone(conv);
    const old = { id: "br_old", label: "Old", createdAt: 0, updatedAt: 0, items: [], history: [] };
    pruned.branches!.push(old, ...Array.from({ length: 10 }, (_, i) => ({ ...old, id: `br_${i}`, updatedAt: 100 + i })));
    pruned.replayUndo = { ...u, parentBranchId: "br_old" };
    expect(branchFromItem(pruned, "i1").ok).toBe(true);
    expect(pruned.branches!.some((b) => b.id === "br_old")).toBe(false);
    expect(pruned.replayUndo).toBeUndefined();
  });

  it("is disabled while a run is in progress", async () => {
    const { c, files } = await setup();
    c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } });
    await show(c);
    const buttons = rewindButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(await c.rewindToMessage("m2")).toEqual({ ok: false, error: "Wait for the run to finish first." });
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });
});

describe("Replay: the scrubber", () => {
  const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const dimmed = () => [...root.querySelectorAll<HTMLElement>("[data-replay-later]")].map((e) => e.dataset.item);
  const openScrubber = async () => { await pickMore("Replay"); await settleUntil(() => !!slider()); };

  it("reads each file as it was at a turn and what later turns did outside Mini", () => {
    const snap = (path: string, before: string, after: string, at: number, existed = true) => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed, beforeContent: before, afterContent: after, at });
    const conv = chat({
      items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
      checkpoints: [
        { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", "", "b1", 5, false)] },
        { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 2, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
        { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 4, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20), snap("src/c.ts", "", "c1", 21, false)] },
      ],
    });
    const all = Object.fromEntries([...runs(), run("r3")].map((r) => [r.id, r]));
    expect(replayTurns(conv).map((t) => [t.itemId, t.runIds])).toEqual([["m1", ["r1"]], ["m2", ["r2"]], ["m3", ["r3"]]]);
    const first = replayAt(conv, all, 1);
    expect(first).toMatchObject({ turn: 1, total: 3, rewindItemId: "m2", laterTurns: 2, outside: ["Send mail to Dana"] });
    expect(first.files.map((f) => `${f.label} — ${f.summary}`)).toEqual([
      "src/a.ts — as it was before this chat, changed 1 turn later",
      "src/c.ts — not made yet, made 2 turns later",
      "src/b.ts — v1 here, as the chat left it",
    ]);
    const second = replayAt(conv, all, 2);
    expect(second).toMatchObject({ rewindItemId: "m3", laterTurns: 1, outside: [] });
    expect(second.files.find((f) => f.label === "src/a.ts")!.summary).toBe("v1 here, changed 1 turn later");
    const now = replayAt(conv, all, 3);
    expect(now.rewindItemId).toBeUndefined();
    expect(now.files.find((f) => f.label === "src/a.ts")!.summary).toBe("v2 here, as the chat left it");
  });

  it("off: no Replay control", async () => {
    const { c } = await setup({});
    await show(c);
    expect(await moreOn("Replay")).toBeUndefined();
  });

  it.each(["Close", "Escape"] as const)("scrubber %s retires old Rewind, and a fresh double-click runs once", async (via) => {
    const required = <T,>(value: T | null | undefined, name: string): T => {
      if (value == null) throw new Error(`Missing ${name}`);
      return value;
    };
    const { c, files, writes } = await setup();
    const rewind = c.rewindToMessage.bind(c);
    const calls: string[] = [];
    c.rewindToMessage = (id, choice) => { calls.push(id); return rewind(id, choice); };
    await show(c);
    await openScrubber();
    const sl = required(slider(), "slider");
    await key(sl, "ArrowLeft");
    const region = required(root.querySelector(".ag-replay-scrub"), "scrubber");
    const close = required([...region.querySelectorAll("button")].find(b => b.textContent?.trim() === "Close"), "close");
    const old = required(btn("Rewind to here"), "rewind");
    await act(() => {
      if (via === "Close") close.click();
      else sl.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      old.click();
    });
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");

    await openScrubber();
    await key(required(slider(), "fresh slider"), "ArrowLeft");
    const current = required(btn("Rewind to here"), "fresh rewind");
    await act(() => { current.click(); current.click(); });
    await settleUntil(() => !!btn("Undo rewind"));
    expect(calls).toEqual(["m2"]);
  });

  it("previews a turn read only: later items dimmed, files as they were, nothing changed; Escape closes", async () => {
    const { c, files, writes } = await setup();
    const rewind = c.rewindToMessage.bind(c);
    const calls: string[] = [];
    c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
    await show(c);
    await openScrubber();
    const sl = slider()!;
    expect(sl.getAttribute("aria-valuetext")).toBe("Turn 2 of 2: ‘Rewrite it’");
    expect(document.activeElement).toBe(sl);
    expect(dimmed()).toEqual([]);
    await key(sl, "ArrowLeft");
    expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
    expect(slider()!.getAttribute("aria-valuenow")).toBe("0");
    expect(dimmed()).toEqual(["m2", "i2"]);
    const side = root.querySelector<HTMLElement>(".ag-replay-side")!;
    expect([...side.querySelectorAll('[aria-label="Files as they were"] li')].map((li) => li.textContent)).toEqual(["src/a.ts — as it was before this chat, changed 1 turn later"]);
    expect(side.querySelector('[role="note"]')!.textContent).toContain("Can't be taken back after this point: Send mail to Dana.");
    expect(root.querySelector(".ag-replay-scrub [role=status]")!.textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
    // Previewing changed nothing.
    expect(files.get("src/a.ts")).toBe("v2");
    expect(writes).toEqual([]);
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(calls).toEqual([]);
    expect((await c.store.getConversation("conv_1"))!.branches).toBeUndefined();
    await key(sl, "End");
    expect(dimmed()).toEqual([]);
    await key(slider()!, "Home");
    expect(dimmed()).toEqual(["m2", "i2"]);
    await key(slider()!, "Escape");
    expect(slider()).toBeNull();
    expect(dimmed()).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(calls).toEqual([]);
  });

  it("Rewind to here takes the existing rewind path, keeping the previewed turn", async () => {
    const { c, files } = await setup();
    const rewind = c.rewindToMessage.bind(c);
    const calls: string[] = [];
    c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
    await show(c);
    await openScrubber();
    expect(btn("Current")!.disabled).toBe(true);
    await key(slider()!, "ArrowLeft");
    await click(btn("Rewind to here"));
    await settleUntil(() => files.get("src/a.ts") === "v1" && !!document.querySelector(".mini-toasts .mini-toast"));
    expect(calls).toEqual(["m2"]);
    expect(files.get("src/a.ts")).toBe("v1");
    expect(userIds(c)).toEqual(["m1", "i1"]);
    expect(slider()).toBeNull();
    expect(document.querySelector(".mini-toasts .mini-toast")!.textContent).toContain("Rewound to before “Rewrite it”");
  });

  it("is disabled while a run is in progress, and closes when one starts", async () => {
    const { c } = await setup();
    await show(c);
    await openScrubber();
    await key(slider()!, "ArrowLeft");
    expect(dimmed()).toEqual(["m2", "i2"]);
    await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
    await settle();
    expect(slider()).toBeNull();
    expect(dimmed()).toEqual([]);
    expect((await moreRow("Replay"))?.disabled).toBe(true);
    await closeMore();
    await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: false, queue: [] } } }); });
    await settle();
    expect(slider()).toBeNull();
    expect((await moreRow("Replay"))?.disabled).toBe(false);
    await closeMore();
  });
});

describe("Replay: the world at this step", () => {
  const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const fileRows = () => [...(world()?.querySelectorAll<HTMLElement>(".ag-replay-world-file") ?? [])];
  const inWorld = (text: string) => [...(world()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  const open = async () => { await pickMore("Replay"); await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file")); };

  it("shows each file as it was at the previewed turn, the change since, and the steps so far, read only", async () => {
    const { c, files, writes } = await setup();
    await show(c);
    await open();
    await key(slider()!, "ArrowLeft");
    await settleUntil(() => heading() === "The world after turn 1");
    expect(heading()).toBe("The world after turn 1");
    expect(world()!.textContent).toContain("No tool steps up to here.");
    const row = fileRows()[0]!;
    expect(row.textContent).toContain("src/a.ts");
    expect(row.textContent).toContain("Changed later: 1 line added, 1 line removed");
    const showDiff = inWorld("Show the change since")!;
    expect(showDiff.getAttribute("aria-expanded")).toBe("false");
    await click(showDiff);
    expect(inWorld("Hide the change since")!.getAttribute("aria-expanded")).toBe("true");
    const diff = world()!.querySelector<HTMLElement>('[role="group"][aria-label="src/a.ts: from then to now"]')!;
    expect(diff.textContent).toContain("v1");
    expect(diff.textContent).toContain("v2");
    await click(inWorld("Show the file as it was"));
    const pre = world()!.querySelector<HTMLElement>("pre.ag-replay-world-text")!;
    expect(pre.getAttribute("aria-label")).toBe("src/a.ts as it was, read only");
    expect(pre.tabIndex).toBe(0);
    expect(pre.textContent).toBe("v1");
    // Looking changed nothing.
    expect(files.get("src/a.ts")).toBe("v2");
    expect(writes).toEqual([]);
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("picks a step from the list to see the world right after it; keyboard and Escape still work", async () => {
    const { c, files, writes } = await setup();
    const calls: string[] = [];
    const rewind = c.rewindToMessage.bind(c);
    c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
    await show(c);
    await open();
    expect(heading()).toBe("The world after turn 2");
    expect(steps().map((b) => b.textContent)).toEqual(["2Edit a.ts · changed src/a.ts", "2Send mail to Dana · done outside Mini"]);
    expect(steps()[1]!.getAttribute("aria-current")).toBe("step");
    const edit = steps()[0]!;
    edit.focus();
    await click(edit);
    await settleUntil(() => heading().includes("Edit a.ts"));
    expect(heading()).toBe("The world after “Edit a.ts” in turn 2");
    expect(world()!.querySelector('[role="status"]')!.textContent).toBe("Showing files as they were after “Edit a.ts” in turn 2.");
    expect(steps()[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(steps()[0]!.getAttribute("aria-current")).toBe("step");
    expect(steps()[1]!.textContent).toContain("after this point");
    expect(document.activeElement).toBe(steps()[0]);
    expect(fileRows()[0]!.textContent).toContain("Changed here, and the same as now");
    expect(world()!.textContent).toContain("Rewind to here still works by turn: it keeps all of turn 2.");
    await click(inWorld("Show the end of turn 2"));
    await settleUntil(() => heading() === "The world after turn 2");
    expect(steps()[0]!.getAttribute("aria-pressed")).toBe("false");
    // Moving the slider leaves a picked step behind.
    await click(steps()[0]);
    await settleUntil(() => heading().includes("Edit a.ts"));
    await key(slider()!, "ArrowLeft");
    await settleUntil(() => heading() === "The world after turn 1");
    expect(heading()).toBe("The world after turn 1");
    // Escape from inside the world closes the replay, and nothing was rewound or written.
    await key(world()!.querySelector("button")!, "Escape");
    expect(slider()).toBeNull();
    expect(world()).toBeNull();
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
  });
});

describe("Replay: from a step of the run view", () => {
  const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const stepRow = (title: string) => [...root.querySelectorAll<HTMLButtonElement>("button.step")].find((b) => b.textContent?.includes(title));
  const entry = () => root.querySelector<HTMLElement>(".ag-replay-step");
  // A finished run's steps fold to their head: open every folded block before looking for a row.
  const openSteps = () => act(() => root.querySelectorAll<HTMLButtonElement>('.steps-toggle[aria-expanded="false"]').forEach((b) => { b.click(); }));
  const inEntry = (text: string) => [...(entry()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  // Turn 1's run made src/b.ts, so its step has a turn after it to rewind to.
  // The run view lists a run's steps from its segments.
  const listed = (r: Run): Run => ({ ...r, segments: [...r.steps.map((st) => ({ type: "step" as const, stepId: st.id })), ...r.segments] });
  const withFirstStep = () => [run("r1", [tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]), ...runs().slice(1)].map(listed);

  it("off: an opened step row offers no way into Replay", async () => {
    const { c } = await setup({}, { runs: withFirstStep() });
    await show(c);
    await openSteps();
    await click(stepRow("Edit a.ts"));
    expect(entry()).toBeNull();
    expect(stepRow("Make b.ts")!.getAttribute("aria-expanded")).toBeNull();
  });

  it("See the world here opens the scrubber at the step, read only", async () => {
    const { c, files, writes } = await setup(undefined, { runs: withFirstStep() });
    const calls: string[] = [];
    const rewind = c.rewindToMessage.bind(c);
    c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
    await show(c);
    await openSteps();
    // A step with no detail of its own opens to the way into Replay.
    const row = stepRow("Make b.ts")!;
    expect(row.getAttribute("aria-expanded")).toBe("false");
    await click(row);
    expect(entry()!.textContent).toContain("Opens Replay at turn 1.");
    await click(inEntry("See the world here"));
    await settleUntil(() => heading().includes("Make b.ts"));
    expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
    expect(heading()).toBe("The world after “Make b.ts” in turn 1");
    expect(c.state.replayFocus).toBeUndefined();
    // Looking changed nothing.
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("Rewind to here opens the scrubber at that turn with focus on its Rewind button; only that press rewinds", async () => {
    const { c, files } = await setup(undefined, { runs: withFirstStep() });
    const calls: string[] = [];
    const rewind = c.rewindToMessage.bind(c);
    c.rewindToMessage = (id: string) => { calls.push(id); return rewind(id); };
    await show(c);
    await openSteps();
    await click(stepRow("Make b.ts"));
    await click(inEntry("Rewind to here"));
    await settleUntil(() => !!slider() && document.activeElement?.textContent?.trim() === "Rewind to here");
    expect(slider()!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
    const focused = document.activeElement as HTMLButtonElement;
    expect(focused.closest(".ag-replay-scrub")).toBeTruthy();
    expect(root.querySelector(".ag-replay-scrub [role=status]")!.textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back.");
    expect(calls).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    await click(focused);
    await settleUntil(() => files.get("src/a.ts") === "v1" && !!btn("Undo rewind"));
    expect(calls).toEqual(["m2"]);
    expect(userIds(c)).toEqual(["m1", "i1"]);
  });

  it.each(["unchanged", "outside", "slider"] as const)("only hands step-link focus to Rewind if the preview is still current (%s)", async (move) => {
    const conv = chat();
    const { c, files, writes } = await setup(undefined, {
      conv: { ...conv, items: [...conv.items, user("m3", "Review it")] },
      runs: withFirstStep(),
    });
    const rewind = vi.spyOn(c, "rewindToMessage").mockImplementation(async () => { throw new Error("Preview must not rewind"); });
    await show(c);
    await openSteps();
    await click(stepRow("Make b.ts"));
    const outside = document.body.appendChild(document.createElement("button"));
    const frames = new Map<number, FrameRequestCallback>();
    let next = 0;
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.set(++next, f); return next; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const restore = () => [...(root.querySelectorAll<HTMLButtonElement>(".ag-replay-scrub .mk-rewind button") ?? [])]
      .find((button) => button.textContent?.trim() === "Rewind to here");
    try {
      await click(inEntry("Rewind to here"));
      await settleUntil(() => !!slider() && frames.size >= 2);
      const track = slider();
      if (!track) throw new Error("Missing preview slider");
      expect(frames.size).toBeGreaterThanOrEqual(2);
      expect(track.getAttribute("aria-valuetext")).toContain("Turn 1 of 3");
      expect(document.activeElement).toBe(track);
      expect(restore()?.disabled).toBe(false);
      if (move === "outside") {
        outside.focus();
        expect(document.activeElement).toBe(outside);
      } else if (move === "slider") {
        await act(() => { track.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
        expect(slider()).toBe(track);
        expect(track.getAttribute("aria-valuetext")).toContain("Turn 2 of 3");
        expect(document.activeElement).toBe(track);
        expect(restore()?.disabled).toBe(false);
      }
      await act(() => {
        for (const [id, cb] of [...frames]) if (frames.delete(id)) cb(100);
      });
      expect(track.getAttribute("aria-valuetext")).toContain(move === "slider" ? "Turn 2 of 3" : "Turn 1 of 3");
      expect(document.activeElement).toBe(move === "outside" ? outside : move === "slider" ? track : restore());
      expect(rewind).not.toHaveBeenCalled();
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2", "m3"]);
    } finally {
      vi.unstubAllGlobals();
      outside.remove();
      rewind.mockRestore();
    }
  });

  it("on the newest turn offers only the world view, and waits while a run goes", async () => {
    const { c } = await setup(undefined, { runs: withFirstStep() });
    await show(c);
    await openSteps();
    await click(stepRow("Edit a.ts"));
    expect(inEntry("Rewind to here")).toBeUndefined();
    expect(entry()!.textContent).toContain("This is the newest turn, so there is nothing after it to rewind.");
    await act(() => { c.set({ sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
    await click(inEntry("See the world here"));
    await settle();
    expect(slider()).toBeNull();
    expect(entry()!.querySelector('[role="alert"]')!.textContent).toBe("Wait for the run to finish first.");
  });
});

describe("Replay: read the file now", () => {
  const world = () => root.querySelector<HTMLElement>(".ag-replay-world");
  const inWorld = (text: string) => [...(world()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  const disk = () => world()?.querySelector<HTMLElement>(".ag-replay-world-disk [role=status]")?.textContent ?? "";

  it("reads the file from disk on the press and says plainly when it differs from how the runs left it; it never writes", async () => {
    const { c, files, writes } = await setup();
    const reads: string[] = [];
    const platform = (c as unknown as { platform: { invoke: (...a: unknown[]) => unknown } }).platform;
    const real = platform.invoke.bind(platform);
    platform.invoke = (action: unknown, ...rest: unknown[]) => { reads.push(String(action)); return real(action, ...rest); };
    await show(c);
    await pickMore("Replay");
    await settleUntil(() => !!inWorld("Read the file now"));
    expect(world()!.textContent).toContain("Read the file now checks it on disk");
    // Nothing is read until the press.
    expect(reads).toEqual([]);
    await click(inWorld("Read the file now"));
    await settleUntil(() => disk() !== "");
    expect(disk()).toMatch(/^On disk now: the same as the runs left it\. Read at /);
    expect(inWorld("Show the difference on disk")).toBeUndefined();
    // Someone edits the file outside the chat.
    files.set("src/a.ts", "v2\nadded by hand");
    await click(inWorld("Read it again"));
    await settleUntil(() => disk().includes("changed"));
    expect(disk()).toMatch(/^On disk now: changed since the runs left it: .*lines? added.*\. Read at /);
    await click(inWorld("Show the difference on disk"));
    const diff = world()!.querySelector<HTMLElement>('[role="group"][aria-label="src/a.ts: from how the runs left it to the disk now"]')!;
    expect(diff.textContent).toContain("added by hand");
    files.delete("src/a.ts");
    await click(inWorld("Read it again"));
    await settleUntil(() => disk().includes("not there"));
    expect(disk()).toContain("On disk now: not there. The runs left it in place");
    // Only reads ran, nothing was written, and the world's "now" is still how the runs left it.
    expect(reads.length).toBe(3);
    expect(reads.every((a) => a === "editor.read.v1")).toBe(true);
    expect(writes).toEqual([]);
    expect(world()!.querySelector(".ag-replay-world-file")!.textContent).toContain("the same as now");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });
});

describe("Replay: from a row of the run inspector's trace", () => {
  const listed = (r: Run): Run => ({ ...r, segments: [...r.steps.map((st) => ({ type: "step" as const, stepId: st.id })), ...r.segments] });
  const withFirstStep = () => [run("r1", [tool("m0", "model.x", { kind: "model", title: "Thinking", summary: "plan" }), tool("w0", "editor.write.v1", { title: "Make b.ts", risk: "write_local" })]), ...runs().slice(1)].map(listed);
  const traceStep = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".trace button.trace-step")].find((b) => b.textContent?.includes(text));
  const entry = () => root.querySelector<HTMLElement>(".trace .ag-replay-step");
  const inEntry = (text: string) => [...(entry()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
  async function inspect(settings: Record<string, unknown> | undefined, runId: string) {
    const env = await setup(settings, { runs: withFirstStep() });
    const opened: unknown[] = [];
    env.mini.ui.openView = ((spec: unknown) => { opened.push(spec); }) as never;
    const { RunView } = await import("../src/ui/RunView");
    await act(() => render(<RunView c={env.c} runId={runId} />, root));
    await settleUntil(() => !!root.querySelector(".trace"));
    return { ...env, opened };
  }

  it("off: trace rows are plain", async () => {
    const { opened } = await inspect({}, "r1");
    await settle();
    expect(root.querySelector(".trace")).toBeTruthy();
    expect(root.querySelector(".trace button")).toBeNull();
    expect(opened).toEqual([]);
  });

  it("a tool step's row opens to See the world here and Rewind to here, which open the chat at that step and change nothing", async () => {
    const { opened, files, writes, c } = await inspect(undefined, "r1");
    await settleUntil(() => !!traceStep("editor.write"));
    // The model's row is not a step of the world view.
    expect(traceStep("model")).toBeUndefined();
    const row = traceStep("editor.write")!;
    expect(row.getAttribute("aria-expanded")).toBe("false");
    await click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(row.getAttribute("aria-controls")).toBe(entry()!.closest("[role=row]")!.id);
    expect(entry()!.textContent).toContain("Opens the chat in Replay at turn 1.");
    await click(inEntry("See the world here"));
    await settleUntil(() => opened.length === 1);
    expect(opened[0]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } });
    await click(inEntry("Rewind to here"));
    await settleUntil(() => opened.length === 2);
    expect(opened[1]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } } });
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it.each([
    ["unreadable chat", "Mini couldn't check this chat. Try again."],
    ["missing chat", "This chat is gone, so Replay can't open it."],
  ] as const)("explains why Replay could not open: %s", async (issue, notice) => {
    const { c, opened, writes } = await inspect(undefined, "r1");
    await settleUntil(() => !!traceStep("editor.write"));
    await click(traceStep("editor.write"));
    const read = vi.spyOn(c.store, "getConversation");
    if (issue === "unreadable chat") read.mockRejectedValueOnce(new Error("Fixture chat read unavailable"));
    else read.mockResolvedValueOnce(undefined);
    try {
      await click(inEntry("See the world here"));
      await settleUntil(() => !!entry()?.querySelector('[role="alert"]'));
      expect(entry()?.querySelector('[role="alert"]')?.textContent).toBe(notice);
      expect(opened).toEqual([]);
      expect(writes).toEqual([]);
      if (issue === "unreadable chat") {
        await click(inEntry("See the world here"));
        await settleUntil(() => opened.length === 1);
        expect(entry()?.querySelector('[role="alert"]')).toBeNull();
        expect(opened).toEqual([{ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } }]);
        expect(writes).toEqual([]);
      }
    } finally {
      read.mockRestore();
    }
  });

  it("keeps one preview choice on the exact trace row while the saved chat is checked", async () => {
    const { c, opened, writes, files } = await inspect(undefined, "r1");
    await settleUntil(() => !!traceStep("editor.write"));
    await click(traceStep("editor.write"));
    const conversation = await c.store.getConversation("conv_1");
    let finish!: (value: typeof conversation) => void;
    const read = vi.spyOn(c.store, "getConversation").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    try {
      const world = inEntry("See the world here")!;
      const rewind = inEntry("Rewind to here")!;
      await act(() => { world.click(); rewind.click(); world.click(); });
      expect(read).toHaveBeenCalledExactlyOnceWith("conv_1");
      expect(entry()?.querySelector('[role="status"]')?.textContent).toContain("Checking this chat");
      expect(world.disabled).toBe(true);
      expect(rewind.disabled).toBe(true);
      expect(opened).toEqual([]);
      await act(async () => { finish(conversation); });
      await settleUntil(() => opened.length === 1 && !rewind.disabled);
      expect(entry()?.querySelector('[role="status"]')).toBeNull();
      expect(opened[0]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } } });

      await click(rewind);
      await settleUntil(() => opened.length === 2);
      expect(opened[1]).toEqual({ view: "main", slot: "full-page", params: { conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } } });
      expect(read).toHaveBeenCalledTimes(2);
      expect(writes).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2");
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    } finally {
      read.mockRestore();
    }
  });

  it("does not jump to the old chat if the trace row closes during a pending replay open", async () => {
    const { c, opened } = await inspect(undefined, "r1");
    await settleUntil(() => !!traceStep("editor.write"));
    const row = traceStep("editor.write");
    if (!row) throw new Error("Missing trace row");
    await click(row);
    const conversation = await c.store.getConversation("conv_1");
    let finish!: (value: typeof conversation) => void;
    const read = vi.spyOn(c.store, "getConversation").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    try {
      await click(inEntry("See the world here"));
      expect(read).toHaveBeenCalledOnce();
      await click(row);
      await act(async () => { finish(conversation); });
      expect(opened).toEqual([]);
      await click(row);
      await click(inEntry("See the world here"));
      await settleUntil(() => opened.length === 1);
    } finally {
      read.mockRestore();
    }
  });

  it("on the newest turn offers only the world view, and waits while a run of the chat goes", async () => {
    const { opened, c } = await inspect(undefined, "r2");
    await settleUntil(() => !!traceStep("editor.write"));
    await click(traceStep("editor.write"));
    expect(inEntry("Rewind to here")).toBeUndefined();
    expect(entry()!.textContent).toContain("This is the newest turn, so there is nothing after it to rewind.");
    // A run started in another view: the chat is read again on the press.
    await c.store.saveConversation({ ...chat(), lastStatus: "running" }, { raw: true });
    await click(inEntry("See the world here"));
    await settleUntil(() => !!entry()?.querySelector('[role="alert"]'));
    expect(entry()!.querySelector('[role="alert"]')!.textContent).toBe("Wait for the run to finish first.");
    expect(opened).toEqual([]);
  });

  it("the chat view takes the hand-off: the scrubber at that step, Rewind focused but not pressed", async () => {
    const { c, files } = await setup(undefined, { runs: withFirstStep() });
    await show(c);
    await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "w0", rewind: true } }); });
    await settleUntil(() => !!root.querySelector(".ag-replay-scrub") && document.activeElement?.textContent?.trim() === "Rewind to here");
    expect(root.querySelector('.ag-replay-scrub [role="slider"]')!.getAttribute("aria-valuetext")).toBe("Turn 1 of 2: ‘Start the doc’");
    await settleUntil(() => (root.querySelector("#ag-replay-world-h")?.textContent ?? "").includes("Make b.ts"));
    expect(root.querySelector("#ag-replay-world-h")!.textContent).toBe("The world after “Make b.ts” in turn 1");
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    // Another chat's hand-off, or a step not in this chat, opens nothing here.
    await act(() => { c.applyReplayParams({ conversationId: "conv_other", replay: { runId: "r1", stepId: "w0" } }); });
    expect(c.state.replayFocus).toBeUndefined();
    await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "m0" } }); });
    expect(c.state.error).toBe("That step is no longer in this chat's turns, so Replay can't open at it.");
    await act(() => { c.set({ error: undefined, sessions: { ...c.state.sessions, conv_1: { conversationId: "conv_1", running: true, queue: [] } } }); });
    await act(() => { c.applyReplayParams({ conversationId: "conv_1", replay: { runId: "r1", stepId: "w0" } }); });
    expect(c.state.error).toBe("Wait for the run to finish first.");
  });
});

describe("Replay: keep some files as they are", () => {
  // r2 changed two files; the person likes src/b.ts as it is now and wants only src/a.ts back.
  const snapB = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, beforeContent: "b1", afterContent: "b2", at: 11 };
  const two = () => chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, snapB] }] });
  const setupTwo = async () => { const s = await setup(undefined, { conv: two() }); s.files.set("src/b.ts", "b2"); return s; };
  const slider = () => root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const must = <T,>(v: T | null | undefined, what: string): T => {
    if (v == null) throw new Error(`missing ${what}`);
    return v;
  };
  const box = (scope: Element, path: string) => [...scope.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]')].find((i) => must(i.closest("li"), "li").textContent?.includes(path));
  const untick = async (el: HTMLInputElement | undefined) => {
    expect(el).toBeTruthy();
    if (!el) throw new Error("missing checkbox");
    await act(async () => { el.checked = false; el.dispatchEvent(new Event("change", { bubbles: true })); });
  };

  it("leaves the kept files out of the scope, by the label the preview names them", () => {
    const all = Object.fromEntries(runs().map((r) => [r.id, r]));
    const r = replayScope(two(), "m2", all);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const k = keepFiles(r.scope, ["src/b.ts", "not/in/scope.ts"]);
    expect(k.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(k.kept).toEqual(["src/b.ts"]);
    expect(k.runIds).toEqual(["r2"]);
    expect(keepFiles(r.scope, undefined)).toMatchObject({ kept: [], files: r.scope.files });
  });

  it("an unticked file in the check stays as it is: the turns and the other files go back, and Undo leaves it alone", async () => {
    const { c, files, writes } = await setupTwo();
    await show(c);
    await click(rewindButtons()[1]);
    await settleUntil(() => document.querySelectorAll('.ag-replay [aria-label="Files this takes back"] li').length === 2);
    const panel = must(document.querySelector<HTMLElement>(".ag-replay"), "replay panel");
    expect(btn("Rewind and restore 2 files")).toBeTruthy();
    await untick(box(panel, "src/b.ts"));
    expect([...panel.querySelectorAll('[aria-label="Files this takes back"] li')].map((li) => li.textContent)).toEqual(["Keepsrc/b.ts", "Restoresrc/a.ts"]);
    expect(panel.textContent).toContain("1 file stays as it is now. The turns still go back, and Undo leaves it alone.");
    expect(files.get("src/b.ts")).toBe("b2");
    await click(btn("Rewind and restore 1 file"));
    await settleUntil(() => files.get("src/a.ts") === "v1" && !!document.querySelector(".mini-toasts .mini-toast"));
    expect(files.get("src/a.ts")).toBe("v1");
    expect(files.get("src/b.ts")).toBe("b2");
    expect(writes.map(([, i]) => (i as { path: string }).path)).toEqual(["src/a.ts"]);
    expect(userIds(c)).toEqual(["m1", "i1"]);
    expect(must(must(await c.store.getConversation("conv_1"), "conversation").replayUndo, "replayUndo").changed).toEqual(["src/a.ts"]);
    await click(btn("Undo rewind"));
    await settleUntil(() => files.get("src/a.ts") === "v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
    expect(writes.map(([, i]) => (i as { path: string }).path)).toEqual(["src/a.ts", "src/a.ts"]);
    expect(files.get("src/b.ts")).toBe("b2");
  });

  it("with every file unticked it still sets the turns aside and writes nothing", async () => {
    const { c, files, writes } = await setupTwo();
    const r = await c.rewindToMessage("m2", { keep: ["src/a.ts", "src/b.ts"] });
    expect(r.ok && r.kept.sort()).toEqual(["src/a.ts", "src/b.ts"]);
    expect(r.ok && r.files.changed).toEqual([]);
    expect(writes).toEqual([]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1"]);
  });

  it("rejects an old timeline turn and honors a last-second file exclusion", async () => {
    const { c, files, writes } = await setupTwo();
    const rewind = c.rewindToMessage.bind(c);
    const calls: unknown[] = [];
    c.rewindToMessage = (id, choice) => { calls.push([id, choice]); return rewind(id, choice); };
    await show(c);
    await pickMore("Replay");
    await settleUntil(() => !!slider());
    await key(must(slider(), "slider"), "ArrowLeft");
    const stale = must(btn("Rewind to here"), "old rewind");
    await act(() => {
      must(slider(), "slider").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      stale.click();
    });
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);

    await key(must(slider(), "slider"), "ArrowLeft");
    const side = must(root.querySelector(".ag-replay-side"), "side list");
    const keepFile = must(box(side, "src/a.ts"), "file checkbox");
    const confirm = must(btn("Rewind to here"), "rewind after review");
    await act(() => {
      keepFile.checked = false;
      keepFile.dispatchEvent(new Event("change", { bubbles: true }));
      confirm.click();
    });
    await settleUntil(() => files.get("src/b.ts") === "b1");
    expect(calls).toEqual([["m2", { keep: ["src/a.ts"] }]]);
    expect(files.get("src/a.ts")).toBe("v2");
  });

  it("restores selected bytes on disk without touching a newer write to an excluded file", async () => {
    await withReplayFiles(async (storage, a, b) => {
      const { c, writes } = await setup(undefined, { conv: two(), files: storage });
      writeFileSync(b, "b2", "utf8");
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => !!slider());
      await key(must(slider(), "slider"), "ArrowLeft");
      const side = must(root.querySelector(".ag-replay-side"), "side list");
      const excluded = must(box(side, "src/b.ts"), "excluded file");
      const confirm = must(btn("Rewind to here"), "reviewed rewind");
      await act(() => {
        excluded.checked = false;
        excluded.dispatchEvent(new Event("change", { bubbles: true }));
        // A separate writer does not call the Editor action or modify the reviewed fixture.
        writeFileSync(b, "newer bytes from another worker", "utf8");
        confirm.click();
      });
      await settleUntil(() => !!btn("Undo rewind"));
      expect(readFileSync(a, "utf8")).toBe("v1");
      expect(readFileSync(b, "utf8")).toBe("newer bytes from another worker");
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject(["editor.write.v1", { path: "src/a.ts", content: "v1" }]);
      expect(root.textContent).toContain("Put back 1 file.");
      expect(userIds(c)).toEqual(["m1", "i1"]);
    });
  });

  it("Undo restores the chat but leaves a newer write to a previously restored file alone", async () => {
    await withReplayFiles(async (storage, a, b) => {
      const { c, writes } = await setup(undefined, { conv: two(), files: storage });
      writeFileSync(b, "b2", "utf8");
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => !!slider());
      await key(must(slider(), "slider"), "ArrowLeft");
      await click(btn("Rewind to here"));
      await settleUntil(() => !!btn("Undo rewind"));
      expect(readFileSync(a, "utf8")).toBe("v1");
      expect(readFileSync(b, "utf8")).toBe("b1");
      expect(userIds(c)).toEqual(["m1", "i1"]);

      writeFileSync(a, "new work after rewind", "utf8");
      writes.length = 0;
      await click(btn("Undo rewind"));
      await settleUntil(() => !!document.querySelector(".mini-toasts")?.textContent?.includes("Rewind undone"));
      expect(readFileSync(a, "utf8")).toBe("new work after rewind");
      expect(readFileSync(b, "utf8")).toBe("b2");
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject(["editor.write.v1", { path: "src/b.ts", content: "b2" }]);
      expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
      expect(document.querySelector(".mini-toasts")?.textContent).toContain("src/a.ts:");
    });
  });

  it("the scrubber's side list has the same boxes, and Rewind to here keeps what was unticked", async () => {
    const { c, files } = await setupTwo();
    const rewind = c.rewindToMessage.bind(c);
    const calls: unknown[] = [];
    c.rewindToMessage = (id, choice) => { calls.push([id, choice]); return rewind(id, choice); };
    await show(c);
    await pickMore("Replay");
    await settleUntil(() => !!slider());
    // At the newest turn nothing goes back, so no boxes.
    expect(box(must(root.querySelector(".ag-replay-side"), "side list"), "src/a.ts")).toBeUndefined();
    await key(must(slider(), "slider"), "ArrowLeft");
    const side = must(root.querySelector<HTMLElement>(".ag-replay-side"), "side list");
    expect(must(box(side, "src/a.ts"), "src/a.ts box").checked).toBe(true);
    await untick(box(side, "src/a.ts"));
    expect(must(root.querySelector(".ag-replay-scrub [role=status]"), "status").textContent).toBe("Rewind to here keeps turn 1 and sets aside 1 later turn; 1 file goes back; 1 file stays as it is now.");
    // Unticking changed nothing by itself.
    expect(files.get("src/a.ts")).toBe("v2");
    expect(calls).toEqual([]);
    await click(btn("Rewind to here"));
    await settleUntil(() => files.get("src/b.ts") === "b1");
    expect(calls).toEqual([["m2", { keep: ["src/a.ts"] }]]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(files.get("src/b.ts")).toBe("b1");
    expect(userIds(c)).toEqual(["m1", "i1"]);
  });
});

describe("Replay: the switch followed live, and a rewind that goes wrong", () => {
  const snapB = { ...snapshot, path: "src/b.ts", beforeContent: "b1", afterContent: "b2", at: 11 };
  const twoFiles = () => chat({ checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapshot, snapB] }] });

  it("turning the lab off with an Undo open hides the buttons and the toast, and turning it on again brings Undo back", async () => {
    const { c, files, emit } = await setup();
    await show(c);
    expect(rewindButtons()).toHaveLength(2);
    expect((await c.rewindToMessage("m2")).ok).toBe(true);
    await settleUntil(() => !!document.querySelector(".mini-toasts .mini-toast"));
    expect(document.querySelector(".mini-toasts")?.textContent).toContain("Undo rewind");
    expect(files.get("src/a.ts")).toBe("v1");

    await act(async () => { emit({ labsReplay: false }); });
    await settle();
    expect(c.replayEnabled()).toBe(false);
    expect(rewindButtons()).toHaveLength(0);
    expect(document.querySelector(".mini-toasts")).toBeNull();
    expect(await moreOn("Replay")).toBeUndefined();
    // Nothing was undone or dropped by switching it off: the record stays with the chat.
    expect(c.state.conv?.replayUndo).toBeDefined();
    expect(files.get("src/a.ts")).toBe("v1");
    expect(await c.rewindToMessage("m1")).toEqual({ ok: false, error: "Replay is off." });

    await act(async () => { emit({ labsReplay: true }); });
    await settleUntil(() => !!btn("Undo rewind"));
    await click(btn("Undo rewind"));
    await settleUntil(() => files.get("src/a.ts") === "v2");
    expect(files.get("src/a.ts")).toBe("v2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("turning the lab on shows Rewind to here without a reload", async () => {
    const { c, emit } = await setup({});
    await show(c);
    expect(rewindButtons()).toHaveLength(0);
    await act(async () => { emit({ labsReplay: true }); });
    await settleUntil(() => rewindButtons().length === 2);
    expect(rewindButtons()).toHaveLength(2);
  });

  it("when one file cannot be put back it says so, still rewinds the rest, and Undo writes back only what was restored", async () => {
    const { c, files, failWrite } = await setup({ labsReplay: true }, { conv: twoFiles() });
    files.set("src/b.ts", "b2");
    failWrite.add("src/b.ts");
    const r = await c.rewindToMessage("m2");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.files.changed).toEqual(["src/a.ts"]);
    expect(r.files.errors).toEqual(["src/b.ts: disk is read-only"]);
    expect(files.get("src/a.ts")).toBe("v1");
    expect(files.get("src/b.ts")).toBe("b2");
    expect(userIds(c)).toEqual(["m1", "i1"]);
    expect((await c.store.getConversation("conv_1"))?.replayUndo?.changed).toEqual(["src/a.ts"]);

    failWrite.clear();
    const u = await c.undoRewind();
    expect(u.ok && u.files.changed).toEqual(["src/a.ts"]);
    expect(files.get("src/a.ts")).toBe("v2");
    expect(files.get("src/b.ts")).toBe("b2");
    expect(userIds(c)).toEqual(["m1", "i1", "m2", "i2"]);
  });

  it("refuses to rewind or undo while a run is going, and changes nothing", async () => {
    const { c, files } = await setup();
    expect((await c.rewindToMessage("m2")).ok).toBe(true);
    c.set({ sessions: { ...c.state.sessions, conv_1: { running: true } as never } });
    expect(await c.rewindToMessage("m1")).toMatchObject({ ok: false });
    expect(await c.undoRewind()).toEqual({ ok: false, error: "There is no rewind to undo." });
    expect(files.get("src/a.ts")).toBe("v1");
    expect(userIds(c)).toEqual(["m1", "i1"]);
  });
});
