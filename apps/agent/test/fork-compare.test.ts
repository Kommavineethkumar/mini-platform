// AGT-23 model: what "Fork from here" would copy (core/branch.ts forkPreview, and the card's sentences), and Compare
// branches' choices, split and read (ui/run/compare.ts).
import { describe, expect, it, vi } from "vitest";
import { branchFromItem, forkConversation, forkPreview, switchBranch } from "../src/core/branch";
import type { Conversation, ConvItem, ModelMessage, Run } from "../src/core/types";
import { splitLine } from "../src/ui/BranchCompare";
import { forkCardLines } from "../src/ui/MessageMenu";
import { compareChoices, loadBranchCompare, openThreadLabel, splitThreads } from "../src/ui/run/compare";

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const note = (id: string, text: string): ConvItem => ({ kind: "note", id, text, at: 1 });
const history: ModelMessage[] = [
  { role: "user", content: "First question" }, { role: "assistant", content: [{ type: "text", text: "First answer." }] },
  { role: "user", content: "Second question" }, { role: "assistant", content: [{ type: "text", text: "Second answer." }] },
];
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Q3 invoices", createdAt: 1, updatedAt: 5,
  items: [user("m1", "First question"), runItem("i1", "r1"), note("n1", "Steered"), user("m2", "Second question"), runItem("i2", "r2")],
  history, lastRunId: "r2", lastStatus: "done", ...o,
});
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});

describe("forkPreview: what the fork keeps", () => {
  it("on your message keeps that message's whole turn; on an answer ends after it", () => {
    const at1 = forkPreview(chat(), "m1");
    expect(at1).toMatchObject({ ok: true, messages: 1, answers: 1, notes: 1, at: "message", pinned: 0, memoryOff: false, onlyOpenBranch: false });
    const atAnswer = forkPreview(chat(), "i1");
    expect(atAnswer).toMatchObject({ ok: true, messages: 1, answers: 1, notes: 0, at: "answer" });
    expect(forkPreview(chat(), "i2")).toMatchObject({ ok: true, messages: 2, answers: 2, notes: 1 });
  });

  it("counts the same items forkConversation copies", async () => {
    const conv = chat();
    const saved: Conversation[] = [];
    const store = { getConversation: async () => structuredClone(conv), saveConversation: async (c: Conversation) => { saved.push(c); return c; } };
    for (const id of ["m1", "i1", "m2", "i2"]) {
      const p = forkPreview(conv, id);
      const r = await forkConversation(store as never, "conv_1", { itemId: id, newId: () => `f_${id}` });
      expect(r.ok && p.ok).toBe(true);
      if (!r.ok || !p.ok) continue;
      const items = r.conversation.items;
      expect([items.filter((x) => x.kind === "user").length, items.filter((x) => x.kind === "run").length, items.filter((x) => x.kind === "note").length]).toEqual([p.messages, p.answers, p.notes]);
    }
  });

  it("names what else comes along: project, pins, mode, memory, worktree, and that other branches stay", () => {
    const conv = chat({
      project: "Finance", interactionMode: "plan", memoryOff: true,
      pinnedContext: [{ id: "p1" }, { id: "p2" }] as never,
      worktree: { path: "/w", branch: "mini/fix" } as never,
    });
    expect(branchFromItem(conv, "i1", { now: 2, newId: () => "br_x" }).ok).toBe(true);
    const p = forkPreview(conv, "i1");
    expect(p).toMatchObject({ ok: true, project: "Finance", pinned: 2, mode: "plan", memoryOff: true, worktree: "mini/fix", onlyOpenBranch: true });
    const lines = forkCardLines(p);
    expect("error" in lines).toBe(false);
    if ("error" in lines) return;
    expect(lines.lead).toBe("A new chat takes the history up to this answer: 1 message, 1 answer.");
    expect(lines.keeps).toEqual([
      "It keeps the project “Finance”, 2 pinned items, Plan mode and memory off.",
      "It works in the same worktree (mini/fix), so file changes there show in both.",
      "Only the direction you are in is copied; the others stay here.",
    ]);
    expect(lines.stays).toBe("This chat stays as it is. Nothing is sent and the agent does not run.");
  });

  it("act mode is not mentioned, and a plain chat keeps nothing extra", () => {
    const lines = forkCardLines(forkPreview(chat({ interactionMode: "act" }), "m2"));
    expect(lines).toMatchObject({ lead: "A new chat takes the history up to this message and its reply: 2 messages, 2 answers, 1 note.", keeps: [] });
  });

  it("is refused for an unknown item and inside summarised turns, with a reason the card can say", () => {
    expect(forkPreview(chat(), "nope")).toEqual({ ok: false, reason: "item_not_found" });
    expect(forkCardLines({ ok: false, reason: "item_not_found" })).toEqual({ error: "That message is no longer in this chat." });
    // The model history no longer holds the start of the turn the cut would drop: it was summarised.
    const compacted = chat({ history: [{ role: "user", content: "A summary of what came before" }, { role: "assistant", content: [{ type: "text", text: "Noted." }] }] });
    expect(forkPreview(compacted, "i1")).toEqual({ ok: false, reason: "compacted" });
    expect(forkCardLines({ ok: false, reason: "compacted" })).toEqual({ error: expect.stringContaining("summarised") });
  });
});

