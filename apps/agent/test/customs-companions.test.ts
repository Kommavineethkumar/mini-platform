// Customs, round fifty-five (moonshots.html#customs; LABS-BUILT.md "Customs"): Stream companions answer a note from the Room
// it was written in. Before, with the lab on, a companion woken for a note jotted in Client Atlas ran in the hallway, so the
// note's words were kept in no Room in the companion's own chat, and its next answer, to a note from anywhere, read them.
// Through the real worker: the sweep, the companion's own trigger, its run and its chat.
import { describe, expect, it } from "vitest";
import { CUSTOMS_LAB_KEY } from "../src/core/customs-lab";
import { SEALED_ROOM, companionEntryRoom } from "../src/core/customs-companions";
import { HALLWAY } from "../src/core/memory";
import { companionCreateInput, REPLIES_KEY, STREAM_SWEEP_EVENT } from "../src/core/stream/companions";
import { ROOMS_KEY } from "../src/core/stream/rooms";
import { MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import worker from "../src/worker";

const AGENT = { kind: "app", appId: "dev.mini.agent" };
const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const ATLAS_NOTE = "Atlas pricing: 400 seats at 12% off, renewal 1 June";
const say = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 2 } }];

/** The fields of a cap call's arguments that the fake reads. */
type CapArgs = {
  key: string;
  prefix?: string;
  value?: unknown;
  expected: { present: boolean; value?: unknown };
  replacement: { present: boolean; value?: unknown };
  system?: unknown;
  messages?: unknown;
  action?: string;
};

