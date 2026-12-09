// @vitest-environment happy-dom
// Customs, fourth step (moonshots.html#customs; LABS-BUILT.md "Customs"): the wall on tool results. A page the Agent
// fetched or a file it read during a run in Room A is kept in the chat tagged A; a later run of the same chat in Room B
// gets a customs note in its place (and the call's input emptied), records one stop for A, and cannot page the spilled
// output either. Only the person's press lets A's results into B. A compaction summary holds no Room's results. A note
// typed in a Room's Memory sheet belongs to that Room. With no Room (the lab off), nothing changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bringResultsAcross, customsResultNote, tagMessage, tagResults, walledHistory } from "../src/core/customs-results";
import { compactConversation } from "../src/core/compact";
import { runTurn } from "../src/core/loop";
import { bringLabel, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, Conversation, ModelMessage, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const PAGE = "Birch contract renews at 48,000 on 1 March";
const URL = "https://birch.example/contract";
const inBirch = { context: { room: "rm_birch001", roomName: "Client Birch" } };
const inAtlas = { context: { room: "rm_atlas001", roomName: "Client Atlas" } };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };

const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

function platform(output: unknown = PAGE) {
  return new FakePlatform({ actions: [action("web.fetch.v1", "none", "web")], script: [], invoke: async () => ({ status: "ok", output }) });
}

/** A chat whose first run, in Birch, fetched the page. */
async function fetchedInBirch(p: FakePlatform) {
  p.script = [[tool("t1", "web__fetch__v1", { url: URL }), done("tool_use")], [text("Read it."), done()]];
  const first = await runTurn(p, { text: "Read the Birch contract page", options: opts(inBirch) });
  return first;
}

describe("tool results carry their Room (pure)", () => {
  const result = (id: string, content: string): ContentBlock => ({ type: "tool_result", toolUseId: id, content });

  it("tags a turn's results with the run's Room, and nothing without one", () => {
    const blocks = [result("t1", "a"), { type: "text", text: "x" } as ContentBlock];
    expect(tagResults(blocks, BIRCH)[0]).toEqual({ type: "tool_result", toolUseId: "t1", content: "a", room: "rm_birch001", roomName: "Client Birch" });
    expect(tagResults(blocks, BIRCH)[1]).toBe(blocks[1]);
    expect(tagResults(blocks, undefined)).toEqual(blocks);
  });

  it("holds back another Room's results and their calls, keeps its own and shared ones, and strips every tag", () => {
    const history: ModelMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }, { type: "tool_use", id: "t2", name: "files", input: { path: "a.txt" } }, { type: "tool_use", id: "t3", name: "x", input: { q: 1 } }] },
      { role: "user", content: [...tagResults([result("t1", PAGE)], BIRCH), ...tagResults([result("t2", "atlas file")], ATLAS), result("t3", "shared")] },
    ];
    const w = walledHistory(history, "rm_atlas001");
    const out = JSON.stringify(w.messages);
    expect(out).not.toContain(PAGE);
    expect(out).not.toContain(URL);
    expect(out).toContain(customsResultNote("Client Birch"));
    expect(out).toContain("atlas file");
    expect(out).toContain("shared");
    expect(out).not.toContain("rm_");
    expect(w.rooms).toEqual([{ room: "rm_birch001", roomName: "Client Birch", count: 1 }]);
    expect(w.messages[0]).toBe(history[0]); // untouched messages are not copied
    // No Room: nothing held, tags still stripped.
    const none = walledHistory(history, undefined);
    expect(JSON.stringify(none.messages)).toContain(PAGE);
    expect(JSON.stringify(none.messages)).not.toContain("rm_");
    expect(none.rooms).toEqual([]);
    // A summary holds back every tagged result, whatever the Room.
    const all = JSON.stringify(walledHistory(history, undefined, { hideAllTagged: true }).messages);
    expect(all).not.toContain(PAGE);
    expect(all).not.toContain("atlas file");
    expect(all).toContain("shared");
  });

  it("lets one Room's results into another on the press, and they stay readable in their own Room", () => {
    const h: ModelMessage[] = [{ role: "user", content: tagResults([result("t1", PAGE)], BIRCH) }];
    expect(bringResultsAcross([h], "rm_birch001", ATLAS, 5)).toBe(1);
    expect(bringResultsAcross([h], "rm_birch001", ATLAS, 6)).toBe(0); // already let in
    expect(JSON.stringify(walledHistory(h, "rm_atlas001").messages)).toContain(PAGE);
    expect(JSON.stringify(walledHistory(h, "rm_birch001").messages)).toContain(PAGE);
    expect(JSON.stringify(walledHistory(h, "rm_other01").messages)).not.toContain(PAGE);
  });

  it("reads a results stop back from storage and words its chip", () => {
    const stop = cleanStop({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 3 });
    expect(stop).toEqual({ kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 3 });
    expect(cleanStop({ kind: "other", room: "rm_b", itemId: "c" })).toBeUndefined();
    expect(customsChipText(stop!)).toBe("3 tool results read in Client Birch stay there. The agent did not see them.");
    expect(customsChipText({ kind: "results", count: 1 })).toBe("1 tool result read in another room stays there. The agent did not see it.");
    expect(bringLabel(stop!)).toBe("Bring them into this room");
    expect(stopKey(stop!)).toBe("results:rm_birch001");
  });
});