describe("Compare branches: choices", () => {
  it("offers nothing for a plain chat", () => {
    expect(compareChoices(chat(), [{ id: "conv_1", title: "Q3 invoices" }])).toEqual([]);
  });

  it("a fork compares with the chat it came from first, while that chat exists", () => {
    const fork = chat({ id: "conv_f", title: "Q3 invoices (fork)", forkOf: { conversationId: "conv_1", title: "Q3 old name", at: 3 } });
    const convs = [{ id: "conv_1", title: "Q3 invoices" }, { id: "conv_f", title: "Q3 invoices (fork)", forkOf: { conversationId: "conv_1", title: "Q3" } }];
    expect(compareChoices(fork, convs)).toEqual([{ key: "chat:conv_1", label: "Q3 invoices", detail: "The chat this was forked from" }]);
    expect(compareChoices(fork, convs.slice(1))).toEqual([]); // the source was deleted
    // From the source, its forks.
    expect(compareChoices(chat(), convs)).toEqual([{ key: "chat:conv_f", label: "Q3 invoices (fork)", detail: "Forked from this chat" }]);
  });

  it("a branched chat lists the branch it started from first, then the others", () => {
    const conv = chat();
    branchFromItem(conv, "i1", { now: 2, newId: () => "br_a", label: "Try A" });
    switchToMain(conv);
    branchFromItem(conv, "i2", { now: 3, newId: () => "br_b", label: "Try B" });
    const keys = compareChoices(conv, []).map((x) => [x.key, x.detail]);
    expect(conv.activeBranchId).toBe("br_b");
    expect(keys).toEqual([["branch:main", "The direction this one started from"], ["branch:br_a", "Another direction of this chat"]]);
    expect(openThreadLabel(conv)).toBe("Try B");
    expect(openThreadLabel(chat())).toBe("Q3 invoices");
  });
});

/** Back to the main thread, the way the stepper does it. */
const switchToMain = (conv: Conversation) => switchBranch(conv, "main", 2.5);

