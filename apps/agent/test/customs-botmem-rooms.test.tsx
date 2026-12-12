// @vitest-environment happy-dom
// Customs, round sixty-three (moonshots.html#customs; LABS-BUILT.md "Customs"): one key keeps a value per Room. Round
// sixty-one walled a bot's working memory, but a key was one slot: a run in Client Birch that set or deleted a key Client
// Atlas also used replaced or removed Atlas's value, acting on what sits behind the wall. And `agent.bot.state.v1`, which
// another app, an agent or the bar calls directly, read and changed every Room's values. Now a key keeps one value per
// Room and one shared value, a run touches only the value it reads or its own, and the direct action keeps to the hallway
// while the lab is on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { botMemoryKey, botMemorySlots, deleteBotMemoryEntry, flattenBotMemory, patchBotMemoryObject, readBotMemoryDoc, readableSlot, setBotMemoryEntry } from "../src/core/bot-state";
import { botMemoryFor, walledKey } from "../src/core/customs-botmem";
import { CUSTOMS_LAB_KEY } from "../src/core/customs-lab";
import { HALLWAY, HALLWAY_ROOM } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import { execBotMemoryTool } from "../src/core/virtual";
import type { Controller } from "../src/ui/controller";

type Slot = { present: boolean; value?: unknown };
type KvArgs = { key?: string; value?: unknown; prefix?: string; expected?: Slot; replacement?: Slot };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
import { MemoryInspector } from "../src/ui/bots/Memory";
import worker from "../src/worker";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const ATLAS_PRICE = "400 seats at 12% off";

/** Atlas's quote, Birch's quote and a shared quote, all under the one key "quote". */
async function threeQuotes(kv = new MemoryKv()) {
  await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
  await setBotMemoryEntry(kv, "bot", "quote", "9% off", { room: BIRCH, now: 2 });
  await setBotMemoryEntry(kv, "bot", "quote", "none yet", { room: null, now: 3 });
  return kv;
}

