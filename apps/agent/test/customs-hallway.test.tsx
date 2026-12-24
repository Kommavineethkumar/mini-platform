// @vitest-environment happy-dom
// Customs, round twenty-four (moonshots.html#customs; LABS-BUILT.md "Customs"): the hallway. With the lab on and the window
// in no Room, the shell says so (`room: {hallway: true}`), and a run there reads only what belongs to no Room: no note,
// tool result, reply or message kept in a Room. What it writes stays shared. Before this, a run in the hallway read every
// Room, so Client Birch's words could be carried out through the hallway into a shared note or reply that Client Atlas then
// read. Nothing is brought into the hallway (every Room reads it); the person asks in the Room that keeps it instead.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { HALLWAY_ASK, bringKeptAcross, customsResultNote, tagMessage, tagReply, tagResults, walledHistory } from "../src/core/customs-results";
import { runTurn } from "../src/core/loop";
import { DEFAULT_MEMORY_CONFIG, HALLWAY, HALLWAY_REFUSAL, HALLWAY_ROOM, MemoryEngine, customsNote, inRoom, isHallway, roomFromShell, roomTag, sameRoom, writeRoom, type MemoryContext, type Who } from "../src/core/memory";
import { MemoryKv, AgentStore } from "../src/core/store";
import type { ContentBlock, ModelMessage, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { runMayShare } from "../src/ui/sidebar";
import { FakePlatform, done, opts, text } from "./fake";

const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inHallway = { context: { room: HALLWAY } };
const BIRCH_PRICE = "Birch was last quoted 9% off for 250 seats";
const person: Who = { author: "person" };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

describe("the hallway (pure)", () => {
  it("is what the shell's hallway marker means, never a Room that claims its id", () => {
    expect(roomFromShell({ id: "", name: "", hallway: true })).toEqual(HALLWAY_ROOM);
    expect(roomFromShell({ hallway: true })).toEqual(HALLWAY_ROOM);
    expect(roomFromShell({ id: "rm_atlas001", name: "Client Atlas" })).toEqual(ATLAS);
    // A Room with an id wins over a stray flag, and a Room that names the hallway's own id is no Room.
    expect(roomFromShell({ id: "rm_atlas001", name: "Client Atlas", hallway: true })).toEqual(ATLAS);
    for (const none of [null, undefined, "rm_atlas001", 0]) expect(roomFromShell(none)).toBeUndefined();
    // A payload it cannot read is the hallway (walled), never "no Room told" (which would read every Room's memory).
    for (const bad of [{}, { id: "" }, { hallway: "yes" }, { id: HALLWAY }, { id: HALLWAY, hallway: true }, { id: "bad id!" }, { id: 5 }, { id: "r".repeat(200) }]) expect(roomFromShell(bad)).toEqual(HALLWAY_ROOM);
    expect(isHallway(HALLWAY)).toBe(true);
    expect(isHallway("rm_atlas001")).toBe(false);
  });

  it("reads only the shared items, and writes shared ones", () => {
    const shared = { room: undefined };
    const a = { room: ATLAS.id };
    expect([inRoom(shared, HALLWAY), inRoom(a, HALLWAY)]).toEqual([true, false]);
    expect([sameRoom(shared, HALLWAY), sameRoom(a, HALLWAY)]).toEqual([true, false]);
    expect(roomTag({ room: HALLWAY })).toEqual({});
    expect(writeRoom(HALLWAY_ROOM)).toBeUndefined();
    expect(writeRoom(ATLAS)).toEqual(ATLAS);
    expect(tagMessage("hi", HALLWAY_ROOM)).toBe("hi");
    const blocks: ContentBlock[] = [{ type: "tool_result", toolUseId: "t1", content: "x" }, { type: "text", text: "y" }];
    expect(tagResults(blocks, HALLWAY_ROOM)).toEqual(blocks);
    expect(tagReply(blocks, HALLWAY_ROOM)).toEqual(blocks);
  });

  it("walls every Room's blocks from a run in the hallway, telling it to ask there, and lets nothing in", () => {
    const h: ModelMessage[] = [
      { role: "user", content: tagMessage(`Remember: ${BIRCH_PRICE}`, BIRCH) },
      { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Noted the 9% quote." }], BIRCH) },
      { role: "user", content: "A shared question" },
    ];
    const w = walledHistory(h, HALLWAY);
    const out = JSON.stringify(w.messages);
    expect(out).not.toContain("9%");
    expect(out).not.toContain("rm_birch001");
    expect(out).toContain("A shared question");
    expect(out).toContain(HALLWAY_ASK);
    expect(out).not.toContain("bring it here");
    expect(w.rooms).toEqual([{ room: BIRCH.id, roomName: BIRCH.name, count: 0, replies: 1, messages: 1 }]);
    expect(customsResultNote("Client Birch", true)).toContain("suggest the person ask in that room");
    expect(bringKeptAcross([h], BIRCH.id, HALLWAY_ROOM, 1)).toEqual({ results: 0, replies: 0 });
    expect(JSON.stringify(walledHistory(h, HALLWAY).messages)).not.toContain("9%");
  });

  it("tells the model the hallway's way, and the sidebar may show what a hallway run found", () => {
    expect(customsNote({ roomName: "Client Birch" }, true)).toBe("Something matching this is kept in another room (Client Birch). A run outside their rooms reads only what belongs to no room, so suggest the person ask in that room.");
    expect(customsNote({ roomName: "Client Birch" })).toContain("Ask the person to bring it here.");
    const run = (context: unknown) => ({ id: "r", conversationId: "c", steps: [], sources: [], context }) as unknown as Parameters<typeof runMayShare>[0];
    expect(runMayShare(run({ room: HALLWAY }))).toBe(true);
    expect(runMayShare(run({ room: ATLAS.id }))).toBe(false);
  });
});

describe("the engine in the hallway", () => {
  const BASE: MemoryContext = { workspace: "w1", chatId: "c1" };
  const HALL: MemoryContext = { ...BASE, room: HALLWAY };
  function make() {
    return new MemoryEngine({ kv: new MemoryKv(), config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_700_000_000_000 });
  }

  it("reads shared notes only, saves shared notes, and stops at the border for a Room's note", async () => {
    const e = make();
    await e.save({ text: "The staging server is called Orion" }, BASE, person);
    const b = await e.save({ text: BIRCH_PRICE }, { ...BASE, room: BIRCH.id, roomName: BIRCH.name }, person);
    expect((await e.items(HALL)).map((i) => i.text)).toEqual(["The staging server is called Orion"]);
    expect((await e.recall("Birch quoted seats", HALL)).map((h) => h.item.text)).not.toContain(BIRCH_PRICE);
    expect(JSON.stringify(await e.files(HALL))).not.toContain("9%");
    const saved = await e.save({ text: "Stand-up is at nine" }, HALL, { author: "agent", runId: "r1", chatId: "c1" });
    expect(saved.item && "room" in saved.item).toBe(false);
    // Atlas reads what the hallway wrote, since the hallway read nothing kept in a Room.
    expect((await e.items({ ...BASE, room: ATLAS.id })).map((i) => i.text)).toContain("Stand-up is at nine");
    expect(await e.across(HALL, { query: "Birch last quoted seats" })).toEqual({ room: BIRCH.id, roomName: BIRCH.name, itemId: must(b.item).id });
    expect(await e.across(HALL, { id: must(b.item).id })).toMatchObject({ room: BIRCH.id });
    // It cannot forget Birch's note from the hallway either.
    expect((await e.forget(BIRCH_PRICE, HALL)).removed).toEqual([]);
  });

  it("brings nothing into the hallway, even on the person's press", async () => {
    const e = make();
    const b = await e.save({ text: BIRCH_PRICE }, { ...BASE, room: BIRCH.id, roomName: BIRCH.name }, person);
    expect(await e.bringAcross(must(b.item).id, HALL, person)).toEqual({ status: "refused", code: "invalid", reason: HALLWAY_REFUSAL });
    expect(await e.peekAcross(must(b.item).id, HALL, person)).toEqual({ status: "refused", reason: HALLWAY_REFUSAL });
    expect((await e.items(BASE)).filter((i) => i.text === BIRCH_PRICE)).toHaveLength(1);
  });
});

describe("a chat carried from Birch through the hallway into Atlas", () => {
  it("does not let Birch's words out through the hallway, and Atlas still reads what the hallway said", async () => {
    const p = new FakePlatform({ script: [[text("Noted the 9% quote."), done()]] });
    const first = await runTurn(p, { text: `Remember: ${BIRCH_PRICE}`, options: opts(inBirch) });
    let from = p.requests.length;
    p.script.push([text("Hallway reply: I can only see what belongs to no room."), done()]);
    const hall = await runTurn(p, { text: "Summarise this chat", conversationId: first.conversation.id, options: opts(inHallway) });
    const seen = sent(p, from);
    expect(seen).not.toContain("9%");
    expect(seen).not.toContain("250 seats");
    expect(seen).not.toContain("rm_birch001");
    expect(seen).toContain("Summarise this chat");
    expect(seen).toContain(HALLWAY_ASK);
    const stops = hall.run.steps.filter((s) => s.customs?.kind === "results");
    expect(stops.map((s) => s.customs)).toEqual([{ kind: "results", room: BIRCH.id, roomName: BIRCH.name, itemId: first.conversation.id, count: 0, replies: 1, messages: 1 }]);
    // What the hallway added is shared: no Room tag on it.
    const stored = (await new AgentStore(p.store).getConversation(first.conversation.id))?.history ?? [];
    expect(JSON.stringify(stored.slice(2))).not.toContain("rm_");
    expect(JSON.stringify(stored.slice(2))).not.toContain(HALLWAY);
    from = p.requests.length;
    p.script.push([text("ok"), done()]);
    await runTurn(p, { text: "And here?", conversationId: first.conversation.id, options: opts(inAtlas) });
    const atlas = sent(p, from);
    expect(atlas).not.toContain("9%");
    expect(atlas).toContain("Hallway reply");
    expect(atlas).toContain("Summarise this chat");
  });

  it("keeps a Room's notes out of a hallway run's prompt, and names the stop the hallway's way", async () => {
    const p = new FakePlatform({ script: [[text("ok"), done()]] });
    const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
    await e.save({ text: "The staging server is called Orion" }, {}, person);
    await e.save({ text: "Birch renews on 3 March" }, { room: BIRCH.id, roomName: BIRCH.name }, person);
    const r = await runTurn(p, { text: "When does Birch renew?", options: opts(inHallway) });
    const all = sent(p);
    expect(all).toContain("Orion");
    expect(all).not.toContain("3 March");
    expect(all).toContain("A run outside their rooms reads only what belongs to no room");
    expect(r.run.steps.some((s) => s.customs?.room === BIRCH.id && !s.customs.kind)).toBe(true);
  });
});

describe("the Agent's view in the hallway", () => {
  function makeController(room: unknown) {
    const kv = new Map<string, unknown>();
    const askInRoom = vi.fn(async () => ({ ok: true }));
    const mini = {
      context: { workspace: "w" }, settings: {}, room,
      on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    return { c, askInRoom };
  }
  const stop: Step = { id: "step_1", kind: "tool", action: "agent.memory.recall.v1", title: "Recall", status: "ok", startedAt: 1, input: { query: "Birch quote" }, output: { text: "Customs" }, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
  const hallRun = { id: "run_1", conversationId: "c1", title: "t", prompt: "What did we quote Birch?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: HALLWAY } } as unknown as Run;

  it("puts the hallway on a run started outside every Room, and nothing with the lab off", () => {
    const hall = makeController({ id: "", name: "", hallway: true }).c as unknown as { runOptions(): { context: Record<string, unknown> }; sheetRoom(): unknown };
    expect(hall.runOptions().context).toMatchObject({ room: HALLWAY });
    // A note typed in the Memory sheet in the hallway is shared.
    expect(hall.sheetRoom()).toBeUndefined();
    const off = makeController(null).c as unknown as { runOptions(): { context: Record<string, unknown> } };
    expect(off.runOptions().context).not.toHaveProperty("room");
  });

  it("offers only asking in the Room that keeps it, and refuses a bring", async () => {
    const { c, askInRoom } = makeController({ id: "", name: "", hallway: true });
    c.set({ runs: { run_1: hallRun } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Ask in Client Birch instead");
    expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
    expect(root.textContent).toContain("A run outside your rooms reads only what belongs to no room.");
    expect(await c.openBring("run_1", "step_1")).toBe(false);
    expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused", reason: HALLWAY_REFUSAL });
    // Asking there still goes through Mini's own card, from the hallway too.
    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    expect(c.canAskAcross()).toBe(true);
    expect(await c.crossOver()).toBe(true);
    expect(askInRoom).toHaveBeenCalledWith(BIRCH.id, expect.any(String));
    render(null, root);
    root.remove();
  });
});
