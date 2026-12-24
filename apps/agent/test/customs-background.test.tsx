// @vitest-environment happy-dom
// Customs, round twenty-six (moonshots.html#customs; LABS-BUILT.md "Customs"): walls for runs no Agent window starts. A
// schedule the host fires, a bot's turn, another app's or the bar's `agent.ask.v1`, a delegated sub-task and a memory
// action called directly had no Room, and a run with no Room reads every Room. With the lab on they now keep to the
// hallway: they read only what belongs to no Room and write shared. The Agent's window records whether the lab is on from
// the shell's own `room` message; no caller can name a Room. With the lab off, nothing changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { BACKGROUND_WALL, CUSTOMS_LAB_KEY, backgroundRoom, backgroundRoomFields, customsLabOn, noteCustomsLab } from "../src/core/customs-lab";
import { tagMessage, tagReply } from "../src/core/customs-results";
import { HALLWAY, HALLWAY_ROOM, MemoryEngine } from "../src/core/memory";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { ContentBlock, Run, Step } from "../src/core/types";
import { createWorkerPlatform } from "../src/platform/worker";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { action } from "./fake";

const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const BIRCH_PRICE = "Birch was last quoted 9% off for 250 seats";

/** A worker ctx like the host's: kv through `storage.kv`, a scripted model, one Notes action. */
type Slot = { present: boolean; value?: unknown };
type CapArgs = { key: string; value?: unknown; prefix?: string; expected: Slot; replacement: Slot; system?: unknown; messages?: unknown };