describe("one key, a value per Room", () => {
  it("keeps Atlas's value when Birch and the hallway set the same key, and each reads its own", async () => {
    const kv = await threeQuotes();
    const doc = await readBotMemoryDoc(kv, "bot", 4);
    // The newest is the entry itself: a reader with no Room, the legacy copy and older code see it, as before.
    expect(doc.keys.quote).toMatchObject({ value: "none yet" });
    expect(doc.keys.quote?.room).toBeUndefined();
    expect(flattenBotMemory(doc)).toEqual({ quote: "none yet" });
    expect(botMemorySlots(doc.keys.quote).map((s) => [s.value, s.room ?? ""])).toEqual([["none yet", ""], ["9% off", BIRCH.id], [ATLAS_PRICE, ATLAS.id]]);
    expect(botMemoryFor(doc, ATLAS.id).doc.keys).toEqual({ quote: { value: ATLAS_PRICE, updatedAt: 1, room: ATLAS.id, roomName: ATLAS.name } });
    expect(botMemoryFor(doc, BIRCH.id).doc.keys.quote?.value).toBe("9% off");
    expect(botMemoryFor(doc, HALLWAY).doc.keys.quote?.value).toBe("none yet");
    // A Room with no value of its own reads the shared one, and nothing stays at its border for that key.
    expect(botMemoryFor(doc, "rm_cedar001")).toMatchObject({ doc: { keys: { quote: { value: "none yet" } } }, walled: [] });
    // Only another Room's values reach nobody else: no `others` in what a run reads.
    expect(JSON.stringify(botMemoryFor(doc, BIRCH.id).doc)).not.toContain("12%");
    expect(JSON.stringify(botMemoryFor(doc, HALLWAY).doc)).not.toContain("12%");
  });

  it("counts a key at the border only when every value of it sits in other Rooms", async () => {
    const kv = new MemoryKv();
    await setBotMemoryEntry(kv, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
    await setBotMemoryEntry(kv, "bot", "quote", "9% off", { room: BIRCH, now: 2 });
    const doc = await readBotMemoryDoc(kv, "bot", 3);
    const cedar = botMemoryFor(doc, "rm_cedar001");
    expect(cedar.doc.keys).toEqual({});
    expect(cedar.walled.map((w) => [w.roomName, w.count])).toEqual([[BIRCH.name, 1], [ATLAS.name, 1]]);
    expect(walledKey(doc, "quote", "rm_cedar001")).toMatchObject({ room: BIRCH.id });
    expect(walledKey(doc, "quote", ATLAS.id)).toBeUndefined();
    expect(readableSlot(doc.keys.quote, HALLWAY)).toBeUndefined();
  });

  it("deletes only the value the writer reads, and refuses a run's delete of a value kept in another Room", async () => {
    const kv = await threeQuotes();
    // Birch deletes its own value; Atlas's and the shared one stay.
    expect(await deleteBotMemoryEntry(kv, "bot", "quote", 5, undefined, { room: BIRCH })).toBe(true);
    let doc = await readBotMemoryDoc(kv, "bot", 6);
    expect(botMemorySlots(doc.keys.quote).map((s) => s.room ?? "")).toEqual(["", ATLAS.id]);
    // The hallway's delete (and a null in a patch) removes the shared value, never Atlas's.
    await patchBotMemoryObject(kv, "bot", { quote: null }, 7, null);
    doc = await readBotMemoryDoc(kv, "bot", 8);
    expect(doc.keys.quote).toMatchObject({ value: ATLAS_PRICE, room: ATLAS.id });
    expect(doc.keys.quote?.others).toBeUndefined();
    expect(await deleteBotMemoryEntry(kv, "bot", "quote", 9, undefined, { room: null })).toBe(false);
    // The bot_state tools in Birch: told it stays in Atlas, never the value, and nothing is removed.
    for (const [name, input] of [["bot_state_delete", { key: "quote" }], ["bot_state_set", { key: "quote", value: null }]] as const) {
      const r = await execBotMemoryTool(name, input, kv, "bot", 10, BIRCH);
      expect(r?.content).toBe("quote was written in another room (Client Atlas) and stays there. Customs: you cannot read it here; if the task needs it, suggest the person ask in that room.");
      expect(r?.walled).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, count: 1 }]);
      expect(r?.changed).toBeUndefined();
    }
    expect((await readBotMemoryDoc(kv, "bot", 11)).keys.quote?.value).toBe(ATLAS_PRICE);
    // Atlas reads and deletes its own; with no Room (the lab off) a delete takes the whole key, as before.
    expect((await execBotMemoryTool("bot_state_get", { key: "quote" }, kv, "bot", 12, ATLAS))?.content).toContain("12%");
    await threeQuotes(kv);
    expect(await deleteBotMemoryEntry(kv, "bot", "quote", 13)).toBe(true);
    expect((await readBotMemoryDoc(kv, "bot", 14)).keys).toEqual({});
  });

  it("answers bot_state_get with the run's own value when the key holds several", async () => {
    const kv = await threeQuotes();
    const birch = JSON.parse((await execBotMemoryTool("bot_state_get", { key: "quote" }, kv, "bot", 4, BIRCH))?.content ?? "{}");
    expect(birch).toMatchObject({ key: "quote", value: "9% off" });
    const hall = await execBotMemoryTool("bot_state_list", {}, kv, "bot", 4, HALLWAY_ROOM);
    expect(hall?.content).toContain("none yet");
    expect(hall?.content).not.toContain("9% off");
    expect(hall?.content).not.toContain("12%");
  });

  it("keeps an edit with no Room on the newest value, and the person's edit of one value on that value", async () => {
    const kv = await threeQuotes();
    // A run with the lab off (or another caller) changes the newest value and keeps its tag.
    await setBotMemoryEntry(kv, "bot", "quote", "still none", { now: 4 });
    let doc = await readBotMemoryDoc(kv, "bot", 5);
    expect(botMemorySlots(doc.keys.quote).map((s) => [s.value, s.room ?? ""])).toEqual([["still none", ""], ["9% off", BIRCH.id], [ATLAS_PRICE, ATLAS.id]]);
    // The person's edit of Atlas's value in the inspector keeps it in Atlas and makes it the newest.
    await setBotMemoryEntry(kv, "bot", "quote", "13% off", { slot: ATLAS.id, now: 6 });
    doc = await readBotMemoryDoc(kv, "bot", 7);
    expect(doc.keys.quote).toMatchObject({ value: "13% off", room: ATLAS.id, roomName: ATLAS.name });
    expect(botMemoryFor(doc, BIRCH.id).doc.keys.quote?.value).toBe("9% off");
    await expect(setBotMemoryEntry(kv, "bot", "quote", "x", { slot: "rm_gone0001", now: 8 })).rejects.toThrow("changed");
  });

  it("reads stored values safely: one value per Room, sealed tags walled, and an expired newest value gives way", async () => {
    const kv = new MemoryKv();
    await kv.set(botMemoryKey("bot"), { v: 2, updatedAt: 1, keys: {
      quote: { value: "old shared", updatedAt: 1, ttlMs: 10, others: [
        { value: ATLAS_PRICE, updatedAt: 5, room: ATLAS.id, roomName: ATLAS.name, others: [{ value: "nested", updatedAt: 9 }] },
        { value: "newer atlas", updatedAt: 6, room: ATLAS.id },
        { value: "odd", updatedAt: 4, room: "not a room!" },
        "not an entry",
      ] },
    } });
    const doc = await readBotMemoryDoc(kv, "bot", 100);
    const slots = botMemorySlots(doc.keys.quote);
    // The newest of the others takes the expired value's place; one value per Room (the newer), the odd tag sealed.
    expect(slots.map((s) => [s.value, s.room])).toEqual([["newer atlas", ATLAS.id], ["odd", "_unknown"]]);
    expect(slots[0]?.others).toBeUndefined();
    expect(botMemoryFor(doc, BIRCH.id).doc.keys).toEqual({});
  });
});