describe("a chat that read a page in Birch, continued in Atlas", () => {
  it("does not show the page or its address to the run in Atlas, and records one stop for Birch", async () => {
    const p = platform();
    const first = await fetchedInBirch(p);
    expect(sent(p)).toContain(PAGE); // Birch's own run read it
    const stored = await new AgentStore(p.store).getConversation(first.conversation.id);
    expect(JSON.stringify(stored?.history)).toContain("rm_birch001");
    const from = p.requests.length;
    p.script.push([text("I can't see that here."), done()]);
    const second = await runTurn(p, { text: "What does the contract say?", conversationId: first.conversation.id, options: opts(inAtlas) });
    const atlas = sent(p, from);
    expect(atlas).not.toContain("48,000");
    expect(atlas).not.toContain(URL);
    expect(atlas).not.toContain("rm_birch001");
    expect(atlas).toContain("this tool result was read in another room (Client Birch)");
    expect(second.run.status).toBe("done");
    const stops = second.run.steps.filter((s) => s.customs?.kind === "results");
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ kind: "model", action: "customs", title: "Kept at the border", customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: first.conversation.id, count: 1 } });
    expect(JSON.stringify(stops[0])).not.toContain("48,000");
  });

  it("still shows it to a later run back in Birch, and to a run with no Room (the lab off)", async () => {
    const p = platform();
    const first = await fetchedInBirch(p);
    let from = p.requests.length;
    p.script.push([text("ok"), done()]);
    const again = await runTurn(p, { text: "And the date?", conversationId: first.conversation.id, options: opts(inBirch) });
    expect(sent(p, from)).toContain("48,000");
    expect(again.run.steps.some((s) => s.customs?.kind === "results")).toBe(false);
    from = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "Once more", conversationId: first.conversation.id, options: opts() });
    expect(sent(p, from)).toContain("48,000");
    expect(sent(p, from)).not.toContain("rm_birch001");
  });

  it("cannot page Birch's spilled output from Atlas", async () => {
    const p = platform(`${PAGE}\n${"x".repeat(60_000)}`);
    const first = await fetchedInBirch(p);
    const ref = first.run.steps.find((s) => s.action === "web.fetch.v1")?.outputRef;
    expect(ref).toBeTruthy();
    const from = p.requests.length;
    p.script.push([tool("t9", "read_output", { ref }), done("tool_use")], [text("ok"), done()]);
    await runTurn(p, { text: "Read the rest", conversationId: first.conversation.id, options: opts(inAtlas) });
    expect(sent(p, from)).not.toContain("48,000");
    expect(sent(p, from)).not.toContain("chars omitted");
  });
});

