// @vitest-environment happy-dom
// Customs, round sixty-one (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on a bot's working memory. A bot the
// person talked to in Client Atlas could save Atlas's price in its own memory (`bot-mem:<id>`), and the next run of the same
// bot in Client Birch, in the hallway or on its schedule read it in `<bot_state>`. Now a value written in a Room is tagged
// with it, and a run anywhere else never reads it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { SEALED_BOTMEM_ROOM, botMemoryKey, patchBotMemoryObject, readBotMemoryDoc, setBotMemoryEntry } from "../src/core/bot-state";
import { botMemCustomsNote, botMemStop, botMemoryFor, walledKey } from "../src/core/customs-botmem";
import { carryingLines, keptOut } from "../src/core/customs-carried";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { BotMemoryDoc, Run, Step } from "../src/core/types";
import { execBotMemoryTool } from "../src/core/virtual";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inHallway = { context: { room: HALLWAY } };
const ATLAS_PRICE = "400 seats at 12% off, renews 1 June";
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages, r.tail]));

const doc = (keys: BotMemoryDoc["keys"], seen?: BotMemoryDoc["seen"]): BotMemoryDoc => ({ v: 2, keys, ...(seen ? { seen } : {}), updatedAt: 1 });

async function botPlatform() {
  const p = new FakePlatform({ script: [] });
  await new AgentStore(p.store).saveConversation({ id: "bot", bot: true, title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [] });
  return p;
}

describe("walls on a bot's memory (pure)", () => {
  const d = doc({
    atlas_quote: { value: ATLAS_PRICE, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name },
    atlas_seats: { value: 400, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name },
    birch_quote: { value: "9% off", updatedAt: 1, room: BIRCH.id, roomName: BIRCH.name },
    cursor: { value: 7, updatedAt: 1, kind: "cursor" },
  }, { mail: ["m1", "m2"] });

  it("reads a Room's own keys and the shared ones, the hallway only the shared ones, and no Room everything", () => {
    const birch = botMemoryFor(d, BIRCH.id);
    expect(Object.keys(birch.doc.keys).sort()).toEqual(["birch_quote", "cursor"]);
    expect(birch.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 2 }]);
    // The seen-lists are ids it handled, kept whole so a bot never handles one twice.
    expect(birch.doc.seen).toEqual({ mail: ["m1", "m2"] });
    const hall = botMemoryFor(d, HALLWAY);
    expect(Object.keys(hall.doc.keys)).toEqual(["cursor"]);
    expect(hall.walled.map((w) => [w.room, w.count])).toEqual([[ATLAS.id, 2], [BIRCH.id, 1]]);
    expect(botMemoryFor(d, undefined)).toEqual({ doc: d, walled: [] });
    expect(walledKey(d, "atlas_quote", BIRCH.id)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, count: 1 });
    expect(walledKey(d, "atlas_quote", ATLAS.id)).toBeUndefined();
    expect(walledKey(d, "missing", BIRCH.id)).toBeUndefined();
    expect(walledKey(d, "atlas_quote", undefined)).toBeUndefined();
  });

  it("tells the model counts and Room names, never a key or a value", () => {
    const note = botMemCustomsNote(botMemoryFor(d, BIRCH.id).walled, BIRCH.id);
    expect(note).toBe("Customs: 2 keys of this bot's memory were written in another room (Client Atlas) and stay there. If the task needs them, suggest the person ask in that room.");
    expect(note).not.toContain("atlas_");
    expect(botMemCustomsNote([], BIRCH.id)).toBe("");
    expect(botMemCustomsNote([{ room: BIRCH.id, count: 1 }], HALLWAY)).toContain("1 key of this bot's memory was written in another room and stays there. A run outside their rooms reads only");
  });

  it("is a stop of its own kind: one chip per Room, read back from storage, counted at the border", () => {
    const stop = botMemStop({ room: ATLAS.id, roomName: ATLAS.name, count: 2 }) ?? { room: "", itemId: "" };
    expect(stop).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 2 });
    expect(botMemStop({ room: SEALED_BOTMEM_ROOM, count: 1 })).toBeUndefined();
    expect(stopKey(stop)).toBe(`botmem:${ATLAS.id}`);
    expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
    expect(customsChipText(stop)).toBe("2 keys of the bot's memory written in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText({ ...stop, count: 1 })).toBe("1 key of the bot's memory written in Client Atlas stays there. The agent did not see it.");
    expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, keys: 2 })]);
    const none = { notes: 0, results: 0, replies: 0, messages: 0 };
    const lines = carryingLines({ room: BIRCH.id, roomName: BIRCH.name, here: none, shared: none, brought: [] }, [stop]);
    expect(lines.lines.map((l) => l.text)).toContain("Stayed in Client Atlas: 2 keys of the bot's memory. The agent did not see them.");
  });
});