describe("Compare branches: split and read", () => {
  it("splits where the item ids stop matching", () => {
    const a = [user("m1", "x"), runItem("i1", "r1"), user("m2", "y")];
    const b = [user("m1", "x"), runItem("i1", "r1"), user("m9", "z"), runItem("i9", "r9")];
    const s = splitThreads(a, b);
    expect(s.shared).toBe(2);
    expect(s.forkItem?.id).toBe("i1");
    expect(s.left.map((x) => x.id)).toEqual(["m2"]);
    expect(s.right.map((x) => x.id)).toEqual(["m9", "i9"]);
    expect(splitThreads([user("a", "1")], [user("b", "2")])).toMatchObject({ shared: 0, left: [{ id: "a" }], right: [{ id: "b" }] });
    expect(splitThreads([user("a", "1")], [user("b", "2")]).forkItem).toBeUndefined();
  });

  it("says where they split", () => {
    expect(splitLine({ split: { shared: 2, forkItem: user("m1", "Compare   Q3\nto budget"), left: [], right: [] } })).toBe("Both share the first 2 items, up to your message “Compare Q3 to budget”. Each side shows what came after.");
    expect(splitLine({ split: { shared: 1, forkItem: runItem("i1", "r1"), left: [], right: [] } })).toBe("Both share the first item, up to an answer. Each side shows what came after.");
    expect(splitLine({ split: { shared: 0, left: [], right: [] } })).toBe("These threads share nothing: each is shown from its start.");
  });

  it("reads a fork's source and only the runs shown after the split, reusing the ones already loaded", async () => {
    const source = chat();
    const fork = chat({ id: "conv_f", title: "Fork", items: [user("m1", "First question"), runItem("i1", "r1"), user("m5", "Another angle"), runItem("i5", "r5")], forkOf: { conversationId: "conv_1", title: "Q3 invoices", at: 3 } });
    const getRun = vi.fn(async (id: string) => (id === "r2" ? run("r2", "Three vendors over.") : undefined));
    const store = { getConversation: vi.fn(async (id: string) => (id === "conv_1" ? source : undefined)), getRun };
    const convs = [{ id: "conv_1", title: "Q3 invoices" }];
    const known = { r5: run("r5", "Five vendors drift.") };
    const d = await loadBranchCompare(store, fork, convs, "chat:conv_1", known);
    expect("error" in d).toBe(false);
    if ("error" in d) return;
    expect(d.left.label).toBe("Fork");
    expect(d.right.label).toBe("Q3 invoices");
    expect(d.split.shared).toBe(2);
    expect(d.split.left.map((x) => x.id)).toEqual(["m5", "i5"]);
    expect(d.split.right.map((x) => x.id)).toEqual(["n1", "m2", "i2"]);
    expect(Object.keys(d.runs).sort()).toEqual(["r2", "r5"]);
    expect(getRun).toHaveBeenCalledTimes(1); // r5 was known; r1 is before the split
    expect(getRun).toHaveBeenCalledWith("r2", { readOnly: true });
  });

  it("reads an inactive branch from the chat itself, and says why when the other side is gone", async () => {
    const conv = chat();
    branchFromItem(conv, "i1", { now: 2, newId: () => "br_a", label: "Try A" });
    const store = { getConversation: vi.fn(), getRun: vi.fn(async () => undefined) };
    const d = await loadBranchCompare(store, conv, [], "branch:main");
    expect(store.getConversation).not.toHaveBeenCalled();
    expect("error" in d ? d.error : d.split.right.map((x) => x.id)).toEqual(["n1", "m2", "i2"]);
    expect(await loadBranchCompare(store, conv, [], "branch:gone")).toEqual({ error: "There is nothing to compare with here any more." });
    const fork = chat({ id: "conv_f", forkOf: { conversationId: "conv_1", title: "Q3", at: 3 } });
    expect(await loadBranchCompare(store, fork, [{ id: "conv_1", title: "Q3" }], "chat:conv_1")).toEqual({ error: "That chat no longer exists." });
  });

  it("only reads: neither chat changes", async () => {
    const source = chat();
    const fork = chat({ id: "conv_f", forkOf: { conversationId: "conv_1", title: "Q3", at: 3 } });
    const before = [JSON.stringify(source), JSON.stringify(fork)];
    await loadBranchCompare({ getConversation: async () => source, getRun: async () => undefined }, fork, [{ id: "conv_1", title: "Q3" }], "chat:conv_1");
    expect([JSON.stringify(source), JSON.stringify(fork)]).toEqual(before);
  });
});