/** A worker ctx over a plain map, like the host's runtime (`test/worker.test.ts`). */
function workerCtx() {
  const kv = new Map<string, unknown>();
  const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const ctx = {
    actor: { kind: "app" as const, appId: "dev.mini.board" },
    context: { workspace: "local:ws_1" },
    settings: {},
    log() {},
    async cap(cap: string, op: string, args: KvArgs = {}) {
      if (cap === "storage.kv" && op === "compareExchange") {
        const key = args.key ?? "", old = kv.get(key), expected = args.expected?.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement?.present) kv.set(key, copy(args.replacement.value)); else kv.delete(key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key ?? "")) };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key ?? "", copy(args.value));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key ?? "");
      if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      return {};
    },
  };
  kv.set("conv:bot", { id: "bot", title: "Scout", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] });
  return { ctx, kv };
}

/** Put Atlas's quote and a shared cursor in the worker's storage, as runs would. */
async function seed(kv: Map<string, unknown>, labOn: boolean) {
  const mem = new MemoryKv();
  await setBotMemoryEntry(mem, "bot", "quote", ATLAS_PRICE, { room: ATLAS, now: 1 });
  await setBotMemoryEntry(mem, "bot", "cursor", 7, { room: null, now: 2 });
  kv.set(botMemoryKey("bot"), await mem.get(botMemoryKey("bot")));
  if (labOn) kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
}

const state = (r: unknown) => JSON.stringify(r);