describe("a compaction summary", () => {
  it("of a history kept in one Room is written from that Room's view and kept there (round twenty-one)", async () => {
    const p = new FakePlatform({ script: [[text("Summary: they talked."), done()]] });
    const history: ModelMessage[] = [
      { role: "user", content: "Read the Birch page" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
      { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
      { role: "assistant", content: [{ type: "text", text: "Done." }] },
      { role: "user", content: "Something new" },
      { role: "assistant", content: [{ type: "text", text: "Sure." }] },
    ];
    const conv = { id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history } as Conversation;
    const r = await compactConversation(p, conv, { now: 1, newId: (x) => `${x}_1` });
    expect(r?.summarized).toBe(true);
    // Birch's own view: the summary may hold what Birch read, so it is kept in Birch.
    expect(sent(p)).toContain("48,000");
    const atlas = JSON.stringify(walledHistory(conv.history, "rm_atlas001").messages);
    expect(atlas).not.toContain("Summary: they talked.");
    expect(atlas).toContain("written in another room (Client Birch)");
    expect(JSON.stringify(walledHistory(conv.history, "rm_birch001").messages)).toContain("Summary: they talked.");
  });

  it("of a history that mixes Rooms is written without any Room's results or messages", async () => {
    const p = new FakePlatform({ script: [[text("Summary: they talked."), done()]] });
    const history: ModelMessage[] = [
      { role: "user", content: tagMessage("Read the Atlas notes, 400 seats", ATLAS) },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
      { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
      { role: "assistant", content: [{ type: "text", text: "Done." }] },
      { role: "user", content: "Something new" },
      { role: "assistant", content: [{ type: "text", text: "Sure." }] },
    ];
    const conv = { id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history } as Conversation;
    const r = await compactConversation(p, conv, { now: 1, newId: (x) => `${x}_1` });
    expect(r?.summarized).toBe(true);
    expect(sent(p)).not.toContain("48,000");
    expect(sent(p)).not.toContain(URL);
    expect(sent(p)).not.toContain("400 seats");
    // A shared summary: every Room reads it.
    expect(JSON.stringify(walledHistory(conv.history, "rm_atlas001").messages)).toContain("Summary: they talked.");
  });
});

function controller() {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {}, room: { id: "rm_atlas001", name: "Client Atlas" },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, capStream: async function* () {},
    // Chat edits compare and swap, like the real storage.kv.
    cap: async (cap: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange" || !arg) return {};
      const expected = arg.expected.present ? arg.expected.value : undefined;
      if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
      if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
      return { swapped: true };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
}

describe("letting results across, from the chip", () => {
  const conv = (lastStatus: Run["status"]): Conversation => ({
    id: "conv_1", title: "t", createdAt: 1, updatedAt: 1, items: [], lastStatus,
    history: [
      { role: "user", content: "go" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "web__fetch__v1", input: { url: URL } }] },
      { role: "user", content: tagResults([{ type: "tool_result", toolUseId: "t1", content: PAGE }], BIRCH) },
    ],
  });
  const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 1 } };
  const run = { id: "run_1", conversationId: "conv_1", steps: [stop], segments: [], sources: [], context: { workspace: "w", room: "rm_atlas001", roomName: "Client Atlas" } } as unknown as Run;

  it("lets Birch's results into the run's Room on the press, and refuses while the chat runs", async () => {
    const c = controller();
    await c.store.saveConversation(conv("running"));
    c.set({ runs: { ...c.state.runs, run_1: run } });
    expect((await c.bringAcross("run_1", "step_1")).status).toBe("refused");
    expect(c.state.customs?.step_1?.text).toBe("Wait until this chat's run ends, then bring them across.");
    const saved = await c.store.getConversation("conv_1");
    await c.store.saveConversation({ ...saved!, lastStatus: "done" });
    expect((await c.bringAcross("run_1", "step_1")).status).toBe("saved");
    expect(c.state.customs?.step_1).toEqual({ state: "brought", text: "Brought 1 tool result into Client Atlas. The next run here reads it." });
    const after = await c.store.getConversation("conv_1");
    expect(JSON.stringify(walledHistory(after!.history, "rm_atlas001").messages)).toContain("48,000");
    // A stop that names another chat brings nothing.
    c.set({ runs: { ...c.state.runs, run_2: { ...run, id: "run_2", steps: [{ ...stop, customs: { ...stop.customs!, itemId: "conv_9" } }] } } });
    expect((await c.bringAcross("run_2", "step_1")).status).toBe("refused");
  });

  it("adds a note typed in the sheet to the window's Room", async () => {
    const c = controller();
    expect(c.sheetRoom()).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
    expect(await c.addMemory("Atlas wants invoices in euros", { scope: "workspace" })).toBe(true);
    const items = await c.memory.items({ workspace: "w" }, { all: true });
    expect(items.find((i) => i.text === "Atlas wants invoices in euros")).toMatchObject({ room: "rm_atlas001", roomName: "Client Atlas" });
  });
});

describe("the chip and the sheet", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  it("says how many results stay in the other Room, and the press asks the controller", async () => {
    const step: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { kind: "results", room: "rm_birch001", roomName: "Client Birch", itemId: "conv_1", count: 2 } };
    const bringAcross = vi.fn(async () => ({ status: "saved" as const }));
    const c = { state: { runs: { run_1: { id: "run_1", steps: [step] } }, customs: {} }, bringAcross, openCrossing: vi.fn() };
    await act(() => render(<StepRow step={step} c={c as never} />, root));
    const chip = root.querySelector(".step-customs")!;
    expect(chip.textContent).toContain("2 tool results read in Client Birch stay there. The agent did not see them.");
    const btn = [...chip.querySelectorAll("button")].find((b) => b.textContent === "Bring them into this room")!;
    await act(() => btn.click());
    expect(bringAcross).toHaveBeenCalledWith("run_1", "step_1");
    expect([...chip.querySelectorAll("button")].some((b) => b.textContent === "Ask in Client Birch instead")).toBe(true);
  });

  it("tells the person a note added in a Room is kept there", async () => {
    const s = { memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {} }, convs: [] };
    const inRoom = { mini: { settings: {} }, closeMemory: vi.fn(), sheetRoom: () => ({ id: "rm_atlas001", name: "Client Atlas" }) };
    await act(() => render(<MemorySheet c={inRoom as never} s={s as never} />, root));
    expect(root.textContent).toContain("One short line, kept in Client Atlas. Passwords and keys are refused.");
    render(null, root);
    const outside = { mini: { settings: {} }, closeMemory: vi.fn(), sheetRoom: () => undefined };
    await act(() => render(<MemorySheet c={outside as never} s={s as never} />, root));
    expect(root.textContent).toContain("One short line. Passwords and keys are refused.");
  });
});