function fakeCtx(o: { notes?: () => unknown[]; roomsUnreadable?: () => boolean } = {}) {
  const kv = new Map<string, unknown>();
  const prompts: string[] = [];
  const ctx: Record<string, unknown> = {
    actor: { kind: "user" },
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25, memory: false, labsStream: true },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    async cap(cap: string, op: string, args: CapArgs = {} as CapArgs) {
      const copy = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
      if (cap === "storage.kv" && o.roomsUnreadable?.() && args.key === ROOMS_KEY && op === "get") throw new Error("storage is down");
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: copy(kv.get(args.key)) };
      if (cap === "storage.kv" && op === "set") return void (args.value === undefined ? kv.delete(args.key) : kv.set(args.key, copy(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (cap === "model" && op === "complete") {
        prompts.push(JSON.stringify([args.system, args.messages]));
        return say(`Worth a look\n\nAbout note ${prompts.length}.`);
      }
      if (cap === "model" && op === "models") return [];
      if (cap === "actions.invoke" && op === "list") return { actions: [{ id: "notes.list.v1", title: "List notes", sideEffect: "none" }, { id: "notes.search.v1", title: "Search notes", sideEffect: "none" }] };
      if (cap === "actions.invoke" && op === "invoke") {
        if (args.action === "notes.list.v1") return { status: "ok", output: { notes: o.notes?.() ?? [] }, invocation: "i" };
        return { status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" };
      }
      if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
      if (cap === "notify") return {};
      if (cap === "schedule") return op === "list" ? { schedules: [] } : {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv, prompts };
}

const as = (ctx: Record<string, unknown>, actor: unknown) => ({ ...ctx, actor }) as never;
const trigger = (ctx: Record<string, unknown>, input: Record<string, unknown>, actor: unknown = AGENT) => worker["agent.bot.trigger.v1"](input as never, as(ctx, actor));

async function makeCompanion(f: ReturnType<typeof fakeCtx>): Promise<string> {
  const out = (await worker["agent.bot.create.v1"](companionCreateInput("Scout", "spots risks") as never, as(f.ctx, AGENT))) as { conversationId: string };
  return out.conversationId;
}

/** One note jotted in Client Atlas, then one in no Room, both after the companion was made. */
function twoNotes(f: { kv: Map<string, unknown> }, lab: boolean) {
  const at = Date.now() + 60_000;
  if (lab) f.kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
  f.kv.set(ROOMS_KEY, [{ noteId: "n_atlas", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
  return () => [
    { id: "n_atlas", text: ATLAS_NOTE, createdAt: at, updatedAt: at },
    { id: "n_shared", text: "Lunch with the team on Thursday", createdAt: at + 1, updatedAt: at + 1 },
  ];
}

const runOf = (kv: Map<string, unknown>, noteId: string) => {
  const reply = (kv.get(REPLIES_KEY) as { noteId: string; runId: string }[]).find((r) => r.noteId === noteId);
  if (!reply) throw new Error(`no reply for ${noteId}`);
  return kv.get(`run:${reply.runId}`) as { context?: Record<string, unknown> };
};

describe("Stream companions and the wall", () => {
  it("with the lab off, answer every note from no Room, as before (and the companion's chat carries one note into the next)", async () => {
    let notes: () => unknown[] = () => [];
    const f = fakeCtx({ notes: () => notes() });
    await makeCompanion(f);
    notes = twoNotes(f, false);
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: true, replies: 2 });
    expect(runOf(f.kv, "n_atlas").context).not.toHaveProperty("room");
    // This is the door the wall closes: the second answer is read with the first note in the companion's history.
    expect(f.prompts[1]).toContain("12% off");
  });

  it("with the lab on, answer a note written in a Room from that Room, and the next note never reads it", async () => {
    let notes: () => unknown[] = () => [];
    const f = fakeCtx({ notes: () => notes() });
    const bot = await makeCompanion(f);
    notes = twoNotes(f, true);
    expect(await trigger(f.ctx, { event: STREAM_SWEEP_EVENT })).toMatchObject({ fired: true, replies: 2 });
    expect(runOf(f.kv, "n_atlas").context).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
    expect(runOf(f.kv, "n_shared").context).toMatchObject({ room: HALLWAY });
    // The Atlas note reached the run that answered it, and only that one.
    expect(f.prompts[0]).toContain("12% off");
    expect(f.prompts[1]).toContain("Lunch with the team");
    expect(f.prompts[1]).not.toContain("12% off");
    expect(f.prompts[1]).not.toContain("400 seats");
    expect(f.prompts[1]).not.toContain(ATLAS.id);
    // The companion's chat keeps the Atlas turns in Atlas, and the hallway's turns in no Room.
    const history = JSON.stringify((f.kv.get(`conv:${bot}`) as Conversation).history);
    expect(history).toContain(ATLAS.id);
  });

  it("keeps what a companion hands on to another bot in the note's Room", async () => {
    let notes: () => unknown[] = () => [];
    const f = fakeCtx({ notes: () => notes() });
    const scout = await makeCompanion(f);
    const desk = (await worker["agent.bot.create.v1"](companionCreateInput("Desk", "files things") as never, as(f.ctx, AGENT)) as { conversationId: string }).conversationId;
    // Desk is a plain bot (no Stream trigger); Scout hands every answer on to it.
    f.kv.set(`conv:${desk}`, { ...(f.kv.get(`conv:${desk}`) as Conversation), botTriggers: [] });
    f.kv.set(`conv:${scout}`, { ...(f.kv.get(`conv:${scout}`) as Conversation), botHandoffs: [{ id: "h1", targetBotId: desk, on: "always" }] });
    const all = twoNotes(f, true);
    notes = () => all().slice(0, 1);
    await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
    const deskRuns = [...f.kv.entries()].filter(([k, v]) => k.startsWith("run:") && (v as { conversationId?: string }).conversationId === desk).map(([, v]) => v as { context?: Record<string, unknown> });
    expect(deskRuns).toHaveLength(1);
    expect(deskRuns[0]?.context).toMatchObject({ room: ATLAS.id, roomName: ATLAS.name });
    expect(JSON.stringify((f.kv.get(`conv:${desk}`) as Conversation).history)).toContain(ATLAS.id);
  });

  it("keeps a firing another app asks for in the hallway, whatever note its payload names", async () => {
    const f = fakeCtx();
    const bot = await makeCompanion(f);
    twoNotes(f, true);
    const c = f.kv.get(`conv:${bot}`) as Conversation;
    const triggerId = c.botTriggers?.[0]?.id;
    if (!triggerId) throw new Error("the companion has no trigger");
    const out = await trigger(f.ctx, { conversationId: bot, triggerId, event: "stream.entry", payload: { noteId: "n_atlas", text: "What else is in this room?", createdAt: 5 } }, { kind: "app", appId: "dev.mini.board" });
    if (out.runId) expect((f.kv.get(`run:${out.runId}`) as { context?: Record<string, unknown> }).context).not.toMatchObject({ room: ATLAS.id });
    else expect(out.fired).toBe(false);
    expect(f.prompts.join("\n")).not.toContain(ATLAS.id);
  });

  it("seals the run in a Room of its own when the record of where notes were written cannot be read", async () => {
    let notes: () => unknown[] = () => [];
    let down = true;
    const f = fakeCtx({ notes: () => notes(), roomsUnreadable: () => down });
    await makeCompanion(f);
    notes = twoNotes(f, true);
    await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
    // Neither note can be placed, so both are answered sealed: kept in a Room no other run reads.
    expect(runOf(f.kv, "n_atlas").context).toMatchObject({ room: SEALED_ROOM.id });
    expect(runOf(f.kv, "n_shared").context).toMatchObject({ room: SEALED_ROOM.id });
    // Once the record reads again, a note in no Room is answered from the hallway, which never reads the sealed turns.
    down = false;
    const later = Date.now() + 120_000;
    notes = () => [{ id: "n_later", text: "Book the train", createdAt: later, updatedAt: later }];
    await trigger(f.ctx, { event: STREAM_SWEEP_EVENT });
    expect(runOf(f.kv, "n_later").context).toMatchObject({ room: HALLWAY });
    expect(f.prompts[2]).toContain("Book the train");
    expect(f.prompts[2]).not.toContain("12% off");
    expect(f.prompts[2]).not.toContain("Lunch with the team");
  });
});

describe("companionEntryRoom", () => {
  const companion = { bot: true, botTriggers: [{ id: "t", kind: "event", eventTopic: "stream.entry", enabled: true }] } as unknown as Conversation;
  const entry = { noteId: "n_atlas", text: ATLAS_NOTE, createdAt: 5 };

  it("names a Room only for a companion's own firing of a recorded note, with the lab on", async () => {
    const kv = new MemoryKv();
    await kv.set(ROOMS_KEY, [{ noteId: "n_atlas", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]);
    expect(await companionEntryRoom(kv, companion, entry, true)).toBeUndefined();
    await kv.set(CUSTOMS_LAB_KEY, { on: true, at: 1 });
    expect(await companionEntryRoom(kv, companion, entry, true)).toEqual(ATLAS);
    expect(await companionEntryRoom(kv, companion, entry, false)).toBeUndefined();
    expect(await companionEntryRoom(kv, { ...companion, botTriggers: [] }, entry, true)).toBeUndefined();
    expect(await companionEntryRoom(kv, companion, { ...entry, noteId: "n_other" }, true)).toBeUndefined();
    expect(await companionEntryRoom(kv, companion, { text: "no note" }, true)).toBeUndefined();
    expect(await companionEntryRoom(kv, companion, undefined, true)).toBeUndefined();
  });
});