describe("where a bot's memory keeps the Room", () => {
  it("keeps the tag on read, seals a tag it cannot read, and treats the hallway's as shared", async () => {
    const kv = new MemoryKv();
    await kv.set(botMemoryKey("bot"), { v: 2, updatedAt: 1, keys: {
      a: { value: 1, updatedAt: 1, room: ATLAS.id, roomName: "Client\u0000Atlas" },
      b: { value: 2, updatedAt: 1, room: "not a room id!" },
      c: { value: 3, updatedAt: 1, room: HALLWAY },
      d: { value: 4, updatedAt: 1 },
    } });
    const read = await readBotMemoryDoc(kv, "bot");
    expect(read.keys.a).toMatchObject({ room: ATLAS.id, roomName: "Client Atlas" });
    expect(read.keys.b).toMatchObject({ room: SEALED_BOTMEM_ROOM });
    expect(read.keys.c?.room).toBeUndefined();
    expect(read.keys.d?.room).toBeUndefined();
    expect(Object.keys(botMemoryFor(read, BIRCH.id).doc.keys)).toEqual(["c", "d"]);
  });

  it("writes the run's Room, the hallway as shared, and an edit with no Room keeps the tag it had", async () => {
    const kv = new MemoryKv();
    await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 2 });
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
    // The person's edit (or another caller's, or a run with the lab off) keeps the value in Atlas.
    await setBotMemoryEntry(kv, "bot", "quote", "12% off", { now: 3 });
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "12% off", room: ATLAS.id });
    await patchBotMemoryObject(kv, "bot", { quote: "13% off" }, 4);
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "13% off", room: ATLAS.id });
    // A run in Birch that sets the same key writes its own value (round sixty-three: Atlas's stays, under the same key).
    await patchBotMemoryObject(kv, "bot", { quote: "9% off" }, 5, BIRCH);
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote).toMatchObject({ value: "9% off", room: BIRCH.id });
    // The hallway writes a shared value.
    await setBotMemoryEntry(kv, "bot", "quote", "none yet", { room: HALLWAY_ROOM, now: 6 });
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote?.room).toBeUndefined();
    await setBotMemoryEntry(kv, "bot", "quote", "again", { room: null, now: 7 });
    expect((await readBotMemoryDoc(kv, "bot")).keys.quote?.room).toBeUndefined();
  });

  it("answers the bot_state tools from the run's Room", async () => {
    const kv = new MemoryKv();
    await setBotMemoryEntry(kv, "bot", "atlas_quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
    await setBotMemoryEntry(kv, "bot", "cursor", 7, { now: 1 });
    const get = await execBotMemoryTool("bot_state_get", { key: "atlas_quote" }, kv, "bot", 2, BIRCH);
    expect(get?.content).toBe("atlas_quote was written in another room (Client Atlas) and stays there. Customs: you cannot read it here; if the task needs it, suggest the person ask in that room.");
    expect(get?.content).not.toContain("12%");
    expect(get?.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 1 }]);
    const list = await execBotMemoryTool("bot_state_list", {}, kv, "bot", 2, HALLWAY_ROOM);
    expect(list?.content).not.toContain("atlas_quote");
    expect(list?.content).not.toContain("12%");
    expect(JSON.parse(list?.content ?? "{}")).toMatchObject({ keys: [{ key: "cursor" }], customs: expect.stringContaining("1 key of this bot's memory was written in another room (Client Atlas)") });
    expect((await execBotMemoryTool("bot_state_get", { key: "atlas_quote" }, kv, "bot", 2, ATLAS))?.content).toContain("12%");
    expect((await execBotMemoryTool("bot_state_list", {}, kv, "bot", 2))?.content).toContain("12%");
    await execBotMemoryTool("bot_state_set", { key: "birch_quote", value: "9% off" }, kv, "bot", 3, BIRCH);
    expect((await readBotMemoryDoc(kv, "bot")).keys.birch_quote).toMatchObject({ room: BIRCH.id });
  });
});