describe("agent.bot.state.v1 keeps to the hallway while the lab is on", () => {
  const call = (ctx: unknown, input: Record<string, unknown>) => worker["agent.bot.state.v1"]({ conversationId: "bot", ...input } as never, ctx as never) as Promise<Record<string, unknown>>;
  const atlasStays = async (kv: Map<string, unknown>) => {
    const doc = kv.get(botMemoryKey("bot")) as { keys: Record<string, unknown> };
    const atlas = botMemorySlots(doc.keys.quote as never).find((s) => s.room === ATLAS.id);
    expect(atlas?.value).toBe(ATLAS_PRICE);
  };

  it("reads only shared values, never one a run kept in a Room", async () => {
    const { ctx, kv } = workerCtx();
    await seed(kv, true);
    const plain = await call(ctx, {});
    expect(plain.state).toBe('{"cursor":7}');
    for (const input of [{ op: "get", key: "quote" }, { op: "get", keys: ["quote", "cursor"] }, { op: "list" }]) {
      const r = await call(ctx, input);
      expect(state(r)).not.toContain("12%");
      expect(state(r)).not.toContain(ATLAS.id);
      expect(r.customs).toContain("1 key of this bot's memory was written in another room (Client Atlas)");
    }
    expect(await call(ctx, { op: "get", key: "quote" })).toMatchObject({ found: false });
    const exported = await worker["agent.bot.export.v1"]({ botIds: ["bot"], includeState: true }, ctx as never);
    expect(JSON.stringify(exported)).not.toContain("12%");
    expect(JSON.stringify(exported)).toContain('"cursor":7');
  });

  it("writes, deletes, replaces and clears only shared values", async () => {
    const { ctx, kv } = workerCtx();
    await seed(kv, true);
    const set = await call(ctx, { op: "set", key: "quote", entryValue: "shared quote" });
    expect(state(set)).not.toContain("12%");
    await atlasStays(kv);
    const del = await call(ctx, { op: "delete", keys: ["quote"] });
    expect(del.deleted).toEqual(["quote"]);
    await atlasStays(kv);
    expect((await call(ctx, { op: "delete", key: "quote" })).deleted).toEqual([]);
    await call(ctx, { op: "patch", entryValue: { quote: "patched", cursor: null } });
    await atlasStays(kv);
    const replaced = await call(ctx, { value: '{"quote":"replaced"}' });
    expect(replaced.state).toBe('{"quote":"replaced"}');
    await atlasStays(kv);
    expect(await call(ctx, { clear: true })).toEqual({ conversationId: "bot", state: "{}" });
    await atlasStays(kv);
    expect(await call(ctx, { op: "clear" })).toMatchObject({ value: {} });
    await atlasStays(kv);
  });

  it("changes nothing with the lab off", async () => {
    const { ctx, kv } = workerCtx();
    await seed(kv, false);
    expect((await call(ctx, { op: "get", key: "quote" })).entryValue).toBe(ATLAS_PRICE);
    expect(JSON.parse(String((await call(ctx, {})).state))).toEqual({ quote: ATLAS_PRICE, cursor: 7 });
    await call(ctx, { clear: true });
    expect(kv.has(botMemoryKey("bot"))).toBe(false);
  });
});

describe("the memory inspector shows each Room's value of a key", () => {
  afterEach(() => { document.body.innerHTML = ""; });
  const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const byLabel = (t: string) => document.querySelector<HTMLElement>(`[aria-label="${t}"]`);
  const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);

  it("lists them apart, and deleting Atlas's value leaves the others", async () => {
    const kv = await threeQuotes();
    await setBotMemoryEntry(kv, "bot", "cursor", 7, { now: 4 });
    const c = { state: { sessions: {} }, store: { kv, withBotLock: (_id: string, fn: () => Promise<unknown>) => fn() } } as unknown as Controller;
    const root = document.createElement("div");
    document.body.appendChild(root);
    act(() => render(<MemoryInspector c={c} conv={{ id: "bot", title: "Scout", bot: true } as never} running={false} />, root));
    await tick();
    expect(root.querySelector(".bs-card-title")?.textContent).toContain("2 keys");
    expect(root.querySelectorAll('[data-key="quote"]').length).toBe(3);
    expect(root.querySelectorAll('[data-key="cursor"]').length).toBe(1);
    // A key with one value keeps its plain name.
    expect(byLabel("Delete memory key: cursor")).not.toBeNull();
    expect(byLabel("Delete memory key: quote (shared)")).not.toBeNull();
    expect(byLabel("Delete memory key: quote (kept in Client Birch)")).not.toBeNull();
    await act(() => { must(byLabel("Delete memory key: quote (kept in Client Atlas)")).click(); });
    await tick();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Only the value kept in Client Atlas goes");
    await act(() => { must(button("Delete key")).click(); });
    await tick();
    const doc = await readBotMemoryDoc(kv, "bot", 10);
    expect(botMemorySlots(doc.keys.quote).map((s) => s.room ?? "")).toEqual(["", BIRCH.id]);
    expect(root.querySelectorAll('[data-key="quote"]').length).toBe(2);
    // Editing Birch's value keeps it in Birch.
    await act(() => { must(byLabel("Edit memory key: quote (kept in Client Birch)")).click(); });
    await tick();
    const box = byLabel("Value of quote (kept in Client Birch)") as HTMLTextAreaElement;
    await act(() => { box.value = "10% off"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { must(button("Save value")).click(); });
    await tick();
    const after = await readBotMemoryDoc(kv, "bot", 11);
    expect(after.keys.quote).toMatchObject({ value: "10% off", room: BIRCH.id });
    expect(botMemorySlots(after.keys.quote).find((s) => !s.room)?.value).toBe("none yet");
  });
});
