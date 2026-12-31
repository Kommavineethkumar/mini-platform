// @vitest-environment happy-dom
// Chat directions as a person meets them: trying one from an answer, switching with the unsent words kept for each, naming and
// removing with Undo, and the chat map with the pointer, the keyboard, search and its list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { branchFromItem, switchBranch } from "../src/core/branch";
import type { Conversation, ConvItem, Run } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { paletteCommands, shortcutFor } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { directionNames } from "../src/ui/run/branches";

const data = new Map<string, unknown>();
const mini = {
  context: { workspace: "test" }, settings: {}, on: () => () => {},
  kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
  model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
  cap: async (cap: string, op: string, arg: any) => {
    if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
    if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
    if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
    return { swapped: true };
  },
  capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
  actions: { list: async () => [] }, activity: { list: async () => [] }, ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
};
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
let c: Controller;
beforeEach(() => { data.clear(); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); c.dispose(); });
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const must = <T,>(v: T | null | undefined, what = "element"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const byLabel = (label: string, within: ParentNode = document) => must(within.querySelector<HTMLElement>(`[aria-label="${label}"]`), label);
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(10); };
const box = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "message box");
const type = async (v: string) => { await act(() => { box().value = v; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const item = (name: string) => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(name)), name);
const cards = () => [...root.querySelectorAll<HTMLElement>('.cm [role="treeitem"]')];
const card = (words: string) => must(cards().find((x) => x.textContent?.includes(words)), words);
const active = () => { const tree = must(root.querySelector(".cm-tree")); return must(document.getElementById(tree.getAttribute("aria-activedescendant")!)); };

const say = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const answer = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, text: string): Run => ({ id, conversationId: "conv_1", title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui" });

async function open(branched = false, change: (conv: Conversation) => void = () => {}) {
  const items = [say("m1", "Plan a trip"), answer("a1", "r1"), say("m2", "By car"), answer("a2", "r2")];
  const conv = { id: "conv_1", title: "Trip", createdAt: 1, updatedAt: 5, items, lastRunId: "r2", lastStatus: "done",
    history: [{ role: "user", content: "Plan a trip" }, { role: "assistant", content: "Goa it is" }, { role: "user", content: "By car" }, { role: "assistant", content: "Ten hours" }] } as Conversation;
  if (branched) {
    branchFromItem(conv, "a1", { now: 10, newId: () => "br_1" });
    conv.items.push(say("x1", "By train"), answer("xa1", "r3"));
    conv.history.push({ role: "user", content: "By train" }, { role: "assistant", content: "Overnight sleeper" });
    switchBranch(conv, "main", 20);
  }
  change(conv);
  c = new Controller(mini as never, init);
  await c.load();
  for (const r of [run("r1", "Goa it is"), run("r2", "Ten hours"), run("r3", "Overnight sleeper")]) await c.store.saveRun(r);
  await c.store.saveConversation(conv, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<Chat c={c} />, root));
  await settle();
}
const map = async () => { await act(() => c.toggleChatMap(true)); await settle(); };

describe("trying another direction", () => {
  it("goes on from an earlier answer with an empty box, keeps what came next, and says where it is", async () => {
    await open();
    const first = must(root.querySelector<HTMLElement>('[data-item="a1"]'));
    await click(byLabel("Try another direction after this answer", first));
    expect(c.state.conv!.items.map((i) => i.id)).toEqual(["m1", "a1"]);
    expect(box().value).toBe("");
    const end = must(root.querySelector<HTMLElement>("[data-direction-end]"));
    expect(end.textContent).toContain("New direction");
    await click(byLabel("Previous version", end));
    expect(c.state.conv!.items.map((i) => i.id)).toEqual(["m1", "a1", "m2", "a2"]);
  });

  it("says why it waits, in the menu and as an answer to the press", async () => {
    await open(false, (conv) => { conv.history = conv.history.slice(2); });
    await click(byLabel("More actions for this message", must(root.querySelector<HTMLElement>('[data-item="m1"]'))));
    expect((item("Try another direction") as HTMLButtonElement).disabled).toBe(true);
    expect(item("Try another direction").textContent).toContain("summarised to make room");
    expect(await c.branchChatFromItem("m1", { edit: true })).toBe(false);
    expect(c.state.error).toContain("Pick a later message");
  });
});

describe("switching", () => {
  it("keeps the unsent words of each direction, also after the chat is opened anew", async () => {
    await open(true);
    await type("ask about tolls");
    await act(async () => { await c.switchChatBranch("br_1"); });
    await settle();
    expect(box().value).toBe("");
    await type("which berth?");
    await act(async () => { await c.switchChatBranch("main"); });
    await settle();
    expect(box().value).toBe("ask about tolls");
    await c.flushDrafts();
    const kept = await c.store.getConversation("conv_1");
    expect(kept?.branches?.find((b) => b.id === "br_1")?.draft).toBe("which berth?");
    expect(kept?.branches?.find((b) => b.id === "main")?.draft).toBeUndefined();
  });

  it("touches only the chat it was pressed in when another chat is opened meanwhile", async () => {
    await open(true);
    const other = must(structuredClone(await c.store.getConversation("conv_1")), "chat");
    switchBranch(other, "br_1", 30);
    await c.store.saveConversation({ ...other, id: "conv_2", title: "Work" }, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.switchChatBranch("br_1"); });
    await settle();
    await type("which berth?");
    await c.flushDrafts();
    const read = c.store.getDraft.bind(c.store);
    // Back to the first direction, with the other chat opened before the words in the box are read.
    c.store.getDraft = async (id: string) => { await new Promise((r) => setTimeout(r, 20)); return read(id); };
    await act(async () => { const going = c.switchChatBranch("main"); await c.open("conv_2"); await going; });
    await settle();
    expect(c.state.conv?.id).toBe("conv_2");
    expect((await c.store.getConversation("conv_2"))?.activeBranchId).toBe("br_1");
    expect(c.state.error).toBeUndefined();
    expect((await c.store.getConversation("conv_1"))?.activeBranchId).toBe("br_1");
    expect(await read("conv_1")).toBe("which berth?");
  });

  it("puts the message to change in its own chat, never in the box of one opened meanwhile", async () => {
    await open();
    const conv = must(await c.store.getConversation("conv_1"), "chat");
    await c.store.saveConversation({ ...structuredClone(conv), id: "conv_2", title: "Work" }, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    const modify = c.store.modifyConversation.bind(c.store);
    c.store.modifyConversation = (async (...a: Parameters<typeof modify>) => { const r = await modify(...a); await new Promise((r2) => setTimeout(r2, 30)); return r; }) as typeof modify;
    await act(async () => { const going = c.branchChatFromItem("m2", { edit: true }); await new Promise((r) => setTimeout(r, 10)); await c.open("conv_2"); await going; });
    await settle();
    expect(c.state.conv?.id).toBe("conv_2");
    expect(box().value).toBe("");
    c.store.modifyConversation = modify;
    await act(async () => { await c.open("conv_1"); });
    await settle();
    expect(c.state.conv?.items.map((i) => i.id)).toEqual(["m1", "a1"]);
    expect(box().value).toBe("By car");
  });

  it("gives a direction whose history storage let go its words back, so the agent still knows them", async () => {
    await open(true, (conv) => { conv.branches!.find((b) => b.id === "br_1")!.history = []; });
    await act(async () => { await c.switchChatBranch("br_1"); });
    expect(c.state.conv!.history.map((m) => m.content)).toEqual(["Plan a trip", "Goa it is", "By train", "Overnight sleeper"]);
  });

  it("names a direction, removes one, and Undo brings it back", async () => {
    await open(true);
    await act(async () => { await c.renameChatBranch("br_1", "Slow way"); });
    expect(root.querySelector(".ag-branch-bar")!.textContent).toContain("Slow way");
    await act(async () => { await c.removeChatBranch("br_1"); });
    await settle();
    expect(c.state.conv!.branches).toHaveLength(1);
    expect(root.querySelector(".ag-branch-bar")).toBeNull();
    expect(c.state.undoNote?.text).toBe("Removed “Slow way” from this chat");
    await act(async () => { await c.state.undoNote!.undo(); });
    expect(directionNames(c.state.conv!).get("br_1")).toBe("Slow way");
    expect((await c.store.getConversation("conv_1"))?.branches).toHaveLength(2);
  });

  it("tells about files another direction changed", async () => {
    await open(true, (conv) => { conv.checkpoints = [{ id: "cp", runId: "r3", label: "", itemCount: 1, historyLength: 1, createdAt: 1, files: [{ action: "notes.update.v1", app: "notes", id: "n", title: "List", existed: true, at: 1 }] }] as never; });
    expect(root.querySelector(".ag-dir-files")!.textContent).toContain("A file changed in “By train” stays changed. Switching does not undo files.");
  });
});

describe("the chat map", () => {
  it("opens from the palette and its key, reads answers of the other directions, and a press goes there", async () => {
    await open(true);
    expect(shortcutFor({ key: ">", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false })).toBe("map");
    const cmd = must(paletteCommands(c, c.state, {}).find((x) => x.id === "chat.map"));
    await act(async () => { await cmd.run(); });
    await settle();
    expect(cards()).toHaveLength(6);
    expect(card("Overnight sleeper").getAttribute("aria-label")).toBe("End of By train. Agent: Overnight sleeper, in another direction");
    expect(card("Ten hours").getAttribute("aria-current")).toBe("true");
    await click(card("Overnight sleeper"));
    await settle(80);
    expect(c.state.conv!.activeBranchId).toBe("br_1");
    expect(root.querySelector(".cm")).toBeNull();
  });

  it("works with the keyboard alone: arrows, Enter, T, and Escape back to the chat", async () => {
    await open(true);
    await map();
    expect(document.activeElement).toBe(root.querySelector(".cm-tree"));
    expect(active().textContent).toContain("Ten hours");
    await key("ArrowRight");
    expect(active().textContent).toContain("Overnight sleeper");
    await key("ArrowUp"); await key("ArrowUp");
    expect(active().textContent).toContain("Goa it is");
    await key("Escape");
    expect(root.querySelector(".cm")).toBeNull();
    await map();
    await key("ArrowRight");
    await key("t");
    await settle(60);
    expect(root.querySelector(".cm")).toBeNull();
    expect(c.state.conv!.branches).toHaveLength(3);
    expect(c.state.conv!.items.map((i) => i.id)).toEqual(["m1", "a1", "x1", "xa1"]);
  });

  it("finds words in any direction, and shows the same tree as a list", async () => {
    await open(true);
    await map();
    const find = must(root.querySelector<HTMLInputElement>(".cm input"));
    await act(() => { find.value = "sleeper"; find.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect(root.querySelector(".cm-count")!.textContent).toBe("1 of 1");
    expect(active().textContent).toContain("Overnight sleeper");
    await click(must([...root.querySelectorAll<HTMLElement>(".cm .mini-seg button")].find((b) => b.textContent === "List")));
    expect(root.querySelectorAll('.cm-list[role="tree"] [role="treeitem"]')).toHaveLength(6);
  });

  it("does not switch while the agent works, and says so", async () => {
    await open(true);
    await map();
    await act(() => c.set({ sessions: { ...c.state.sessions, conv_1: { ...(c.state.sessions.conv_1 ?? c.state.session), running: true } } }));
    await click(card("Overnight sleeper"));
    expect(root.querySelector('.cm [role="alert"]')!.textContent).toContain("Wait for the agent to finish first.");
    expect(c.state.conv!.activeBranchId).toBe("main");
  });

  it("compares a direction with the open one from the card's menu", async () => {
    await open(true);
    await map();
    await act(() => { card("Overnight sleeper").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
    await settle();
    await click(item("Compare with this one"));
    expect(byLabel("Compare directions", root).textContent).toContain("Overnight sleeper");
  });
});