describe("walls on a bot's memory in a run", () => {
  it("keeps what the bot saved in Atlas from its runs in Birch and the hallway", async () => {
    const p = await botPlatform();
    p.script.push([tool("t1", "bot_state_set", { key: "atlas_quote", value: ATLAS_PRICE }), done("tool_use")], [text("Saved."), done()]);
    await runTurn(p, { conversationId: "bot", text: "Remember Atlas's renewal terms", options: opts(inAtlas) });
    expect((await readBotMemoryDoc(p.store, "bot")).keys.atlas_quote).toMatchObject({ value: ATLAS_PRICE, room: ATLAS.id, roomName: ATLAS.name });

    let from = p.requests.length;
    p.script.push([tool("t2", "bot_state_list", {}), tool("t3", "bot_state_get", { key: "atlas_quote" }), done("tool_use")], [text("Nothing for Birch yet."), done()]);
    const r = await runTurn(p, { conversationId: "bot", text: "What do you know about the renewal?", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).not.toContain("400 seats");
    expect(out).toContain("1 key of this bot's memory was written in another room (Client Atlas) and stays there.");
    const stops = r.run.steps.filter((s) => s.customs?.kind === "botmem");
    expect(stops).toEqual([expect.objectContaining({ title: "Kept at the border", summary: "a key of the bot's memory from Client Atlas", customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 1 } })]);
    expect(JSON.stringify(r.run.steps.map((s) => [s.input, s.output, s.summary]))).not.toContain("12%");

    from = p.requests.length;
    p.script.push([text("Nothing shared."), done()]);
    const h = await runTurn(p, { conversationId: "bot", text: "Any renewal notes?", options: opts(inHallway) });
    expect(sent(p, from)).not.toContain("12%");
    expect(h.run.steps.filter((s) => s.customs?.kind === "botmem")).toHaveLength(1);
  });

  it("walls a value the person put in Atlas, lets Atlas read it, and changes nothing with no Room", async () => {
    const p = await botPlatform();
    await setBotMemoryEntry(p.store, "bot", "atlas_quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
    await setBotMemoryEntry(p.store, "bot", "cursor", 7, { now: 1 });

    let from = p.requests.length;
    p.script.push([text("Here."), done()]);
    await runTurn(p, { conversationId: "bot", text: "Check in", options: opts(inBirch) });
    let out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).toContain('<bot_state>{\\"cursor\\":7}</bot_state>');

    from = p.requests.length;
    p.script.push([text("Here."), done()]);
    const own = await runTurn(p, { conversationId: "bot", text: "Check in", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("12%");
    // (The Birch turn before it is walled from Atlas by the chat's own wall; nothing of the bot's memory is.)
    expect(own.run.steps.some((s) => s.customs?.kind === "botmem")).toBe(false);

    from = p.requests.length;
    p.script.push([text("Here."), done()]);
    const off = await runTurn(p, { conversationId: "bot", text: "Check in", options: opts() });
    out = sent(p, from);
    expect(out).toContain("12%");
    expect(out).not.toContain("Customs:");
    expect(off.run.steps.some((s) => s.customs)).toBe(false);
  });
});

describe("the chip for a bot's memory", () => {
  function makeController() {
    const kv = new Map<string, unknown>();
    const askInRoom = vi.fn(async () => ({ ok: true }));
    const mini = {
      context: { workspace: "w" }, settings: {}, room: BIRCH,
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
  const stop: Step = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", summary: "a key of the bot's memory from Client Atlas", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "botmem", kind: "botmem", count: 1 } } as Step;
  const run = { id: "run_1", conversationId: "bot", title: "t", prompt: "What do you know about the renewal?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

  it("says what stayed in the bot's memory, offers only asking in that Room, and refuses a bring", async () => {
    const { c, askInRoom } = makeController();
    c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    expect(root.textContent).toContain("1 key of the bot's memory written in Client Atlas stays there. The agent did not see it.");
    expect(root.querySelector(`[aria-label="Customs: the bot's memory kept in another room"]`)).not.toBeNull();
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Ask in Client Atlas instead");
    expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
    expect(await c.openBring("run_1", "step_1")).toBe(false);
    expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
    // Asking there is still only the person's press, and the shell's own card.
    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    expect(askInRoom).not.toHaveBeenCalled();
    render(null, root);
    root.remove();
  });
});