function fakeCtx(script: unknown[][], actor: { kind: string } = { kind: "user" }) {
  const kv = new Map<string, unknown>();
  const calls: { cap: string; op: string; args: Record<string, unknown> }[] = [];
  let n = 0;
  const ctx = {
    actor,
    context: { workspace: "local:ws_1" },
    settings: { defaultMode: "full", maxSteps: 25 },
    log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    async cap(cap: string, op: string, args: CapArgs = {} as CapArgs) {
      calls.push({ cap, op, args });
      if (cap === "storage.kv" && op === "compareExchange") {
        const old = kv.get(args.key), expected = args.expected.present ? args.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (args.replacement.present) kv.set(args.key, JSON.parse(JSON.stringify(args.replacement.value))); else kv.delete(args.key);
        return { swapped: true };
      }
      if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
      if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
      if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
      if (cap === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (cap === "model" && op === "complete") return script[n++];
      if (cap === "model" && op === "models") return [];
      if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local")] };
      if (cap === "actions.invoke" && op === "invoke") return { status: "ok", output: {}, invocation: "i" };
      if (cap === "actions.invoke" && op === "endTask") return {};
      if (cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, calls, kv, store: createWorkerPlatform(ctx as never).store };
}

const answer = (t: string) => [{ type: "text", text: t }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } }];
const sentToModel = (calls: { cap: string; op: string; args: Record<string, unknown> }[]) => JSON.stringify(calls.filter((c) => c.cap === "model" && c.op === "complete").map((c) => [c.args.system, c.args.messages]));

/** A chat whose first turn was in Client Birch: the person's message and the reply are kept there. */
async function birchChat(store: ReturnType<typeof fakeCtx>["store"]) {
  const t = 1000;
  await new AgentStore(store).saveConversation({
    id: "conv_birch", title: "Birch", createdAt: t, updatedAt: t, items: [],
    history: [
      { role: "user", content: tagMessage(`Remember: ${BIRCH_PRICE}`, BIRCH) },
      { role: "assistant", content: tagReply<ContentBlock>([{ type: "text", text: "Noted the 9% quote." }], BIRCH) },
    ],
  } as never);
}

describe("the record of the lab", () => {
  it("writes only a change, never an off where nothing was recorded, and reads only on as on", async () => {
    const kv = new MemoryKv();
    expect(await noteCustomsLab(kv, false, 1)).toBe(false);
    expect(await kv.get(CUSTOMS_LAB_KEY)).toBeUndefined();
    expect(await customsLabOn(kv)).toBe(false);
    expect(await backgroundRoom(kv)).toBeUndefined();
    expect(await backgroundRoomFields(kv)).toEqual({});
    expect(await noteCustomsLab(kv, true, 2)).toBe(true);
    expect(await noteCustomsLab(kv, true, 3)).toBe(false);
    expect(await kv.get(CUSTOMS_LAB_KEY)).toEqual({ on: true, at: 2 });
    expect(await customsLabOn(kv)).toBe(true);
    expect(await backgroundRoom(kv)).toEqual(HALLWAY_ROOM);
    expect(await backgroundRoomFields(kv)).toEqual({ room: HALLWAY });
    expect(await noteCustomsLab(kv, false, 4)).toBe(true);
    expect(await customsLabOn(kv)).toBe(false);
    expect(await noteCustomsLab(kv, false, 5)).toBe(false);
    // Anything but a record of on is off; a store that cannot be read keeps the wall up.
    for (const odd of [{ on: "yes" }, "on", 1, null]) { await kv.set(CUSTOMS_LAB_KEY, odd); expect(await customsLabOn(kv)).toBe(false); }
    expect(await customsLabOn({ get: async () => { throw new Error("down"); } })).toBe(true);
  });
});

describe("a run no Agent window started", () => {
  it("reads every Room with the lab off, as before", async () => {
    const { ctx, calls, store } = fakeCtx([answer("ok")]);
    await birchChat(store);
    const out = await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch" }, ctx as never);
    expect(sentToModel(calls)).toContain("9% off");
    const run = await new AgentStore(store).getRun(out.runId);
    expect(run?.context).not.toHaveProperty("room");
  });

  it("keeps to the hallway with the lab on: Birch's words never reach the model, and what it writes stays shared", async () => {
    const { ctx, calls, store } = fakeCtx([answer("Scheduled summary: nothing shared yet.")]);
    await birchChat(store);
    await noteCustomsLab(store, true);
    const out = await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch" }, ctx as never);
    const seen = sentToModel(calls);
    expect(seen).not.toContain("9% off");
    expect(seen).not.toContain("250 seats");
    expect(seen).not.toContain(BIRCH.id);
    expect(seen).toContain("What did we say?");
    const s = new AgentStore(store);
    const run = await s.getRun(out.runId);
    expect(run?.context).toMatchObject({ room: HALLWAY });
    expect(run?.steps.some((st) => st.customs?.kind === "results" && st.customs.room === BIRCH.id)).toBe(true);
    // The new turns carry no Room: every Room may read what the hallway said.
    const history = (await s.getConversation("conv_birch"))?.history ?? [];
    expect(JSON.stringify(history.slice(2))).not.toContain("rm_");
    expect(JSON.stringify(history.slice(2))).not.toContain(HALLWAY);
  });

  it("cannot be talked into a Room by its caller", async () => {
    const { ctx, calls, store } = fakeCtx([answer("ok")]);
    await birchChat(store);
    await noteCustomsLab(store, true);
    // An input that names a Room is not a way in: the action takes no Room at all.
    await worker["agent.ask.v1"]({ prompt: "What did we say?", conversationId: "conv_birch", room: BIRCH.id, context: { room: BIRCH.id } } as never, ctx as never);
    expect(sentToModel(calls)).not.toContain("9% off");
  });

  it("walls a memory action another app or the person calls directly", async () => {
    const { ctx, store } = fakeCtx([]);
    const e = new MemoryEngine({ kv: store });
    await e.save({ text: "The staging server is called Orion" }, { workspace: "local:ws_1" }, { author: "person" });
    await e.save({ text: "Birch renews on 3 March" }, { workspace: "local:ws_1", room: BIRCH.id, roomName: BIRCH.name }, { author: "person" });
    const recall = async (query: string) => JSON.stringify(await worker["agent.memory.recall.v1"]({ query }, ctx as never));
    expect(await recall("When does Birch renew")).toContain("3 March");
    await noteCustomsLab(store, true);
    expect(await recall("When does Birch renew")).not.toContain("3 March");
    expect(await recall("staging server")).toContain("Orion");
    // A note it saves is shared.
    await worker["agent.memory.remember.v1"]({ text: "Stand-up is at nine" } as never, ctx as never);
    const all = await e.items({ workspace: "local:ws_1" });
    expect(all.find((i) => i.text === "Stand-up is at nine")).not.toHaveProperty("room");
  });
});

describe("the Agent's window records the lab", () => {
  function makeController(room: unknown) {
    const kv = new Map<string, unknown>();
    let onRoom: ((r: unknown) => void) | undefined;
    const mini = {
      context: { workspace: "w" }, settings: {}, room,
      on: (t: string, cb: (r: unknown) => void) => { if (t === "room") onRoom = cb; return () => {}; },
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn() },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    const record = () => [...kv.entries()].find(([k]) => k.endsWith(CUSTOMS_LAB_KEY))?.[1] as { on: boolean } | undefined;
    return { c, record, room: (r: unknown) => onRoom?.(r) };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("records nothing while the lab stays off", async () => {
    const m = makeController(null);
    await settle();
    expect(m.record()).toBeUndefined();
  });

  it("records on from a Room or the hallway, and off when the shell says none", async () => {
    const m = makeController({ id: "", name: "", hallway: true });
    await settle();
    expect(m.record()).toMatchObject({ on: true });
    m.room(null);
    await settle();
    expect(m.record()).toMatchObject({ on: false });
    m.room({ id: BIRCH.id, name: BIRCH.name });
    await settle();
    expect(m.record()).toMatchObject({ on: true });
    // The shell sends a payload only while the lab is on, so one that names no Room is read as the hallway
    // (roomFromShell): the record stays on and a background run keeps to the hallway.
    m.room(null);
    await settle();
    expect(m.record()).toMatchObject({ on: false });
    m.room({ id: "not a room!" });
    await settle();
    expect(m.record()).toMatchObject({ on: true });
  });

  it("says why on a background run's stop, and offers only asking in the Room that keeps it", async () => {
    const m = makeController({ id: "", name: "", hallway: true });
    const stop = { id: "step_1", kind: "model", action: "customs", title: "Kept at the border", status: "ok", startedAt: 1, customs: { room: BIRCH.id, roomName: BIRCH.name, itemId: "m_b" } } as Step;
    const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "When does Birch renew?", origin: "worker", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: HALLWAY } } as unknown as Run;
    m.c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={m.c} />, root); });
    expect(root.textContent).toContain(BACKGROUND_WALL);
    expect(root.textContent).not.toContain("A run outside your rooms reads only");
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Ask in Client Birch instead");
    expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
    render(null, root);
    root.remove();
  });
});
